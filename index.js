//#region \0rolldown/runtime.js
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __esmMin = (fn, res, err) => () => {
	if (err) throw err[0];
	try {
		return fn && (res = fn(fn = 0)), res;
	} catch (e) {
		throw err = [e], e;
	}
};
var __commonJSMin = (cb, mod) => () => (mod || (cb((mod = { exports: {} }).exports, mod, mod.exports), cb = null), mod.exports);
var __exportAll = (all, no_symbols) => {
	let target = {};
	for (var name in all) __defProp(target, name, {
		get: all[name],
		enumerable: true
	});
	if (!no_symbols) __defProp(target, Symbol.toStringTag, { value: "Module" });
	return target;
};
var __copyProps = (to, from, except, desc) => {
	if (from && typeof from === "object" || typeof from === "function") for (var keys = __getOwnPropNames(from), i = 0, n = keys.length, key; i < n; i++) {
		key = keys[i];
		if (!__hasOwnProp.call(to, key) && key !== except) __defProp(to, key, {
			get: ((k) => from[k]).bind(null, key),
			enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
		});
	}
	return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(isNodeMode || !mod || !mod.__esModule || !__hasOwnProp.call(mod, "default") ? __defProp(target, "default", {
	value: mod,
	enumerable: true
}) : target, mod));
var __toCommonJS = (mod) => __hasOwnProp.call(mod, "module.exports") ? mod["module.exports"] : __copyProps(__defProp({}, "__esModule", { value: true }), mod);
//#endregion
let electron = require("electron");
electron = __toESM(electron, 1);
let path = require("path");
let fs = require("fs");
let fs_promises = require("fs/promises");
let child_process = require("child_process");
let util = require("util");
let simple_git = require("simple-git");
let os = require("os");
let node_process = require("node:process");
node_process = __toESM(node_process, 1);
let node_path = require("node:path");
node_path = __toESM(node_path, 1);
let node_buffer = require("node:buffer");
let node_util = require("node:util");
let node_fs = require("node:fs");
node_fs = __toESM(node_fs, 1);
let node_crypto = require("node:crypto");
node_crypto = __toESM(node_crypto, 1);
let node_os = require("node:os");
node_os = __toESM(node_os, 1);
let crypto = require("crypto");
//#region src/main/profile.ts
if (process.env.ACC_USER_DATA) electron.app.setPath("userData", process.env.ACC_USER_DATA);
//#endregion
//#region src/main/procs.ts
var execFileAsync$9 = (0, util.promisify)(child_process.execFile);
var PS_LINE = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+([\d.]+)\s+(\S+)\s+(.*)$/;
/** "ss" | "mm:ss" | "hh:mm:ss" | "d-hh:mm:ss" → seconds. */
function etimeToSec(etime) {
	const [dayPart, clock] = etime.includes("-") ? etime.split("-") : ["0", etime];
	const parts = clock.split(":").map((n) => parseInt(n, 10) || 0);
	while (parts.length < 3) parts.unshift(0);
	return (parseInt(dayPart, 10) || 0) * 86400 + parts[0] * 3600 + parts[1] * 60 + parts[2];
}
var CACHE_MS$9 = 3e3;
var cache$9 = null;
var inflight$6 = null;
async function psScan() {
	if (cache$9 && Date.now() - cache$9.at < CACHE_MS$9) return cache$9.value;
	if (inflight$6) return inflight$6;
	inflight$6 = execFileAsync$9("/bin/ps", ["-axo", "pid=,ppid=,tty=,stat=,pcpu=,etime=,args="], { maxBuffer: 8388608 }).then(({ stdout }) => {
		const rows = [];
		for (const line of stdout.split("\n")) {
			const m = PS_LINE.exec(line);
			if (!m) continue;
			rows.push({
				pid: Number(m[1]),
				ppid: Number(m[2]),
				tty: m[3] === "??" ? null : m[3],
				stat: m[4],
				pcpu: Number(m[5]) || 0,
				etimeSec: etimeToSec(m[6]),
				args: m[7]
			});
		}
		cache$9 = {
			at: Date.now(),
			value: rows
		};
		return rows;
	}).catch(() => []).finally(() => {
		inflight$6 = null;
	});
	return inflight$6;
}
/**
* True when the row is an interactive Claude Code CLI. Matching is on the
* executable basename (also behind a node/bun launcher), case-sensitively —
* the Claude *desktop app* binary is "Claude" and must not match.
*/
function isClaudeCli(row) {
	const tokens = row.args.split(/\s+/);
	const base = (t) => t ? t.slice(t.lastIndexOf("/") + 1) : "";
	if (base(tokens[0]) === "claude") return true;
	const launcher = base(tokens[0]);
	return (launcher === "node" || launcher === "bun") && base(tokens[1]) === "claude";
}
/**
* Foreground process of a tty: among the foreground process group ('+' flag),
* prefer a Claude CLI, else the newest pid (the actual command rather than the
* login/shell wrappers that share the group).
*/
function foregroundOf(rows, tty) {
	const fg = rows.filter((r) => r.tty === tty && r.stat.includes("+"));
	if (fg.length === 0) return null;
	return fg.find(isClaudeCli) ?? fg.reduce((a, b) => b.pid > a.pid ? b : a);
}
/** True when any live descendant of `rootPid` looks like an executing tool
*  (runnable, consuming CPU, or recently started) — long-idle children such as
*  MCP servers don't count. */
function hasActiveDescendant(rows, rootPid) {
	const children = /* @__PURE__ */ new Map();
	for (const r of rows) {
		const list = children.get(r.ppid);
		if (list) list.push(r);
		else children.set(r.ppid, [r]);
	}
	const stack = [...children.get(rootPid) ?? []];
	while (stack.length) {
		const r = stack.pop();
		if (!r.stat.startsWith("Z")) {
			if (/[RU]/.test(r.stat) || r.pcpu >= 1 || r.etimeSec < 120) return true;
			const kids = children.get(r.pid);
			if (kids) stack.push(...kids);
		}
	}
	return false;
}
/**
* Best-effort label of the app hosting a tty, walked up from the tty's session
* leader. Lets sessions in terminals we can't enumerate (tmux, IDE panes) at
* least name their host.
*/
function ttyHostApp(rows, tty) {
	const byPid = new Map(rows.map((r) => [r.pid, r]));
	const leader = rows.find((r) => r.tty === tty && r.stat.includes("s"));
	let p = leader ? byPid.get(leader.ppid) : void 0;
	for (let hop = 0; p && hop < 5; hop++) {
		if (/iTermServer|iTerm\.app/.test(p.args)) return "iTerm2";
		if (/Terminal\.app\/Contents\/MacOS\/Terminal/.test(p.args)) return "Terminal";
		if (/Cursor.*pty-host|Cursor Helper/.test(p.args)) return "Cursor";
		if (/Code Helper|VS Code.*pty-host/.test(p.args)) return "VS Code";
		if (/(^|\/)tmux/.test(p.args)) return "tmux";
		if (/Ghostty/i.test(p.args)) return "Ghostty";
		p = byPid.get(p.ppid);
	}
	return null;
}
function resolveLsof$1() {
	for (const c of ["/usr/sbin/lsof", "/usr/bin/lsof"]) try {
		(0, fs.accessSync)(c);
		return c;
	} catch {}
	return "lsof";
}
var lsofBin = resolveLsof$1();
var CWD_CACHE_MS = 3e4;
var cwdCache = /* @__PURE__ */ new Map();
/** Working directory of a process (cached — cwds rarely change mid-session). */
async function cwdOfPid(pid) {
	const hit = cwdCache.get(pid);
	if (hit && Date.now() - hit.at < CWD_CACHE_MS) return hit.cwd;
	let cwd = null;
	try {
		const { stdout } = await execFileAsync$9(lsofBin, [
			"-a",
			"-p",
			String(pid),
			"-d",
			"cwd",
			"-Fn"
		]);
		const line = stdout.split("\n").find((l) => l.startsWith("n"));
		cwd = line ? line.slice(1) : null;
	} catch {
		cwd = null;
	}
	if (cwdCache.size > 512) cwdCache.clear();
	cwdCache.set(pid, {
		at: Date.now(),
		cwd
	});
	return cwd;
}
//#endregion
//#region src/main/redact.ts
/**
* Scrub credentials from text before it leaves the main process (e.g. git/gh
* error messages shown in the UI). Covers the cases where a secret could
* realistically appear in an error string:
*   - URL userinfo:        https://user:TOKEN@github.com/...  → https://***:***@github.com/...
*   - GitHub token formats: gho_/ghp_/ghs_/ghu_/ghr_ + github_pat_...
*   - Anthropic tokens:     sk-ant-... (oat/api) and `Bearer <token>` headers
*/
function redactSecrets(input) {
	return input.replace(/\/\/[^/\s:@]+:[^/\s@]+@/g, "//***:***@").replace(/\b(gh[opsur]_[A-Za-z0-9]{20,})\b/g, "***").replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "***").replace(/\bsk-ant-[A-Za-z0-9_-]{20,}\b/g, "***").replace(/\bBearer\s+[A-Za-z0-9._-]{20,}/g, "Bearer ***");
}
/** Normalize an unknown thrown value into a redacted message string. */
function redactError(err) {
	return redactSecrets(err instanceof Error ? err.message : String(err));
}
//#endregion
//#region src/main/agentevents.ts
/**
* Hook-fed Claude session states (plan §3, layer L3a).
*
* The opt-in hook script (hooks-setup.ts) appends one JSON line per Claude
* Code lifecycle event to `<userData>/agent-events/<session_id>.jsonl`. This
* module watches that directory, folds each file through a small state
* machine, and exposes exact per-session states (confidence: 'event'):
*
*   SessionStart / UserPromptSubmit            → working
*   PermissionRequest / Notification(permission_prompt) → permission
*   Notification(idle_prompt) / Stop           → input ("your turn")
*   SessionEnd / pid gone                      → ended (entry clears)
*
* Clearing rule (the hybrid that makes this sound): nothing fires when the
* user *answers* a permission prompt, but the transcript gets the tool_result
* the instant the approved tool runs — so a transcript write newer than the
* waiting event downgrades permission/input back to working. Waiting sessions'
* transcripts are fs.watch'ed for an instant clear, with the GC sweep as
* backup.
*
* Event files are transcript-class data: they live 0700 under userData, are
* deleted shortly after SessionEnd (or when the pid dies), and only short
* redacted summaries of tool inputs ever leave the main process.
*/
var ENDED_TTL_MS = 6e4;
var GC_INTERVAL_MS = 3e4;
var ORPHAN_MAX_AGE_MS = 6048e5;
var DEBOUNCE_MS = 150;
/** Recent lifecycle events for the panel's Events tab. In-memory only: it
*  survives session cleanup (so "what just happened" outlives the session)
*  but resets with the app. */
var TIMELINE_CAP = 120;
var timeline = [];
function pushTimeline(entry) {
	if (entry.kind === "permission") {
		const last = timeline[timeline.length - 1];
		if (last && last.kind === "permission" && last.sessionId === entry.sessionId && Math.abs(new Date(entry.ts).getTime() - new Date(last.ts).getTime()) < 2e3) {
			if (entry.detail && !last.detail) timeline[timeline.length - 1] = entry;
			return;
		}
	}
	timeline.push(entry);
	if (timeline.length > TIMELINE_CAP) timeline.splice(0, timeline.length - TIMELINE_CAP);
}
function timelineOf(s, line) {
	const ev = line.event ?? {};
	const base = {
		ts: line.ts ?? (/* @__PURE__ */ new Date()).toISOString(),
		sessionId: s.sessionId,
		cwd: ev.cwd ?? s.cwd,
		repoPath: null
	};
	switch (ev.hook_event_name) {
		case "SessionStart":
			pushTimeline({
				...base,
				kind: "start"
			});
			break;
		case "UserPromptSubmit":
			pushTimeline({
				...base,
				kind: "prompt",
				prompt: ev.prompt ? firstLine$2(ev.prompt, 100) : void 0
			});
			break;
		case "PermissionRequest":
			pushTimeline({
				...base,
				kind: "permission",
				detail: {
					tool: ev.tool_name,
					summary: summarizeToolInput(ev.tool_input)
				}
			});
			break;
		case "Notification":
			if (ev.notification_type === "permission_prompt") pushTimeline({
				...base,
				kind: "permission",
				detail: ev.message ? { summary: redactSecrets(firstLine$2(ev.message, 80)) } : void 0
			});
			else if (ev.notification_type === "idle_prompt") pushTimeline({
				...base,
				kind: "idle"
			});
			break;
		case "Stop":
			pushTimeline({
				...base,
				kind: "stop"
			});
			break;
		case "SessionEnd": pushTimeline({
			...base,
			kind: "end"
		});
	}
}
/** Recent events, newest first. repoPath is left null — the IPC layer
*  resolves it against the imported repo list. */
function getAgentTimeline() {
	return [...timeline].reverse();
}
var eventsDir = null;
var onChange = null;
var dirWatcher = null;
var gcTimer = null;
var notifyTimer = null;
var registry = /* @__PURE__ */ new Map();
var transcriptWatchers = /* @__PURE__ */ new Map();
function firstLine$2(s, max) {
	const line = s.split("\n", 1)[0].trim();
	return line.length > max ? line.slice(0, max - 1) + "…" : line;
}
/** Short, redacted description of what a tool wants to do. */
function summarizeToolInput(input) {
	if (!input || typeof input !== "object") return void 0;
	const o = input;
	const pick = (v) => typeof v === "string" && v.trim() ? v.trim() : void 0;
	const raw = pick(o.command) ?? pick(o.file_path) ?? pick(o.url) ?? pick(o.pattern) ?? pick(o.prompt);
	return raw ? redactSecrets(firstLine$2(raw, 80)) : void 0;
}
function notifySoon() {
	if (!onChange || notifyTimer) return;
	notifyTimer = setTimeout(() => {
		notifyTimer = null;
		onChange?.();
	}, DEBOUNCE_MS);
}
function setWaiting(s, state, ts) {
	s.state = state;
	s.since = ts ?? (/* @__PURE__ */ new Date()).toISOString();
	s.waitingSinceMs = new Date(s.since).getTime();
}
function applyEvent(s, line) {
	const ev = line.event ?? {};
	const ts = line.ts;
	if (typeof line.pid === "number" && line.pid > 0) s.pid = line.pid;
	if (line.tty) s.tty = line.tty;
	if (ev.cwd) s.cwd = ev.cwd;
	if (ev.transcript_path) s.transcriptPath = ev.transcript_path;
	if (ev.permission_mode) s.permissionMode = ev.permission_mode;
	switch (ev.hook_event_name) {
		case "SessionStart":
			s.state = "working";
			s.since = ts ?? s.since;
			if (ev.model) s.model = ev.model;
			break;
		case "UserPromptSubmit":
			s.state = "working";
			s.since = ts ?? s.since;
			s.detail = void 0;
			if (ev.prompt) s.lastPrompt = firstLine$2(ev.prompt, 100);
			break;
		case "PermissionRequest":
			setWaiting(s, "permission", ts);
			s.detail = {
				tool: ev.tool_name,
				summary: summarizeToolInput(ev.tool_input)
			};
			break;
		case "PreToolUse":
			s.state = "working";
			s.since = ts ?? s.since;
			s.detail = {
				tool: ev.tool_name,
				summary: summarizeToolInput(ev.tool_input)
			};
			break;
		case "PostToolUse":
			s.state = "working";
			s.since = ts ?? s.since;
			s.detail = void 0;
			break;
		case "Notification":
			if (ev.notification_type === "permission_prompt") {
				setWaiting(s, "permission", ts);
				if (!s.detail) s.detail = { summary: ev.message ? redactSecrets(firstLine$2(ev.message, 80)) : void 0 };
			} else if (ev.notification_type === "idle_prompt") setWaiting(s, "input", ts);
			break;
		case "Stop":
			setWaiting(s, "input", ts);
			s.detail = void 0;
			break;
		case "SessionEnd":
			s.state = "ended";
			s.since = ts ?? s.since;
			s.endedAtMs = Date.now();
	}
}
/** Re-fold one session file from scratch (idempotent, order = append order). */
async function applyFile(file) {
	if (!eventsDir) return;
	const sessionId = file.replace(/\.jsonl$/, "");
	let text;
	try {
		text = await (0, fs_promises.readFile)((0, path.join)(eventsDir, file), "utf8");
	} catch {
		return;
	}
	const s = registry.get(sessionId) ?? {
		sessionId,
		state: "unknown",
		since: (/* @__PURE__ */ new Date()).toISOString(),
		pid: 0,
		tty: null,
		cwd: null,
		transcriptPath: null,
		appliedLines: 0
	};
	s.state = "unknown";
	s.detail = void 0;
	s.waitingSinceMs = void 0;
	const lines = text.split("\n").filter((l) => l.trim());
	for (let i = 0; i < lines.length; i++) {
		let line;
		try {
			line = JSON.parse(lines[i]);
		} catch {
			continue;
		}
		applyEvent(s, line);
		if (i >= s.appliedLines) timelineOf(s, line);
	}
	s.appliedLines = lines.length;
	registry.set(sessionId, s);
	syncTranscriptWatcher(s);
}
/** The instant-clear half of the clearing rule: while a session waits, watch
*  its transcript; the first write newer than the waiting event means the
*  user answered and Claude is moving again. */
function syncTranscriptWatcher(s) {
	const key = s.sessionId;
	const waiting = (s.state === "permission" || s.state === "input") && !!s.transcriptPath;
	const existing = transcriptWatchers.get(key);
	if (!waiting) {
		if (existing) {
			existing.close();
			transcriptWatchers.delete(key);
		}
		return;
	}
	if (existing) return;
	try {
		const w = (0, fs.watch)(s.transcriptPath, () => void clearIfTranscriptAdvanced(s));
		w.on("error", () => {
			w.close();
			transcriptWatchers.delete(key);
		});
		transcriptWatchers.set(key, w);
	} catch {}
}
async function clearIfTranscriptAdvanced(s) {
	if (s.state !== "permission" && s.state !== "input") return;
	if (!s.transcriptPath || !s.waitingSinceMs) return;
	try {
		const st = await (0, fs_promises.stat)(s.transcriptPath);
		if (st.mtimeMs > s.waitingSinceMs + 250) {
			s.state = "working";
			s.since = new Date(st.mtimeMs).toISOString();
			s.waitingSinceMs = void 0;
			s.detail = void 0;
			syncTranscriptWatcher(s);
			notifySoon();
		}
	} catch {}
}
async function gcSweep() {
	if (!eventsDir || registry.size === 0) return;
	const rows = await psScan();
	const livePids = new Set(rows.map((r) => r.pid));
	let changed = false;
	for (const s of registry.values()) {
		await clearIfTranscriptAdvanced(s);
		if (s.state !== "ended" && s.pid > 0 && !livePids.has(s.pid)) {
			s.state = "ended";
			s.endedAtMs = Date.now();
			changed = true;
		}
		if (s.state === "ended" && s.endedAtMs && Date.now() - s.endedAtMs > ENDED_TTL_MS) {
			registry.delete(s.sessionId);
			syncTranscriptWatcher({
				...s,
				state: "ended"
			});
			transcriptWatchers.get(s.sessionId)?.close();
			transcriptWatchers.delete(s.sessionId);
			(0, fs_promises.rm)((0, path.join)(eventsDir, `${s.sessionId}.jsonl`), { force: true }).catch(() => {});
			changed = true;
		}
	}
	if (changed) notifySoon();
}
/** Hook-fed sessions for the merge layer (ended ones have already cleared). */
function getEventSessions() {
	const out = [];
	for (const s of registry.values()) {
		if (s.state === "ended" || s.state === "unknown") continue;
		out.push({
			sessionId: s.sessionId,
			state: s.state,
			confidence: "event",
			since: s.since,
			detail: s.detail,
			model: s.model,
			permissionMode: s.permissionMode,
			lastPrompt: s.lastPrompt,
			pid: s.pid,
			tty: s.tty,
			cwd: s.cwd,
			repoPath: null
		});
	}
	return out;
}
/** Start watching the events directory. Idempotent; safe if the dir is empty
*  (hooks not installed) — it simply stays quiet until lines appear. */
async function initAgentEvents(dir, changed) {
	eventsDir = dir;
	onChange = changed;
	await (0, fs_promises.mkdir)(dir, {
		recursive: true,
		mode: 448
	});
	let files = [];
	try {
		files = (await (0, fs_promises.readdir)(dir)).filter((f) => f.endsWith(".jsonl"));
	} catch {
		files = [];
	}
	for (const f of files) {
		try {
			const st = await (0, fs_promises.stat)((0, path.join)(dir, f));
			if (Date.now() - st.mtimeMs > ORPHAN_MAX_AGE_MS) {
				await (0, fs_promises.rm)((0, path.join)(dir, f), { force: true });
				continue;
			}
		} catch {
			continue;
		}
		await applyFile(f);
	}
	await gcSweep();
	try {
		dirWatcher = (0, fs.watch)(dir, (_type, filename) => {
			if (typeof filename === "string" && filename.endsWith(".jsonl")) applyFile(filename).then(notifySoon);
		});
		dirWatcher.on("error", () => {
			dirWatcher?.close();
			dirWatcher = null;
		});
	} catch {}
	if (!gcTimer) {
		gcTimer = setInterval(() => void gcSweep(), GC_INTERVAL_MS);
		gcTimer.unref?.();
	}
}
//#endregion
//#region src/main/git.ts
/** Compact "time ago" label from an ISO/RFC date string. */
function relativeTime$2(date) {
	const then = new Date(date).getTime();
	if (Number.isNaN(then)) return "";
	const s = Math.max(0, Math.floor((Date.now() - then) / 1e3));
	if (s < 60) return "just now";
	const m = Math.floor(s / 60);
	if (m < 60) return `${m}m ago`;
	const h = Math.floor(m / 60);
	if (h < 24) return `${h}h ago`;
	const d = Math.floor(h / 24);
	if (d < 7) return `${d}d ago`;
	const w = Math.floor(d / 7);
	if (w < 5) return `${w}w ago`;
	const mo = Math.floor(d / 30);
	if (mo < 12) return `${mo}mo ago`;
	return `${Math.floor(d / 365)}y ago`;
}
/** Turn an SSH/HTTPS git remote into a browsable https URL, or null. */
function webUrlFromRemote(remote) {
	if (!remote) return null;
	const s = remote.trim();
	const ssh = s.match(/^[\w.-]+@([^:]+):(.+?)(?:\.git)?$/);
	if (ssh) return `https://${ssh[1]}/${ssh[2]}`;
	const url = s.replace(/^ssh:\/\/[\w.-]+@/, "https://").replace(/\.git$/, "");
	if (url.startsWith("http://") || url.startsWith("https://")) return url;
	return null;
}
/** Parse owner/repo from a github remote, or null when it isn't one. */
function ownerRepoFromRemote(remote) {
	const web = webUrlFromRemote(remote);
	if (!web) return null;
	const m = web.match(/github\.com\/([^/]+)\/([^/]+?)(?:\/|$)/);
	return m ? {
		owner: m[1],
		repo: m[2]
	} : null;
}
async function getStatus(repoPath) {
	const base = {
		path: repoPath,
		name: (0, path.basename)(repoPath),
		branch: null,
		ahead: 0,
		behind: 0,
		changedCount: 0,
		hasUpstream: false,
		changedFiles: [],
		lastCommitRelative: null,
		lastCommitMessage: null,
		remoteUrl: null
	};
	try {
		const git = (0, simple_git.simpleGit)(repoPath);
		if (!await git.checkIsRepo()) return {
			...base,
			error: "Not a git repository"
		};
		const status = await git.status();
		let remoteUrl = null;
		try {
			remoteUrl = webUrlFromRemote(await git.remote(["get-url", "origin"]));
		} catch {}
		let lastCommitRelative = null;
		let lastCommitMessage = null;
		try {
			const log = await git.log({ maxCount: 1 });
			if (log.latest) {
				lastCommitRelative = relativeTime$2(log.latest.date);
				lastCommitMessage = log.latest.message;
			}
		} catch {}
		return {
			...base,
			branch: status.current,
			ahead: status.ahead,
			behind: status.behind,
			changedCount: status.files.length,
			hasUpstream: !!status.tracking,
			changedFiles: status.files.map((f) => f.path),
			lastCommitRelative,
			lastCommitMessage,
			remoteUrl
		};
	} catch (err) {
		return {
			...base,
			error: redactError(err)
		};
	}
}
async function commitAndPush(repoPath, message) {
	try {
		const git = (0, simple_git.simpleGit)(repoPath);
		const before = await git.status();
		const branch = before.current;
		if (!branch) return {
			success: false,
			error: "Detached HEAD — cannot determine a branch to push."
		};
		if (before.files.length > 0) {
			await git.add(".");
			await git.commit(message);
		}
		if (before.tracking) await git.push();
		else await git.push([
			"-u",
			"origin",
			branch
		]);
		return { success: true };
	} catch (err) {
		return {
			success: false,
			error: redactError(err)
		};
	}
}
/** Fetch from origin so ahead/behind counts reflect the remote. */
async function fetchRepo(repoPath) {
	try {
		await (0, simple_git.simpleGit)(repoPath).fetch();
		return { success: true };
	} catch (err) {
		return {
			success: false,
			error: redactError(err)
		};
	}
}
//#endregion
//#region src/main/gh.ts
function resolveGh() {
	for (const c of [
		"/opt/homebrew/bin/gh",
		"/usr/local/bin/gh",
		"/usr/bin/gh"
	]) try {
		(0, fs.accessSync)(c);
		return c;
	} catch {}
	return "gh";
}
/** A PATH-augmented env so child `gh` invocations resolve their own deps too. */
function ghEnv() {
	return {
		...process.env,
		PATH: `/opt/homebrew/bin:/usr/local/bin:/usr/bin:${process.env.PATH ?? ""}`
	};
}
//#endregion
//#region src/main/contributions.ts
var execFileAsync$8 = (0, util.promisify)(child_process.execFile);
var LEVEL = {
	NONE: 0,
	FIRST_QUARTILE: 1,
	SECOND_QUARTILE: 2,
	THIRD_QUARTILE: 3,
	FOURTH_QUARTILE: 4
};
var QUERY = "query { viewer { contributionsCollection { contributionCalendar { totalContributions weeks { contributionDays { date contributionCount contributionLevel weekday } } } } } }";
async function getContributions() {
	try {
		const { stdout } = await execFileAsync$8(resolveGh(), [
			"api",
			"graphql",
			"-f",
			`query=${QUERY}`
		], {
			env: ghEnv(),
			maxBuffer: 10485760
		});
		const cal = JSON.parse(stdout).data.viewer.contributionsCollection.contributionCalendar;
		const weeks = cal.weeks.map((w) => w.contributionDays.map((d) => ({
			date: d.date,
			count: d.contributionCount,
			level: LEVEL[d.contributionLevel] ?? 0,
			weekday: d.weekday
		})));
		return {
			total: cal.totalContributions,
			weeks
		};
	} catch (err) {
		return {
			total: 0,
			weeks: [],
			error: redactError(err)
		};
	}
}
//#endregion
//#region src/main/claudeauth.ts
var execFileAsync$7 = (0, util.promisify)(child_process.execFile);
/** The Keychain generic-password item Claude Code writes its credentials to. */
var KEYCHAIN_SERVICE = "Claude Code-credentials";
/** File-based fallback store, used on some platforms/versions. */
var CREDENTIALS_FILE = (0, path.join)((0, os.homedir)(), ".claude", ".credentials.json");
/** Beta header every OAuth-authenticated Anthropic endpoint still expects. */
var OAUTH_BETA = "oauth-2025-04-20";
/**
* Read and parse Claude Code's OAuth credentials. Tries the macOS Keychain
* first, then falls back to the file-based store `~/.claude/.credentials.json`
* (used on some platforms/versions, and a safety net if an update moves the
* credential out of the Keychain). The error surfaced names which path failed.
*
* Shared by every feature that speaks to Claude's own API on the signed-in
* user's behalf — the quota bars and the scheduled-task list.
*/
async function readCredentials() {
	let parsed;
	let keychainError;
	try {
		const { stdout } = await execFileAsync$7("/usr/bin/security", [
			"find-generic-password",
			"-s",
			KEYCHAIN_SERVICE,
			"-w"
		]);
		parsed = JSON.parse(stdout.trim());
	} catch (err) {
		keychainError = err;
		try {
			parsed = JSON.parse(await (0, fs_promises.readFile)(CREDENTIALS_FILE, "utf8"));
		} catch {
			throw new Error(`Keychain read failed: ${redactError(keychainError)}`);
		}
	}
	if (!parsed) throw new Error("No Claude credentials found");
	const oauth = parsed.claudeAiOauth ?? parsed;
	if (!oauth || typeof oauth.accessToken !== "string") throw new Error("No Claude OAuth token found in credentials");
	return {
		accessToken: oauth.accessToken,
		expiresAt: typeof oauth.expiresAt === "number" ? oauth.expiresAt : void 0
	};
}
/** True when Claude Code's stored token has passed its expiry. */
function isExpired(creds) {
	return typeof creds.expiresAt === "number" && Date.now() > creds.expiresAt;
}
/** Cheap fingerprint of the active OAuth token — used to detect /login and
*  periodic refreshes without storing the token itself. */
async function credentialFingerprint() {
	try {
		const { accessToken, expiresAt } = await readCredentials();
		return `${expiresAt ?? 0}:${accessToken.length}:${accessToken.slice(-8)}`;
	} catch {
		return null;
	}
}
//#endregion
//#region src/main/usage.ts
var USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
var EMPTY$1 = {
	utilization: 0,
	resetsAt: null
};
var CACHE_MS$8 = 12e4;
var cache$8 = null;
var lastGood$1 = null;
var backoffUntil$1 = 0;
var inflight$5 = null;
var lastResultHadError = false;
var CREDENTIAL_POLL_OK_MS = 6e4;
var CREDENTIAL_POLL_ERR_MS = 15e3;
var CREDENTIAL_DEBOUNCE_MS = 200;
/** Drop cached usage so the next fetch re-reads credentials from Keychain/file. */
function invalidateUsageCache() {
	cache$8 = null;
	lastGood$1 = null;
	backoffUntil$1 = 0;
}
/** Map a usage window object; returns null when the API omits it (e.g. null seven_day_opus). */
function toWindow(raw) {
	if (!raw || typeof raw !== "object") return null;
	const w = raw;
	return {
		utilization: Math.round(typeof w.utilization === "number" ? w.utilization : 0),
		resetsAt: w.resets_at ?? null
	};
}
async function getClaudeUsage() {
	const now = Date.now();
	if (cache$8 && now - cache$8.at < CACHE_MS$8) return cache$8.value;
	if (now < backoffUntil$1 && lastGood$1) return { ...lastGood$1 };
	if (inflight$5) return inflight$5;
	inflight$5 = (async () => {
		const result = await fetchUsage();
		lastResultHadError = !!result.error;
		if (!result.error) {
			lastGood$1 = result;
			cache$8 = {
				at: Date.now(),
				value: result
			};
			return result;
		}
		if (lastGood$1) {
			cache$8 = {
				at: Date.now(),
				value: lastGood$1
			};
			return { ...lastGood$1 };
		}
		cache$8 = {
			at: Date.now(),
			value: result
		};
		return result;
	})().finally(() => {
		inflight$5 = null;
	});
	return inflight$5;
}
async function fetchUsage() {
	try {
		const creds = await readCredentials();
		const { accessToken } = creds;
		if (isExpired(creds)) return {
			session: EMPTY$1,
			weekly: EMPTY$1,
			weeklyOpus: EMPTY$1,
			error: "stale"
		};
		const res = await fetch(USAGE_URL, { headers: {
			Authorization: `Bearer ${accessToken}`,
			"anthropic-beta": OAUTH_BETA,
			"Content-Type": "application/json"
		} });
		if (res.status === 429) {
			const retry = Number(res.headers.get("retry-after"));
			backoffUntil$1 = Date.now() + (Number.isFinite(retry) && retry > 0 ? retry * 1e3 : 3e5);
			throw new Error("Usage request failed (429 — rate limited)");
		}
		if (!res.ok) throw new Error(`Usage request failed (${res.status})`);
		const data = await res.json();
		return {
			session: toWindow(data.five_hour) ?? EMPTY$1,
			weekly: toWindow(data.seven_day) ?? EMPTY$1,
			weeklyOpus: toWindow(data.seven_day_opus)
		};
	} catch (err) {
		const message = redactError(err);
		console.error("[usage] unavailable:", message);
		return {
			session: EMPTY$1,
			weekly: EMPTY$1,
			weeklyOpus: EMPTY$1,
			error: message
		};
	}
}
/**
* Watch Claude Code's credential store and push when the OAuth token changes.
* On macOS the token lives in Keychain (no fs events), so we poll; the file
* fallback is fs.watch'ed when present. Returns a cleanup function.
*/
function initUsageCredentialWatch(onChange) {
	let lastFp;
	let debounce = null;
	let pollTimer = null;
	const watchers = [];
	const schedulePoll = () => {
		if (pollTimer) clearInterval(pollTimer);
		pollTimer = setInterval(() => void check(), lastResultHadError ? CREDENTIAL_POLL_ERR_MS : CREDENTIAL_POLL_OK_MS);
	};
	const notify = () => {
		invalidateUsageCache();
		onChange();
		schedulePoll();
	};
	const check = async () => {
		const fp = await credentialFingerprint();
		if (lastFp === void 0) {
			lastFp = fp;
			return;
		}
		if (fp !== lastFp) {
			lastFp = fp;
			notify();
		}
	};
	const onFsEvent = () => {
		if (debounce) clearTimeout(debounce);
		debounce = setTimeout(() => void check(), CREDENTIAL_DEBOUNCE_MS);
	};
	try {
		watchers.push((0, fs.watch)(CREDENTIALS_FILE, onFsEvent));
	} catch {}
	try {
		watchers.push((0, fs.watch)((0, path.join)((0, os.homedir)(), ".claude"), (_type, name) => {
			if (name === ".credentials.json") onFsEvent();
		}));
	} catch {}
	check();
	schedulePoll();
	return () => {
		if (debounce) clearTimeout(debounce);
		if (pollTimer) clearInterval(pollTimer);
		for (const w of watchers) w.close();
	};
}
//#endregion
//#region src/main/insights.ts
var execFileAsync$6 = (0, util.promisify)(child_process.execFile);
var CACHE_MS$7 = 3e5;
var cache$7 = /* @__PURE__ */ new Map();
var login = null;
var loginAt = 0;
async function gh$1(args) {
	const { stdout } = await execFileAsync$6(resolveGh(), args, {
		env: ghEnv(),
		maxBuffer: 8388608
	});
	return stdout;
}
async function getLogin() {
	if (login && Date.now() - loginAt < 36e5) return login;
	try {
		login = (await gh$1([
			"api",
			"user",
			"-q",
			".login"
		])).trim() || null;
		loginAt = Date.now();
	} catch {
		login = null;
	}
	return login;
}
async function fetchCi(slug) {
	try {
		const runs = JSON.parse(await gh$1([
			"run",
			"list",
			"-R",
			slug,
			"-L",
			"1",
			"--json",
			"status,conclusion"
		]));
		if (!runs.length) return "none";
		const r = runs[0];
		if (r.status !== "completed") return "pending";
		if (r.conclusion === "success") return "pass";
		if ([
			"failure",
			"timed_out",
			"startup_failure",
			"cancelled"
		].includes(r.conclusion ?? "")) return "fail";
		return "none";
	} catch {
		return "none";
	}
}
async function fetchPrs(slug, me) {
	try {
		const prs = JSON.parse(await gh$1([
			"pr",
			"list",
			"-R",
			slug,
			"--state",
			"open",
			"-L",
			"50",
			"--json",
			"reviewRequests"
		]));
		const review = me ? prs.filter((p) => p.reviewRequests?.some((rr) => rr.login === me)).length : 0;
		return {
			open: prs.length,
			review
		};
	} catch {
		return {
			open: 0,
			review: 0
		};
	}
}
async function fetchIssues(slug) {
	try {
		return JSON.parse(await gh$1([
			"issue",
			"list",
			"-R",
			slug,
			"--assignee",
			"@me",
			"--state",
			"open",
			"-L",
			"50",
			"--json",
			"number"
		])).length;
	} catch {
		return 0;
	}
}
async function getInsights(repoPath) {
	const cached = cache$7.get(repoPath);
	if (cached && Date.now() - cached.at < CACHE_MS$7) return cached.value;
	const unavailable = {
		path: repoPath,
		ci: "none",
		openPRs: 0,
		reviewRequests: 0,
		assignedIssues: 0,
		available: false
	};
	let value = unavailable;
	try {
		let remote = null;
		try {
			remote = await (0, simple_git.simpleGit)(repoPath).remote(["get-url", "origin"]);
		} catch {}
		const or = ownerRepoFromRemote(remote);
		if (or) {
			const slug = `${or.owner}/${or.repo}`;
			const me = await getLogin();
			const [ci, prs, assignedIssues] = await Promise.all([
				fetchCi(slug),
				fetchPrs(slug, me),
				fetchIssues(slug)
			]);
			value = {
				path: repoPath,
				ci,
				openPRs: prs.open,
				reviewRequests: prs.review,
				assignedIssues,
				available: true
			};
		}
	} catch (err) {
		value = {
			...unavailable,
			error: redactError(err)
		};
	}
	cache$7.set(repoPath, {
		at: Date.now(),
		value
	});
	return value;
}
//#endregion
//#region src/main/claude.ts
var PRICE_RULES = [
	{
		match: /fable|mythos/,
		cls: "fable",
		price: {
			in: 10,
			out: 50
		}
	},
	{
		match: /opus-4-[5-9]/,
		cls: "opus",
		price: {
			in: 5,
			out: 25
		}
	},
	{
		match: /opus/,
		cls: "opus",
		price: {
			in: 15,
			out: 75
		}
	},
	{
		match: /sonnet/,
		cls: "sonnet",
		price: {
			in: 3,
			out: 15
		}
	},
	{
		match: /haiku-4/,
		cls: "haiku",
		price: {
			in: 1,
			out: 5
		}
	},
	{
		match: /haiku/,
		cls: "haiku",
		price: {
			in: .8,
			out: 4
		}
	}
];
var FALLBACK_PRICE = {
	in: 3,
	out: 15
};
var PROJECTS_DIR$1 = (0, path.join)((0, os.homedir)(), ".claude", "projects");
var PLANS_DIR = (0, path.join)((0, os.homedir)(), ".claude", "plans");
var ACTIVE_MS = 3e5;
var CACHE_MS$6 = 45e3;
var cache$6 = null;
var inflight$4 = null;
function modelInfo(model) {
	if (model) {
		const m = model.toLowerCase();
		for (const rule of PRICE_RULES) if (rule.match.test(m)) return {
			cls: rule.cls,
			price: rule.price
		};
	}
	return {
		cls: "other",
		price: FALLBACK_PRICE
	};
}
/** Cache-write tokens weighted by TTL premium, in input-price units. */
function cacheWriteWeighted(u) {
	const m5 = u.cache_creation?.ephemeral_5m_input_tokens ?? 0;
	const h1 = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
	if (m5 + h1 > 0) return m5 * 1.25 + h1 * 2;
	return (u.cache_creation_input_tokens ?? 0) * 1.25;
}
function costOf(price, u) {
	return (((u.input_tokens ?? 0) + cacheWriteWeighted(u) + (u.cache_read_input_tokens ?? 0) * .1) * price.in + (u.output_tokens ?? 0) * price.out) / 1e6;
}
function tokensOf(u) {
	return (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
}
/** Claude Code encodes a project dir as its cwd with `/` and `.` turned to `-`. */
function encodedNames(repoPath) {
	return [repoPath.replace(/\//g, "-"), repoPath.replace(/[/.]/g, "-")];
}
function emptyModels() {
	return {
		opus: 0,
		sonnet: 0,
		haiku: 0,
		fable: 0,
		other: 0
	};
}
/**
* Aggregate one project's transcript folder into a per-project activity record.
* `seen` spans the whole compute pass: Claude Code writes several lines for the
* same API response (streamed updates, and history copied into forked/resumed
* session files), all repeating the same usage object — count each once.
*/
async function readProject(repoPath, dir, seen) {
	let files;
	try {
		files = (await (0, fs_promises.readdir)(dir)).filter((f) => f.endsWith(".jsonl"));
	} catch {
		return null;
	}
	if (!files.length) return null;
	const startOfToday = /* @__PURE__ */ new Date();
	startOfToday.setHours(0, 0, 0, 0);
	const todayMs = startOfToday.getTime();
	const weekMs = Date.now() - 6048e5;
	const proj = {
		path: repoPath,
		costToday: 0,
		costWeek: 0,
		costTotal: 0,
		tokensToday: 0,
		sessions: files.length,
		lastActivity: null,
		active: false,
		models: emptyModels()
	};
	let lastMs = 0;
	for (const file of files) {
		const full = (0, path.join)(dir, file);
		let content;
		let mtimeMs = 0;
		try {
			const [c, st] = await Promise.all([(0, fs_promises.readFile)(full, "utf8"), (0, fs_promises.stat)(full)]);
			content = c;
			mtimeMs = st.mtimeMs;
		} catch {
			continue;
		}
		if (mtimeMs > lastMs) lastMs = mtimeMs;
		for (const line of content.split("\n")) {
			if (!line) continue;
			let obj;
			try {
				obj = JSON.parse(line);
			} catch {
				continue;
			}
			const usage = obj.message?.usage;
			if (!usage) continue;
			if (obj.message?.id && obj.requestId) {
				const key = `${obj.message.id}:${obj.requestId}`;
				if (seen.has(key)) continue;
				seen.add(key);
			}
			const { cls, price } = modelInfo(obj.message?.model);
			const cost = costOf(price, usage);
			proj.costTotal += cost;
			proj.models[cls] += cost;
			const ts = obj.timestamp ? new Date(obj.timestamp).getTime() : 0;
			if (ts) {
				if (ts > lastMs) lastMs = ts;
				if (ts >= weekMs) proj.costWeek += cost;
				if (ts >= todayMs) {
					proj.costToday += cost;
					proj.tokensToday += tokensOf(usage);
				}
			}
		}
	}
	if (lastMs) {
		proj.lastActivity = new Date(lastMs).toISOString();
		proj.active = Date.now() - lastMs < ACTIVE_MS;
	}
	return proj;
}
async function recentPlans() {
	try {
		const files = (await (0, fs_promises.readdir)(PLANS_DIR)).filter((f) => f.endsWith(".md"));
		return (await Promise.all(files.map(async (f) => ({
			f,
			t: (await (0, fs_promises.stat)((0, path.join)(PLANS_DIR, f))).mtimeMs
		})))).sort((a, b) => b.t - a.t).slice(0, 8).map((x) => x.f.replace(/\.md$/, ""));
	} catch {
		return [];
	}
}
async function compute$3(repoPaths) {
	const result = {
		projects: [],
		costToday: 0,
		costWeek: 0,
		costTotal: 0,
		plans: [],
		available: false
	};
	try {
		const existing = new Set(await (0, fs_promises.readdir)(PROJECTS_DIR$1));
		result.available = true;
		const seen = /* @__PURE__ */ new Set();
		for (const repoPath of repoPaths) {
			const match = encodedNames(repoPath).find((n) => existing.has(n));
			if (!match) continue;
			const proj = await readProject(repoPath, (0, path.join)(PROJECTS_DIR$1, match), seen);
			if (!proj) continue;
			result.projects.push(proj);
			result.costToday += proj.costToday;
			result.costWeek += proj.costWeek;
			result.costTotal += proj.costTotal;
		}
		result.projects.sort((a, b) => b.costTotal - a.costTotal);
		result.plans = await recentPlans();
	} catch (err) {
		result.error = redactError(err);
	}
	return result;
}
async function getClaudeActivity(repoPaths) {
	const key = [...repoPaths].sort().join("\n");
	const now = Date.now();
	if (cache$6 && cache$6.key === key && now - cache$6.at < CACHE_MS$6) return cache$6.value;
	if (inflight$4) return inflight$4;
	inflight$4 = compute$3(repoPaths).then((value) => {
		cache$6 = {
			at: Date.now(),
			key,
			value
		};
		return value;
	}).finally(() => {
		inflight$4 = null;
	});
	return inflight$4;
}
//#endregion
//#region src/main/devservers.ts
var execFileAsync$5 = (0, util.promisify)(child_process.execFile);
var DEV_COMMAND = /node|npm|pnpm|yarn|bun|deno|vite|next|webpack|esbuild|rollup|python|ruby|rails|puma|php|cargo|air|gunicorn|uvicorn/i;
var CACHE_MS$5 = 8e3;
var cache$5 = null;
function resolveLsof() {
	for (const c of ["/usr/sbin/lsof", "/usr/bin/lsof"]) try {
		(0, fs.accessSync)(c);
		return c;
	} catch {}
	return "lsof";
}
function portOf(name) {
	const m = name.match(/:(\d+)$/);
	if (!m) return null;
	const port = Number(m[1]);
	return port > 0 ? port : null;
}
async function cwdOf(lsof, pid) {
	try {
		const { stdout } = await execFileAsync$5(lsof, [
			"-a",
			"-p",
			String(pid),
			"-d",
			"cwd",
			"-Fn"
		]);
		const line = stdout.split("\n").find((l) => l.startsWith("n"));
		return line ? line.slice(1) : null;
	} catch {
		return null;
	}
}
async function scan() {
	if (cache$5 && Date.now() - cache$5.at < CACHE_MS$5) return cache$5.value;
	const lsof = resolveLsof();
	let stdout = "";
	try {
		({stdout} = await execFileAsync$5(lsof, [
			"-nP",
			"-iTCP",
			"-sTCP:LISTEN",
			"-F",
			"pcn"
		], { maxBuffer: 4194304 }));
	} catch {
		return [];
	}
	const listeners = [];
	let pid = 0;
	let command = "";
	for (const line of stdout.split("\n")) {
		if (!line) continue;
		const tag = line[0];
		const rest = line.slice(1);
		if (tag === "p") pid = Number(rest) || 0;
		else if (tag === "c") command = rest;
		else if (tag === "n") {
			const port = portOf(rest);
			if (port && DEV_COMMAND.test(command)) listeners.push({
				pid,
				command,
				port
			});
		}
	}
	const cwds = /* @__PURE__ */ new Map();
	await Promise.all([...new Set(listeners.map((l) => l.pid))].map(async (p) => {
		cwds.set(p, await cwdOf(lsof, p));
	}));
	const seen = /* @__PURE__ */ new Set();
	const servers = [];
	for (const l of listeners) {
		const cwd = cwds.get(l.pid);
		if (!cwd) continue;
		const key = `${l.pid}:${l.port}`;
		if (seen.has(key)) continue;
		seen.add(key);
		servers.push({
			pid: l.pid,
			command: l.command,
			port: l.port,
			cwd
		});
	}
	cache$5 = {
		at: Date.now(),
		value: servers
	};
	return servers;
}
/** List dev servers whose working directory belongs to one of the given repos. */
async function listDevServers(repoPaths) {
	const raw = await scan();
	const out = [];
	for (const s of raw) {
		const repoPath = repoPaths.find((r) => s.cwd === r || s.cwd.startsWith(r + "/"));
		if (repoPath) out.push({
			...s,
			repoPath
		});
	}
	return out.sort((a, b) => a.port - b.port);
}
/** Read the npm script names declared in a repo's package.json. */
async function getScripts(repoPath) {
	try {
		const pkg = JSON.parse(await (0, fs_promises.readFile)((0, path.join)(repoPath, "package.json"), "utf8"));
		return {
			path: repoPath,
			scripts: Object.keys(pkg.scripts ?? {})
		};
	} catch {
		return {
			path: repoPath,
			scripts: []
		};
	}
}
//#endregion
//#region src/main/hooks-setup.ts
/**
* Opt-in installer for the Claude Code hooks behind exact session states
* (plan §3, L3a). Principles, in order:
*
*  - Consent first: the renderer shows `preview` (the exact JSON to be
*    merged) before install is ever called.
*  - Never clobber: settings.json is parsed before writing; unparsable
*    content aborts the operation. Writes are atomic (tmp + rename in the
*    same directory, following a symlinked settings file to its target) and
*    a timestamped backup of the previous file is kept beside it.
*  - Surgical uninstall: our entries are identified by the hook command
*    living under this app's userData dir — removal filters exactly those
*    and leaves everything else (including other tools' hooks) untouched.
*
* The hook set deliberately avoids the per-tool-call hot path (no PreToolUse/
* PostToolUse), so enabling this adds no latency to Claude's agentic loop.
*/
var HOOK_EVENTS = [
	"SessionStart",
	"UserPromptSubmit",
	"PermissionRequest",
	"Notification",
	"Stop",
	"SessionEnd"
];
var NOTIFICATION_MATCHER = "permission_prompt|idle_prompt";
function buildHookEntries(scriptPath, detailed = false) {
	const entry = (matcher) => ({
		...matcher ? { matcher } : {},
		hooks: [{
			type: "command",
			command: scriptPath
		}]
	});
	return {
		SessionStart: [entry()],
		UserPromptSubmit: [entry()],
		PermissionRequest: [entry()],
		Notification: [entry(NOTIFICATION_MATCHER)],
		Stop: [entry()],
		SessionEnd: [entry()],
		...detailed ? {
			PreToolUse: [entry()],
			PostToolUse: [entry()]
		} : {}
	};
}
var hasCommandUnder = (g, dir) => (g.hooks ?? []).some((h) => typeof h.command === "string" && h.command.startsWith(dir));
/** Add our entries, replacing any previous copies (idempotent re-install;
*  switching variants strips the other variant's extra events first). */
function mergeHookSettings(settings, scriptPath, detailed = false) {
	const stripped = removeHookSettings(settings, (0, path.dirname)(scriptPath));
	const merged = { ...stripped.hooks ?? {} };
	for (const [event, groups] of Object.entries(buildHookEntries(scriptPath, detailed))) merged[event] = [...merged[event] ?? [], ...groups];
	return {
		...stripped,
		hooks: merged
	};
}
/** Remove exactly our entries; prune groups/keys that become empty. */
function removeHookSettings(settings, ourDir) {
	if (!settings.hooks) return settings;
	const hooks = {};
	for (const [event, groups] of Object.entries(settings.hooks)) {
		const kept = (groups ?? []).map((g) => ({
			...g,
			hooks: (g.hooks ?? []).filter((h) => !(typeof h.command === "string" && h.command.startsWith(ourDir)))
		})).filter((g) => (g.hooks ?? []).length > 0);
		if (kept.length > 0) hooks[event] = kept;
	}
	const out = {
		...settings,
		hooks
	};
	if (Object.keys(hooks).length === 0) delete out.hooks;
	return out;
}
function hookInstallState(settings, scriptPath) {
	const ourDir = (0, path.dirname)(scriptPath);
	const present = HOOK_EVENTS.filter((ev) => (settings.hooks?.[ev] ?? []).some((g) => hasCommandUnder(g, ourDir)));
	if (present.length === HOOK_EVENTS.length) return "installed";
	return present.length > 0 ? "partial" : "none";
}
/** True when the per-tool (PreToolUse) hook is also pointed at our recorder. */
function isDetailedInstall(settings, scriptPath) {
	const ourDir = (0, path.dirname)(scriptPath);
	return (settings.hooks?.PreToolUse ?? []).some((g) => hasCommandUnder(g, ourDir));
}
/** The recorder itself: dependency-free /bin/sh, stdin → one JSON line.
*  It never writes to stdout, so it cannot influence a permission decision. */
function hookScript(eventsDir) {
	return `#!/bin/sh
# Agentic Command Center — Claude Code session-event recorder.
# Appends one JSON line per hook event so the terminals panel can show exact
# session states. Reads stdin only and never writes to stdout (a permission
# decision can therefore never be influenced by this script). Managed by the
# app: enable/disable from the terminals panel.
EVENTS_DIR="${eventsDir}"
payload=$(cat 2>/dev/null) || exit 0
[ -n "$payload" ] || exit 0
sid=$(printf '%s' "$payload" | sed -n 's/.*"session_id"[[:space:]]*:[[:space:]]*"\\([a-zA-Z0-9-]*\\)".*/\\1/p' | head -n 1)
[ -n "$sid" ] || exit 0
mkdir -p "$EVENTS_DIR" 2>/dev/null
# The hook runs as a child of the claude process (sometimes via an
# intermediate shell): walk up to claude to capture its pid + controlling tty,
# which is what binds this session to a terminal tab.
pid=$PPID; tty=""; found=0; hops=0
while [ "$hops" -lt 6 ] && [ "$pid" -gt 1 ] 2>/dev/null; do
  cmd=$(ps -o command= -p "$pid" 2>/dev/null) || break
  case "$cmd" in
    *claude*) tty=$(ps -o tty= -p "$pid" 2>/dev/null | tr -d ' '); found=1; break ;;
  esac
  pid=$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d ' ')
  [ -n "$pid" ] || break
  hops=$((hops + 1))
done
[ "$found" = 1 ] || pid=0
[ "$tty" = "??" ] && tty=""
printf '{"ts":"%s","pid":%s,"tty":"%s","event":%s}\\n' \\
  "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "\${pid:-0}" "$tty" "$payload" >> "$EVENTS_DIR/$sid.jsonl" 2>/dev/null
exit 0
`;
}
var SETTINGS_PATH = (0, path.join)((0, os.homedir)(), ".claude", "settings.json");
function hookPaths() {
	const base = electron.app.getPath("userData");
	return {
		scriptDir: (0, path.join)(base, "hooks"),
		scriptPath: (0, path.join)(base, "hooks", "record-session-event.sh"),
		eventsDir: (0, path.join)(base, "agent-events")
	};
}
async function readSettings() {
	let target = SETTINGS_PATH;
	try {
		target = await (0, fs_promises.realpath)(SETTINGS_PATH);
	} catch {}
	let raw;
	try {
		raw = await (0, fs_promises.readFile)(target, "utf8");
	} catch (err) {
		if (err.code === "ENOENT") return {
			data: {},
			path: target,
			existed: false
		};
		throw err;
	}
	const data = JSON.parse(raw);
	if (typeof data !== "object" || data === null || Array.isArray(data)) throw new Error("~/.claude/settings.json is not a JSON object");
	return {
		data,
		path: target,
		existed: true
	};
}
async function writeSettings(path$11, data, existed) {
	await (0, fs_promises.mkdir)((0, path.dirname)(path$11), { recursive: true });
	if (existed) {
		const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
		await (0, fs_promises.copyFile)(path$11, `${path$11}.acc-backup-${stamp}`);
	}
	const tmp = `${path$11}.acc-tmp-${process.pid}`;
	await (0, fs_promises.writeFile)(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
	await (0, fs_promises.rename)(tmp, path$11);
}
async function status(error) {
	const { scriptPath } = hookPaths();
	let state = "none";
	let detailed = false;
	try {
		const { data } = await readSettings();
		state = hookInstallState(data, scriptPath);
		detailed = isDetailedInstall(data, scriptPath);
	} catch {
		state = "none";
	}
	return {
		installed: state === "installed",
		partial: state === "partial",
		detailed,
		scriptPath,
		settingsPath: SETTINGS_PATH,
		preview: JSON.stringify({ hooks: buildHookEntries(scriptPath) }, null, 2),
		previewDetailed: JSON.stringify({ hooks: buildHookEntries(scriptPath, true) }, null, 2),
		error
	};
}
async function getHooksStatus() {
	return status();
}
async function installHooks(detailed = false) {
	try {
		const { scriptDir, scriptPath, eventsDir } = hookPaths();
		await (0, fs_promises.mkdir)(scriptDir, { recursive: true });
		await (0, fs_promises.mkdir)(eventsDir, {
			recursive: true,
			mode: 448
		});
		await (0, fs_promises.writeFile)(scriptPath, hookScript(eventsDir), "utf8");
		await (0, fs_promises.chmod)(scriptPath, 493);
		const { data, path, existed } = await readSettings();
		await writeSettings(path, mergeHookSettings(data, scriptPath, detailed), existed);
		return status();
	} catch (err) {
		return status(redactError(err));
	}
}
async function uninstallHooks() {
	try {
		const { scriptDir, scriptPath } = hookPaths();
		const { data, path, existed } = await readSettings();
		if (existed) await writeSettings(path, removeHookSettings(data, scriptDir), existed);
		await (0, fs_promises.rm)(scriptPath, { force: true });
		return status();
	} catch (err) {
		return status(redactError(err));
	}
}
//#endregion
//#region src/main/actions.ts
var execFileAsync$4 = (0, util.promisify)(child_process.execFile);
var EDITORS = [
	"Cursor",
	"Visual Studio Code",
	"Zed",
	"Sublime Text"
];
async function openWith(appName, target) {
	try {
		await execFileAsync$4("/usr/bin/open", [
			"-a",
			appName,
			target
		]);
		return true;
	} catch {
		return false;
	}
}
async function openInEditor(repoPath) {
	for (const app of EDITORS) if (await openWith(app, repoPath)) return { success: true };
	return {
		success: false,
		error: "No supported editor found (Cursor, VS Code, Zed, Sublime)."
	};
}
async function openInTerminal(repoPath) {
	if (await openWith("Terminal", repoPath)) return { success: true };
	return {
		success: false,
		error: "Could not open Terminal."
	};
}
async function revealInFinder(repoPath) {
	const err = await electron.shell.openPath(repoPath);
	return err ? {
		success: false,
		error: err
	} : { success: true };
}
/** Hosts the renderer may hand to the browser. Scheduled-task rows link into
*  Claude's own web app, and nothing else should be openable from a payload the
*  API supplied, so the allowlist is checked here rather than in the renderer. */
var WEB_HOSTS = ["claude.ai", "claude.com"];
/** Open a Claude web URL in the default browser (scheduled tasks and their runs). */
async function openClaudeUrl(url) {
	let parsed;
	try {
		parsed = new URL(url);
	} catch {
		return {
			success: false,
			error: "Not a valid URL."
		};
	}
	const host = parsed.hostname.replace(/^www\./, "");
	const allowed = WEB_HOSTS.some((h) => host === h || host.endsWith("." + h));
	if (parsed.protocol !== "https:" || !allowed) return {
		success: false,
		error: "Only Claude web links can be opened from here."
	};
	try {
		await electron.shell.openExternal(parsed.toString());
		return { success: true };
	} catch (err) {
		return {
			success: false,
			error: redactError(err)
		};
	}
}
async function openRemote(repoPath) {
	try {
		const url = webUrlFromRemote(await (0, simple_git.simpleGit)(repoPath).remote(["get-url", "origin"]));
		if (!url) return {
			success: false,
			error: "No browsable remote URL for origin."
		};
		await electron.shell.openExternal(url);
		return { success: true };
	} catch (err) {
		return {
			success: false,
			error: redactError(err)
		};
	}
}
/**
* Open a new Terminal window at the repo running `claude`. When the global
* exact-states hooks aren't installed, the launch carries a per-invocation
* `--settings` file wiring the same recorder script — full session tracking
* for agents we start, with zero changes to ~/.claude/settings.json.
*/
async function launchAgent(repoPath) {
	let claudeCmd = "claude";
	try {
		if (!(await getHooksStatus()).installed) {
			const { scriptDir, scriptPath, eventsDir } = hookPaths();
			await (0, fs_promises.mkdir)(scriptDir, { recursive: true });
			await (0, fs_promises.mkdir)(eventsDir, {
				recursive: true,
				mode: 448
			});
			await (0, fs_promises.writeFile)(scriptPath, hookScript(eventsDir), "utf8");
			await (0, fs_promises.chmod)(scriptPath, 493);
			const settingsFile = (0, path.join)(scriptDir, "launch-settings.json");
			await (0, fs_promises.writeFile)(settingsFile, JSON.stringify({ hooks: buildHookEntries(scriptPath) }, null, 2) + "\n", "utf8");
			claudeCmd = `claude --settings ${JSON.stringify(settingsFile)}`;
		}
	} catch {}
	const cmd = `cd ${JSON.stringify(repoPath)} && ${claudeCmd}`;
	const script = `tell application "Terminal"
    activate
    do script ${JSON.stringify(cmd)}
  end tell`;
	try {
		await execFileAsync$4("/usr/bin/osascript", ["-e", script]);
		return { success: true };
	} catch (err) {
		return {
			success: false,
			error: redactError(err)
		};
	}
}
/**
* Run an npm script in a new Terminal window so its output is visible and the
* process is owned by the user's shell (not this app). Uses AppleScript.
*/
async function runScript(repoPath, name) {
	if (!/^[\w.:-]+$/.test(name)) return {
		success: false,
		error: "Invalid script name."
	};
	const cmd = `cd ${JSON.stringify(repoPath)} && npm run ${name}`;
	const script = `tell application "Terminal"
    activate
    do script ${JSON.stringify(cmd)}
  end tell`;
	try {
		await execFileAsync$4("/usr/bin/osascript", ["-e", script]);
		return { success: true };
	} catch (err) {
		return {
			success: false,
			error: redactError(err)
		};
	}
}
//#endregion
//#region src/main/inbox.ts
var execFileAsync$3 = (0, util.promisify)(child_process.execFile);
var CACHE_MS$4 = 12e4;
var cache$4 = null;
var inflight$3 = null;
async function gh(args) {
	const { stdout } = await execFileAsync$3(resolveGh(), args, {
		env: ghEnv(),
		maxBuffer: 8388608
	});
	return stdout;
}
/** Turn a notifications API subject URL into a browsable html URL. */
function htmlUrl(apiUrl) {
	if (!apiUrl) return null;
	const m = apiUrl.match(/repos\/([^/]+)\/([^/]+)\/(pulls|issues)\/(\d+)/);
	if (!m) return null;
	const kind = m[3] === "pulls" ? "pull" : "issues";
	return `https://github.com/${m[1]}/${m[2]}/${kind}/${m[4]}`;
}
async function fetchNotifications() {
	try {
		return JSON.parse(await gh([
			"api",
			"notifications",
			"--cache",
			"0"
		])).slice(0, 30).map((n) => ({
			id: n.id,
			repo: n.repository?.full_name ?? "",
			title: n.subject?.title ?? "(no title)",
			type: n.subject?.type ?? "",
			reason: n.reason ?? "",
			unread: !!n.unread,
			updatedAt: n.updated_at ?? "",
			url: htmlUrl(n.subject?.url ?? null)
		}));
	} catch {
		return [];
	}
}
function rollupToChecks(rollup) {
	if (!rollup || rollup.length === 0) return "none";
	let pending = false;
	for (const c of rollup) {
		const state = (c.state ?? c.conclusion ?? "").toUpperCase();
		const status = (c.status ?? "").toUpperCase();
		if (status && status !== "COMPLETED") pending = true;
		else if ([
			"FAILURE",
			"ERROR",
			"TIMED_OUT",
			"CANCELLED",
			"ACTION_REQUIRED"
		].includes(state)) return "fail";
		else if (state === "PENDING" || state === "EXPECTED" || state === "") pending = true;
	}
	return pending ? "pending" : "pass";
}
async function fetchMyPrs() {
	try {
		return JSON.parse(await gh([
			"search",
			"prs",
			"--author",
			"@me",
			"--state",
			"open",
			"-L",
			"30",
			"--json",
			"number,title,url,isDraft,reviewDecision,updatedAt,repository,statusCheckRollup"
		])).map((p) => ({
			repo: p.repository?.nameWithOwner ?? "",
			number: p.number,
			title: p.title,
			url: p.url,
			draft: !!p.isDraft,
			reviewDecision: p.reviewDecision ?? "",
			checks: rollupToChecks(p.statusCheckRollup),
			updatedAt: p.updatedAt
		}));
	} catch {
		return [];
	}
}
async function compute$2() {
	try {
		await gh([
			"api",
			"user",
			"-q",
			".login"
		]);
	} catch (err) {
		return {
			notifications: [],
			prs: [],
			available: false,
			error: redactError(err)
		};
	}
	const [notifications, prs] = await Promise.all([fetchNotifications(), fetchMyPrs()]);
	return {
		notifications,
		prs,
		available: true
	};
}
async function getInbox() {
	if (cache$4 && Date.now() - cache$4.at < CACHE_MS$4) return cache$4.value;
	if (inflight$3) return inflight$3;
	inflight$3 = compute$2().then((value) => {
		cache$4 = {
			at: Date.now(),
			value
		};
		return value;
	}).finally(() => {
		inflight$3 = null;
	});
	return inflight$3;
}
//#endregion
//#region src/main/discover.ts
var IGNORE = /* @__PURE__ */ new Set([
	"node_modules",
	".Trash",
	"Library",
	".git",
	"dist",
	"out",
	"build"
]);
/**
* Walk a root directory looking for git repositories (folders containing a
* `.git` entry). Depth-limited and breadth-capped so a deep tree can't hang the
* scan; a repo's own subdirectories are not descended into.
*/
async function discoverRepos(root, maxDepth = 3) {
	const found = [];
	let visited = 0;
	async function walk(dir, depth) {
		if (depth > maxDepth || visited > 4e3) return;
		visited += 1;
		let entries;
		try {
			entries = await (0, fs_promises.readdir)(dir, { withFileTypes: true });
		} catch {
			return;
		}
		if (entries.some((e) => e.name === ".git")) {
			found.push(dir);
			return;
		}
		for (const e of entries) {
			if (!e.isDirectory() || e.name.startsWith(".") || IGNORE.has(e.name)) continue;
			try {
				if (!(await (0, fs_promises.stat)((0, path.join)(dir, e.name))).isDirectory()) continue;
			} catch {
				continue;
			}
			await walk((0, path.join)(dir, e.name), depth + 1);
		}
	}
	await walk(root, 0);
	return found.sort();
}
//#endregion
//#region src/main/standup.ts
var SEP$3 = String.fromCharCode(31);
function relativeTime$1(date) {
	const then = new Date(date).getTime();
	if (Number.isNaN(then)) return "";
	const s = Math.max(0, Math.floor((Date.now() - then) / 1e3));
	const h = Math.floor(s / 3600);
	if (h < 1) return `${Math.floor(s / 60)}m ago`;
	if (h < 24) return `${h}h ago`;
	return `${Math.floor(h / 24)}d ago`;
}
async function repoCommits(repoPath, sinceIso) {
	try {
		const git = (0, simple_git.simpleGit)(repoPath);
		if (!await git.checkIsRepo()) return null;
		let author = "";
		try {
			author = (await git.raw(["config", "user.email"])).trim();
		} catch {}
		const args = [
			"log",
			`--since=${sinceIso}`,
			"--pretty=format:%h%x1f%s%x1f%aI",
			"--no-merges"
		];
		if (author) args.push(`--author=${author}`);
		const commits = (await git.raw(args)).split("\n").map((l) => l.trim()).filter(Boolean).map((line) => {
			const [hash, message, date] = line.split(SEP$3);
			return {
				hash,
				message,
				relative: relativeTime$1(date)
			};
		});
		if (commits.length === 0) return null;
		return {
			path: repoPath,
			name: (0, path.basename)(repoPath),
			commits
		};
	} catch {
		return null;
	}
}
/** Gather the user's commits across all repos since `sinceIso` for a standup digest. */
async function getStandup(repoPaths, sinceIso) {
	const repos = (await Promise.all(repoPaths.map((p) => repoCommits(p, sinceIso)))).filter((r) => r !== null);
	return {
		since: sinceIso,
		repos,
		totalCommits: repos.reduce((n, r) => n + r.commits.length, 0),
		claudeCost: 0
	};
}
//#endregion
//#region src/main/system.ts
/** Coarse system load + memory snapshot (no external deps). */
function getSystemStats() {
	const cores = (0, os.cpus)().length || 1;
	const cpu = Math.min(100, Math.round((0, os.loadavg)()[0] / cores * 100));
	const memTotal = (0, os.totalmem)();
	const memUsed = memTotal - (0, os.freemem)();
	return {
		cpu,
		memUsed,
		memTotal,
		memPercent: Math.round(memUsed / memTotal * 100)
	};
}
//#endregion
//#region src/main/calendar.ts
var execFileAsync$2 = (0, util.promisify)(child_process.execFile);
var CACHE_MS$3 = 3e5;
var cache$3 = null;
var inflight$2 = null;
var SCRIPT = `set output to ""
set today to current date
set startOfDay to today - (time of today)
set endOfDay to startOfDay + (1 * days)
tell application "Calendar"
  repeat with cal in calendars
    repeat with ev in (every event of cal whose start date ≥ startOfDay and start date < endOfDay)
      set sd to start date of ev
      set output to output & (summary of ev) & "|||" & (sd as «class isot» as string) & "|||" & (allday event of ev) & linefeed
    end repeat
  end repeat
end tell
return output`;
async function compute$1() {
	if (process.env.ACC_DEMO) return {
		events: [],
		available: false
	};
	try {
		const { stdout } = await execFileAsync$2("/usr/bin/osascript", ["-e", SCRIPT], {
			timeout: 8e3,
			maxBuffer: 1048576
		});
		return {
			events: stdout.split("\n").map((l) => l.trim()).filter(Boolean).map((line) => {
				const [title, start, allDay] = line.split("|||");
				return {
					title: title || "(untitled)",
					start: start ?? "",
					allDay: /true/i.test(allDay ?? "")
				};
			}).sort((a, b) => a.start.localeCompare(b.start)),
			available: true
		};
	} catch (err) {
		return {
			events: [],
			available: false,
			error: redactError(err)
		};
	}
}
async function getCalendar() {
	if (cache$3 && Date.now() - cache$3.at < CACHE_MS$3) return cache$3.value;
	if (inflight$2) return inflight$2;
	inflight$2 = compute$1().then((value) => {
		cache$3 = {
			at: Date.now(),
			value
		};
		return value;
	}).finally(() => {
		inflight$2 = null;
	});
	return inflight$2;
}
//#endregion
//#region node_modules/dot-prop/index.js
var disallowedKeys = /* @__PURE__ */ new Set([
	"__proto__",
	"prototype",
	"constructor"
]);
var maxDisallowedKeyLength = Math.max(...[...disallowedKeys].map((key) => key.length));
var MAX_ARRAY_INDEX = 1e6;
var isDigit = (character) => character >= "0" && character <= "9";
function shouldCoerceToNumber(segment) {
	if (segment === "0") return true;
	if (/^[1-9]\d*$/.test(segment)) {
		const parsedNumber = Number.parseInt(segment, 10);
		return parsedNumber <= Number.MAX_SAFE_INTEGER && parsedNumber <= MAX_ARRAY_INDEX;
	}
	return false;
}
function processSegment(segment, parts) {
	if (disallowedKeys.has(segment)) return false;
	if (segment && shouldCoerceToNumber(segment)) parts.push(Number.parseInt(segment, 10));
	else parts.push(segment);
	return true;
}
function parsePath(path) {
	if (typeof path !== "string") throw new TypeError(`Expected a string, got ${typeof path}`);
	const parts = [];
	let currentSegment = "";
	let indexSegment = "";
	let hadProperty = false;
	let currentPart = "start";
	let isEscaping = false;
	let position = 0;
	for (const character of path) {
		position++;
		if (isEscaping) {
			currentSegment += character;
			isEscaping = false;
			continue;
		}
		if (character === "\\") {
			if (currentPart === "index") throw new Error(`Invalid character '${character}' in an index at position ${position}`);
			if (currentPart === "indexEnd") throw new Error(`Invalid character '${character}' after an index at position ${position}`);
			isEscaping = true;
			currentPart = currentPart === "start" ? "property" : currentPart;
			continue;
		}
		switch (character) {
			case ".":
				if (currentPart === "index") throw new Error(`Invalid character '${character}' in an index at position ${position}`);
				if (currentPart === "indexEnd") {
					currentPart = "property";
					break;
				}
				if (!processSegment(currentSegment, parts)) return [];
				currentSegment = "";
				currentPart = "property";
				break;
			case "[":
				if (currentPart === "index") throw new Error(`Invalid character '${character}' in an index at position ${position}`);
				if (currentPart === "indexEnd") {
					currentPart = "index";
					break;
				}
				if (currentPart === "property" && currentSegment.length <= maxDisallowedKeyLength && disallowedKeys.has(currentSegment)) return [];
				hadProperty = currentPart === "property";
				currentPart = "index";
				break;
			case "]": {
				if (currentPart === "indexEnd") throw new Error(`Invalid character '${character}' after an index at position ${position}`);
				if (currentPart !== "index") {
					if (currentPart === "start") currentPart = "property";
					currentSegment += character;
					break;
				}
				if (indexSegment === "") {
					currentSegment += "[]";
					currentPart = "property";
					break;
				}
				if ((currentSegment !== "" || hadProperty) && !processSegment(currentSegment, parts)) return [];
				currentSegment = "";
				hadProperty = false;
				const parsedNumber = Number.parseInt(indexSegment, 10);
				const isValidInteger = parsedNumber <= MAX_ARRAY_INDEX && indexSegment === String(parsedNumber);
				parts.push(isValidInteger ? parsedNumber : indexSegment);
				indexSegment = "";
				currentPart = "indexEnd";
				break;
			}
			default:
				if (currentPart === "index") {
					if (!isDigit(character)) throw new Error(`Invalid character '${character}' in an index at position ${position}`);
					indexSegment += character;
					break;
				}
				if (currentPart === "indexEnd") throw new Error(`Invalid character '${character}' after an index at position ${position}`);
				if (currentPart === "start") currentPart = "property";
				currentSegment += character;
		}
	}
	if (isEscaping) currentSegment += "\\";
	switch (currentPart) {
		case "property":
			if (!processSegment(currentSegment, parts)) return [];
			break;
		case "index": throw new Error("Index was not closed");
		case "start": parts.push("");
	}
	return parts;
}
Object.freeze([
	"",
	"   ",
	".",
	"..",
	" .",
	". ",
	" ..",
	".. ",
	"../",
	"../foo",
	"foo/../bar",
	"foo/bar",
	"foo\\bar",
	"foo\0bar"
]);
function isSafeFilename(filename) {
	if (typeof filename !== "string") return false;
	const trimmed = filename.trim();
	return trimmed !== "" && trimmed !== "." && trimmed !== ".." && !filename.includes("/") && !filename.includes("\\") && !filename.includes("\0");
}
function assertSafeFilename(filename) {
	if (typeof filename !== "string") throw new TypeError("Expected a string");
	if (!isSafeFilename(filename)) throw new Error(`Unsafe filename: ${JSON.stringify(filename)}`);
}
//#endregion
//#region node_modules/conf/node_modules/env-paths/index.js
var homedir$2 = node_os.default.homedir();
var tmpdir = node_os.default.tmpdir();
var { env } = node_process.default;
var macos = (name) => {
	const library = node_path.default.join(homedir$2, "Library");
	return {
		data: node_path.default.join(library, "Application Support", name),
		config: node_path.default.join(library, "Preferences", name),
		cache: node_path.default.join(library, "Caches", name),
		log: node_path.default.join(library, "Logs", name),
		temp: node_path.default.join(tmpdir, name)
	};
};
var windows = (name) => {
	const appData = env.APPDATA || node_path.default.join(homedir$2, "AppData", "Roaming");
	const localAppData = env.LOCALAPPDATA || node_path.default.join(homedir$2, "AppData", "Local");
	return {
		data: node_path.default.join(localAppData, name, "Data"),
		config: node_path.default.join(appData, name, "Config"),
		cache: node_path.default.join(localAppData, name, "Cache"),
		log: node_path.default.join(localAppData, name, "Log"),
		temp: node_path.default.join(tmpdir, name)
	};
};
var linux = (name) => {
	const username = node_path.default.basename(homedir$2);
	return {
		data: node_path.default.join(env.XDG_DATA_HOME || node_path.default.join(homedir$2, ".local", "share"), name),
		config: node_path.default.join(env.XDG_CONFIG_HOME || node_path.default.join(homedir$2, ".config"), name),
		cache: node_path.default.join(env.XDG_CACHE_HOME || node_path.default.join(homedir$2, ".cache"), name),
		log: node_path.default.join(env.XDG_STATE_HOME || node_path.default.join(homedir$2, ".local", "state"), name),
		temp: node_path.default.join(tmpdir, username, name)
	};
};
function envPaths(name, { suffix = "nodejs" } = {}) {
	assertSafeFilename(name);
	if (suffix) name += `-${suffix}`;
	assertSafeFilename(name);
	if (node_process.default.platform === "darwin") return macos(name);
	if (node_process.default.platform === "win32") return windows(name);
	return linux(name);
}
//#endregion
//#region node_modules/stubborn-utils/dist/attemptify_async.js
var attemptifyAsync = (fn, options) => {
	const { onError } = options;
	return function attemptified(...args) {
		return fn.apply(void 0, args).catch(onError);
	};
};
//#endregion
//#region node_modules/stubborn-utils/dist/attemptify_sync.js
var attemptifySync = (fn, options) => {
	const { onError } = options;
	return function attemptified(...args) {
		try {
			return fn.apply(void 0, args);
		} catch (error) {
			return onError(error);
		}
	};
};
//#endregion
//#region node_modules/stubborn-utils/dist/retryify_async.js
var retryifyAsync = (fn, options) => {
	const { isRetriable } = options;
	return function retryified(options) {
		const { timeout } = options;
		const interval = options.interval ?? 250;
		const timestamp = Date.now() + timeout;
		return function attempt(...args) {
			return fn.apply(void 0, args).catch((error) => {
				if (!isRetriable(error)) throw error;
				if (Date.now() >= timestamp) throw error;
				const delay = Math.round(interval * Math.random());
				if (delay > 0) return new Promise((resolve) => setTimeout(resolve, delay)).then(() => attempt.apply(void 0, args));
				else return attempt.apply(void 0, args);
			});
		};
	};
};
//#endregion
//#region node_modules/stubborn-utils/dist/retryify_sync.js
var retryifySync = (fn, options) => {
	const { isRetriable } = options;
	return function retryified(options) {
		const { timeout } = options;
		const timestamp = Date.now() + timeout;
		return function attempt(...args) {
			while (true) try {
				return fn.apply(void 0, args);
			} catch (error) {
				if (!isRetriable(error)) throw error;
				if (Date.now() >= timestamp) throw error;
				continue;
			}
		};
	};
};
//#endregion
//#region node_modules/stubborn-fs/dist/handlers.js
var Handlers = {
	isChangeErrorOk: (error) => {
		if (!Handlers.isNodeError(error)) return false;
		const { code } = error;
		if (code === "ENOSYS") return true;
		if (!IS_USER_ROOT$1 && (code === "EINVAL" || code === "EPERM")) return true;
		return false;
	},
	isNodeError: (error) => {
		return error instanceof Error;
	},
	isRetriableError: (error) => {
		if (!Handlers.isNodeError(error)) return false;
		const { code } = error;
		if (code === "EMFILE" || code === "ENFILE" || code === "EAGAIN" || code === "EBUSY" || code === "EACCESS" || code === "EACCES" || code === "EACCS" || code === "EPERM") return true;
		return false;
	},
	onChangeError: (error) => {
		if (!Handlers.isNodeError(error)) throw error;
		if (Handlers.isChangeErrorOk(error)) return;
		throw error;
	}
};
//#endregion
//#region node_modules/stubborn-fs/dist/constants.js
var ATTEMPTIFY_CHANGE_ERROR_OPTIONS = { onError: Handlers.onChangeError };
var ATTEMPTIFY_NOOP_OPTIONS = { onError: () => void 0 };
var IS_USER_ROOT$1 = node_process.default.getuid ? !node_process.default.getuid() : false;
var RETRYIFY_OPTIONS = { isRetriable: Handlers.isRetriableError };
//#endregion
//#region node_modules/stubborn-fs/dist/index.js
var FS = {
	attempt: {
		chmod: attemptifyAsync((0, node_util.promisify)(node_fs.default.chmod), ATTEMPTIFY_CHANGE_ERROR_OPTIONS),
		chown: attemptifyAsync((0, node_util.promisify)(node_fs.default.chown), ATTEMPTIFY_CHANGE_ERROR_OPTIONS),
		close: attemptifyAsync((0, node_util.promisify)(node_fs.default.close), ATTEMPTIFY_NOOP_OPTIONS),
		fsync: attemptifyAsync((0, node_util.promisify)(node_fs.default.fsync), ATTEMPTIFY_NOOP_OPTIONS),
		mkdir: attemptifyAsync((0, node_util.promisify)(node_fs.default.mkdir), ATTEMPTIFY_NOOP_OPTIONS),
		realpath: attemptifyAsync((0, node_util.promisify)(node_fs.default.realpath), ATTEMPTIFY_NOOP_OPTIONS),
		stat: attemptifyAsync((0, node_util.promisify)(node_fs.default.stat), ATTEMPTIFY_NOOP_OPTIONS),
		unlink: attemptifyAsync((0, node_util.promisify)(node_fs.default.unlink), ATTEMPTIFY_NOOP_OPTIONS),
		chmodSync: attemptifySync(node_fs.default.chmodSync, ATTEMPTIFY_CHANGE_ERROR_OPTIONS),
		chownSync: attemptifySync(node_fs.default.chownSync, ATTEMPTIFY_CHANGE_ERROR_OPTIONS),
		closeSync: attemptifySync(node_fs.default.closeSync, ATTEMPTIFY_NOOP_OPTIONS),
		existsSync: attemptifySync(node_fs.default.existsSync, ATTEMPTIFY_NOOP_OPTIONS),
		fsyncSync: attemptifySync(node_fs.default.fsync, ATTEMPTIFY_NOOP_OPTIONS),
		mkdirSync: attemptifySync(node_fs.default.mkdirSync, ATTEMPTIFY_NOOP_OPTIONS),
		realpathSync: attemptifySync(node_fs.default.realpathSync, ATTEMPTIFY_NOOP_OPTIONS),
		statSync: attemptifySync(node_fs.default.statSync, ATTEMPTIFY_NOOP_OPTIONS),
		unlinkSync: attemptifySync(node_fs.default.unlinkSync, ATTEMPTIFY_NOOP_OPTIONS)
	},
	retry: {
		close: retryifyAsync((0, node_util.promisify)(node_fs.default.close), RETRYIFY_OPTIONS),
		fsync: retryifyAsync((0, node_util.promisify)(node_fs.default.fsync), RETRYIFY_OPTIONS),
		open: retryifyAsync((0, node_util.promisify)(node_fs.default.open), RETRYIFY_OPTIONS),
		readFile: retryifyAsync((0, node_util.promisify)(node_fs.default.readFile), RETRYIFY_OPTIONS),
		rename: retryifyAsync((0, node_util.promisify)(node_fs.default.rename), RETRYIFY_OPTIONS),
		stat: retryifyAsync((0, node_util.promisify)(node_fs.default.stat), RETRYIFY_OPTIONS),
		write: retryifyAsync((0, node_util.promisify)(node_fs.default.write), RETRYIFY_OPTIONS),
		writeFile: retryifyAsync((0, node_util.promisify)(node_fs.default.writeFile), RETRYIFY_OPTIONS),
		closeSync: retryifySync(node_fs.default.closeSync, RETRYIFY_OPTIONS),
		fsyncSync: retryifySync(node_fs.default.fsyncSync, RETRYIFY_OPTIONS),
		openSync: retryifySync(node_fs.default.openSync, RETRYIFY_OPTIONS),
		readFileSync: retryifySync(node_fs.default.readFileSync, RETRYIFY_OPTIONS),
		renameSync: retryifySync(node_fs.default.renameSync, RETRYIFY_OPTIONS),
		statSync: retryifySync(node_fs.default.statSync, RETRYIFY_OPTIONS),
		writeSync: retryifySync(node_fs.default.writeSync, RETRYIFY_OPTIONS),
		writeFileSync: retryifySync(node_fs.default.writeFileSync, RETRYIFY_OPTIONS)
	}
};
var DEFAULT_WRITE_OPTIONS = {};
var DEFAULT_USER_UID = node_process.default.geteuid ? node_process.default.geteuid() : -1;
var DEFAULT_USER_GID = node_process.default.getegid ? node_process.default.getegid() : -1;
var IS_POSIX = !!node_process.default.getuid;
node_process.default.getuid && node_process.default.getuid();
//#endregion
//#region node_modules/atomically/dist/utils/lang.js
var isException = (value) => {
	return value instanceof Error && "code" in value;
};
var isString = (value) => {
	return typeof value === "string";
};
var isUndefined = (value) => {
	return value === void 0;
};
//#endregion
//#region node_modules/when-exit/dist/node/constants.js
var IS_LINUX = node_process.default.platform === "linux";
var IS_WINDOWS = node_process.default.platform === "win32";
//#endregion
//#region node_modules/when-exit/dist/node/signals.js
var Signals = [
	"SIGHUP",
	"SIGINT",
	"SIGTERM"
];
if (!IS_WINDOWS) Signals.push("SIGALRM", "SIGABRT", "SIGVTALRM", "SIGXCPU", "SIGXFSZ", "SIGUSR2", "SIGTRAP", "SIGSYS", "SIGQUIT", "SIGIOT");
if (IS_LINUX) Signals.push("SIGIO", "SIGPOLL", "SIGPWR", "SIGSTKFLT");
//#endregion
//#region node_modules/when-exit/dist/node/interceptor.js
var Interceptor = class {
	constructor() {
		this.callbacks = /* @__PURE__ */ new Set();
		this.exited = false;
		this.exit = (signal) => {
			if (this.exited) return;
			this.exited = true;
			for (const callback of this.callbacks) callback();
			if (signal) {
				if (IS_WINDOWS && signal !== "SIGINT" && signal !== "SIGTERM" && signal !== "SIGKILL") node_process.default.kill(node_process.default.pid, "SIGTERM");
				else node_process.default.kill(node_process.default.pid, signal);
			}
		};
		this.hook = () => {
			node_process.default.once("exit", () => this.exit());
			for (const signal of Signals) try {
				node_process.default.once(signal, () => this.exit(signal));
			} catch {}
		};
		this.register = (callback) => {
			this.callbacks.add(callback);
			return () => {
				this.callbacks.delete(callback);
			};
		};
		this.hook();
	}
};
//#endregion
//#region node_modules/when-exit/dist/node/index.js
var whenExit = new Interceptor().register;
//#endregion
//#region node_modules/atomically/dist/utils/temp.js
var Temp = {
	store: {},
	create: (filePath) => {
		const randomness = `000000${Math.floor(Math.random() * 16777215).toString(16)}`.slice(-6);
		return `${filePath}${`.tmp-${Date.now().toString().slice(-10)}${randomness}`}`;
	},
	get: (filePath, creator, purge = true) => {
		const tempPath = Temp.truncate(creator(filePath));
		if (tempPath in Temp.store) return Temp.get(filePath, creator, purge);
		Temp.store[tempPath] = purge;
		const disposer = () => delete Temp.store[tempPath];
		return [tempPath, disposer];
	},
	purge: (filePath) => {
		if (!Temp.store[filePath]) return;
		delete Temp.store[filePath];
		FS.attempt.unlink(filePath);
	},
	purgeSync: (filePath) => {
		if (!Temp.store[filePath]) return;
		delete Temp.store[filePath];
		FS.attempt.unlinkSync(filePath);
	},
	purgeSyncAll: () => {
		for (const filePath in Temp.store) Temp.purgeSync(filePath);
	},
	truncate: (filePath) => {
		const basename = node_path.default.basename(filePath);
		if (basename.length <= 128) return filePath;
		const truncable = /^(\.?)(.*?)((?:\.[^.]+)?(?:\.tmp-\d{10}[a-f0-9]{6})?)$/.exec(basename);
		if (!truncable) return filePath;
		const truncationLength = basename.length - 128;
		return `${filePath.slice(0, -basename.length)}${truncable[1]}${truncable[2].slice(0, -truncationLength)}${truncable[3]}`;
	}
};
whenExit(Temp.purgeSyncAll);
//#endregion
//#region node_modules/atomically/dist/index.js
function writeFileSync(filePath, data, options = DEFAULT_WRITE_OPTIONS) {
	if (isString(options)) return writeFileSync(filePath, data, { encoding: options });
	const retryOptions = { timeout: options.timeout ?? 1e3 };
	let tempDisposer = null;
	let tempPath = null;
	let fd = null;
	try {
		const filePathReal = FS.attempt.realpathSync(filePath);
		const filePathExists = !!filePathReal;
		filePath = filePathReal || filePath;
		[tempPath, tempDisposer] = Temp.get(filePath, options.tmpCreate || Temp.create, !(options.tmpPurge === false));
		const useStatChown = IS_POSIX && isUndefined(options.chown);
		const useStatMode = isUndefined(options.mode);
		if (filePathExists && (useStatChown || useStatMode)) {
			const stats = FS.attempt.statSync(filePath);
			if (stats) {
				options = { ...options };
				if (useStatChown) options.chown = {
					uid: stats.uid,
					gid: stats.gid
				};
				if (useStatMode) options.mode = stats.mode;
			}
		}
		if (!filePathExists) {
			const parentPath = node_path.default.dirname(filePath);
			FS.attempt.mkdirSync(parentPath, {
				mode: 511,
				recursive: true
			});
		}
		fd = FS.retry.openSync(retryOptions)(tempPath, "w", options.mode || 438);
		if (options.tmpCreated) options.tmpCreated(tempPath);
		if (isString(data)) FS.retry.writeSync(retryOptions)(fd, data, 0, options.encoding || "utf8");
		else if (!isUndefined(data)) FS.retry.writeSync(retryOptions)(fd, data, 0, data.length, 0);
		if (options.fsync !== false) {
			if (options.fsyncWait !== false) FS.retry.fsyncSync(retryOptions)(fd);
			else FS.attempt.fsync(fd);
		}
		FS.retry.closeSync(retryOptions)(fd);
		fd = null;
		if (options.chown && (options.chown.uid !== DEFAULT_USER_UID || options.chown.gid !== DEFAULT_USER_GID)) FS.attempt.chownSync(tempPath, options.chown.uid, options.chown.gid);
		if (options.mode && options.mode !== 438) FS.attempt.chmodSync(tempPath, options.mode);
		try {
			FS.retry.renameSync(retryOptions)(tempPath, filePath);
		} catch (error) {
			if (!isException(error)) throw error;
			if (error.code !== "ENAMETOOLONG") throw error;
			FS.retry.renameSync(retryOptions)(tempPath, Temp.truncate(filePath));
		}
		tempDisposer();
		tempPath = null;
	} finally {
		if (fd) FS.attempt.closeSync(fd);
		if (tempPath) Temp.purge(tempPath);
	}
}
//#endregion
//#region node_modules/ajv/dist/compile/codegen/code.js
var require_code$1 = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.regexpCode = exports.getEsmExportName = exports.getProperty = exports.safeStringify = exports.stringify = exports.strConcat = exports.addCodeArg = exports.str = exports._ = exports.nil = exports._Code = exports.Name = exports.IDENTIFIER = exports._CodeOrName = void 0;
	var _CodeOrName = class {};
	exports._CodeOrName = _CodeOrName;
	exports.IDENTIFIER = /^[a-z$_][a-z$_0-9]*$/i;
	var Name = class extends _CodeOrName {
		constructor(s) {
			super();
			if (!exports.IDENTIFIER.test(s)) throw new Error("CodeGen: name must be a valid identifier");
			this.str = s;
		}
		toString() {
			return this.str;
		}
		emptyStr() {
			return false;
		}
		get names() {
			return { [this.str]: 1 };
		}
	};
	exports.Name = Name;
	var _Code = class extends _CodeOrName {
		constructor(code) {
			super();
			this._items = typeof code === "string" ? [code] : code;
		}
		toString() {
			return this.str;
		}
		emptyStr() {
			if (this._items.length > 1) return false;
			const item = this._items[0];
			return item === "" || item === "\"\"";
		}
		get str() {
			var _a;
			return (_a = this._str) !== null && _a !== void 0 ? _a : this._str = this._items.reduce((s, c) => `${s}${c}`, "");
		}
		get names() {
			var _a;
			return (_a = this._names) !== null && _a !== void 0 ? _a : this._names = this._items.reduce((names, c) => {
				if (c instanceof Name) names[c.str] = (names[c.str] || 0) + 1;
				return names;
			}, {});
		}
	};
	exports._Code = _Code;
	exports.nil = new _Code("");
	function _(strs, ...args) {
		const code = [strs[0]];
		let i = 0;
		while (i < args.length) {
			addCodeArg(code, args[i]);
			code.push(strs[++i]);
		}
		return new _Code(code);
	}
	exports._ = _;
	var plus = new _Code("+");
	function str(strs, ...args) {
		const expr = [safeStringify(strs[0])];
		let i = 0;
		while (i < args.length) {
			expr.push(plus);
			addCodeArg(expr, args[i]);
			expr.push(plus, safeStringify(strs[++i]));
		}
		optimize(expr);
		return new _Code(expr);
	}
	exports.str = str;
	function addCodeArg(code, arg) {
		if (arg instanceof _Code) code.push(...arg._items);
		else if (arg instanceof Name) code.push(arg);
		else code.push(interpolate(arg));
	}
	exports.addCodeArg = addCodeArg;
	function optimize(expr) {
		let i = 1;
		while (i < expr.length - 1) {
			if (expr[i] === plus) {
				const res = mergeExprItems(expr[i - 1], expr[i + 1]);
				if (res !== void 0) {
					expr.splice(i - 1, 3, res);
					continue;
				}
				expr[i++] = "+";
			}
			i++;
		}
	}
	function mergeExprItems(a, b) {
		if (b === "\"\"") return a;
		if (a === "\"\"") return b;
		if (typeof a == "string") {
			if (b instanceof Name || a[a.length - 1] !== "\"") return;
			if (typeof b != "string") return `${a.slice(0, -1)}${b}"`;
			if (b[0] === "\"") return a.slice(0, -1) + b.slice(1);
			return;
		}
		if (typeof b == "string" && b[0] === "\"" && !(a instanceof Name)) return `"${a}${b.slice(1)}`;
	}
	function strConcat(c1, c2) {
		return c2.emptyStr() ? c1 : c1.emptyStr() ? c2 : str`${c1}${c2}`;
	}
	exports.strConcat = strConcat;
	function interpolate(x) {
		return typeof x == "number" || typeof x == "boolean" || x === null ? x : safeStringify(Array.isArray(x) ? x.join(",") : x);
	}
	function stringify(x) {
		return new _Code(safeStringify(x));
	}
	exports.stringify = stringify;
	function safeStringify(x) {
		return JSON.stringify(x).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
	}
	exports.safeStringify = safeStringify;
	function getProperty(key) {
		return typeof key == "string" && exports.IDENTIFIER.test(key) ? new _Code(`.${key}`) : _`[${key}]`;
	}
	exports.getProperty = getProperty;
	function getEsmExportName(key) {
		if (typeof key == "string" && exports.IDENTIFIER.test(key)) return new _Code(`${key}`);
		throw new Error(`CodeGen: invalid export name: ${key}, use explicit $id name mapping`);
	}
	exports.getEsmExportName = getEsmExportName;
	function regexpCode(rx) {
		return new _Code(rx.toString());
	}
	exports.regexpCode = regexpCode;
}));
//#endregion
//#region node_modules/ajv/dist/compile/codegen/scope.js
var require_scope = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.ValueScope = exports.ValueScopeName = exports.Scope = exports.varKinds = exports.UsedValueState = void 0;
	var code_1 = require_code$1();
	var ValueError = class extends Error {
		constructor(name) {
			super(`CodeGen: "code" for ${name} not defined`);
			this.value = name.value;
		}
	};
	var UsedValueState;
	(function(UsedValueState) {
		UsedValueState[UsedValueState["Started"] = 0] = "Started";
		UsedValueState[UsedValueState["Completed"] = 1] = "Completed";
	})(UsedValueState || (exports.UsedValueState = UsedValueState = {}));
	exports.varKinds = {
		const: new code_1.Name("const"),
		let: new code_1.Name("let"),
		var: new code_1.Name("var")
	};
	var Scope = class {
		constructor({ prefixes, parent } = {}) {
			this._names = {};
			this._prefixes = prefixes;
			this._parent = parent;
		}
		toName(nameOrPrefix) {
			return nameOrPrefix instanceof code_1.Name ? nameOrPrefix : this.name(nameOrPrefix);
		}
		name(prefix) {
			return new code_1.Name(this._newName(prefix));
		}
		_newName(prefix) {
			const ng = this._names[prefix] || this._nameGroup(prefix);
			return `${prefix}${ng.index++}`;
		}
		_nameGroup(prefix) {
			var _a, _b;
			if (((_b = (_a = this._parent) === null || _a === void 0 ? void 0 : _a._prefixes) === null || _b === void 0 ? void 0 : _b.has(prefix)) || this._prefixes && !this._prefixes.has(prefix)) throw new Error(`CodeGen: prefix "${prefix}" is not allowed in this scope`);
			return this._names[prefix] = {
				prefix,
				index: 0
			};
		}
	};
	exports.Scope = Scope;
	var ValueScopeName = class extends code_1.Name {
		constructor(prefix, nameStr) {
			super(nameStr);
			this.prefix = prefix;
		}
		setValue(value, { property, itemIndex }) {
			this.value = value;
			this.scopePath = (0, code_1._)`.${new code_1.Name(property)}[${itemIndex}]`;
		}
	};
	exports.ValueScopeName = ValueScopeName;
	var line = (0, code_1._)`\n`;
	var ValueScope = class extends Scope {
		constructor(opts) {
			super(opts);
			this._values = {};
			this._scope = opts.scope;
			this.opts = {
				...opts,
				_n: opts.lines ? line : code_1.nil
			};
		}
		get() {
			return this._scope;
		}
		name(prefix) {
			return new ValueScopeName(prefix, this._newName(prefix));
		}
		value(nameOrPrefix, value) {
			var _a;
			if (value.ref === void 0) throw new Error("CodeGen: ref must be passed in value");
			const name = this.toName(nameOrPrefix);
			const { prefix } = name;
			const valueKey = (_a = value.key) !== null && _a !== void 0 ? _a : value.ref;
			let vs = this._values[prefix];
			if (vs) {
				const _name = vs.get(valueKey);
				if (_name) return _name;
			} else vs = this._values[prefix] = /* @__PURE__ */ new Map();
			vs.set(valueKey, name);
			const s = this._scope[prefix] || (this._scope[prefix] = []);
			const itemIndex = s.length;
			s[itemIndex] = value.ref;
			name.setValue(value, {
				property: prefix,
				itemIndex
			});
			return name;
		}
		getValue(prefix, keyOrRef) {
			const vs = this._values[prefix];
			if (!vs) return;
			return vs.get(keyOrRef);
		}
		scopeRefs(scopeName, values = this._values) {
			return this._reduceValues(values, (name) => {
				if (name.scopePath === void 0) throw new Error(`CodeGen: name "${name}" has no value`);
				return (0, code_1._)`${scopeName}${name.scopePath}`;
			});
		}
		scopeCode(values = this._values, usedValues, getCode) {
			return this._reduceValues(values, (name) => {
				if (name.value === void 0) throw new Error(`CodeGen: name "${name}" has no value`);
				return name.value.code;
			}, usedValues, getCode);
		}
		_reduceValues(values, valueCode, usedValues = {}, getCode) {
			let code = code_1.nil;
			for (const prefix in values) {
				const vs = values[prefix];
				if (!vs) continue;
				const nameSet = usedValues[prefix] = usedValues[prefix] || /* @__PURE__ */ new Map();
				vs.forEach((name) => {
					if (nameSet.has(name)) return;
					nameSet.set(name, UsedValueState.Started);
					let c = valueCode(name);
					if (c) {
						const def = this.opts.es5 ? exports.varKinds.var : exports.varKinds.const;
						code = (0, code_1._)`${code}${def} ${name} = ${c};${this.opts._n}`;
					} else if (c = getCode === null || getCode === void 0 ? void 0 : getCode(name)) code = (0, code_1._)`${code}${c}${this.opts._n}`;
					else throw new ValueError(name);
					nameSet.set(name, UsedValueState.Completed);
				});
			}
			return code;
		}
	};
	exports.ValueScope = ValueScope;
}));
//#endregion
//#region node_modules/ajv/dist/compile/codegen/index.js
var require_codegen = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.or = exports.and = exports.not = exports.CodeGen = exports.operators = exports.varKinds = exports.ValueScopeName = exports.ValueScope = exports.Scope = exports.Name = exports.regexpCode = exports.stringify = exports.getProperty = exports.nil = exports.strConcat = exports.str = exports._ = void 0;
	var code_1 = require_code$1();
	var scope_1 = require_scope();
	var code_2 = require_code$1();
	Object.defineProperty(exports, "_", {
		enumerable: true,
		get: function() {
			return code_2._;
		}
	});
	Object.defineProperty(exports, "str", {
		enumerable: true,
		get: function() {
			return code_2.str;
		}
	});
	Object.defineProperty(exports, "strConcat", {
		enumerable: true,
		get: function() {
			return code_2.strConcat;
		}
	});
	Object.defineProperty(exports, "nil", {
		enumerable: true,
		get: function() {
			return code_2.nil;
		}
	});
	Object.defineProperty(exports, "getProperty", {
		enumerable: true,
		get: function() {
			return code_2.getProperty;
		}
	});
	Object.defineProperty(exports, "stringify", {
		enumerable: true,
		get: function() {
			return code_2.stringify;
		}
	});
	Object.defineProperty(exports, "regexpCode", {
		enumerable: true,
		get: function() {
			return code_2.regexpCode;
		}
	});
	Object.defineProperty(exports, "Name", {
		enumerable: true,
		get: function() {
			return code_2.Name;
		}
	});
	var scope_2 = require_scope();
	Object.defineProperty(exports, "Scope", {
		enumerable: true,
		get: function() {
			return scope_2.Scope;
		}
	});
	Object.defineProperty(exports, "ValueScope", {
		enumerable: true,
		get: function() {
			return scope_2.ValueScope;
		}
	});
	Object.defineProperty(exports, "ValueScopeName", {
		enumerable: true,
		get: function() {
			return scope_2.ValueScopeName;
		}
	});
	Object.defineProperty(exports, "varKinds", {
		enumerable: true,
		get: function() {
			return scope_2.varKinds;
		}
	});
	exports.operators = {
		GT: new code_1._Code(">"),
		GTE: new code_1._Code(">="),
		LT: new code_1._Code("<"),
		LTE: new code_1._Code("<="),
		EQ: new code_1._Code("==="),
		NEQ: new code_1._Code("!=="),
		NOT: new code_1._Code("!"),
		OR: new code_1._Code("||"),
		AND: new code_1._Code("&&"),
		ADD: new code_1._Code("+")
	};
	var Node = class {
		optimizeNodes() {
			return this;
		}
		optimizeNames(_names, _constants) {
			return this;
		}
	};
	var Def = class extends Node {
		constructor(varKind, name, rhs) {
			super();
			this.varKind = varKind;
			this.name = name;
			this.rhs = rhs;
		}
		render({ es5, _n }) {
			const varKind = es5 ? scope_1.varKinds.var : this.varKind;
			const rhs = this.rhs === void 0 ? "" : ` = ${this.rhs}`;
			return `${varKind} ${this.name}${rhs};` + _n;
		}
		optimizeNames(names, constants) {
			if (!names[this.name.str]) return;
			if (this.rhs) this.rhs = optimizeExpr(this.rhs, names, constants);
			return this;
		}
		get names() {
			return this.rhs instanceof code_1._CodeOrName ? this.rhs.names : {};
		}
	};
	var Assign = class extends Node {
		constructor(lhs, rhs, sideEffects) {
			super();
			this.lhs = lhs;
			this.rhs = rhs;
			this.sideEffects = sideEffects;
		}
		render({ _n }) {
			return `${this.lhs} = ${this.rhs};` + _n;
		}
		optimizeNames(names, constants) {
			if (this.lhs instanceof code_1.Name && !names[this.lhs.str] && !this.sideEffects) return;
			this.rhs = optimizeExpr(this.rhs, names, constants);
			return this;
		}
		get names() {
			return addExprNames(this.lhs instanceof code_1.Name ? {} : { ...this.lhs.names }, this.rhs);
		}
	};
	var AssignOp = class extends Assign {
		constructor(lhs, op, rhs, sideEffects) {
			super(lhs, rhs, sideEffects);
			this.op = op;
		}
		render({ _n }) {
			return `${this.lhs} ${this.op}= ${this.rhs};` + _n;
		}
	};
	var Label = class extends Node {
		constructor(label) {
			super();
			this.label = label;
			this.names = {};
		}
		render({ _n }) {
			return `${this.label}:` + _n;
		}
	};
	var Break = class extends Node {
		constructor(label) {
			super();
			this.label = label;
			this.names = {};
		}
		render({ _n }) {
			return `break${this.label ? ` ${this.label}` : ""};` + _n;
		}
	};
	var Throw = class extends Node {
		constructor(error) {
			super();
			this.error = error;
		}
		render({ _n }) {
			return `throw ${this.error};` + _n;
		}
		get names() {
			return this.error.names;
		}
	};
	var AnyCode = class extends Node {
		constructor(code) {
			super();
			this.code = code;
		}
		render({ _n }) {
			return `${this.code};` + _n;
		}
		optimizeNodes() {
			return `${this.code}` ? this : void 0;
		}
		optimizeNames(names, constants) {
			this.code = optimizeExpr(this.code, names, constants);
			return this;
		}
		get names() {
			return this.code instanceof code_1._CodeOrName ? this.code.names : {};
		}
	};
	var ParentNode = class extends Node {
		constructor(nodes = []) {
			super();
			this.nodes = nodes;
		}
		render(opts) {
			return this.nodes.reduce((code, n) => code + n.render(opts), "");
		}
		optimizeNodes() {
			const { nodes } = this;
			let i = nodes.length;
			while (i--) {
				const n = nodes[i].optimizeNodes();
				if (Array.isArray(n)) nodes.splice(i, 1, ...n);
				else if (n) nodes[i] = n;
				else nodes.splice(i, 1);
			}
			return nodes.length > 0 ? this : void 0;
		}
		optimizeNames(names, constants) {
			const { nodes } = this;
			let i = nodes.length;
			while (i--) {
				const n = nodes[i];
				if (n.optimizeNames(names, constants)) continue;
				subtractNames(names, n.names);
				nodes.splice(i, 1);
			}
			return nodes.length > 0 ? this : void 0;
		}
		get names() {
			return this.nodes.reduce((names, n) => addNames(names, n.names), {});
		}
	};
	var BlockNode = class extends ParentNode {
		render(opts) {
			return "{" + opts._n + super.render(opts) + "}" + opts._n;
		}
	};
	var Root = class extends ParentNode {};
	var Else = class extends BlockNode {};
	Else.kind = "else";
	var If = class If extends BlockNode {
		constructor(condition, nodes) {
			super(nodes);
			this.condition = condition;
		}
		render(opts) {
			let code = `if(${this.condition})` + super.render(opts);
			if (this.else) code += "else " + this.else.render(opts);
			return code;
		}
		optimizeNodes() {
			super.optimizeNodes();
			const cond = this.condition;
			if (cond === true) return this.nodes;
			let e = this.else;
			if (e) {
				const ns = e.optimizeNodes();
				e = this.else = Array.isArray(ns) ? new Else(ns) : ns;
			}
			if (e) {
				if (cond === false) return e instanceof If ? e : e.nodes;
				if (this.nodes.length) return this;
				return new If(not(cond), e instanceof If ? [e] : e.nodes);
			}
			if (cond === false || !this.nodes.length) return void 0;
			return this;
		}
		optimizeNames(names, constants) {
			var _a;
			this.else = (_a = this.else) === null || _a === void 0 ? void 0 : _a.optimizeNames(names, constants);
			if (!(super.optimizeNames(names, constants) || this.else)) return;
			this.condition = optimizeExpr(this.condition, names, constants);
			return this;
		}
		get names() {
			const names = super.names;
			addExprNames(names, this.condition);
			if (this.else) addNames(names, this.else.names);
			return names;
		}
	};
	If.kind = "if";
	var For = class extends BlockNode {};
	For.kind = "for";
	var ForLoop = class extends For {
		constructor(iteration) {
			super();
			this.iteration = iteration;
		}
		render(opts) {
			return `for(${this.iteration})` + super.render(opts);
		}
		optimizeNames(names, constants) {
			if (!super.optimizeNames(names, constants)) return;
			this.iteration = optimizeExpr(this.iteration, names, constants);
			return this;
		}
		get names() {
			return addNames(super.names, this.iteration.names);
		}
	};
	var ForRange = class extends For {
		constructor(varKind, name, from, to) {
			super();
			this.varKind = varKind;
			this.name = name;
			this.from = from;
			this.to = to;
		}
		render(opts) {
			const varKind = opts.es5 ? scope_1.varKinds.var : this.varKind;
			const { name, from, to } = this;
			return `for(${varKind} ${name}=${from}; ${name}<${to}; ${name}++)` + super.render(opts);
		}
		get names() {
			return addExprNames(addExprNames(super.names, this.from), this.to);
		}
	};
	var ForIter = class extends For {
		constructor(loop, varKind, name, iterable) {
			super();
			this.loop = loop;
			this.varKind = varKind;
			this.name = name;
			this.iterable = iterable;
		}
		render(opts) {
			return `for(${this.varKind} ${this.name} ${this.loop} ${this.iterable})` + super.render(opts);
		}
		optimizeNames(names, constants) {
			if (!super.optimizeNames(names, constants)) return;
			this.iterable = optimizeExpr(this.iterable, names, constants);
			return this;
		}
		get names() {
			return addNames(super.names, this.iterable.names);
		}
	};
	var Func = class extends BlockNode {
		constructor(name, args, async) {
			super();
			this.name = name;
			this.args = args;
			this.async = async;
		}
		render(opts) {
			return `${this.async ? "async " : ""}function ${this.name}(${this.args})` + super.render(opts);
		}
	};
	Func.kind = "func";
	var Return = class extends ParentNode {
		render(opts) {
			return "return " + super.render(opts);
		}
	};
	Return.kind = "return";
	var Try = class extends BlockNode {
		render(opts) {
			let code = "try" + super.render(opts);
			if (this.catch) code += this.catch.render(opts);
			if (this.finally) code += this.finally.render(opts);
			return code;
		}
		optimizeNodes() {
			var _a, _b;
			super.optimizeNodes();
			(_a = this.catch) === null || _a === void 0 || _a.optimizeNodes();
			(_b = this.finally) === null || _b === void 0 || _b.optimizeNodes();
			return this;
		}
		optimizeNames(names, constants) {
			var _a, _b;
			super.optimizeNames(names, constants);
			(_a = this.catch) === null || _a === void 0 || _a.optimizeNames(names, constants);
			(_b = this.finally) === null || _b === void 0 || _b.optimizeNames(names, constants);
			return this;
		}
		get names() {
			const names = super.names;
			if (this.catch) addNames(names, this.catch.names);
			if (this.finally) addNames(names, this.finally.names);
			return names;
		}
	};
	var Catch = class extends BlockNode {
		constructor(error) {
			super();
			this.error = error;
		}
		render(opts) {
			return `catch(${this.error})` + super.render(opts);
		}
	};
	Catch.kind = "catch";
	var Finally = class extends BlockNode {
		render(opts) {
			return "finally" + super.render(opts);
		}
	};
	Finally.kind = "finally";
	var CodeGen = class {
		constructor(extScope, opts = {}) {
			this._values = {};
			this._blockStarts = [];
			this._constants = {};
			this.opts = {
				...opts,
				_n: opts.lines ? "\n" : ""
			};
			this._extScope = extScope;
			this._scope = new scope_1.Scope({ parent: extScope });
			this._nodes = [new Root()];
		}
		toString() {
			return this._root.render(this.opts);
		}
		name(prefix) {
			return this._scope.name(prefix);
		}
		scopeName(prefix) {
			return this._extScope.name(prefix);
		}
		scopeValue(prefixOrName, value) {
			const name = this._extScope.value(prefixOrName, value);
			(this._values[name.prefix] || (this._values[name.prefix] = /* @__PURE__ */ new Set())).add(name);
			return name;
		}
		getScopeValue(prefix, keyOrRef) {
			return this._extScope.getValue(prefix, keyOrRef);
		}
		scopeRefs(scopeName) {
			return this._extScope.scopeRefs(scopeName, this._values);
		}
		scopeCode() {
			return this._extScope.scopeCode(this._values);
		}
		_def(varKind, nameOrPrefix, rhs, constant) {
			const name = this._scope.toName(nameOrPrefix);
			if (rhs !== void 0 && constant) this._constants[name.str] = rhs;
			this._leafNode(new Def(varKind, name, rhs));
			return name;
		}
		const(nameOrPrefix, rhs, _constant) {
			return this._def(scope_1.varKinds.const, nameOrPrefix, rhs, _constant);
		}
		let(nameOrPrefix, rhs, _constant) {
			return this._def(scope_1.varKinds.let, nameOrPrefix, rhs, _constant);
		}
		var(nameOrPrefix, rhs, _constant) {
			return this._def(scope_1.varKinds.var, nameOrPrefix, rhs, _constant);
		}
		assign(lhs, rhs, sideEffects) {
			return this._leafNode(new Assign(lhs, rhs, sideEffects));
		}
		add(lhs, rhs) {
			return this._leafNode(new AssignOp(lhs, exports.operators.ADD, rhs));
		}
		code(c) {
			if (typeof c == "function") c();
			else if (c !== code_1.nil) this._leafNode(new AnyCode(c));
			return this;
		}
		object(...keyValues) {
			const code = ["{"];
			for (const [key, value] of keyValues) {
				if (code.length > 1) code.push(",");
				code.push(key);
				if (key !== value || this.opts.es5) {
					code.push(":");
					(0, code_1.addCodeArg)(code, value);
				}
			}
			code.push("}");
			return new code_1._Code(code);
		}
		if(condition, thenBody, elseBody) {
			this._blockNode(new If(condition));
			if (thenBody && elseBody) this.code(thenBody).else().code(elseBody).endIf();
			else if (thenBody) this.code(thenBody).endIf();
			else if (elseBody) throw new Error("CodeGen: \"else\" body without \"then\" body");
			return this;
		}
		elseIf(condition) {
			return this._elseNode(new If(condition));
		}
		else() {
			return this._elseNode(new Else());
		}
		endIf() {
			return this._endBlockNode(If, Else);
		}
		_for(node, forBody) {
			this._blockNode(node);
			if (forBody) this.code(forBody).endFor();
			return this;
		}
		for(iteration, forBody) {
			return this._for(new ForLoop(iteration), forBody);
		}
		forRange(nameOrPrefix, from, to, forBody, varKind = this.opts.es5 ? scope_1.varKinds.var : scope_1.varKinds.let) {
			const name = this._scope.toName(nameOrPrefix);
			return this._for(new ForRange(varKind, name, from, to), () => forBody(name));
		}
		forOf(nameOrPrefix, iterable, forBody, varKind = scope_1.varKinds.const) {
			const name = this._scope.toName(nameOrPrefix);
			if (this.opts.es5) {
				const arr = iterable instanceof code_1.Name ? iterable : this.var("_arr", iterable);
				return this.forRange("_i", 0, (0, code_1._)`${arr}.length`, (i) => {
					this.var(name, (0, code_1._)`${arr}[${i}]`);
					forBody(name);
				});
			}
			return this._for(new ForIter("of", varKind, name, iterable), () => forBody(name));
		}
		forIn(nameOrPrefix, obj, forBody, varKind = this.opts.es5 ? scope_1.varKinds.var : scope_1.varKinds.const) {
			if (this.opts.ownProperties) return this.forOf(nameOrPrefix, (0, code_1._)`Object.keys(${obj})`, forBody);
			const name = this._scope.toName(nameOrPrefix);
			return this._for(new ForIter("in", varKind, name, obj), () => forBody(name));
		}
		endFor() {
			return this._endBlockNode(For);
		}
		label(label) {
			return this._leafNode(new Label(label));
		}
		break(label) {
			return this._leafNode(new Break(label));
		}
		return(value) {
			const node = new Return();
			this._blockNode(node);
			this.code(value);
			if (node.nodes.length !== 1) throw new Error("CodeGen: \"return\" should have one node");
			return this._endBlockNode(Return);
		}
		try(tryBody, catchCode, finallyCode) {
			if (!catchCode && !finallyCode) throw new Error("CodeGen: \"try\" without \"catch\" and \"finally\"");
			const node = new Try();
			this._blockNode(node);
			this.code(tryBody);
			if (catchCode) {
				const error = this.name("e");
				this._currNode = node.catch = new Catch(error);
				catchCode(error);
			}
			if (finallyCode) {
				this._currNode = node.finally = new Finally();
				this.code(finallyCode);
			}
			return this._endBlockNode(Catch, Finally);
		}
		throw(error) {
			return this._leafNode(new Throw(error));
		}
		block(body, nodeCount) {
			this._blockStarts.push(this._nodes.length);
			if (body) this.code(body).endBlock(nodeCount);
			return this;
		}
		endBlock(nodeCount) {
			const len = this._blockStarts.pop();
			if (len === void 0) throw new Error("CodeGen: not in self-balancing block");
			const toClose = this._nodes.length - len;
			if (toClose < 0 || nodeCount !== void 0 && toClose !== nodeCount) throw new Error(`CodeGen: wrong number of nodes: ${toClose} vs ${nodeCount} expected`);
			this._nodes.length = len;
			return this;
		}
		func(name, args = code_1.nil, async, funcBody) {
			this._blockNode(new Func(name, args, async));
			if (funcBody) this.code(funcBody).endFunc();
			return this;
		}
		endFunc() {
			return this._endBlockNode(Func);
		}
		optimize(n = 1) {
			while (n-- > 0) {
				this._root.optimizeNodes();
				this._root.optimizeNames(this._root.names, this._constants);
			}
		}
		_leafNode(node) {
			this._currNode.nodes.push(node);
			return this;
		}
		_blockNode(node) {
			this._currNode.nodes.push(node);
			this._nodes.push(node);
		}
		_endBlockNode(N1, N2) {
			const n = this._currNode;
			if (n instanceof N1 || N2 && n instanceof N2) {
				this._nodes.pop();
				return this;
			}
			throw new Error(`CodeGen: not in block "${N2 ? `${N1.kind}/${N2.kind}` : N1.kind}"`);
		}
		_elseNode(node) {
			const n = this._currNode;
			if (!(n instanceof If)) throw new Error("CodeGen: \"else\" without \"if\"");
			this._currNode = n.else = node;
			return this;
		}
		get _root() {
			return this._nodes[0];
		}
		get _currNode() {
			const ns = this._nodes;
			return ns[ns.length - 1];
		}
		set _currNode(node) {
			const ns = this._nodes;
			ns[ns.length - 1] = node;
		}
	};
	exports.CodeGen = CodeGen;
	function addNames(names, from) {
		for (const n in from) names[n] = (names[n] || 0) + (from[n] || 0);
		return names;
	}
	function addExprNames(names, from) {
		return from instanceof code_1._CodeOrName ? addNames(names, from.names) : names;
	}
	function optimizeExpr(expr, names, constants) {
		if (expr instanceof code_1.Name) return replaceName(expr);
		if (!canOptimize(expr)) return expr;
		return new code_1._Code(expr._items.reduce((items, c) => {
			if (c instanceof code_1.Name) c = replaceName(c);
			if (c instanceof code_1._Code) items.push(...c._items);
			else items.push(c);
			return items;
		}, []));
		function replaceName(n) {
			const c = constants[n.str];
			if (c === void 0 || names[n.str] !== 1) return n;
			delete names[n.str];
			return c;
		}
		function canOptimize(e) {
			return e instanceof code_1._Code && e._items.some((c) => c instanceof code_1.Name && names[c.str] === 1 && constants[c.str] !== void 0);
		}
	}
	function subtractNames(names, from) {
		for (const n in from) names[n] = (names[n] || 0) - (from[n] || 0);
	}
	function not(x) {
		return typeof x == "boolean" || typeof x == "number" || x === null ? !x : (0, code_1._)`!${par(x)}`;
	}
	exports.not = not;
	var andCode = mappend(exports.operators.AND);
	function and(...args) {
		return args.reduce(andCode);
	}
	exports.and = and;
	var orCode = mappend(exports.operators.OR);
	function or(...args) {
		return args.reduce(orCode);
	}
	exports.or = or;
	function mappend(op) {
		return (x, y) => x === code_1.nil ? y : y === code_1.nil ? x : (0, code_1._)`${par(x)} ${op} ${par(y)}`;
	}
	function par(x) {
		return x instanceof code_1.Name ? x : (0, code_1._)`(${x})`;
	}
}));
//#endregion
//#region node_modules/ajv/dist/compile/util.js
var require_util = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.checkStrictMode = exports.getErrorPath = exports.Type = exports.useFunc = exports.setEvaluated = exports.evaluatedPropsToName = exports.mergeEvaluated = exports.eachItem = exports.unescapeJsonPointer = exports.escapeJsonPointer = exports.escapeFragment = exports.unescapeFragment = exports.schemaRefOrVal = exports.schemaHasRulesButRef = exports.schemaHasRules = exports.checkUnknownRules = exports.alwaysValidSchema = exports.toHash = void 0;
	var codegen_1 = require_codegen();
	var code_1 = require_code$1();
	function toHash(arr) {
		const hash = {};
		for (const item of arr) hash[item] = true;
		return hash;
	}
	exports.toHash = toHash;
	function alwaysValidSchema(it, schema) {
		if (typeof schema == "boolean") return schema;
		if (Object.keys(schema).length === 0) return true;
		checkUnknownRules(it, schema);
		return !schemaHasRules(schema, it.self.RULES.all);
	}
	exports.alwaysValidSchema = alwaysValidSchema;
	function checkUnknownRules(it, schema = it.schema) {
		const { opts, self } = it;
		if (!opts.strictSchema) return;
		if (typeof schema === "boolean") return;
		const rules = self.RULES.keywords;
		for (const key in schema) if (!rules[key]) checkStrictMode(it, `unknown keyword: "${key}"`);
	}
	exports.checkUnknownRules = checkUnknownRules;
	function schemaHasRules(schema, rules) {
		if (typeof schema == "boolean") return !schema;
		for (const key in schema) if (rules[key]) return true;
		return false;
	}
	exports.schemaHasRules = schemaHasRules;
	function schemaHasRulesButRef(schema, RULES) {
		if (typeof schema == "boolean") return !schema;
		for (const key in schema) if (key !== "$ref" && RULES.all[key]) return true;
		return false;
	}
	exports.schemaHasRulesButRef = schemaHasRulesButRef;
	function schemaRefOrVal({ topSchemaRef, schemaPath }, schema, keyword, $data) {
		if (!$data) {
			if (typeof schema == "number" || typeof schema == "boolean") return schema;
			if (typeof schema == "string") return (0, codegen_1._)`${schema}`;
		}
		return (0, codegen_1._)`${topSchemaRef}${schemaPath}${(0, codegen_1.getProperty)(keyword)}`;
	}
	exports.schemaRefOrVal = schemaRefOrVal;
	function unescapeFragment(str) {
		return unescapeJsonPointer(decodeURIComponent(str));
	}
	exports.unescapeFragment = unescapeFragment;
	function escapeFragment(str) {
		return encodeURIComponent(escapeJsonPointer(str));
	}
	exports.escapeFragment = escapeFragment;
	function escapeJsonPointer(str) {
		if (typeof str == "number") return `${str}`;
		return str.replace(/~/g, "~0").replace(/\//g, "~1");
	}
	exports.escapeJsonPointer = escapeJsonPointer;
	function unescapeJsonPointer(str) {
		return str.replace(/~1/g, "/").replace(/~0/g, "~");
	}
	exports.unescapeJsonPointer = unescapeJsonPointer;
	function eachItem(xs, f) {
		if (Array.isArray(xs)) for (const x of xs) f(x);
		else f(xs);
	}
	exports.eachItem = eachItem;
	function makeMergeEvaluated({ mergeNames, mergeToName, mergeValues, resultToName }) {
		return (gen, from, to, toName) => {
			const res = to === void 0 ? from : to instanceof codegen_1.Name ? (from instanceof codegen_1.Name ? mergeNames(gen, from, to) : mergeToName(gen, from, to), to) : from instanceof codegen_1.Name ? (mergeToName(gen, to, from), from) : mergeValues(from, to);
			return toName === codegen_1.Name && !(res instanceof codegen_1.Name) ? resultToName(gen, res) : res;
		};
	}
	exports.mergeEvaluated = {
		props: makeMergeEvaluated({
			mergeNames: (gen, from, to) => gen.if((0, codegen_1._)`${to} !== true && ${from} !== undefined`, () => {
				gen.if((0, codegen_1._)`${from} === true`, () => gen.assign(to, true), () => gen.assign(to, (0, codegen_1._)`${to} || {}`).code((0, codegen_1._)`Object.assign(${to}, ${from})`));
			}),
			mergeToName: (gen, from, to) => gen.if((0, codegen_1._)`${to} !== true`, () => {
				if (from === true) gen.assign(to, true);
				else {
					gen.assign(to, (0, codegen_1._)`${to} || {}`);
					setEvaluated(gen, to, from);
				}
			}),
			mergeValues: (from, to) => from === true ? true : {
				...from,
				...to
			},
			resultToName: evaluatedPropsToName
		}),
		items: makeMergeEvaluated({
			mergeNames: (gen, from, to) => gen.if((0, codegen_1._)`${to} !== true && ${from} !== undefined`, () => gen.assign(to, (0, codegen_1._)`${from} === true ? true : ${to} > ${from} ? ${to} : ${from}`)),
			mergeToName: (gen, from, to) => gen.if((0, codegen_1._)`${to} !== true`, () => gen.assign(to, from === true ? true : (0, codegen_1._)`${to} > ${from} ? ${to} : ${from}`)),
			mergeValues: (from, to) => from === true ? true : Math.max(from, to),
			resultToName: (gen, items) => gen.var("items", items)
		})
	};
	function evaluatedPropsToName(gen, ps) {
		if (ps === true) return gen.var("props", true);
		const props = gen.var("props", (0, codegen_1._)`{}`);
		if (ps !== void 0) setEvaluated(gen, props, ps);
		return props;
	}
	exports.evaluatedPropsToName = evaluatedPropsToName;
	function setEvaluated(gen, props, ps) {
		Object.keys(ps).forEach((p) => gen.assign((0, codegen_1._)`${props}${(0, codegen_1.getProperty)(p)}`, true));
	}
	exports.setEvaluated = setEvaluated;
	var snippets = {};
	function useFunc(gen, f) {
		return gen.scopeValue("func", {
			ref: f,
			code: snippets[f.code] || (snippets[f.code] = new code_1._Code(f.code))
		});
	}
	exports.useFunc = useFunc;
	var Type;
	(function(Type) {
		Type[Type["Num"] = 0] = "Num";
		Type[Type["Str"] = 1] = "Str";
	})(Type || (exports.Type = Type = {}));
	function getErrorPath(dataProp, dataPropType, jsPropertySyntax) {
		if (dataProp instanceof codegen_1.Name) {
			const isNumber = dataPropType === Type.Num;
			return jsPropertySyntax ? isNumber ? (0, codegen_1._)`"[" + ${dataProp} + "]"` : (0, codegen_1._)`"['" + ${dataProp} + "']"` : isNumber ? (0, codegen_1._)`"/" + ${dataProp}` : (0, codegen_1._)`"/" + ${dataProp}.replace(/~/g, "~0").replace(/\\//g, "~1")`;
		}
		return jsPropertySyntax ? (0, codegen_1.getProperty)(dataProp).toString() : "/" + escapeJsonPointer(dataProp);
	}
	exports.getErrorPath = getErrorPath;
	function checkStrictMode(it, msg, mode = it.opts.strictSchema) {
		if (!mode) return;
		msg = `strict mode: ${msg}`;
		if (mode === true) throw new Error(msg);
		it.self.logger.warn(msg);
	}
	exports.checkStrictMode = checkStrictMode;
}));
//#endregion
//#region node_modules/ajv/dist/compile/names.js
var require_names = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var codegen_1 = require_codegen();
	exports.default = {
		data: new codegen_1.Name("data"),
		valCxt: new codegen_1.Name("valCxt"),
		instancePath: new codegen_1.Name("instancePath"),
		parentData: new codegen_1.Name("parentData"),
		parentDataProperty: new codegen_1.Name("parentDataProperty"),
		rootData: new codegen_1.Name("rootData"),
		dynamicAnchors: new codegen_1.Name("dynamicAnchors"),
		vErrors: new codegen_1.Name("vErrors"),
		errors: new codegen_1.Name("errors"),
		this: new codegen_1.Name("this"),
		self: new codegen_1.Name("self"),
		scope: new codegen_1.Name("scope"),
		json: new codegen_1.Name("json"),
		jsonPos: new codegen_1.Name("jsonPos"),
		jsonLen: new codegen_1.Name("jsonLen"),
		jsonPart: new codegen_1.Name("jsonPart")
	};
}));
//#endregion
//#region node_modules/ajv/dist/compile/errors.js
var require_errors = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.extendErrors = exports.resetErrorsCount = exports.reportExtraError = exports.reportError = exports.keyword$DataError = exports.keywordError = void 0;
	var codegen_1 = require_codegen();
	var util_1 = require_util();
	var names_1 = require_names();
	exports.keywordError = { message: ({ keyword }) => (0, codegen_1.str)`must pass "${keyword}" keyword validation` };
	exports.keyword$DataError = { message: ({ keyword, schemaType }) => schemaType ? (0, codegen_1.str)`"${keyword}" keyword must be ${schemaType} ($data)` : (0, codegen_1.str)`"${keyword}" keyword is invalid ($data)` };
	function reportError(cxt, error = exports.keywordError, errorPaths, overrideAllErrors) {
		const { it } = cxt;
		const { gen, compositeRule, allErrors } = it;
		const errObj = errorObjectCode(cxt, error, errorPaths);
		if (overrideAllErrors !== null && overrideAllErrors !== void 0 ? overrideAllErrors : compositeRule || allErrors) addError(gen, errObj);
		else returnErrors(it, (0, codegen_1._)`[${errObj}]`);
	}
	exports.reportError = reportError;
	function reportExtraError(cxt, error = exports.keywordError, errorPaths) {
		const { it } = cxt;
		const { gen, compositeRule, allErrors } = it;
		addError(gen, errorObjectCode(cxt, error, errorPaths));
		if (!(compositeRule || allErrors)) returnErrors(it, names_1.default.vErrors);
	}
	exports.reportExtraError = reportExtraError;
	function resetErrorsCount(gen, errsCount) {
		gen.assign(names_1.default.errors, errsCount);
		gen.if((0, codegen_1._)`${names_1.default.vErrors} !== null`, () => gen.if(errsCount, () => gen.assign((0, codegen_1._)`${names_1.default.vErrors}.length`, errsCount), () => gen.assign(names_1.default.vErrors, null)));
	}
	exports.resetErrorsCount = resetErrorsCount;
	function extendErrors({ gen, keyword, schemaValue, data, errsCount, it }) {
		/* istanbul ignore if */
		if (errsCount === void 0) throw new Error("ajv implementation error");
		const err = gen.name("err");
		gen.forRange("i", errsCount, names_1.default.errors, (i) => {
			gen.const(err, (0, codegen_1._)`${names_1.default.vErrors}[${i}]`);
			gen.if((0, codegen_1._)`${err}.instancePath === undefined`, () => gen.assign((0, codegen_1._)`${err}.instancePath`, (0, codegen_1.strConcat)(names_1.default.instancePath, it.errorPath)));
			gen.assign((0, codegen_1._)`${err}.schemaPath`, (0, codegen_1.str)`${it.errSchemaPath}/${keyword}`);
			if (it.opts.verbose) {
				gen.assign((0, codegen_1._)`${err}.schema`, schemaValue);
				gen.assign((0, codegen_1._)`${err}.data`, data);
			}
		});
	}
	exports.extendErrors = extendErrors;
	function addError(gen, errObj) {
		const err = gen.const("err", errObj);
		gen.if((0, codegen_1._)`${names_1.default.vErrors} === null`, () => gen.assign(names_1.default.vErrors, (0, codegen_1._)`[${err}]`), (0, codegen_1._)`${names_1.default.vErrors}.push(${err})`);
		gen.code((0, codegen_1._)`${names_1.default.errors}++`);
	}
	function returnErrors(it, errs) {
		const { gen, validateName, schemaEnv } = it;
		if (schemaEnv.$async) gen.throw((0, codegen_1._)`new ${it.ValidationError}(${errs})`);
		else {
			gen.assign((0, codegen_1._)`${validateName}.errors`, errs);
			gen.return(false);
		}
	}
	var E = {
		keyword: new codegen_1.Name("keyword"),
		schemaPath: new codegen_1.Name("schemaPath"),
		params: new codegen_1.Name("params"),
		propertyName: new codegen_1.Name("propertyName"),
		message: new codegen_1.Name("message"),
		schema: new codegen_1.Name("schema"),
		parentSchema: new codegen_1.Name("parentSchema")
	};
	function errorObjectCode(cxt, error, errorPaths) {
		const { createErrors } = cxt.it;
		if (createErrors === false) return (0, codegen_1._)`{}`;
		return errorObject(cxt, error, errorPaths);
	}
	function errorObject(cxt, error, errorPaths = {}) {
		const { gen, it } = cxt;
		const keyValues = [errorInstancePath(it, errorPaths), errorSchemaPath(cxt, errorPaths)];
		extraErrorProps(cxt, error, keyValues);
		return gen.object(...keyValues);
	}
	function errorInstancePath({ errorPath }, { instancePath }) {
		const instPath = instancePath ? (0, codegen_1.str)`${errorPath}${(0, util_1.getErrorPath)(instancePath, util_1.Type.Str)}` : errorPath;
		return [names_1.default.instancePath, (0, codegen_1.strConcat)(names_1.default.instancePath, instPath)];
	}
	function errorSchemaPath({ keyword, it: { errSchemaPath } }, { schemaPath, parentSchema }) {
		let schPath = parentSchema ? errSchemaPath : (0, codegen_1.str)`${errSchemaPath}/${keyword}`;
		if (schemaPath) schPath = (0, codegen_1.str)`${schPath}${(0, util_1.getErrorPath)(schemaPath, util_1.Type.Str)}`;
		return [E.schemaPath, schPath];
	}
	function extraErrorProps(cxt, { params, message }, keyValues) {
		const { keyword, data, schemaValue, it } = cxt;
		const { opts, propertyName, topSchemaRef, schemaPath } = it;
		keyValues.push([E.keyword, keyword], [E.params, typeof params == "function" ? params(cxt) : params || (0, codegen_1._)`{}`]);
		if (opts.messages) keyValues.push([E.message, typeof message == "function" ? message(cxt) : message]);
		if (opts.verbose) keyValues.push([E.schema, schemaValue], [E.parentSchema, (0, codegen_1._)`${topSchemaRef}${schemaPath}`], [names_1.default.data, data]);
		if (propertyName) keyValues.push([E.propertyName, propertyName]);
	}
}));
//#endregion
//#region node_modules/ajv/dist/compile/validate/boolSchema.js
var require_boolSchema = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.boolOrEmptySchema = exports.topBoolOrEmptySchema = void 0;
	var errors_1 = require_errors();
	var codegen_1 = require_codegen();
	var names_1 = require_names();
	var boolError = { message: "boolean schema is false" };
	function topBoolOrEmptySchema(it) {
		const { gen, schema, validateName } = it;
		if (schema === false) falseSchemaError(it, false);
		else if (typeof schema == "object" && schema.$async === true) gen.return(names_1.default.data);
		else {
			gen.assign((0, codegen_1._)`${validateName}.errors`, null);
			gen.return(true);
		}
	}
	exports.topBoolOrEmptySchema = topBoolOrEmptySchema;
	function boolOrEmptySchema(it, valid) {
		const { gen, schema } = it;
		if (schema === false) {
			gen.var(valid, false);
			falseSchemaError(it);
		} else gen.var(valid, true);
	}
	exports.boolOrEmptySchema = boolOrEmptySchema;
	function falseSchemaError(it, overrideAllErrors) {
		const { gen, data } = it;
		const cxt = {
			gen,
			keyword: "false schema",
			data,
			schema: false,
			schemaCode: false,
			schemaValue: false,
			params: {},
			it
		};
		(0, errors_1.reportError)(cxt, boolError, void 0, overrideAllErrors);
	}
}));
//#endregion
//#region node_modules/ajv/dist/compile/rules.js
var require_rules = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.getRules = exports.isJSONType = void 0;
	var jsonTypes = /* @__PURE__ */ new Set([
		"string",
		"number",
		"integer",
		"boolean",
		"null",
		"object",
		"array"
	]);
	function isJSONType(x) {
		return typeof x == "string" && jsonTypes.has(x);
	}
	exports.isJSONType = isJSONType;
	function getRules() {
		const groups = {
			number: {
				type: "number",
				rules: []
			},
			string: {
				type: "string",
				rules: []
			},
			array: {
				type: "array",
				rules: []
			},
			object: {
				type: "object",
				rules: []
			}
		};
		return {
			types: {
				...groups,
				integer: true,
				boolean: true,
				null: true
			},
			rules: [
				{ rules: [] },
				groups.number,
				groups.string,
				groups.array,
				groups.object
			],
			post: { rules: [] },
			all: {},
			keywords: {}
		};
	}
	exports.getRules = getRules;
}));
//#endregion
//#region node_modules/ajv/dist/compile/validate/applicability.js
var require_applicability = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.shouldUseRule = exports.shouldUseGroup = exports.schemaHasRulesForType = void 0;
	function schemaHasRulesForType({ schema, self }, type) {
		const group = self.RULES.types[type];
		return group && group !== true && shouldUseGroup(schema, group);
	}
	exports.schemaHasRulesForType = schemaHasRulesForType;
	function shouldUseGroup(schema, group) {
		return group.rules.some((rule) => shouldUseRule(schema, rule));
	}
	exports.shouldUseGroup = shouldUseGroup;
	function shouldUseRule(schema, rule) {
		var _a;
		return schema[rule.keyword] !== void 0 || ((_a = rule.definition.implements) === null || _a === void 0 ? void 0 : _a.some((kwd) => schema[kwd] !== void 0));
	}
	exports.shouldUseRule = shouldUseRule;
}));
//#endregion
//#region node_modules/ajv/dist/compile/validate/dataType.js
var require_dataType = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.reportTypeError = exports.checkDataTypes = exports.checkDataType = exports.coerceAndCheckDataType = exports.getJSONTypes = exports.getSchemaTypes = exports.DataType = void 0;
	var rules_1 = require_rules();
	var applicability_1 = require_applicability();
	var errors_1 = require_errors();
	var codegen_1 = require_codegen();
	var util_1 = require_util();
	var DataType;
	(function(DataType) {
		DataType[DataType["Correct"] = 0] = "Correct";
		DataType[DataType["Wrong"] = 1] = "Wrong";
	})(DataType || (exports.DataType = DataType = {}));
	function getSchemaTypes(schema) {
		const types = getJSONTypes(schema.type);
		if (types.includes("null")) {
			if (schema.nullable === false) throw new Error("type: null contradicts nullable: false");
		} else {
			if (!types.length && schema.nullable !== void 0) throw new Error("\"nullable\" cannot be used without \"type\"");
			if (schema.nullable === true) types.push("null");
		}
		return types;
	}
	exports.getSchemaTypes = getSchemaTypes;
	function getJSONTypes(ts) {
		const types = Array.isArray(ts) ? ts : ts ? [ts] : [];
		if (types.every(rules_1.isJSONType)) return types;
		throw new Error("type must be JSONType or JSONType[]: " + types.join(","));
	}
	exports.getJSONTypes = getJSONTypes;
	function coerceAndCheckDataType(it, types) {
		const { gen, data, opts } = it;
		const coerceTo = coerceToTypes(types, opts.coerceTypes);
		const checkTypes = types.length > 0 && !(coerceTo.length === 0 && types.length === 1 && (0, applicability_1.schemaHasRulesForType)(it, types[0]));
		if (checkTypes) {
			const wrongType = checkDataTypes(types, data, opts.strictNumbers, DataType.Wrong);
			gen.if(wrongType, () => {
				if (coerceTo.length) coerceData(it, types, coerceTo);
				else reportTypeError(it);
			});
		}
		return checkTypes;
	}
	exports.coerceAndCheckDataType = coerceAndCheckDataType;
	var COERCIBLE = /* @__PURE__ */ new Set([
		"string",
		"number",
		"integer",
		"boolean",
		"null"
	]);
	function coerceToTypes(types, coerceTypes) {
		return coerceTypes ? types.filter((t) => COERCIBLE.has(t) || coerceTypes === "array" && t === "array") : [];
	}
	function coerceData(it, types, coerceTo) {
		const { gen, data, opts } = it;
		const dataType = gen.let("dataType", (0, codegen_1._)`typeof ${data}`);
		const coerced = gen.let("coerced", (0, codegen_1._)`undefined`);
		if (opts.coerceTypes === "array") gen.if((0, codegen_1._)`${dataType} == 'object' && Array.isArray(${data}) && ${data}.length == 1`, () => gen.assign(data, (0, codegen_1._)`${data}[0]`).assign(dataType, (0, codegen_1._)`typeof ${data}`).if(checkDataTypes(types, data, opts.strictNumbers), () => gen.assign(coerced, data)));
		gen.if((0, codegen_1._)`${coerced} !== undefined`);
		for (const t of coerceTo) if (COERCIBLE.has(t) || t === "array" && opts.coerceTypes === "array") coerceSpecificType(t);
		gen.else();
		reportTypeError(it);
		gen.endIf();
		gen.if((0, codegen_1._)`${coerced} !== undefined`, () => {
			gen.assign(data, coerced);
			assignParentData(it, coerced);
		});
		function coerceSpecificType(t) {
			switch (t) {
				case "string":
					gen.elseIf((0, codegen_1._)`${dataType} == "number" || ${dataType} == "boolean"`).assign(coerced, (0, codegen_1._)`"" + ${data}`).elseIf((0, codegen_1._)`${data} === null`).assign(coerced, (0, codegen_1._)`""`);
					return;
				case "number":
					gen.elseIf((0, codegen_1._)`${dataType} == "boolean" || ${data} === null
              || (${dataType} == "string" && ${data} && ${data} == +${data})`).assign(coerced, (0, codegen_1._)`+${data}`);
					return;
				case "integer":
					gen.elseIf((0, codegen_1._)`${dataType} === "boolean" || ${data} === null
              || (${dataType} === "string" && ${data} && ${data} == +${data} && !(${data} % 1))`).assign(coerced, (0, codegen_1._)`+${data}`);
					return;
				case "boolean":
					gen.elseIf((0, codegen_1._)`${data} === "false" || ${data} === 0 || ${data} === null`).assign(coerced, false).elseIf((0, codegen_1._)`${data} === "true" || ${data} === 1`).assign(coerced, true);
					return;
				case "null":
					gen.elseIf((0, codegen_1._)`${data} === "" || ${data} === 0 || ${data} === false`);
					gen.assign(coerced, null);
					return;
				case "array": gen.elseIf((0, codegen_1._)`${dataType} === "string" || ${dataType} === "number"
              || ${dataType} === "boolean" || ${data} === null`).assign(coerced, (0, codegen_1._)`[${data}]`);
			}
		}
	}
	function assignParentData({ gen, parentData, parentDataProperty }, expr) {
		gen.if((0, codegen_1._)`${parentData} !== undefined`, () => gen.assign((0, codegen_1._)`${parentData}[${parentDataProperty}]`, expr));
	}
	function checkDataType(dataType, data, strictNums, correct = DataType.Correct) {
		const EQ = correct === DataType.Correct ? codegen_1.operators.EQ : codegen_1.operators.NEQ;
		let cond;
		switch (dataType) {
			case "null": return (0, codegen_1._)`${data} ${EQ} null`;
			case "array":
				cond = (0, codegen_1._)`Array.isArray(${data})`;
				break;
			case "object":
				cond = (0, codegen_1._)`${data} && typeof ${data} == "object" && !Array.isArray(${data})`;
				break;
			case "integer":
				cond = numCond((0, codegen_1._)`!(${data} % 1) && !isNaN(${data})`);
				break;
			case "number":
				cond = numCond();
				break;
			default: return (0, codegen_1._)`typeof ${data} ${EQ} ${dataType}`;
		}
		return correct === DataType.Correct ? cond : (0, codegen_1.not)(cond);
		function numCond(_cond = codegen_1.nil) {
			return (0, codegen_1.and)((0, codegen_1._)`typeof ${data} == "number"`, _cond, strictNums ? (0, codegen_1._)`isFinite(${data})` : codegen_1.nil);
		}
	}
	exports.checkDataType = checkDataType;
	function checkDataTypes(dataTypes, data, strictNums, correct) {
		if (dataTypes.length === 1) return checkDataType(dataTypes[0], data, strictNums, correct);
		let cond;
		const types = (0, util_1.toHash)(dataTypes);
		if (types.array && types.object) {
			const notObj = (0, codegen_1._)`typeof ${data} != "object"`;
			cond = types.null ? notObj : (0, codegen_1._)`!${data} || ${notObj}`;
			delete types.null;
			delete types.array;
			delete types.object;
		} else cond = codegen_1.nil;
		if (types.number) delete types.integer;
		for (const t in types) cond = (0, codegen_1.and)(cond, checkDataType(t, data, strictNums, correct));
		return cond;
	}
	exports.checkDataTypes = checkDataTypes;
	var typeError = {
		message: ({ schema }) => `must be ${schema}`,
		params: ({ schema, schemaValue }) => typeof schema == "string" ? (0, codegen_1._)`{type: ${schema}}` : (0, codegen_1._)`{type: ${schemaValue}}`
	};
	function reportTypeError(it) {
		const cxt = getTypeErrorContext(it);
		(0, errors_1.reportError)(cxt, typeError);
	}
	exports.reportTypeError = reportTypeError;
	function getTypeErrorContext(it) {
		const { gen, data, schema } = it;
		const schemaCode = (0, util_1.schemaRefOrVal)(it, schema, "type");
		return {
			gen,
			keyword: "type",
			data,
			schema: schema.type,
			schemaCode,
			schemaValue: schemaCode,
			parentSchema: schema,
			params: {},
			it
		};
	}
}));
//#endregion
//#region node_modules/ajv/dist/compile/validate/defaults.js
var require_defaults = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.assignDefaults = void 0;
	var codegen_1 = require_codegen();
	var util_1 = require_util();
	function assignDefaults(it, ty) {
		const { properties, items } = it.schema;
		if (ty === "object" && properties) for (const key in properties) assignDefault(it, key, properties[key].default);
		else if (ty === "array" && Array.isArray(items)) items.forEach((sch, i) => assignDefault(it, i, sch.default));
	}
	exports.assignDefaults = assignDefaults;
	function assignDefault(it, prop, defaultValue) {
		const { gen, compositeRule, data, opts } = it;
		if (defaultValue === void 0) return;
		const childData = (0, codegen_1._)`${data}${(0, codegen_1.getProperty)(prop)}`;
		if (compositeRule) {
			(0, util_1.checkStrictMode)(it, `default is ignored for: ${childData}`);
			return;
		}
		let condition = (0, codegen_1._)`${childData} === undefined`;
		if (opts.useDefaults === "empty") condition = (0, codegen_1._)`${condition} || ${childData} === null || ${childData} === ""`;
		gen.if(condition, (0, codegen_1._)`${childData} = ${(0, codegen_1.stringify)(defaultValue)}`);
	}
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/code.js
var require_code = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.validateUnion = exports.validateArray = exports.usePattern = exports.callValidateCode = exports.schemaProperties = exports.allSchemaProperties = exports.noPropertyInData = exports.propertyInData = exports.isOwnProperty = exports.hasPropFunc = exports.reportMissingProp = exports.checkMissingProp = exports.checkReportMissingProp = void 0;
	var codegen_1 = require_codegen();
	var util_1 = require_util();
	var names_1 = require_names();
	var util_2 = require_util();
	function checkReportMissingProp(cxt, prop) {
		const { gen, data, it } = cxt;
		gen.if(noPropertyInData(gen, data, prop, it.opts.ownProperties), () => {
			cxt.setParams({ missingProperty: (0, codegen_1._)`${prop}` }, true);
			cxt.error();
		});
	}
	exports.checkReportMissingProp = checkReportMissingProp;
	function checkMissingProp({ gen, data, it: { opts } }, properties, missing) {
		return (0, codegen_1.or)(...properties.map((prop) => (0, codegen_1.and)(noPropertyInData(gen, data, prop, opts.ownProperties), (0, codegen_1._)`${missing} = ${prop}`)));
	}
	exports.checkMissingProp = checkMissingProp;
	function reportMissingProp(cxt, missing) {
		cxt.setParams({ missingProperty: missing }, true);
		cxt.error();
	}
	exports.reportMissingProp = reportMissingProp;
	function hasPropFunc(gen) {
		return gen.scopeValue("func", {
			ref: Object.prototype.hasOwnProperty,
			code: (0, codegen_1._)`Object.prototype.hasOwnProperty`
		});
	}
	exports.hasPropFunc = hasPropFunc;
	function isOwnProperty(gen, data, property) {
		return (0, codegen_1._)`${hasPropFunc(gen)}.call(${data}, ${property})`;
	}
	exports.isOwnProperty = isOwnProperty;
	function propertyInData(gen, data, property, ownProperties) {
		const cond = (0, codegen_1._)`${data}${(0, codegen_1.getProperty)(property)} !== undefined`;
		return ownProperties ? (0, codegen_1._)`${cond} && ${isOwnProperty(gen, data, property)}` : cond;
	}
	exports.propertyInData = propertyInData;
	function noPropertyInData(gen, data, property, ownProperties) {
		const cond = (0, codegen_1._)`${data}${(0, codegen_1.getProperty)(property)} === undefined`;
		return ownProperties ? (0, codegen_1.or)(cond, (0, codegen_1.not)(isOwnProperty(gen, data, property))) : cond;
	}
	exports.noPropertyInData = noPropertyInData;
	function allSchemaProperties(schemaMap) {
		return schemaMap ? Object.keys(schemaMap).filter((p) => p !== "__proto__") : [];
	}
	exports.allSchemaProperties = allSchemaProperties;
	function schemaProperties(it, schemaMap) {
		return allSchemaProperties(schemaMap).filter((p) => !(0, util_1.alwaysValidSchema)(it, schemaMap[p]));
	}
	exports.schemaProperties = schemaProperties;
	function callValidateCode({ schemaCode, data, it: { gen, topSchemaRef, schemaPath, errorPath }, it }, func, context, passSchema) {
		const dataAndSchema = passSchema ? (0, codegen_1._)`${schemaCode}, ${data}, ${topSchemaRef}${schemaPath}` : data;
		const valCxt = [
			[names_1.default.instancePath, (0, codegen_1.strConcat)(names_1.default.instancePath, errorPath)],
			[names_1.default.parentData, it.parentData],
			[names_1.default.parentDataProperty, it.parentDataProperty],
			[names_1.default.rootData, names_1.default.rootData]
		];
		if (it.opts.dynamicRef) valCxt.push([names_1.default.dynamicAnchors, names_1.default.dynamicAnchors]);
		const args = (0, codegen_1._)`${dataAndSchema}, ${gen.object(...valCxt)}`;
		return context !== codegen_1.nil ? (0, codegen_1._)`${func}.call(${context}, ${args})` : (0, codegen_1._)`${func}(${args})`;
	}
	exports.callValidateCode = callValidateCode;
	var newRegExp = (0, codegen_1._)`new RegExp`;
	function usePattern({ gen, it: { opts } }, pattern) {
		const u = opts.unicodeRegExp ? "u" : "";
		const { regExp } = opts.code;
		const rx = regExp(pattern, u);
		return gen.scopeValue("pattern", {
			key: rx.toString(),
			ref: rx,
			code: (0, codegen_1._)`${regExp.code === "new RegExp" ? newRegExp : (0, util_2.useFunc)(gen, regExp)}(${pattern}, ${u})`
		});
	}
	exports.usePattern = usePattern;
	function validateArray(cxt) {
		const { gen, data, keyword, it } = cxt;
		const valid = gen.name("valid");
		if (it.allErrors) {
			const validArr = gen.let("valid", true);
			validateItems(() => gen.assign(validArr, false));
			return validArr;
		}
		gen.var(valid, true);
		validateItems(() => gen.break());
		return valid;
		function validateItems(notValid) {
			const len = gen.const("len", (0, codegen_1._)`${data}.length`);
			gen.forRange("i", 0, len, (i) => {
				cxt.subschema({
					keyword,
					dataProp: i,
					dataPropType: util_1.Type.Num
				}, valid);
				gen.if((0, codegen_1.not)(valid), notValid);
			});
		}
	}
	exports.validateArray = validateArray;
	function validateUnion(cxt) {
		const { gen, schema, keyword, it } = cxt;
		/* istanbul ignore if */
		if (!Array.isArray(schema)) throw new Error("ajv implementation error");
		if (schema.some((sch) => (0, util_1.alwaysValidSchema)(it, sch)) && !it.opts.unevaluated) return;
		const valid = gen.let("valid", false);
		const schValid = gen.name("_valid");
		gen.block(() => schema.forEach((_sch, i) => {
			const schCxt = cxt.subschema({
				keyword,
				schemaProp: i,
				compositeRule: true
			}, schValid);
			gen.assign(valid, (0, codegen_1._)`${valid} || ${schValid}`);
			if (!cxt.mergeValidEvaluated(schCxt, schValid)) gen.if((0, codegen_1.not)(valid));
		}));
		cxt.result(valid, () => cxt.reset(), () => cxt.error(true));
	}
	exports.validateUnion = validateUnion;
}));
//#endregion
//#region node_modules/ajv/dist/compile/validate/keyword.js
var require_keyword = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.validateKeywordUsage = exports.validSchemaType = exports.funcKeywordCode = exports.macroKeywordCode = void 0;
	var codegen_1 = require_codegen();
	var names_1 = require_names();
	var code_1 = require_code();
	var errors_1 = require_errors();
	function macroKeywordCode(cxt, def) {
		const { gen, keyword, schema, parentSchema, it } = cxt;
		const macroSchema = def.macro.call(it.self, schema, parentSchema, it);
		const schemaRef = useKeyword(gen, keyword, macroSchema);
		if (it.opts.validateSchema !== false) it.self.validateSchema(macroSchema, true);
		const valid = gen.name("valid");
		cxt.subschema({
			schema: macroSchema,
			schemaPath: codegen_1.nil,
			errSchemaPath: `${it.errSchemaPath}/${keyword}`,
			topSchemaRef: schemaRef,
			compositeRule: true
		}, valid);
		cxt.pass(valid, () => cxt.error(true));
	}
	exports.macroKeywordCode = macroKeywordCode;
	function funcKeywordCode(cxt, def) {
		var _a;
		const { gen, keyword, schema, parentSchema, $data, it } = cxt;
		checkAsyncKeyword(it, def);
		const validateRef = useKeyword(gen, keyword, !$data && def.compile ? def.compile.call(it.self, schema, parentSchema, it) : def.validate);
		const valid = gen.let("valid");
		cxt.block$data(valid, validateKeyword);
		cxt.ok((_a = def.valid) !== null && _a !== void 0 ? _a : valid);
		function validateKeyword() {
			if (def.errors === false) {
				assignValid();
				if (def.modifying) modifyData(cxt);
				reportErrs(() => cxt.error());
			} else {
				const ruleErrs = def.async ? validateAsync() : validateSync();
				if (def.modifying) modifyData(cxt);
				reportErrs(() => addErrs(cxt, ruleErrs));
			}
		}
		function validateAsync() {
			const ruleErrs = gen.let("ruleErrs", null);
			gen.try(() => assignValid((0, codegen_1._)`await `), (e) => gen.assign(valid, false).if((0, codegen_1._)`${e} instanceof ${it.ValidationError}`, () => gen.assign(ruleErrs, (0, codegen_1._)`${e}.errors`), () => gen.throw(e)));
			return ruleErrs;
		}
		function validateSync() {
			const validateErrs = (0, codegen_1._)`${validateRef}.errors`;
			gen.assign(validateErrs, null);
			assignValid(codegen_1.nil);
			return validateErrs;
		}
		function assignValid(_await = def.async ? (0, codegen_1._)`await ` : codegen_1.nil) {
			const passCxt = it.opts.passContext ? names_1.default.this : names_1.default.self;
			const passSchema = !("compile" in def && !$data || def.schema === false);
			gen.assign(valid, (0, codegen_1._)`${_await}${(0, code_1.callValidateCode)(cxt, validateRef, passCxt, passSchema)}`, def.modifying);
		}
		function reportErrs(errors) {
			var _a;
			gen.if((0, codegen_1.not)((_a = def.valid) !== null && _a !== void 0 ? _a : valid), errors);
		}
	}
	exports.funcKeywordCode = funcKeywordCode;
	function modifyData(cxt) {
		const { gen, data, it } = cxt;
		gen.if(it.parentData, () => gen.assign(data, (0, codegen_1._)`${it.parentData}[${it.parentDataProperty}]`));
	}
	function addErrs(cxt, errs) {
		const { gen } = cxt;
		gen.if((0, codegen_1._)`Array.isArray(${errs})`, () => {
			gen.assign(names_1.default.vErrors, (0, codegen_1._)`${names_1.default.vErrors} === null ? ${errs} : ${names_1.default.vErrors}.concat(${errs})`).assign(names_1.default.errors, (0, codegen_1._)`${names_1.default.vErrors}.length`);
			(0, errors_1.extendErrors)(cxt);
		}, () => cxt.error());
	}
	function checkAsyncKeyword({ schemaEnv }, def) {
		if (def.async && !schemaEnv.$async) throw new Error("async keyword in sync schema");
	}
	function useKeyword(gen, keyword, result) {
		if (result === void 0) throw new Error(`keyword "${keyword}" failed to compile`);
		return gen.scopeValue("keyword", typeof result == "function" ? { ref: result } : {
			ref: result,
			code: (0, codegen_1.stringify)(result)
		});
	}
	function validSchemaType(schema, schemaType, allowUndefined = false) {
		return !schemaType.length || schemaType.some((st) => st === "array" ? Array.isArray(schema) : st === "object" ? schema && typeof schema == "object" && !Array.isArray(schema) : typeof schema == st || allowUndefined && typeof schema == "undefined");
	}
	exports.validSchemaType = validSchemaType;
	function validateKeywordUsage({ schema, opts, self, errSchemaPath }, def, keyword) {
		/* istanbul ignore if */
		if (Array.isArray(def.keyword) ? !def.keyword.includes(keyword) : def.keyword !== keyword) throw new Error("ajv implementation error");
		const deps = def.dependencies;
		if (deps === null || deps === void 0 ? void 0 : deps.some((kwd) => !Object.prototype.hasOwnProperty.call(schema, kwd))) throw new Error(`parent schema must have dependencies of ${keyword}: ${deps.join(",")}`);
		if (def.validateSchema) {
			if (!def.validateSchema(schema[keyword])) {
				const msg = `keyword "${keyword}" value is invalid at path "${errSchemaPath}": ` + self.errorsText(def.validateSchema.errors);
				if (opts.validateSchema === "log") self.logger.error(msg);
				else throw new Error(msg);
			}
		}
	}
	exports.validateKeywordUsage = validateKeywordUsage;
}));
//#endregion
//#region node_modules/ajv/dist/compile/validate/subschema.js
var require_subschema = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.extendSubschemaMode = exports.extendSubschemaData = exports.getSubschema = void 0;
	var codegen_1 = require_codegen();
	var util_1 = require_util();
	function getSubschema(it, { keyword, schemaProp, schema, schemaPath, errSchemaPath, topSchemaRef }) {
		if (keyword !== void 0 && schema !== void 0) throw new Error("both \"keyword\" and \"schema\" passed, only one allowed");
		if (keyword !== void 0) {
			const sch = it.schema[keyword];
			return schemaProp === void 0 ? {
				schema: sch,
				schemaPath: (0, codegen_1._)`${it.schemaPath}${(0, codegen_1.getProperty)(keyword)}`,
				errSchemaPath: `${it.errSchemaPath}/${keyword}`
			} : {
				schema: sch[schemaProp],
				schemaPath: (0, codegen_1._)`${it.schemaPath}${(0, codegen_1.getProperty)(keyword)}${(0, codegen_1.getProperty)(schemaProp)}`,
				errSchemaPath: `${it.errSchemaPath}/${keyword}/${(0, util_1.escapeFragment)(schemaProp)}`
			};
		}
		if (schema !== void 0) {
			if (schemaPath === void 0 || errSchemaPath === void 0 || topSchemaRef === void 0) throw new Error("\"schemaPath\", \"errSchemaPath\" and \"topSchemaRef\" are required with \"schema\"");
			return {
				schema,
				schemaPath,
				topSchemaRef,
				errSchemaPath
			};
		}
		throw new Error("either \"keyword\" or \"schema\" must be passed");
	}
	exports.getSubschema = getSubschema;
	function extendSubschemaData(subschema, it, { dataProp, dataPropType: dpType, data, dataTypes, propertyName }) {
		if (data !== void 0 && dataProp !== void 0) throw new Error("both \"data\" and \"dataProp\" passed, only one allowed");
		const { gen } = it;
		if (dataProp !== void 0) {
			const { errorPath, dataPathArr, opts } = it;
			dataContextProps(gen.let("data", (0, codegen_1._)`${it.data}${(0, codegen_1.getProperty)(dataProp)}`, true));
			subschema.errorPath = (0, codegen_1.str)`${errorPath}${(0, util_1.getErrorPath)(dataProp, dpType, opts.jsPropertySyntax)}`;
			subschema.parentDataProperty = (0, codegen_1._)`${dataProp}`;
			subschema.dataPathArr = [...dataPathArr, subschema.parentDataProperty];
		}
		if (data !== void 0) {
			dataContextProps(data instanceof codegen_1.Name ? data : gen.let("data", data, true));
			if (propertyName !== void 0) subschema.propertyName = propertyName;
		}
		if (dataTypes) subschema.dataTypes = dataTypes;
		function dataContextProps(_nextData) {
			subschema.data = _nextData;
			subschema.dataLevel = it.dataLevel + 1;
			subschema.dataTypes = [];
			it.definedProperties = /* @__PURE__ */ new Set();
			subschema.parentData = it.data;
			subschema.dataNames = [...it.dataNames, _nextData];
		}
	}
	exports.extendSubschemaData = extendSubschemaData;
	function extendSubschemaMode(subschema, { jtdDiscriminator, jtdMetadata, compositeRule, createErrors, allErrors }) {
		if (compositeRule !== void 0) subschema.compositeRule = compositeRule;
		if (createErrors !== void 0) subschema.createErrors = createErrors;
		if (allErrors !== void 0) subschema.allErrors = allErrors;
		subschema.jtdDiscriminator = jtdDiscriminator;
		subschema.jtdMetadata = jtdMetadata;
	}
	exports.extendSubschemaMode = extendSubschemaMode;
}));
//#endregion
//#region node_modules/fast-deep-equal/index.js
var require_fast_deep_equal = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	module.exports = function equal(a, b) {
		if (a === b) return true;
		if (a && b && typeof a == "object" && typeof b == "object") {
			if (a.constructor !== b.constructor) return false;
			var length, i, keys;
			if (Array.isArray(a)) {
				length = a.length;
				if (length != b.length) return false;
				for (i = length; i-- !== 0;) if (!equal(a[i], b[i])) return false;
				return true;
			}
			if (a.constructor === RegExp) return a.source === b.source && a.flags === b.flags;
			if (a.valueOf !== Object.prototype.valueOf) return a.valueOf() === b.valueOf();
			if (a.toString !== Object.prototype.toString) return a.toString() === b.toString();
			keys = Object.keys(a);
			length = keys.length;
			if (length !== Object.keys(b).length) return false;
			for (i = length; i-- !== 0;) if (!Object.prototype.hasOwnProperty.call(b, keys[i])) return false;
			for (i = length; i-- !== 0;) {
				var key = keys[i];
				if (!equal(a[key], b[key])) return false;
			}
			return true;
		}
		return a !== a && b !== b;
	};
}));
//#endregion
//#region node_modules/json-schema-traverse/index.js
var require_json_schema_traverse = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var traverse = module.exports = function(schema, opts, cb) {
		if (typeof opts == "function") {
			cb = opts;
			opts = {};
		}
		cb = opts.cb || cb;
		var pre = typeof cb == "function" ? cb : cb.pre || function() {};
		var post = cb.post || function() {};
		_traverse(opts, pre, post, schema, "", schema);
	};
	traverse.keywords = {
		additionalItems: true,
		items: true,
		contains: true,
		additionalProperties: true,
		propertyNames: true,
		not: true,
		if: true,
		then: true,
		else: true
	};
	traverse.arrayKeywords = {
		items: true,
		allOf: true,
		anyOf: true,
		oneOf: true
	};
	traverse.propsKeywords = {
		$defs: true,
		definitions: true,
		properties: true,
		patternProperties: true,
		dependencies: true
	};
	traverse.skipKeywords = {
		default: true,
		enum: true,
		const: true,
		required: true,
		maximum: true,
		minimum: true,
		exclusiveMaximum: true,
		exclusiveMinimum: true,
		multipleOf: true,
		maxLength: true,
		minLength: true,
		pattern: true,
		format: true,
		maxItems: true,
		minItems: true,
		uniqueItems: true,
		maxProperties: true,
		minProperties: true
	};
	function _traverse(opts, pre, post, schema, jsonPtr, rootSchema, parentJsonPtr, parentKeyword, parentSchema, keyIndex) {
		if (schema && typeof schema == "object" && !Array.isArray(schema)) {
			pre(schema, jsonPtr, rootSchema, parentJsonPtr, parentKeyword, parentSchema, keyIndex);
			for (var key in schema) {
				var sch = schema[key];
				if (Array.isArray(sch)) {
					if (key in traverse.arrayKeywords) for (var i = 0; i < sch.length; i++) _traverse(opts, pre, post, sch[i], jsonPtr + "/" + key + "/" + i, rootSchema, jsonPtr, key, schema, i);
				} else if (key in traverse.propsKeywords) {
					if (sch && typeof sch == "object") for (var prop in sch) _traverse(opts, pre, post, sch[prop], jsonPtr + "/" + key + "/" + escapeJsonPtr(prop), rootSchema, jsonPtr, key, schema, prop);
				} else if (key in traverse.keywords || opts.allKeys && !(key in traverse.skipKeywords)) _traverse(opts, pre, post, sch, jsonPtr + "/" + key, rootSchema, jsonPtr, key, schema);
			}
			post(schema, jsonPtr, rootSchema, parentJsonPtr, parentKeyword, parentSchema, keyIndex);
		}
	}
	function escapeJsonPtr(str) {
		return str.replace(/~/g, "~0").replace(/\//g, "~1");
	}
}));
//#endregion
//#region node_modules/ajv/dist/compile/resolve.js
var require_resolve = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.getSchemaRefs = exports.resolveUrl = exports.normalizeId = exports._getFullPath = exports.getFullPath = exports.inlineRef = void 0;
	var util_1 = require_util();
	var equal = require_fast_deep_equal();
	var traverse = require_json_schema_traverse();
	var SIMPLE_INLINED = /* @__PURE__ */ new Set([
		"type",
		"format",
		"pattern",
		"maxLength",
		"minLength",
		"maxProperties",
		"minProperties",
		"maxItems",
		"minItems",
		"maximum",
		"minimum",
		"uniqueItems",
		"multipleOf",
		"required",
		"enum",
		"const"
	]);
	function inlineRef(schema, limit = true) {
		if (typeof schema == "boolean") return true;
		if (limit === true) return !hasRef(schema);
		if (!limit) return false;
		return countKeys(schema) <= limit;
	}
	exports.inlineRef = inlineRef;
	var REF_KEYWORDS = /* @__PURE__ */ new Set([
		"$ref",
		"$recursiveRef",
		"$recursiveAnchor",
		"$dynamicRef",
		"$dynamicAnchor"
	]);
	function hasRef(schema) {
		for (const key in schema) {
			if (REF_KEYWORDS.has(key)) return true;
			const sch = schema[key];
			if (Array.isArray(sch) && sch.some(hasRef)) return true;
			if (typeof sch == "object" && hasRef(sch)) return true;
		}
		return false;
	}
	function countKeys(schema) {
		let count = 0;
		for (const key in schema) {
			if (key === "$ref") return Infinity;
			count++;
			if (SIMPLE_INLINED.has(key)) continue;
			if (typeof schema[key] == "object") (0, util_1.eachItem)(schema[key], (sch) => count += countKeys(sch));
			if (count === Infinity) return Infinity;
		}
		return count;
	}
	function getFullPath(resolver, id = "", normalize) {
		if (normalize !== false) id = normalizeId(id);
		return _getFullPath(resolver, resolver.parse(id));
	}
	exports.getFullPath = getFullPath;
	function _getFullPath(resolver, p) {
		return resolver.serialize(p).split("#")[0] + "#";
	}
	exports._getFullPath = _getFullPath;
	var TRAILING_SLASH_HASH = /#\/?$/;
	function normalizeId(id) {
		return id ? id.replace(TRAILING_SLASH_HASH, "") : "";
	}
	exports.normalizeId = normalizeId;
	function resolveUrl(resolver, baseId, id) {
		id = normalizeId(id);
		return resolver.resolve(baseId, id);
	}
	exports.resolveUrl = resolveUrl;
	var ANCHOR = /^[a-z_][-a-z0-9._]*$/i;
	function getSchemaRefs(schema, baseId) {
		if (typeof schema == "boolean") return {};
		const { schemaId, uriResolver } = this.opts;
		const schId = normalizeId(schema[schemaId] || baseId);
		const baseIds = { "": schId };
		const pathPrefix = getFullPath(uriResolver, schId, false);
		const localRefs = {};
		const schemaRefs = /* @__PURE__ */ new Set();
		traverse(schema, { allKeys: true }, (sch, jsonPtr, _, parentJsonPtr) => {
			if (parentJsonPtr === void 0) return;
			const fullPath = pathPrefix + jsonPtr;
			let innerBaseId = baseIds[parentJsonPtr];
			if (typeof sch[schemaId] == "string") innerBaseId = addRef.call(this, sch[schemaId]);
			addAnchor.call(this, sch.$anchor);
			addAnchor.call(this, sch.$dynamicAnchor);
			baseIds[jsonPtr] = innerBaseId;
			function addRef(ref) {
				const _resolve = this.opts.uriResolver.resolve;
				ref = normalizeId(innerBaseId ? _resolve(innerBaseId, ref) : ref);
				if (schemaRefs.has(ref)) throw ambiguos(ref);
				schemaRefs.add(ref);
				let schOrRef = this.refs[ref];
				if (typeof schOrRef == "string") schOrRef = this.refs[schOrRef];
				if (typeof schOrRef == "object") checkAmbiguosRef(sch, schOrRef.schema, ref);
				else if (ref !== normalizeId(fullPath)) {
					if (ref[0] === "#") {
						checkAmbiguosRef(sch, localRefs[ref], ref);
						localRefs[ref] = sch;
					} else this.refs[ref] = fullPath;
				}
				return ref;
			}
			function addAnchor(anchor) {
				if (typeof anchor == "string") {
					if (!ANCHOR.test(anchor)) throw new Error(`invalid anchor "${anchor}"`);
					addRef.call(this, `#${anchor}`);
				}
			}
		});
		return localRefs;
		function checkAmbiguosRef(sch1, sch2, ref) {
			if (sch2 !== void 0 && !equal(sch1, sch2)) throw ambiguos(ref);
		}
		function ambiguos(ref) {
			return /* @__PURE__ */ new Error(`reference "${ref}" resolves to more than one schema`);
		}
	}
	exports.getSchemaRefs = getSchemaRefs;
}));
//#endregion
//#region node_modules/ajv/dist/compile/validate/index.js
var require_validate = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.getData = exports.KeywordCxt = exports.validateFunctionCode = void 0;
	var boolSchema_1 = require_boolSchema();
	var dataType_1 = require_dataType();
	var applicability_1 = require_applicability();
	var dataType_2 = require_dataType();
	var defaults_1 = require_defaults();
	var keyword_1 = require_keyword();
	var subschema_1 = require_subschema();
	var codegen_1 = require_codegen();
	var names_1 = require_names();
	var resolve_1 = require_resolve();
	var util_1 = require_util();
	var errors_1 = require_errors();
	function validateFunctionCode(it) {
		if (isSchemaObj(it)) {
			checkKeywords(it);
			if (schemaCxtHasRules(it)) {
				topSchemaObjCode(it);
				return;
			}
		}
		validateFunction(it, () => (0, boolSchema_1.topBoolOrEmptySchema)(it));
	}
	exports.validateFunctionCode = validateFunctionCode;
	function validateFunction({ gen, validateName, schema, schemaEnv, opts }, body) {
		if (opts.code.es5) gen.func(validateName, (0, codegen_1._)`${names_1.default.data}, ${names_1.default.valCxt}`, schemaEnv.$async, () => {
			gen.code((0, codegen_1._)`"use strict"; ${funcSourceUrl(schema, opts)}`);
			destructureValCxtES5(gen, opts);
			gen.code(body);
		});
		else gen.func(validateName, (0, codegen_1._)`${names_1.default.data}, ${destructureValCxt(opts)}`, schemaEnv.$async, () => gen.code(funcSourceUrl(schema, opts)).code(body));
	}
	function destructureValCxt(opts) {
		return (0, codegen_1._)`{${names_1.default.instancePath}="", ${names_1.default.parentData}, ${names_1.default.parentDataProperty}, ${names_1.default.rootData}=${names_1.default.data}${opts.dynamicRef ? (0, codegen_1._)`, ${names_1.default.dynamicAnchors}={}` : codegen_1.nil}}={}`;
	}
	function destructureValCxtES5(gen, opts) {
		gen.if(names_1.default.valCxt, () => {
			gen.var(names_1.default.instancePath, (0, codegen_1._)`${names_1.default.valCxt}.${names_1.default.instancePath}`);
			gen.var(names_1.default.parentData, (0, codegen_1._)`${names_1.default.valCxt}.${names_1.default.parentData}`);
			gen.var(names_1.default.parentDataProperty, (0, codegen_1._)`${names_1.default.valCxt}.${names_1.default.parentDataProperty}`);
			gen.var(names_1.default.rootData, (0, codegen_1._)`${names_1.default.valCxt}.${names_1.default.rootData}`);
			if (opts.dynamicRef) gen.var(names_1.default.dynamicAnchors, (0, codegen_1._)`${names_1.default.valCxt}.${names_1.default.dynamicAnchors}`);
		}, () => {
			gen.var(names_1.default.instancePath, (0, codegen_1._)`""`);
			gen.var(names_1.default.parentData, (0, codegen_1._)`undefined`);
			gen.var(names_1.default.parentDataProperty, (0, codegen_1._)`undefined`);
			gen.var(names_1.default.rootData, names_1.default.data);
			if (opts.dynamicRef) gen.var(names_1.default.dynamicAnchors, (0, codegen_1._)`{}`);
		});
	}
	function topSchemaObjCode(it) {
		const { schema, opts, gen } = it;
		validateFunction(it, () => {
			if (opts.$comment && schema.$comment) commentKeyword(it);
			checkNoDefault(it);
			gen.let(names_1.default.vErrors, null);
			gen.let(names_1.default.errors, 0);
			if (opts.unevaluated) resetEvaluated(it);
			typeAndKeywords(it);
			returnResults(it);
		});
	}
	function resetEvaluated(it) {
		const { gen, validateName } = it;
		it.evaluated = gen.const("evaluated", (0, codegen_1._)`${validateName}.evaluated`);
		gen.if((0, codegen_1._)`${it.evaluated}.dynamicProps`, () => gen.assign((0, codegen_1._)`${it.evaluated}.props`, (0, codegen_1._)`undefined`));
		gen.if((0, codegen_1._)`${it.evaluated}.dynamicItems`, () => gen.assign((0, codegen_1._)`${it.evaluated}.items`, (0, codegen_1._)`undefined`));
	}
	function funcSourceUrl(schema, opts) {
		const schId = typeof schema == "object" && schema[opts.schemaId];
		return schId && (opts.code.source || opts.code.process) ? (0, codegen_1._)`/*# sourceURL=${schId} */` : codegen_1.nil;
	}
	function subschemaCode(it, valid) {
		if (isSchemaObj(it)) {
			checkKeywords(it);
			if (schemaCxtHasRules(it)) {
				subSchemaObjCode(it, valid);
				return;
			}
		}
		(0, boolSchema_1.boolOrEmptySchema)(it, valid);
	}
	function schemaCxtHasRules({ schema, self }) {
		if (typeof schema == "boolean") return !schema;
		for (const key in schema) if (self.RULES.all[key]) return true;
		return false;
	}
	function isSchemaObj(it) {
		return typeof it.schema != "boolean";
	}
	function subSchemaObjCode(it, valid) {
		const { schema, gen, opts } = it;
		if (opts.$comment && schema.$comment) commentKeyword(it);
		updateContext(it);
		checkAsyncSchema(it);
		const errsCount = gen.const("_errs", names_1.default.errors);
		typeAndKeywords(it, errsCount);
		gen.var(valid, (0, codegen_1._)`${errsCount} === ${names_1.default.errors}`);
	}
	function checkKeywords(it) {
		(0, util_1.checkUnknownRules)(it);
		checkRefsAndKeywords(it);
	}
	function typeAndKeywords(it, errsCount) {
		if (it.opts.jtd) return schemaKeywords(it, [], false, errsCount);
		const types = (0, dataType_1.getSchemaTypes)(it.schema);
		schemaKeywords(it, types, !(0, dataType_1.coerceAndCheckDataType)(it, types), errsCount);
	}
	function checkRefsAndKeywords(it) {
		const { schema, errSchemaPath, opts, self } = it;
		if (schema.$ref && opts.ignoreKeywordsWithRef && (0, util_1.schemaHasRulesButRef)(schema, self.RULES)) self.logger.warn(`$ref: keywords ignored in schema at path "${errSchemaPath}"`);
	}
	function checkNoDefault(it) {
		const { schema, opts } = it;
		if (schema.default !== void 0 && opts.useDefaults && opts.strictSchema) (0, util_1.checkStrictMode)(it, "default is ignored in the schema root");
	}
	function updateContext(it) {
		const schId = it.schema[it.opts.schemaId];
		if (schId) it.baseId = (0, resolve_1.resolveUrl)(it.opts.uriResolver, it.baseId, schId);
	}
	function checkAsyncSchema(it) {
		if (it.schema.$async && !it.schemaEnv.$async) throw new Error("async schema in sync schema");
	}
	function commentKeyword({ gen, schemaEnv, schema, errSchemaPath, opts }) {
		const msg = schema.$comment;
		if (opts.$comment === true) gen.code((0, codegen_1._)`${names_1.default.self}.logger.log(${msg})`);
		else if (typeof opts.$comment == "function") {
			const schemaPath = (0, codegen_1.str)`${errSchemaPath}/$comment`;
			const rootName = gen.scopeValue("root", { ref: schemaEnv.root });
			gen.code((0, codegen_1._)`${names_1.default.self}.opts.$comment(${msg}, ${schemaPath}, ${rootName}.schema)`);
		}
	}
	function returnResults(it) {
		const { gen, schemaEnv, validateName, ValidationError, opts } = it;
		if (schemaEnv.$async) gen.if((0, codegen_1._)`${names_1.default.errors} === 0`, () => gen.return(names_1.default.data), () => gen.throw((0, codegen_1._)`new ${ValidationError}(${names_1.default.vErrors})`));
		else {
			gen.assign((0, codegen_1._)`${validateName}.errors`, names_1.default.vErrors);
			if (opts.unevaluated) assignEvaluated(it);
			gen.return((0, codegen_1._)`${names_1.default.errors} === 0`);
		}
	}
	function assignEvaluated({ gen, evaluated, props, items }) {
		if (props instanceof codegen_1.Name) gen.assign((0, codegen_1._)`${evaluated}.props`, props);
		if (items instanceof codegen_1.Name) gen.assign((0, codegen_1._)`${evaluated}.items`, items);
	}
	function schemaKeywords(it, types, typeErrors, errsCount) {
		const { gen, schema, data, allErrors, opts, self } = it;
		const { RULES } = self;
		if (schema.$ref && (opts.ignoreKeywordsWithRef || !(0, util_1.schemaHasRulesButRef)(schema, RULES))) {
			gen.block(() => keywordCode(it, "$ref", RULES.all.$ref.definition));
			return;
		}
		if (!opts.jtd) checkStrictTypes(it, types);
		gen.block(() => {
			for (const group of RULES.rules) groupKeywords(group);
			groupKeywords(RULES.post);
		});
		function groupKeywords(group) {
			if (!(0, applicability_1.shouldUseGroup)(schema, group)) return;
			if (group.type) {
				gen.if((0, dataType_2.checkDataType)(group.type, data, opts.strictNumbers));
				iterateKeywords(it, group);
				if (types.length === 1 && types[0] === group.type && typeErrors) {
					gen.else();
					(0, dataType_2.reportTypeError)(it);
				}
				gen.endIf();
			} else iterateKeywords(it, group);
			if (!allErrors) gen.if((0, codegen_1._)`${names_1.default.errors} === ${errsCount || 0}`);
		}
	}
	function iterateKeywords(it, group) {
		const { gen, schema, opts: { useDefaults } } = it;
		if (useDefaults) (0, defaults_1.assignDefaults)(it, group.type);
		gen.block(() => {
			for (const rule of group.rules) if ((0, applicability_1.shouldUseRule)(schema, rule)) keywordCode(it, rule.keyword, rule.definition, group.type);
		});
	}
	function checkStrictTypes(it, types) {
		if (it.schemaEnv.meta || !it.opts.strictTypes) return;
		checkContextTypes(it, types);
		if (!it.opts.allowUnionTypes) checkMultipleTypes(it, types);
		checkKeywordTypes(it, it.dataTypes);
	}
	function checkContextTypes(it, types) {
		if (!types.length) return;
		if (!it.dataTypes.length) {
			it.dataTypes = types;
			return;
		}
		types.forEach((t) => {
			if (!includesType(it.dataTypes, t)) strictTypesError(it, `type "${t}" not allowed by context "${it.dataTypes.join(",")}"`);
		});
		narrowSchemaTypes(it, types);
	}
	function checkMultipleTypes(it, ts) {
		if (ts.length > 1 && !(ts.length === 2 && ts.includes("null"))) strictTypesError(it, "use allowUnionTypes to allow union type keyword");
	}
	function checkKeywordTypes(it, ts) {
		const rules = it.self.RULES.all;
		for (const keyword in rules) {
			const rule = rules[keyword];
			if (typeof rule == "object" && (0, applicability_1.shouldUseRule)(it.schema, rule)) {
				const { type } = rule.definition;
				if (type.length && !type.some((t) => hasApplicableType(ts, t))) strictTypesError(it, `missing type "${type.join(",")}" for keyword "${keyword}"`);
			}
		}
	}
	function hasApplicableType(schTs, kwdT) {
		return schTs.includes(kwdT) || kwdT === "number" && schTs.includes("integer");
	}
	function includesType(ts, t) {
		return ts.includes(t) || t === "integer" && ts.includes("number");
	}
	function narrowSchemaTypes(it, withTypes) {
		const ts = [];
		for (const t of it.dataTypes) if (includesType(withTypes, t)) ts.push(t);
		else if (withTypes.includes("integer") && t === "number") ts.push("integer");
		it.dataTypes = ts;
	}
	function strictTypesError(it, msg) {
		const schemaPath = it.schemaEnv.baseId + it.errSchemaPath;
		msg += ` at "${schemaPath}" (strictTypes)`;
		(0, util_1.checkStrictMode)(it, msg, it.opts.strictTypes);
	}
	var KeywordCxt = class {
		constructor(it, def, keyword) {
			(0, keyword_1.validateKeywordUsage)(it, def, keyword);
			this.gen = it.gen;
			this.allErrors = it.allErrors;
			this.keyword = keyword;
			this.data = it.data;
			this.schema = it.schema[keyword];
			this.$data = def.$data && it.opts.$data && this.schema && this.schema.$data;
			this.schemaValue = (0, util_1.schemaRefOrVal)(it, this.schema, keyword, this.$data);
			this.schemaType = def.schemaType;
			this.parentSchema = it.schema;
			this.params = {};
			this.it = it;
			this.def = def;
			if (this.$data) this.schemaCode = it.gen.const("vSchema", getData(this.$data, it));
			else {
				this.schemaCode = this.schemaValue;
				if (!(0, keyword_1.validSchemaType)(this.schema, def.schemaType, def.allowUndefined)) throw new Error(`${keyword} value must be ${JSON.stringify(def.schemaType)}`);
			}
			if ("code" in def ? def.trackErrors : def.errors !== false) this.errsCount = it.gen.const("_errs", names_1.default.errors);
		}
		result(condition, successAction, failAction) {
			this.failResult((0, codegen_1.not)(condition), successAction, failAction);
		}
		failResult(condition, successAction, failAction) {
			this.gen.if(condition);
			if (failAction) failAction();
			else this.error();
			if (successAction) {
				this.gen.else();
				successAction();
				if (this.allErrors) this.gen.endIf();
			} else if (this.allErrors) this.gen.endIf();
			else this.gen.else();
		}
		pass(condition, failAction) {
			this.failResult((0, codegen_1.not)(condition), void 0, failAction);
		}
		fail(condition) {
			if (condition === void 0) {
				this.error();
				if (!this.allErrors) this.gen.if(false);
				return;
			}
			this.gen.if(condition);
			this.error();
			if (this.allErrors) this.gen.endIf();
			else this.gen.else();
		}
		fail$data(condition) {
			if (!this.$data) return this.fail(condition);
			const { schemaCode } = this;
			this.fail((0, codegen_1._)`${schemaCode} !== undefined && (${(0, codegen_1.or)(this.invalid$data(), condition)})`);
		}
		error(append, errorParams, errorPaths) {
			if (errorParams) {
				this.setParams(errorParams);
				this._error(append, errorPaths);
				this.setParams({});
				return;
			}
			this._error(append, errorPaths);
		}
		_error(append, errorPaths) {
			(append ? errors_1.reportExtraError : errors_1.reportError)(this, this.def.error, errorPaths);
		}
		$dataError() {
			(0, errors_1.reportError)(this, this.def.$dataError || errors_1.keyword$DataError);
		}
		reset() {
			if (this.errsCount === void 0) throw new Error("add \"trackErrors\" to keyword definition");
			(0, errors_1.resetErrorsCount)(this.gen, this.errsCount);
		}
		ok(cond) {
			if (!this.allErrors) this.gen.if(cond);
		}
		setParams(obj, assign) {
			if (assign) Object.assign(this.params, obj);
			else this.params = obj;
		}
		block$data(valid, codeBlock, $dataValid = codegen_1.nil) {
			this.gen.block(() => {
				this.check$data(valid, $dataValid);
				codeBlock();
			});
		}
		check$data(valid = codegen_1.nil, $dataValid = codegen_1.nil) {
			if (!this.$data) return;
			const { gen, schemaCode, schemaType, def } = this;
			gen.if((0, codegen_1.or)((0, codegen_1._)`${schemaCode} === undefined`, $dataValid));
			if (valid !== codegen_1.nil) gen.assign(valid, true);
			if (schemaType.length || def.validateSchema) {
				gen.elseIf(this.invalid$data());
				this.$dataError();
				if (valid !== codegen_1.nil) gen.assign(valid, false);
			}
			gen.else();
		}
		invalid$data() {
			const { gen, schemaCode, schemaType, def, it } = this;
			return (0, codegen_1.or)(wrong$DataType(), invalid$DataSchema());
			function wrong$DataType() {
				if (schemaType.length) {
					/* istanbul ignore if */
					if (!(schemaCode instanceof codegen_1.Name)) throw new Error("ajv implementation error");
					const st = Array.isArray(schemaType) ? schemaType : [schemaType];
					return (0, codegen_1._)`${(0, dataType_2.checkDataTypes)(st, schemaCode, it.opts.strictNumbers, dataType_2.DataType.Wrong)}`;
				}
				return codegen_1.nil;
			}
			function invalid$DataSchema() {
				if (def.validateSchema) {
					const validateSchemaRef = gen.scopeValue("validate$data", { ref: def.validateSchema });
					return (0, codegen_1._)`!${validateSchemaRef}(${schemaCode})`;
				}
				return codegen_1.nil;
			}
		}
		subschema(appl, valid) {
			const subschema = (0, subschema_1.getSubschema)(this.it, appl);
			(0, subschema_1.extendSubschemaData)(subschema, this.it, appl);
			(0, subschema_1.extendSubschemaMode)(subschema, appl);
			const nextContext = {
				...this.it,
				...subschema,
				items: void 0,
				props: void 0
			};
			subschemaCode(nextContext, valid);
			return nextContext;
		}
		mergeEvaluated(schemaCxt, toName) {
			const { it, gen } = this;
			if (!it.opts.unevaluated) return;
			if (it.props !== true && schemaCxt.props !== void 0) it.props = util_1.mergeEvaluated.props(gen, schemaCxt.props, it.props, toName);
			if (it.items !== true && schemaCxt.items !== void 0) it.items = util_1.mergeEvaluated.items(gen, schemaCxt.items, it.items, toName);
		}
		mergeValidEvaluated(schemaCxt, valid) {
			const { it, gen } = this;
			if (it.opts.unevaluated && (it.props !== true || it.items !== true)) {
				gen.if(valid, () => this.mergeEvaluated(schemaCxt, codegen_1.Name));
				return true;
			}
		}
	};
	exports.KeywordCxt = KeywordCxt;
	function keywordCode(it, keyword, def, ruleType) {
		const cxt = new KeywordCxt(it, def, keyword);
		if ("code" in def) def.code(cxt, ruleType);
		else if (cxt.$data && def.validate) (0, keyword_1.funcKeywordCode)(cxt, def);
		else if ("macro" in def) (0, keyword_1.macroKeywordCode)(cxt, def);
		else if (def.compile || def.validate) (0, keyword_1.funcKeywordCode)(cxt, def);
	}
	var JSON_POINTER = /^\/(?:[^~]|~0|~1)*$/;
	var RELATIVE_JSON_POINTER = /^([0-9]+)(#|\/(?:[^~]|~0|~1)*)?$/;
	function getData($data, { dataLevel, dataNames, dataPathArr }) {
		let jsonPointer;
		let data;
		if ($data === "") return names_1.default.rootData;
		if ($data[0] === "/") {
			if (!JSON_POINTER.test($data)) throw new Error(`Invalid JSON-pointer: ${$data}`);
			jsonPointer = $data;
			data = names_1.default.rootData;
		} else {
			const matches = RELATIVE_JSON_POINTER.exec($data);
			if (!matches) throw new Error(`Invalid JSON-pointer: ${$data}`);
			const up = +matches[1];
			jsonPointer = matches[2];
			if (jsonPointer === "#") {
				if (up >= dataLevel) throw new Error(errorMsg("property/index", up));
				return dataPathArr[dataLevel - up];
			}
			if (up > dataLevel) throw new Error(errorMsg("data", up));
			data = dataNames[dataLevel - up];
			if (!jsonPointer) return data;
		}
		let expr = data;
		const segments = jsonPointer.split("/");
		for (const segment of segments) if (segment) {
			data = (0, codegen_1._)`${data}${(0, codegen_1.getProperty)((0, util_1.unescapeJsonPointer)(segment))}`;
			expr = (0, codegen_1._)`${expr} && ${data}`;
		}
		return expr;
		function errorMsg(pointerType, up) {
			return `Cannot access ${pointerType} ${up} levels up, current level is ${dataLevel}`;
		}
	}
	exports.getData = getData;
}));
//#endregion
//#region node_modules/ajv/dist/runtime/validation_error.js
var require_validation_error = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var ValidationError = class extends Error {
		constructor(errors) {
			super("validation failed");
			this.errors = errors;
			this.ajv = this.validation = true;
		}
	};
	exports.default = ValidationError;
}));
//#endregion
//#region node_modules/ajv/dist/compile/ref_error.js
var require_ref_error = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var resolve_1 = require_resolve();
	var MissingRefError = class extends Error {
		constructor(resolver, baseId, ref, msg) {
			super(msg || `can't resolve reference ${ref} from id ${baseId}`);
			this.missingRef = (0, resolve_1.resolveUrl)(resolver, baseId, ref);
			this.missingSchema = (0, resolve_1.normalizeId)((0, resolve_1.getFullPath)(resolver, this.missingRef));
		}
	};
	exports.default = MissingRefError;
}));
//#endregion
//#region node_modules/ajv/dist/compile/index.js
var require_compile = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.resolveSchema = exports.getCompilingSchema = exports.resolveRef = exports.compileSchema = exports.SchemaEnv = void 0;
	var codegen_1 = require_codegen();
	var validation_error_1 = require_validation_error();
	var names_1 = require_names();
	var resolve_1 = require_resolve();
	var util_1 = require_util();
	var validate_1 = require_validate();
	var SchemaEnv = class {
		constructor(env) {
			var _a;
			this.refs = {};
			this.dynamicAnchors = {};
			let schema;
			if (typeof env.schema == "object") schema = env.schema;
			this.schema = env.schema;
			this.schemaId = env.schemaId;
			this.root = env.root || this;
			this.baseId = (_a = env.baseId) !== null && _a !== void 0 ? _a : (0, resolve_1.normalizeId)(schema === null || schema === void 0 ? void 0 : schema[env.schemaId || "$id"]);
			this.schemaPath = env.schemaPath;
			this.localRefs = env.localRefs;
			this.meta = env.meta;
			this.$async = schema === null || schema === void 0 ? void 0 : schema.$async;
			this.refs = {};
		}
	};
	exports.SchemaEnv = SchemaEnv;
	function compileSchema(sch) {
		const _sch = getCompilingSchema.call(this, sch);
		if (_sch) return _sch;
		const rootId = (0, resolve_1.getFullPath)(this.opts.uriResolver, sch.root.baseId);
		const { es5, lines } = this.opts.code;
		const { ownProperties } = this.opts;
		const gen = new codegen_1.CodeGen(this.scope, {
			es5,
			lines,
			ownProperties
		});
		let _ValidationError;
		if (sch.$async) _ValidationError = gen.scopeValue("Error", {
			ref: validation_error_1.default,
			code: (0, codegen_1._)`require("ajv/dist/runtime/validation_error").default`
		});
		const validateName = gen.scopeName("validate");
		sch.validateName = validateName;
		const schemaCxt = {
			gen,
			allErrors: this.opts.allErrors,
			data: names_1.default.data,
			parentData: names_1.default.parentData,
			parentDataProperty: names_1.default.parentDataProperty,
			dataNames: [names_1.default.data],
			dataPathArr: [codegen_1.nil],
			dataLevel: 0,
			dataTypes: [],
			definedProperties: /* @__PURE__ */ new Set(),
			topSchemaRef: gen.scopeValue("schema", this.opts.code.source === true ? {
				ref: sch.schema,
				code: (0, codegen_1.stringify)(sch.schema)
			} : { ref: sch.schema }),
			validateName,
			ValidationError: _ValidationError,
			schema: sch.schema,
			schemaEnv: sch,
			rootId,
			baseId: sch.baseId || rootId,
			schemaPath: codegen_1.nil,
			errSchemaPath: sch.schemaPath || (this.opts.jtd ? "" : "#"),
			errorPath: (0, codegen_1._)`""`,
			opts: this.opts,
			self: this
		};
		let sourceCode;
		try {
			this._compilations.add(sch);
			(0, validate_1.validateFunctionCode)(schemaCxt);
			gen.optimize(this.opts.code.optimize);
			const validateCode = gen.toString();
			sourceCode = `${gen.scopeRefs(names_1.default.scope)}return ${validateCode}`;
			if (this.opts.code.process) sourceCode = this.opts.code.process(sourceCode, sch);
			const validate = new Function(`${names_1.default.self}`, `${names_1.default.scope}`, sourceCode)(this, this.scope.get());
			this.scope.value(validateName, { ref: validate });
			validate.errors = null;
			validate.schema = sch.schema;
			validate.schemaEnv = sch;
			if (sch.$async) validate.$async = true;
			if (this.opts.code.source === true) validate.source = {
				validateName,
				validateCode,
				scopeValues: gen._values
			};
			if (this.opts.unevaluated) {
				const { props, items } = schemaCxt;
				validate.evaluated = {
					props: props instanceof codegen_1.Name ? void 0 : props,
					items: items instanceof codegen_1.Name ? void 0 : items,
					dynamicProps: props instanceof codegen_1.Name,
					dynamicItems: items instanceof codegen_1.Name
				};
				if (validate.source) validate.source.evaluated = (0, codegen_1.stringify)(validate.evaluated);
			}
			sch.validate = validate;
			return sch;
		} catch (e) {
			delete sch.validate;
			delete sch.validateName;
			if (sourceCode) this.logger.error("Error compiling schema, function code:", sourceCode);
			throw e;
		} finally {
			this._compilations.delete(sch);
		}
	}
	exports.compileSchema = compileSchema;
	function resolveRef(root, baseId, ref) {
		var _a;
		ref = (0, resolve_1.resolveUrl)(this.opts.uriResolver, baseId, ref);
		const schOrFunc = root.refs[ref];
		if (schOrFunc) return schOrFunc;
		let _sch = resolve.call(this, root, ref);
		if (_sch === void 0) {
			const schema = (_a = root.localRefs) === null || _a === void 0 ? void 0 : _a[ref];
			const { schemaId } = this.opts;
			if (schema) _sch = new SchemaEnv({
				schema,
				schemaId,
				root,
				baseId
			});
		}
		if (_sch === void 0) return;
		return root.refs[ref] = inlineOrCompile.call(this, _sch);
	}
	exports.resolveRef = resolveRef;
	function inlineOrCompile(sch) {
		if ((0, resolve_1.inlineRef)(sch.schema, this.opts.inlineRefs)) return sch.schema;
		return sch.validate ? sch : compileSchema.call(this, sch);
	}
	function getCompilingSchema(schEnv) {
		for (const sch of this._compilations) if (sameSchemaEnv(sch, schEnv)) return sch;
	}
	exports.getCompilingSchema = getCompilingSchema;
	function sameSchemaEnv(s1, s2) {
		return s1.schema === s2.schema && s1.root === s2.root && s1.baseId === s2.baseId;
	}
	function resolve(root, ref) {
		let sch;
		while (typeof (sch = this.refs[ref]) == "string") ref = sch;
		return sch || this.schemas[ref] || resolveSchema.call(this, root, ref);
	}
	function resolveSchema(root, ref) {
		const p = this.opts.uriResolver.parse(ref);
		const refPath = (0, resolve_1._getFullPath)(this.opts.uriResolver, p);
		let baseId = (0, resolve_1.getFullPath)(this.opts.uriResolver, root.baseId, void 0);
		if (Object.keys(root.schema).length > 0 && refPath === baseId) return getJsonPointer.call(this, p, root);
		const id = (0, resolve_1.normalizeId)(refPath);
		const schOrRef = this.refs[id] || this.schemas[id];
		if (typeof schOrRef == "string") {
			const sch = resolveSchema.call(this, root, schOrRef);
			if (typeof (sch === null || sch === void 0 ? void 0 : sch.schema) !== "object") return;
			return getJsonPointer.call(this, p, sch);
		}
		if (typeof (schOrRef === null || schOrRef === void 0 ? void 0 : schOrRef.schema) !== "object") return;
		if (!schOrRef.validate) compileSchema.call(this, schOrRef);
		if (id === (0, resolve_1.normalizeId)(ref)) {
			const { schema } = schOrRef;
			const { schemaId } = this.opts;
			const schId = schema[schemaId];
			if (schId) baseId = (0, resolve_1.resolveUrl)(this.opts.uriResolver, baseId, schId);
			return new SchemaEnv({
				schema,
				schemaId,
				root,
				baseId
			});
		}
		return getJsonPointer.call(this, p, schOrRef);
	}
	exports.resolveSchema = resolveSchema;
	var PREVENT_SCOPE_CHANGE = /* @__PURE__ */ new Set([
		"properties",
		"patternProperties",
		"enum",
		"dependencies",
		"definitions"
	]);
	function getJsonPointer(parsedRef, { baseId, schema, root }) {
		var _a;
		if (((_a = parsedRef.fragment) === null || _a === void 0 ? void 0 : _a[0]) !== "/") return;
		for (const part of parsedRef.fragment.slice(1).split("/")) {
			if (typeof schema === "boolean") return;
			const partSchema = schema[(0, util_1.unescapeFragment)(part)];
			if (partSchema === void 0) return;
			schema = partSchema;
			const schId = typeof schema === "object" && schema[this.opts.schemaId];
			if (!PREVENT_SCOPE_CHANGE.has(part) && schId) baseId = (0, resolve_1.resolveUrl)(this.opts.uriResolver, baseId, schId);
		}
		let env;
		if (typeof schema != "boolean" && schema.$ref && !(0, util_1.schemaHasRulesButRef)(schema, this.RULES)) {
			const $ref = (0, resolve_1.resolveUrl)(this.opts.uriResolver, baseId, schema.$ref);
			env = resolveSchema.call(this, root, $ref);
		}
		const { schemaId } = this.opts;
		env = env || new SchemaEnv({
			schema,
			schemaId,
			root,
			baseId
		});
		if (env.schema !== env.root.schema) return env;
	}
}));
//#endregion
//#region node_modules/ajv/dist/refs/data.json
var data_exports = /* @__PURE__ */ __exportAll({
	$id: () => $id$9,
	additionalProperties: () => false,
	default: () => data_default,
	description: () => description,
	properties: () => properties$9,
	required: () => required,
	type: () => type$9
}), $id$9, description, type$9, required, properties$9, data_default;
var init_data = __esmMin((() => {
	$id$9 = "https://raw.githubusercontent.com/ajv-validator/ajv/master/lib/refs/data.json#";
	description = "Meta-schema for $data reference (JSON AnySchema extension proposal)";
	type$9 = "object";
	required = ["$data"];
	properties$9 = { "$data": {
		"type": "string",
		"anyOf": [{ "format": "relative-json-pointer" }, { "format": "json-pointer" }]
	} };
	data_default = {
		$id: $id$9,
		description,
		type: type$9,
		required,
		properties: properties$9,
		additionalProperties: false
	};
}));
//#endregion
//#region node_modules/fast-uri/lib/utils.js
var require_utils = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	/** @type {(value: string) => boolean} */
	var isUUID = RegExp.prototype.test.bind(/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/iu);
	/** @type {(value: string) => boolean} */
	var isIPv4 = RegExp.prototype.test.bind(/^(?:(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]\d|\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]\d|\d)$/u);
	/** @type {(value: string) => boolean} */
	var isPort = RegExp.prototype.test.bind(/^\d*$/u);
	/** @type {(value: string) => boolean} */
	var isHexPair = RegExp.prototype.test.bind(/^[\da-f]{2}$/iu);
	/** @type {(value: string) => boolean} */
	var isUnreserved = RegExp.prototype.test.bind(/^[\da-z\-._~]$/iu);
	/** @type {(value: string) => boolean} */
	var isPathCharacter = RegExp.prototype.test.bind(/^[A-Za-z0-9\-._~!$&'()*+,;=:@/]$/u);
	/** @type {(value: string) => boolean} */
	var isQueryFragmentCharacter = RegExp.prototype.test.bind(/^[A-Za-z0-9\-._~!$&'()*+,;=:@/?]$/u);
	/** @type {(value: string) => boolean} */
	var isUserinfoCharacter = RegExp.prototype.test.bind(/^[A-Za-z0-9\-._~!$&'()*+,;=:]$/u);
	var BYTE_HEX = new Array(256);
	{
		const HEX_DIGITS = "0123456789ABCDEF";
		for (let i = 0; i < 256; i++) BYTE_HEX[i] = "%" + HEX_DIGITS[i >> 4] + HEX_DIGITS[i & 15];
	}
	function percentEncodeNonAscii(cp) {
		if (cp < 2048) return BYTE_HEX[192 | cp >> 6] + BYTE_HEX[128 | cp & 63];
		if (cp < 65536) return BYTE_HEX[224 | cp >> 12] + BYTE_HEX[128 | cp >> 6 & 63] + BYTE_HEX[128 | cp & 63];
		return BYTE_HEX[240 | cp >> 18] + BYTE_HEX[128 | cp >> 12 & 63] + BYTE_HEX[128 | cp >> 6 & 63] + BYTE_HEX[128 | cp & 63];
	}
	/**
	* @param {Array<string>} input
	* @returns {string}
	*/
	function stringArrayToHexStripped(input) {
		let acc = "";
		let code = 0;
		let i = 0;
		for (i = 0; i < input.length; i++) {
			code = input[i].charCodeAt(0);
			if (code === 48) continue;
			if (!(code >= 48 && code <= 57 || code >= 65 && code <= 70 || code >= 97 && code <= 102)) return "";
			acc += input[i];
			break;
		}
		for (i += 1; i < input.length; i++) {
			code = input[i].charCodeAt(0);
			if (!(code >= 48 && code <= 57 || code >= 65 && code <= 70 || code >= 97 && code <= 102)) return "";
			acc += input[i];
		}
		return acc;
	}
	/** @type {(value: string) => boolean} */
	var isHextet = RegExp.prototype.test.bind(/^[\dA-Fa-f]{1,4}$/);
	/** @type {(value: string) => boolean} */
	var isIPvFuture = RegExp.prototype.test.bind(/^[vV][\dA-Fa-f]+\.[A-Za-z\d\-._~!$&'()*+,;=:]+$/);
	/** @type {(value: string) => boolean} */
	var isZoneCharacter = RegExp.prototype.test.bind(/^[A-Za-z\d\-._~]$/);
	/**
	* @param {string} value
	* @returns {boolean}
	*/
	var nonSimpleDomain = RegExp.prototype.test.bind(/[^!"$&'()*+,\-.;=_`a-z{}~]/u);
	/**
	* @param {string} zone
	* @returns {boolean}
	*/
	function isZoneIdentifier(zone) {
		if (zone.length === 0) return false;
		for (let i = 0; i < zone.length; i++) {
			if (isZoneCharacter(zone[i])) continue;
			if (zone[i] === "%" && i + 2 < zone.length && isHexPair(zone.slice(i + 1, i + 3))) {
				i += 2;
				continue;
			}
			return false;
		}
		return true;
	}
	/**
	* Compresses the longest run of zero hextets to "::" per RFC 5952. A run of a
	* single zero hextet is left uncompressed. On ties the leftmost run wins.
	*
	* @param {string[]} hextets
	* @returns {string}
	*/
	function compressIPv6ZeroRun(hextets) {
		let bestStart = -1;
		let bestLength = 0;
		let runStart = -1;
		let runLength = 0;
		for (let i = 0; i < hextets.length; i++) if (hextets[i] === "0") {
			if (runStart === -1) runStart = i;
			runLength++;
			if (runLength > bestLength) {
				bestLength = runLength;
				bestStart = runStart;
			}
		} else {
			runStart = -1;
			runLength = 0;
		}
		if (bestLength < 2) return hextets.join(":");
		const head = hextets.slice(0, bestStart).join(":");
		const tail = hextets.slice(bestStart + bestLength).join(":");
		return head + "::" + tail;
	}
	/**
	* Validates an IPv6 address against the alternatives in RFC 3986 section
	* 3.2.2 and returns the same address with leading hextet zeroes removed.
	* An embedded IPv4 address counts as two hextets and is only valid at the end.
	*
	* @param {string} input
	* @returns {string|undefined}
	*/
	function normalizeIPv6Address(input) {
		const compression = input.indexOf("::");
		if (compression !== -1 && input.indexOf("::", compression + 1) !== -1) return void 0;
		const left = compression === -1 ? input.split(":") : input.slice(0, compression).split(":");
		const right = compression === -1 ? [] : input.slice(compression + 2).split(":");
		if (compression !== -1) {
			if (left.length === 1 && left[0] === "") left.length = 0;
			if (right.length === 1 && right[0] === "") right.length = 0;
		}
		const parts = left.concat(right);
		let hextetCount = 0;
		for (let i = 0; i < parts.length; i++) {
			const part = parts[i];
			if (part === "") return void 0;
			if (part.indexOf(".") !== -1) {
				if (i !== parts.length - 1 || compression !== -1 && right.length === 0 || !isIPv4(part)) return void 0;
				hextetCount += 2;
				continue;
			}
			if (!isHextet(part)) return void 0;
			parts[i] = parseInt(part, 16).toString(16);
			hextetCount++;
		}
		if (compression === -1) {
			if (hextetCount !== 8) return void 0;
			return compressIPv6ZeroRun(parts);
		}
		if (hextetCount >= 8) return void 0;
		const expanded = parts.slice(0, left.length);
		for (let i = hextetCount; i < 8; i++) expanded.push("0");
		for (let i = left.length; i < parts.length; i++) expanded.push(parts[i]);
		return compressIPv6ZeroRun(expanded);
	}
	/**
	* @typedef {Object} NormalizeIPv6Result
	* @property {string} host - The normalized host.
	* @property {string} [escapedHost] - The escaped host.
	* @property {boolean} isIPV6 - Indicates if the host is an IPv6 address.
	* @property {boolean} [isIPVFuture] - Indicates if the host is an IPvFuture literal.
	* @property {boolean} [error] - Indicates if a bracketed IP literal is malformed.
	*/
	/**
	* Validates and normalizes a bracketed IP literal. Raw zone separators remain
	* accepted for backwards compatibility, while encoded separators and zone
	* contents follow RFC 6874.
	*
	* @param {string} host
	* @returns {NormalizeIPv6Result}
	*/
	function normalizeIPv6(host) {
		const bracketed = host[0] === "[" && host[host.length - 1] === "]";
		if ((host[0] === "[" || host[host.length - 1] === "]") && !bracketed) return {
			host,
			isIPV6: false,
			error: true
		};
		let input = bracketed ? host.slice(1, -1) : host;
		if (bracketed && isIPvFuture(input)) {
			input = input.toLowerCase();
			return {
				host: `[${input}]`,
				escapedHost: input,
				isIPV6: false,
				isIPVFuture: true
			};
		}
		if (findToken(input, ":") < 2) return {
			host,
			isIPV6: false,
			error: bracketed
		};
		let zoneIdentifier = "";
		const zoneSeparator = input.indexOf("%");
		if (zoneSeparator !== -1) {
			const separatorLength = input.slice(zoneSeparator, zoneSeparator + 3).toLowerCase() === "%25" ? 3 : 1;
			zoneIdentifier = input.slice(zoneSeparator + separatorLength);
			if (!isZoneIdentifier(zoneIdentifier)) return {
				host,
				isIPV6: false,
				error: true
			};
			input = input.slice(0, zoneSeparator);
		}
		const address = normalizeIPv6Address(input);
		if (address === void 0) return {
			host,
			isIPV6: false,
			error: true
		};
		return {
			host: address + (zoneIdentifier ? "%" + zoneIdentifier : ""),
			escapedHost: address + (zoneIdentifier ? "%25" + zoneIdentifier : ""),
			isIPV6: true
		};
	}
	/**
	* @param {string} str
	* @param {string} token
	* @returns {number}
	*/
	function findToken(str, token) {
		let ind = 0;
		for (let i = 0; i < str.length; i++) if (str[i] === token) ind++;
		return ind;
	}
	/**
	* @param {string} path
	* @returns {string}
	*
	* @see https://datatracker.ietf.org/doc/html/rfc3986#section-5.2.4
	*/
	function removeDotSegments(path) {
		let input = path;
		const output = [];
		let nextSlash = -1;
		let len = 0;
		while (len = input.length) {
			if (len === 1) {
				if (input === ".") break;
				else if (input === "/") {
					output.push("/");
					break;
				} else {
					output.push(input);
					break;
				}
			} else if (len === 2) {
				if (input[0] === ".") {
					if (input[1] === ".") break;
					else if (input[1] === "/") {
						input = input.slice(2);
						continue;
					}
				} else if (input[0] === "/") {
					if (input[1] === "." || input[1] === "/") {
						output.push("/");
						break;
					}
				}
			} else if (len === 3) {
				if (input === "/..") {
					if (output.length !== 0) output.pop();
					output.push("/");
					break;
				}
			}
			if (input[0] === ".") {
				if (input[1] === ".") {
					if (input[2] === "/") {
						input = input.slice(3);
						continue;
					}
				} else if (input[1] === "/") {
					input = input.slice(2);
					continue;
				}
			} else if (input[0] === "/") {
				if (input[1] === ".") {
					if (input[2] === "/") {
						input = input.slice(2);
						continue;
					} else if (input[2] === ".") {
						if (input[3] === "/") {
							input = input.slice(3);
							if (output.length !== 0) output.pop();
							continue;
						}
					}
				}
			}
			if ((nextSlash = input.indexOf("/", 1)) === -1) {
				output.push(input);
				break;
			} else {
				output.push(input.slice(0, nextSlash));
				input = input.slice(nextSlash);
			}
		}
		return output.join("");
	}
	/**
	* Re-escape RFC 3986 gen-delims that must not appear literally in the host.
	* After the URI regex parses, these characters cannot be literal in the host
	* field, so any that appear after decoding came from percent-encoding and
	* must be restored to prevent authority structure changes.
	*
	* @param {string} host
	* @param {boolean} isIP - true for IPv4/IPv6 hosts (skip colon re-escaping)
	* @returns {string}
	*/
	var HOST_DELIMS = {
		"@": "%40",
		"/": "%2F",
		"?": "%3F",
		"#": "%23",
		":": "%3A"
	};
	var HOST_DELIM_RE = /[@/?#:]/g;
	var HOST_DELIM_NO_COLON_RE = /[@/?#]/g;
	function reescapeHostDelimiters(host, isIP) {
		const re = isIP ? HOST_DELIM_NO_COLON_RE : HOST_DELIM_RE;
		re.lastIndex = 0;
		return host.replace(re, (ch) => HOST_DELIMS[ch]);
	}
	/**
	* Normalizes percent escapes and optionally decodes only unreserved ASCII bytes.
	* Reserved delimiters such as `%2F` stay escaped; `%2E` is unreserved.
	*
	* @param {string} input
	* @param {boolean} [decodeUnreserved=false]
	* @returns {string}
	*/
	function normalizePercentEncoding(input, decodeUnreserved = false) {
		if (input.indexOf("%") === -1) return input;
		let output = "";
		for (let i = 0; i < input.length; i++) {
			if (input[i] === "%" && i + 2 < input.length) {
				const hex = input.slice(i + 1, i + 3);
				if (isHexPair(hex)) {
					const normalizedHex = hex.toUpperCase();
					const decoded = String.fromCharCode(parseInt(normalizedHex, 16));
					if (decodeUnreserved && isUnreserved(decoded)) output += decoded;
					else output += "%" + normalizedHex;
					i += 2;
					continue;
				}
			}
			output += input[i];
		}
		return output;
	}
	/**
	* Normalizes path data without turning reserved escapes into live path syntax.
	* Valid escapes are uppercased, raw unsafe characters are escaped, and only
	* unreserved bytes that are not `.` are decoded.
	*
	* @param {string} input
	* @returns {string}
	*/
	function normalizePathEncoding(input) {
		let output = "";
		for (let i = 0; i < input.length; i++) {
			const ch = input[i];
			if (ch === "%" && i + 2 < input.length) {
				const hex = input.slice(i + 1, i + 3);
				if (isHexPair(hex)) {
					const normalizedHex = hex.toUpperCase();
					const decoded = String.fromCharCode(parseInt(normalizedHex, 16));
					if (decoded !== "." && isUnreserved(decoded)) output += decoded;
					else output += "%" + normalizedHex;
					i += 2;
					continue;
				}
			}
			if (isPathCharacter(ch)) output += ch;
			else {
				const code = input.charCodeAt(i);
				if (code < 128) output += isEscapeSafe(code) ? ch : BYTE_HEX[code];
				else if (code < 55296 || code > 57343) output += percentEncodeNonAscii(code);
				else if (code <= 56319 && i + 1 < input.length) {
					const low = input.charCodeAt(i + 1);
					if (low >= 56320 && low <= 57343) {
						output += percentEncodeNonAscii(65536 + (code - 55296 << 10) + (low - 56320));
						i++;
					} else output += percentEncodeNonAscii(65533);
				} else output += percentEncodeNonAscii(65533);
			}
		}
		return output;
	}
	/**
	* Serializes a path without rewriting reserved data. Raw RFC 3986 path
	* characters remain literal, valid escapes are preserved and uppercased, and
	* everything else is UTF-8 percent-encoded. In a path-noscheme, a colon in the
	* first segment must be escaped so the result cannot be parsed as a scheme.
	*
	* @param {string} input
	* @param {boolean} [pathNoScheme=false]
	* @returns {string}
	*/
	function serializePathEncoding(input, pathNoScheme = false) {
		let output = "";
		let firstSegment = pathNoScheme && input[0] !== "/";
		for (let i = 0; i < input.length; i++) {
			const ch = input[i];
			if (ch === "%" && i + 2 < input.length) {
				const hex = input.slice(i + 1, i + 3);
				if (isHexPair(hex)) {
					output += "%" + hex.toUpperCase();
					i += 2;
					continue;
				}
			}
			if (ch === "/") firstSegment = false;
			if (isPathCharacter(ch) && (ch !== ":" || !firstSegment)) output += ch;
			else {
				const code = input.charCodeAt(i);
				if (code < 128) output += BYTE_HEX[code];
				else if (code < 55296 || code > 57343) output += percentEncodeNonAscii(code);
				else if (code <= 56319 && i + 1 < input.length) {
					const low = input.charCodeAt(i + 1);
					if (low >= 56320 && low <= 57343) {
						output += percentEncodeNonAscii(65536 + (code - 55296 << 10) + (low - 56320));
						i++;
					} else output += percentEncodeNonAscii(65533);
				} else output += percentEncodeNonAscii(65533);
			}
		}
		return output;
	}
	/**
	* Percent-encodes a URI component using its RFC 3986 literal character set.
	* Existing valid escapes are preserved and normalized to uppercase hex.
	*
	* @param {string} input
	* @param {(value: string) => boolean} isAllowed
	* @returns {string}
	*/
	function encodeComponent(input, isAllowed) {
		let output = "";
		for (let i = 0; i < input.length; i++) {
			const ch = input[i];
			if (ch === "%" && i + 2 < input.length) {
				const hex = input.slice(i + 1, i + 3);
				if (isHexPair(hex)) {
					output += "%" + hex.toUpperCase();
					i += 2;
					continue;
				}
			}
			if (isAllowed(ch)) output += ch;
			else {
				const code = input.charCodeAt(i);
				if (code < 128) output += BYTE_HEX[code];
				else if (code < 55296 || code > 57343) output += percentEncodeNonAscii(code);
				else if (code <= 56319 && i + 1 < input.length) {
					const low = input.charCodeAt(i + 1);
					if (low >= 56320 && low <= 57343) {
						output += percentEncodeNonAscii(65536 + (code - 55296 << 10) + (low - 56320));
						i++;
					} else output += percentEncodeNonAscii(65533);
				} else output += percentEncodeNonAscii(65533);
			}
		}
		return output;
	}
	/**
	* Encodes userinfo while preserving its RFC 3986 §3.2.1 literal characters.
	* In particular, authority delimiters such as `@`, `/`, `?`, and `#` are data.
	*
	* @param {string} input
	* @returns {string}
	*/
	function encodeUserinfo(input) {
		return encodeComponent(input, isUserinfoCharacter);
	}
	/**
	* Encodes query data using the RFC 3986 §3.4 grammar. A literal `#` must be
	* escaped because it would otherwise begin the fragment component.
	*
	* @param {string} input
	* @returns {string}
	*/
	function encodeQuery(input) {
		return encodeComponent(input, isQueryFragmentCharacter);
	}
	/**
	* Encodes fragment data using the RFC 3986 §3.5 grammar.
	*
	* @param {string} input
	* @returns {string}
	*/
	function encodeFragment(input) {
		return encodeComponent(input, isQueryFragmentCharacter);
	}
	function isEscapeSafe(cp) {
		return cp >= 48 && cp <= 57 || cp >= 65 && cp <= 90 || cp >= 97 && cp <= 122 || cp === 42 || cp === 43 || cp === 45 || cp === 46 || cp === 47 || cp === 64 || cp === 95;
	}
	/**
	* Normalizes the percent-encoding of a query or fragment component.
	*
	* Like `normalizePathEncoding`, but uses the query/fragment character set
	* (which additionally allows `?`) and decodes `.` since it has no dot-segment
	* meaning outside of a path.
	*
	* @param {string} input
	* @returns {string}
	*/
	function normalizeQueryFragmentEncoding(input) {
		let output = "";
		for (let i = 0; i < input.length; i++) {
			const ch = input[i];
			if (ch === "%" && i + 2 < input.length) {
				const hex = input.slice(i + 1, i + 3);
				if (isHexPair(hex)) {
					const normalizedHex = hex.toUpperCase();
					const decoded = String.fromCharCode(parseInt(normalizedHex, 16));
					if (isUnreserved(decoded)) output += decoded;
					else output += "%" + normalizedHex;
					i += 2;
					continue;
				}
			}
			if (isQueryFragmentCharacter(ch)) output += ch;
			else {
				const code = input.charCodeAt(i);
				if (code < 128) output += isEscapeSafe(code) ? ch : BYTE_HEX[code];
				else if (code < 55296 || code > 57343) output += percentEncodeNonAscii(code);
				else if (code <= 56319 && i + 1 < input.length) {
					const low = input.charCodeAt(i + 1);
					if (low >= 56320 && low <= 57343) {
						output += percentEncodeNonAscii(65536 + (code - 55296 << 10) + (low - 56320));
						i++;
					} else output += percentEncodeNonAscii(65533);
				} else output += percentEncodeNonAscii(65533);
			}
		}
		return output;
	}
	/**
	* Escapes a component while preserving existing valid percent escapes.
	*
	* @param {string} input
	* @returns {string}
	*/
	function escapePreservingEscapes(input) {
		let output = "";
		for (let i = 0; i < input.length; i++) {
			if (input[i] === "%" && i + 2 < input.length) {
				const hex = input.slice(i + 1, i + 3);
				if (isHexPair(hex)) {
					output += "%" + hex.toUpperCase();
					i += 2;
					continue;
				}
			}
			output += escape(input[i]);
		}
		return output;
	}
	/**
	* @param {import('../types/index').URIComponent} component
	* @returns {string|undefined}
	*/
	function recomposeAuthority(component) {
		const uriTokens = [];
		if (component.userinfo !== void 0) {
			uriTokens.push(encodeUserinfo(component.userinfo));
			uriTokens.push("@");
		}
		if (component.host !== void 0) {
			let host = component.host;
			if (!isIPv4(host)) {
				let ipV6res = normalizeIPv6(host);
				if (ipV6res.isIPV6 !== true && ipV6res.isIPVFuture !== true) {
					host = normalizePercentEncoding(host, true);
					ipV6res = normalizeIPv6(host);
				}
				if (ipV6res.isIPV6 === true || ipV6res.isIPVFuture === true) host = `[${ipV6res.escapedHost}]`;
				else host = reescapeHostDelimiters(host, false);
			}
			uriTokens.push(host);
		}
		if (typeof component.port === "number" || typeof component.port === "string") {
			const port = String(component.port);
			if (!isPort(port)) throw new TypeError("URI port is malformed.");
			uriTokens.push(":");
			uriTokens.push(port);
		}
		return uriTokens.length ? uriTokens.join("") : void 0;
	}
	module.exports = {
		nonSimpleDomain,
		recomposeAuthority,
		reescapeHostDelimiters,
		normalizePercentEncoding,
		normalizePathEncoding,
		serializePathEncoding,
		normalizeQueryFragmentEncoding,
		encodeUserinfo,
		encodeQuery,
		encodeFragment,
		escapePreservingEscapes,
		removeDotSegments,
		isIPv4,
		isUUID,
		normalizeIPv6,
		stringArrayToHexStripped
	};
}));
//#endregion
//#region node_modules/fast-uri/lib/schemes.js
var require_schemes = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var { isUUID } = require_utils();
	var URN_REG = /^([\da-z][\d\-a-z]{0,31}):((?:[\w!$'()*+,\-./:;=@]|%[\da-f]{2})+)$/iu;
	var supportedSchemeNames = [
		"http",
		"https",
		"ws",
		"wss",
		"urn",
		"urn:uuid"
	];
	/** @typedef {supportedSchemeNames[number]} SchemeName */
	/**
	* @param {string} name
	* @returns {name is SchemeName}
	*/
	function isValidSchemeName(name) {
		return supportedSchemeNames.indexOf(name) !== -1;
	}
	/**
	* @callback SchemeFn
	* @param {import('../types/index').URIComponent} component
	* @param {import('../types/index').Options} options
	* @returns {import('../types/index').URIComponent}
	*/
	/**
	* @typedef {Object} SchemeHandler
	* @property {SchemeName} scheme - The scheme name.
	* @property {boolean} [domainHost] - Indicates if the scheme supports domain hosts.
	* @property {SchemeFn} parse - Function to parse the URI component for this scheme.
	* @property {SchemeFn} serialize - Function to serialize the URI component for this scheme.
	* @property {boolean} [skipNormalize] - Indicates if normalization should be skipped for this scheme.
	* @property {boolean} [absolutePath] - Indicates if the scheme uses absolute paths.
	* @property {boolean} [unicodeSupport] - Indicates if the scheme supports Unicode.
	*/
	/**
	* @param {import('../types/index').URIComponent} wsComponent
	* @returns {boolean}
	*/
	function wsIsSecure(wsComponent) {
		if (wsComponent.secure === true) return true;
		else if (wsComponent.secure === false) return false;
		else if (wsComponent.scheme) return wsComponent.scheme.length === 3 && (wsComponent.scheme[0] === "w" || wsComponent.scheme[0] === "W") && (wsComponent.scheme[1] === "s" || wsComponent.scheme[1] === "S") && (wsComponent.scheme[2] === "s" || wsComponent.scheme[2] === "S");
		else return false;
	}
	/** @type {SchemeFn} */
	function httpParse(component) {
		if (!component.host) component.error = component.error || "HTTP URIs must have a host.";
		return component;
	}
	/** @type {SchemeFn} */
	function httpSerialize(component) {
		const secure = String(component.scheme).toLowerCase() === "https";
		if (component.port === (secure ? 443 : 80) || component.port === "") component.port = void 0;
		if (!component.path) component.path = "/";
		return component;
	}
	/** @type {SchemeFn} */
	function wsParse(wsComponent) {
		wsComponent.secure = wsIsSecure(wsComponent);
		wsComponent.resourceName = (wsComponent.path || "/") + (wsComponent.query ? "?" + wsComponent.query : "");
		wsComponent.path = void 0;
		wsComponent.query = void 0;
		return wsComponent;
	}
	/** @type {SchemeFn} */
	function wsSerialize(wsComponent) {
		if (wsComponent.port === (wsIsSecure(wsComponent) ? 443 : 80) || wsComponent.port === "") wsComponent.port = void 0;
		if (typeof wsComponent.secure === "boolean") {
			wsComponent.scheme = wsComponent.secure ? "wss" : "ws";
			wsComponent.secure = void 0;
		}
		if (wsComponent.resourceName) {
			const queryIndex = wsComponent.resourceName.indexOf("?");
			const path = queryIndex === -1 ? wsComponent.resourceName : wsComponent.resourceName.slice(0, queryIndex);
			wsComponent.path = path && path !== "/" ? path : void 0;
			wsComponent.query = queryIndex === -1 ? void 0 : wsComponent.resourceName.slice(queryIndex + 1);
			wsComponent.resourceName = void 0;
		}
		wsComponent.fragment = void 0;
		return wsComponent;
	}
	/** @type {SchemeFn} */
	function urnParse(urnComponent, options) {
		if (!urnComponent.path) {
			urnComponent.error = "URN can not be parsed";
			return urnComponent;
		}
		const matches = urnComponent.path.match(URN_REG);
		if (matches && matches[0] === urnComponent.path) {
			const scheme = options.scheme || urnComponent.scheme || "urn";
			urnComponent.nid = matches[1].toLowerCase();
			urnComponent.nss = matches[2];
			const schemeHandler = getSchemeHandler(`${scheme}:${options.nid || urnComponent.nid}`);
			urnComponent.path = void 0;
			if (schemeHandler) urnComponent = schemeHandler.parse(urnComponent, options);
		} else urnComponent.error = urnComponent.error || "URN can not be parsed.";
		return urnComponent;
	}
	/** @type {SchemeFn} */
	function urnSerialize(urnComponent, options) {
		if (urnComponent.nid === void 0) throw new Error("URN without nid cannot be serialized");
		const scheme = options.scheme || urnComponent.scheme || "urn";
		const nid = urnComponent.nid.toLowerCase();
		const schemeHandler = getSchemeHandler(`${scheme}:${options.nid || nid}`);
		if (schemeHandler) urnComponent = schemeHandler.serialize(urnComponent, options);
		const uriComponent = urnComponent;
		const nss = urnComponent.nss;
		uriComponent.path = `${nid || options.nid}:${nss}`;
		options.skipEscape = true;
		return uriComponent;
	}
	/** @type {SchemeFn} */
	function urnuuidParse(urnComponent, options) {
		const uuidComponent = urnComponent;
		uuidComponent.uuid = uuidComponent.nss;
		uuidComponent.nss = void 0;
		if (!options.tolerant && (!uuidComponent.uuid || !isUUID(uuidComponent.uuid))) uuidComponent.error = uuidComponent.error || "UUID is not valid.";
		return uuidComponent;
	}
	/** @type {SchemeFn} */
	function urnuuidSerialize(uuidComponent) {
		const urnComponent = uuidComponent;
		urnComponent.nss = (uuidComponent.uuid || "").toLowerCase();
		return urnComponent;
	}
	var http = {
		scheme: "http",
		domainHost: true,
		parse: httpParse,
		serialize: httpSerialize
	};
	var https = {
		scheme: "https",
		domainHost: http.domainHost,
		parse: httpParse,
		serialize: httpSerialize
	};
	var ws = {
		scheme: "ws",
		domainHost: true,
		parse: wsParse,
		serialize: wsSerialize
	};
	var SCHEMES = {
		http,
		https,
		ws,
		wss: {
			scheme: "wss",
			domainHost: ws.domainHost,
			parse: ws.parse,
			serialize: ws.serialize
		},
		urn: {
			scheme: "urn",
			parse: urnParse,
			serialize: urnSerialize,
			skipNormalize: true
		},
		"urn:uuid": {
			scheme: "urn:uuid",
			parse: urnuuidParse,
			serialize: urnuuidSerialize,
			skipNormalize: true
		}
	};
	Object.setPrototypeOf(SCHEMES, null);
	/**
	* @param {string|undefined} scheme
	* @returns {SchemeHandler|undefined}
	*/
	function getSchemeHandler(scheme) {
		return scheme && (SCHEMES[scheme] || SCHEMES[scheme.toLowerCase()]) || void 0;
	}
	module.exports = {
		wsIsSecure,
		SCHEMES,
		isValidSchemeName,
		getSchemeHandler
	};
}));
//#endregion
//#region node_modules/fast-uri/index.js
var require_fast_uri = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var { normalizeIPv6, removeDotSegments, recomposeAuthority, normalizePercentEncoding, normalizePathEncoding, serializePathEncoding, normalizeQueryFragmentEncoding, encodeQuery, encodeFragment, reescapeHostDelimiters, isIPv4, nonSimpleDomain } = require_utils();
	var { SCHEMES, getSchemeHandler } = require_schemes();
	var VALID_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*$/u;
	var MALFORMED_SCHEME_ERROR = "URI scheme is malformed.";
	/**
	* @param {string} scheme
	* @returns {string}
	*/
	function decodeValidScheme(scheme) {
		const decodedScheme = unescape(String(scheme));
		if (!VALID_SCHEME.test(decodedScheme)) throw new TypeError(MALFORMED_SCHEME_ERROR);
		return decodedScheme;
	}
	/**
	* @template {import('./types/index').URIComponent|string} T
	* @param {T} uri
	* @param {import('./types/index').Options} [options]
	* @returns {T}
	*/
	function normalize(uri, options) {
		if (typeof uri === "string") uri = normalizeString(uri, options);
		else if (typeof uri === "object") uri = parse(serialize(uri, options), options);
		return uri;
	}
	/**
	* @param {string} baseURI
	* @param {string} relativeURI
	* @param {import('./types/index').Options} [options]
	* @returns {string}
	*/
	function resolve(baseURI, relativeURI, options) {
		const schemelessOptions = options ? Object.assign({ scheme: "null" }, options) : { scheme: "null" };
		const { parsed: baseParsed, malformedAuthorityOrPort: baseMalformed, malformedPercentEncoding: baseMalformedPercentEncoding, malformedSchemeSpecific: baseMalformedSchemeSpecific, malformedHost: baseMalformedHost, malformedScheme: baseMalformedScheme } = parseWithStatus(baseURI, schemelessOptions);
		const { parsed: relativeParsed, malformedAuthorityOrPort: relativeMalformed, malformedPercentEncoding: relativeMalformedPercentEncoding, malformedSchemeSpecific: relativeMalformedSchemeSpecific, malformedHost: relativeMalformedHost, malformedScheme: relativeMalformedScheme } = parseWithStatus(relativeURI, schemelessOptions);
		if (baseMalformed || relativeMalformed || baseMalformedPercentEncoding || relativeMalformedPercentEncoding || baseMalformedSchemeSpecific || relativeMalformedSchemeSpecific || baseMalformedHost || relativeMalformedHost || baseMalformedScheme || relativeMalformedScheme) throw new Error(baseParsed.error || relativeParsed.error || "URI is malformed.");
		const resolved = resolveComponent(baseParsed, relativeParsed, schemelessOptions, true);
		const resolvedSchemeHandler = getSchemeHandler(options && options.scheme || resolved.scheme);
		const resolvedHost = resolved.host;
		const resolvedHostIsIP = resolvedHost !== void 0 && resolvedHost !== "" && (isIPv4(resolvedHost) || normalizeIPv6(resolvedHost).isIPV6);
		canonicalizeHost(resolved, options || {}, resolvedSchemeHandler, resolvedHostIsIP);
		const encodedASCIIHost = resolvedHost && resolvedHost.indexOf("%") !== -1 && !/\P{ASCII}/u.test(resolvedHost);
		if (resolved.error && !encodedASCIIHost) throw new Error(resolved.error);
		schemelessOptions.skipEscape = true;
		return serialize(resolved, schemelessOptions);
	}
	/**
	* @param {import ('./types/index').URIComponent} base
	* @param {import ('./types/index').URIComponent} relative
	* @param {import('./types/index').Options} [options]
	* @param {boolean} [skipNormalization=false]
	* @returns {import ('./types/index').URIComponent}
	*/
	function resolveComponent(base, relative, options, skipNormalization) {
		/** @type {import('./types/index').URIComponent} */
		const target = {};
		if (!skipNormalization) {
			base = parse(serialize(base, options), options);
			relative = parse(serialize(relative, options), options);
		}
		options = options || {};
		if (!options.tolerant && relative.scheme) {
			target.scheme = relative.scheme;
			target.userinfo = relative.userinfo;
			target.host = relative.host;
			target.port = relative.port;
			target.path = removeDotSegments(relative.path || "");
			target.query = relative.query;
		} else {
			if (relative.userinfo !== void 0 || relative.host !== void 0 || relative.port !== void 0) {
				target.userinfo = relative.userinfo;
				target.host = relative.host;
				target.port = relative.port;
				target.path = removeDotSegments(relative.path || "");
				target.query = relative.query;
			} else {
				if (!relative.path) {
					target.path = base.path;
					if (relative.query !== void 0) target.query = relative.query;
					else target.query = base.query;
				} else {
					if (relative.path[0] === "/") target.path = removeDotSegments(relative.path);
					else {
						if ((base.userinfo !== void 0 || base.host !== void 0 || base.port !== void 0) && !base.path) target.path = "/" + relative.path;
						else if (!base.path) target.path = relative.path;
						else target.path = base.path.slice(0, base.path.lastIndexOf("/") + 1) + relative.path;
						target.path = removeDotSegments(target.path);
					}
					target.query = relative.query;
				}
				target.userinfo = base.userinfo;
				target.host = base.host;
				target.port = base.port;
			}
			target.scheme = base.scheme;
		}
		target.fragment = relative.fragment;
		return target;
	}
	/**
	* @param {import ('./types/index').URIComponent|string} uriA
	* @param {import ('./types/index').URIComponent|string} uriB
	* @param {import ('./types/index').Options} options
	* @returns {boolean}
	*/
	function equal(uriA, uriB, options) {
		const normalizedA = normalizeComparableURI(uriA, options);
		const normalizedB = normalizeComparableURI(uriB, options);
		return normalizedA !== void 0 && normalizedB !== void 0 && normalizedA === normalizedB;
	}
	/**
	* @param {Readonly<import('./types/index').URIComponent>} cmpts
	* @param {import('./types/index').Options} [opts]
	* @returns {string}
	*/
	function serialize(cmpts, opts) {
		const component = {
			host: cmpts.host,
			scheme: cmpts.scheme,
			userinfo: cmpts.userinfo,
			port: cmpts.port,
			path: cmpts.path,
			query: cmpts.query,
			nid: cmpts.nid,
			nss: cmpts.nss,
			uuid: cmpts.uuid,
			fragment: cmpts.fragment,
			reference: cmpts.reference,
			resourceName: cmpts.resourceName,
			secure: cmpts.secure,
			error: ""
		};
		const options = Object.assign({}, opts);
		const uriTokens = [];
		if (component.scheme) component.scheme = decodeValidScheme(component.scheme);
		const schemeHandler = getSchemeHandler(options.scheme || component.scheme);
		if (schemeHandler && schemeHandler.serialize) schemeHandler.serialize(component, options);
		const hasAuthority = component.userinfo !== void 0 || component.host !== void 0 || component.port !== void 0;
		const pathNoScheme = !options.skipEscape && component.scheme === void 0 && !hasAuthority;
		if (component.path !== void 0) {
			if (!options.skipEscape) component.path = serializePathEncoding(component.path, pathNoScheme);
			else component.path = normalizePercentEncoding(component.path);
		}
		if (options.reference !== "suffix" && component.scheme) {
			component.scheme = decodeValidScheme(component.scheme);
			uriTokens.push(component.scheme, ":");
		}
		const authority = recomposeAuthority(component);
		if (authority !== void 0) {
			if (options.reference !== "suffix") uriTokens.push("//");
			uriTokens.push(authority);
			if (component.path && component.path[0] !== "/") uriTokens.push("/");
		}
		if (component.path !== void 0) {
			let s = component.path;
			if (!options.absolutePath && (!schemeHandler || !schemeHandler.absolutePath)) s = removeDotSegments(s);
			if (pathNoScheme) s = serializePathEncoding(s, true);
			if (authority === void 0 && s[0] === "/" && s[1] === "/") s = "/%2F" + s.slice(2);
			uriTokens.push(s);
		}
		if (component.query !== void 0) uriTokens.push("?", encodeQuery(component.query));
		if (component.fragment !== void 0) uriTokens.push("#", encodeFragment(component.fragment));
		return uriTokens.join("");
	}
	var URI_PARSE = /^(?:([^#/:?]+):)?(?:\/\/((?:([^#/?@]*)@)?(\[[^#/?\]]+\]|[^#/:?]*)(?::(\d*))?))?([^#?]*)(?:\?([^#]*))?(?:#((?:.|[\n\r])*))?/u;
	var AUTHORITY_PREFIX = /^(?:[^#/:?]+:)?\/\/([^/?#]*)/;
	var AUTHORITY_INTRODUCER_REGION = /^(?:[^#/:?]+:)?([/\\\t\n\r]*)/;
	/**
	* @param {import('./types/index').URIComponent} parsed
	* @param {RegExpMatchArray} matches
	* @returns {string|undefined}
	*/
	function getParseError(parsed, matches) {
		if (matches[2] !== void 0 && parsed.path && parsed.path[0] !== "/") return "URI path must start with \"/\" when authority is present.";
		if (typeof parsed.port === "number" && (parsed.port < 0 || parsed.port > 65535)) return "URI port is malformed.";
	}
	/**
	* Checks percent syntax without decoding the represented octets. RFC 3986
	* percent-encoding is byte-oriented, so sequences such as `%FF` are valid even
	* though they are not independently valid UTF-8.
	*
	* @param {string|undefined} component
	* @returns {boolean}
	*/
	function hasMalformedPercentEncoding(component) {
		if (component === void 0) return false;
		let percent = component.indexOf("%");
		while (percent !== -1) {
			if (percent + 2 >= component.length || !/^[\da-f]{2}$/iu.test(component.slice(percent + 1, percent + 3))) return true;
			percent = component.indexOf("%", percent + 3);
		}
		return false;
	}
	/**
	* Whether the host is a bracketed IP literal (RFC 3986 `IP-literal`).
	* An unterminated `[` is not a literal, so it must still be validated as a
	* reg-name instead of being waved through as an IP.
	*
	* @param {string} host
	* @returns {boolean}
	*/
	function isIPLiteral(host) {
		return host[0] === "[" && host[host.length - 1] === "]";
	}
	/**
	* @param {RegExpMatchArray} matches
	* @returns {boolean}
	*/
	function hasMalformedComponentPercentEncoding(matches) {
		const host = matches[4];
		return hasMalformedPercentEncoding(matches[3]) || host !== void 0 && !isIPLiteral(host) && hasMalformedPercentEncoding(host) || hasMalformedPercentEncoding(matches[6]) || hasMalformedPercentEncoding(matches[7]) || hasMalformedPercentEncoding(matches[8]);
	}
	/**
	* @param {import('./types/index').URIComponent} parsed
	* @param {import('./types/index').Options} options
	* @param {{ domainHost?: boolean, unicodeSupport?: boolean }|undefined} schemeHandler
	* @param {boolean} isIP
	* @returns {boolean} whether host conversion failed
	*/
	function canonicalizeHost(parsed, options, schemeHandler, isIP) {
		if (!options.unicodeSupport && (!schemeHandler || !schemeHandler.unicodeSupport) && parsed.host && !isIPLiteral(parsed.host) && (options.domainHost || schemeHandler && schemeHandler.domainHost) && isIP === false && nonSimpleDomain(parsed.host)) try {
			parsed.host = new URL("http://" + parsed.host).hostname;
		} catch (e) {
			parsed.error = parsed.error || "Host's domain name can not be converted to ASCII: " + e;
			return true;
		}
		return false;
	}
	/**
	* @param {string} uri
	* @param {import('./types/index').Options} [opts]
	* @returns {{ parsed: import('./types/index').URIComponent, malformedAuthorityOrPort: boolean, malformedPercentEncoding: boolean, malformedSchemeSpecific: boolean, malformedHost: boolean, malformedScheme: boolean }}
	*/
	function parseWithStatus(uri, opts) {
		const options = Object.assign({}, opts);
		/** @type {import('./types/index').URIComponent} */
		const parsed = {
			scheme: void 0,
			userinfo: void 0,
			host: "",
			port: void 0,
			path: "",
			query: void 0,
			fragment: void 0
		};
		let malformedAuthorityOrPort = false;
		let malformedPercentEncoding = false;
		let malformedSchemeSpecific = false;
		let malformedHost = false;
		let malformedIPLiteral = false;
		let malformedScheme = false;
		let isIP = false;
		if (options.reference === "suffix") {
			if (options.scheme) uri = options.scheme + ":" + uri;
			else uri = "//" + uri;
		}
		const authorityMatch = uri.match(AUTHORITY_PREFIX);
		if (authorityMatch !== null && authorityMatch[1].indexOf("\\") !== -1) {
			parsed.error = "URI authority must not contain a literal backslash.";
			malformedAuthorityOrPort = true;
		}
		const introducerMatch = uri.match(AUTHORITY_INTRODUCER_REGION);
		if (introducerMatch !== null) {
			const region = introducerMatch[1];
			const normalizedRegion = region.replace(/[\t\n\r]/g, "");
			if (normalizedRegion.length >= 2) {
				if (normalizedRegion.slice(0, 2) !== "//") {
					parsed.error = parsed.error || "URI authority must not contain a literal backslash.";
					malformedAuthorityOrPort = true;
				} else if (region.length !== normalizedRegion.length) {
					parsed.error = parsed.error || "URI authority introducer must not contain whitespace.";
					malformedAuthorityOrPort = true;
				}
			}
		}
		const matches = uri.match(URI_PARSE);
		if (matches) {
			parsed.scheme = matches[1];
			parsed.userinfo = matches[3];
			parsed.host = matches[4];
			parsed.port = parseInt(matches[5], 10);
			parsed.path = matches[6] || "";
			parsed.query = matches[7];
			parsed.fragment = matches[8];
			if (parsed.scheme !== void 0) {
				const decodedScheme = unescape(parsed.scheme);
				if (VALID_SCHEME.test(decodedScheme)) parsed.scheme = decodedScheme.toLowerCase();
				else {
					parsed.error = parsed.error || MALFORMED_SCHEME_ERROR;
					malformedScheme = true;
				}
			}
			malformedPercentEncoding = hasMalformedComponentPercentEncoding(matches);
			if (malformedPercentEncoding) parsed.error = parsed.error || "URI contains malformed percent-encoding.";
			if (isNaN(parsed.port)) parsed.port = matches[5];
			const parseError = getParseError(parsed, matches);
			if (parseError !== void 0) {
				parsed.error = parsed.error || parseError;
				malformedAuthorityOrPort = true;
			}
			if (parsed.host) {
				if (isIPv4(parsed.host) === false) {
					const bracketedIPLiteral = isIPLiteral(parsed.host);
					const hasIPLiteralBracket = parsed.host.indexOf("[") !== -1 || parsed.host.indexOf("]") !== -1;
					const ipv6result = normalizeIPv6(parsed.host);
					isIP = ipv6result.isIPV6 || ipv6result.isIPVFuture === true;
					malformedIPLiteral = hasIPLiteralBracket && (!bracketedIPLiteral || ipv6result.error === true);
					parsed.host = isIP ? ipv6result.host : ipv6result.host.toLowerCase();
					if (malformedIPLiteral) {
						parsed.error = parsed.error || "URI host is malformed.";
						malformedAuthorityOrPort = true;
					}
				} else isIP = true;
			}
			if (parsed.scheme === void 0 && parsed.userinfo === void 0 && parsed.host === void 0 && parsed.port === void 0 && parsed.query === void 0 && !parsed.path) parsed.reference = "same-document";
			else if (parsed.scheme === void 0) parsed.reference = "relative";
			else if (parsed.fragment === void 0) parsed.reference = "absolute";
			else parsed.reference = "uri";
			if (options.reference && options.reference !== "suffix" && options.reference !== parsed.reference) parsed.error = parsed.error || "URI is not a " + options.reference + " reference.";
			const schemeHandler = getSchemeHandler(options.scheme || parsed.scheme);
			if (!malformedIPLiteral) malformedHost = canonicalizeHost(parsed, options, schemeHandler, isIP);
			if (uri.indexOf("%") !== -1 && parsed.host !== void 0 && !malformedIPLiteral) {
				let host = isIP ? parsed.host : normalizePercentEncoding(parsed.host, true);
				if (!isIP) host = normalizePercentEncoding(host.toLowerCase());
				parsed.host = reescapeHostDelimiters(host, isIP);
			}
			if (!schemeHandler || schemeHandler && !schemeHandler.skipNormalize) {
				if (parsed.path) parsed.path = normalizePathEncoding(parsed.path);
				if (parsed.query) parsed.query = normalizeQueryFragmentEncoding(parsed.query);
				if (parsed.fragment) parsed.fragment = normalizeQueryFragmentEncoding(parsed.fragment);
			}
			if (schemeHandler && schemeHandler.parse) {
				schemeHandler.parse(parsed, options);
				if (schemeHandler === SCHEMES.urn && parsed.nid === void 0) malformedSchemeSpecific = true;
			}
		} else parsed.error = parsed.error || "URI can not be parsed.";
		return {
			parsed,
			malformedAuthorityOrPort,
			malformedPercentEncoding,
			malformedSchemeSpecific,
			malformedHost,
			malformedScheme
		};
	}
	/**
	* @param {string} uri
	* @param {import('./types/index').Options} [opts]
	* @returns
	*/
	function parse(uri, opts) {
		return parseWithStatus(uri, opts).parsed;
	}
	/**
	* @param {string} uri
	* @param {import('./types/index').Options} [opts]
	* @returns {string}
	*/
	function normalizeString(uri, opts) {
		return normalizeStringWithStatus(uri, opts).normalized;
	}
	/**
	* @param {string} uri
	* @param {import('./types/index').Options} [opts]
	* @returns {{ normalized: string, malformedAuthorityOrPort: boolean, malformedPercentEncoding: boolean, malformedSchemeSpecific: boolean, malformedHost: boolean, malformedScheme: boolean }}
	*/
	function normalizeStringWithStatus(uri, opts) {
		const { parsed, malformedAuthorityOrPort, malformedPercentEncoding, malformedSchemeSpecific, malformedHost, malformedScheme } = parseWithStatus(uri, opts);
		return {
			normalized: malformedAuthorityOrPort || malformedPercentEncoding || malformedSchemeSpecific || malformedHost || malformedScheme ? uri : serialize(parsed, opts),
			malformedAuthorityOrPort,
			malformedPercentEncoding,
			malformedSchemeSpecific,
			malformedHost,
			malformedScheme
		};
	}
	/**
	* @param {import ('./types/index').URIComponent|string} uri
	* @param {import('./types/index').Options} [opts]
	* @returns {string|undefined}
	*/
	function normalizeComparableURI(uri, opts) {
		if (typeof uri !== "string" && typeof uri !== "object") return;
		let value;
		try {
			value = typeof uri === "string" ? uri : serialize(uri, opts);
		} catch {
			return;
		}
		const { normalized, malformedAuthorityOrPort, malformedPercentEncoding, malformedSchemeSpecific, malformedHost, malformedScheme } = normalizeStringWithStatus(value, opts);
		return malformedAuthorityOrPort || malformedPercentEncoding || malformedSchemeSpecific || malformedHost || malformedScheme ? void 0 : normalized;
	}
	var fastUri = {
		SCHEMES,
		normalize,
		resolve,
		resolveComponent,
		equal,
		serialize,
		parse
	};
	module.exports = fastUri;
	module.exports.default = fastUri;
	module.exports.fastUri = fastUri;
}));
//#endregion
//#region node_modules/ajv/dist/runtime/uri.js
var require_uri = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var uri = require_fast_uri();
	uri.code = "require(\"ajv/dist/runtime/uri\").default";
	exports.default = uri;
}));
//#endregion
//#region node_modules/ajv/dist/core.js
var require_core$1 = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.CodeGen = exports.Name = exports.nil = exports.stringify = exports.str = exports._ = exports.KeywordCxt = void 0;
	var validate_1 = require_validate();
	Object.defineProperty(exports, "KeywordCxt", {
		enumerable: true,
		get: function() {
			return validate_1.KeywordCxt;
		}
	});
	var codegen_1 = require_codegen();
	Object.defineProperty(exports, "_", {
		enumerable: true,
		get: function() {
			return codegen_1._;
		}
	});
	Object.defineProperty(exports, "str", {
		enumerable: true,
		get: function() {
			return codegen_1.str;
		}
	});
	Object.defineProperty(exports, "stringify", {
		enumerable: true,
		get: function() {
			return codegen_1.stringify;
		}
	});
	Object.defineProperty(exports, "nil", {
		enumerable: true,
		get: function() {
			return codegen_1.nil;
		}
	});
	Object.defineProperty(exports, "Name", {
		enumerable: true,
		get: function() {
			return codegen_1.Name;
		}
	});
	Object.defineProperty(exports, "CodeGen", {
		enumerable: true,
		get: function() {
			return codegen_1.CodeGen;
		}
	});
	var validation_error_1 = require_validation_error();
	var ref_error_1 = require_ref_error();
	var rules_1 = require_rules();
	var compile_1 = require_compile();
	var codegen_2 = require_codegen();
	var resolve_1 = require_resolve();
	var dataType_1 = require_dataType();
	var util_1 = require_util();
	var $dataRefSchema = (init_data(), __toCommonJS(data_exports).default);
	var uri_1 = require_uri();
	var defaultRegExp = (str, flags) => new RegExp(str, flags);
	defaultRegExp.code = "new RegExp";
	var META_IGNORE_OPTIONS = [
		"removeAdditional",
		"useDefaults",
		"coerceTypes"
	];
	var EXT_SCOPE_NAMES = /* @__PURE__ */ new Set([
		"validate",
		"serialize",
		"parse",
		"wrapper",
		"root",
		"schema",
		"keyword",
		"pattern",
		"formats",
		"validate$data",
		"func",
		"obj",
		"Error"
	]);
	var removedOptions = {
		errorDataPath: "",
		format: "`validateFormats: false` can be used instead.",
		nullable: "\"nullable\" keyword is supported by default.",
		jsonPointers: "Deprecated jsPropertySyntax can be used instead.",
		extendRefs: "Deprecated ignoreKeywordsWithRef can be used instead.",
		missingRefs: "Pass empty schema with $id that should be ignored to ajv.addSchema.",
		processCode: "Use option `code: {process: (code, schemaEnv: object) => string}`",
		sourceCode: "Use option `code: {source: true}`",
		strictDefaults: "It is default now, see option `strict`.",
		strictKeywords: "It is default now, see option `strict`.",
		uniqueItems: "\"uniqueItems\" keyword is always validated.",
		unknownFormats: "Disable strict mode or pass `true` to `ajv.addFormat` (or `formats` option).",
		cache: "Map is used as cache, schema object as key.",
		serialize: "Map is used as cache, schema object as key.",
		ajvErrors: "It is default now."
	};
	var deprecatedOptions = {
		ignoreKeywordsWithRef: "",
		jsPropertySyntax: "",
		unicode: "\"minLength\"/\"maxLength\" account for unicode characters by default."
	};
	var MAX_EXPRESSION = 200;
	function requiredOptions(o) {
		var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r, _s, _t, _u, _v, _w, _x, _y, _z, _0;
		const s = o.strict;
		const _optz = (_a = o.code) === null || _a === void 0 ? void 0 : _a.optimize;
		const optimize = _optz === true || _optz === void 0 ? 1 : _optz || 0;
		const regExp = (_c = (_b = o.code) === null || _b === void 0 ? void 0 : _b.regExp) !== null && _c !== void 0 ? _c : defaultRegExp;
		const uriResolver = (_d = o.uriResolver) !== null && _d !== void 0 ? _d : uri_1.default;
		return {
			strictSchema: (_f = (_e = o.strictSchema) !== null && _e !== void 0 ? _e : s) !== null && _f !== void 0 ? _f : true,
			strictNumbers: (_h = (_g = o.strictNumbers) !== null && _g !== void 0 ? _g : s) !== null && _h !== void 0 ? _h : true,
			strictTypes: (_k = (_j = o.strictTypes) !== null && _j !== void 0 ? _j : s) !== null && _k !== void 0 ? _k : "log",
			strictTuples: (_m = (_l = o.strictTuples) !== null && _l !== void 0 ? _l : s) !== null && _m !== void 0 ? _m : "log",
			strictRequired: (_p = (_o = o.strictRequired) !== null && _o !== void 0 ? _o : s) !== null && _p !== void 0 ? _p : false,
			code: o.code ? {
				...o.code,
				optimize,
				regExp
			} : {
				optimize,
				regExp
			},
			loopRequired: (_q = o.loopRequired) !== null && _q !== void 0 ? _q : MAX_EXPRESSION,
			loopEnum: (_r = o.loopEnum) !== null && _r !== void 0 ? _r : MAX_EXPRESSION,
			meta: (_s = o.meta) !== null && _s !== void 0 ? _s : true,
			messages: (_t = o.messages) !== null && _t !== void 0 ? _t : true,
			inlineRefs: (_u = o.inlineRefs) !== null && _u !== void 0 ? _u : true,
			schemaId: (_v = o.schemaId) !== null && _v !== void 0 ? _v : "$id",
			addUsedSchema: (_w = o.addUsedSchema) !== null && _w !== void 0 ? _w : true,
			validateSchema: (_x = o.validateSchema) !== null && _x !== void 0 ? _x : true,
			validateFormats: (_y = o.validateFormats) !== null && _y !== void 0 ? _y : true,
			unicodeRegExp: (_z = o.unicodeRegExp) !== null && _z !== void 0 ? _z : true,
			int32range: (_0 = o.int32range) !== null && _0 !== void 0 ? _0 : true,
			uriResolver
		};
	}
	var Ajv = class {
		constructor(opts = {}) {
			this.schemas = {};
			this.refs = {};
			this.formats = Object.create(null);
			this._compilations = /* @__PURE__ */ new Set();
			this._loading = {};
			this._cache = /* @__PURE__ */ new Map();
			opts = this.opts = {
				...opts,
				...requiredOptions(opts)
			};
			const { es5, lines } = this.opts.code;
			this.scope = new codegen_2.ValueScope({
				scope: {},
				prefixes: EXT_SCOPE_NAMES,
				es5,
				lines
			});
			this.logger = getLogger(opts.logger);
			const formatOpt = opts.validateFormats;
			opts.validateFormats = false;
			this.RULES = (0, rules_1.getRules)();
			checkOptions.call(this, removedOptions, opts, "NOT SUPPORTED");
			checkOptions.call(this, deprecatedOptions, opts, "DEPRECATED", "warn");
			this._metaOpts = getMetaSchemaOptions.call(this);
			if (opts.formats) addInitialFormats.call(this);
			this._addVocabularies();
			this._addDefaultMetaSchema();
			if (opts.keywords) addInitialKeywords.call(this, opts.keywords);
			if (typeof opts.meta == "object") this.addMetaSchema(opts.meta);
			addInitialSchemas.call(this);
			opts.validateFormats = formatOpt;
		}
		_addVocabularies() {
			this.addKeyword("$async");
		}
		_addDefaultMetaSchema() {
			const { $data, meta, schemaId } = this.opts;
			let _dataRefSchema = $dataRefSchema;
			if (schemaId === "id") {
				_dataRefSchema = { ...$dataRefSchema };
				_dataRefSchema.id = _dataRefSchema.$id;
				delete _dataRefSchema.$id;
			}
			if (meta && $data) this.addMetaSchema(_dataRefSchema, _dataRefSchema[schemaId], false);
		}
		defaultMeta() {
			const { meta, schemaId } = this.opts;
			return this.opts.defaultMeta = typeof meta == "object" ? meta[schemaId] || meta : void 0;
		}
		validate(schemaKeyRef, data) {
			let v;
			if (typeof schemaKeyRef == "string") {
				v = this.getSchema(schemaKeyRef);
				if (!v) throw new Error(`no schema with key or ref "${schemaKeyRef}"`);
			} else v = this.compile(schemaKeyRef);
			const valid = v(data);
			if (!("$async" in v)) this.errors = v.errors;
			return valid;
		}
		compile(schema, _meta) {
			const sch = this._addSchema(schema, _meta);
			return sch.validate || this._compileSchemaEnv(sch);
		}
		compileAsync(schema, meta) {
			if (typeof this.opts.loadSchema != "function") throw new Error("options.loadSchema should be a function");
			const { loadSchema } = this.opts;
			return runCompileAsync.call(this, schema, meta);
			async function runCompileAsync(_schema, _meta) {
				await loadMetaSchema.call(this, _schema.$schema);
				const sch = this._addSchema(_schema, _meta);
				return sch.validate || _compileAsync.call(this, sch);
			}
			async function loadMetaSchema($ref) {
				if ($ref && !this.getSchema($ref)) await runCompileAsync.call(this, { $ref }, true);
			}
			async function _compileAsync(sch) {
				try {
					return this._compileSchemaEnv(sch);
				} catch (e) {
					if (!(e instanceof ref_error_1.default)) throw e;
					checkLoaded.call(this, e);
					await loadMissingSchema.call(this, e.missingSchema);
					return _compileAsync.call(this, sch);
				}
			}
			function checkLoaded({ missingSchema: ref, missingRef }) {
				if (this.refs[ref]) throw new Error(`AnySchema ${ref} is loaded but ${missingRef} cannot be resolved`);
			}
			async function loadMissingSchema(ref) {
				const _schema = await _loadSchema.call(this, ref);
				if (!this.refs[ref]) await loadMetaSchema.call(this, _schema.$schema);
				if (!this.refs[ref]) this.addSchema(_schema, ref, meta);
			}
			async function _loadSchema(ref) {
				const p = this._loading[ref];
				if (p) return p;
				try {
					return await (this._loading[ref] = loadSchema(ref));
				} finally {
					delete this._loading[ref];
				}
			}
		}
		addSchema(schema, key, _meta, _validateSchema = this.opts.validateSchema) {
			if (Array.isArray(schema)) {
				for (const sch of schema) this.addSchema(sch, void 0, _meta, _validateSchema);
				return this;
			}
			let id;
			if (typeof schema === "object") {
				const { schemaId } = this.opts;
				id = schema[schemaId];
				if (id !== void 0 && typeof id != "string") throw new Error(`schema ${schemaId} must be string`);
			}
			key = (0, resolve_1.normalizeId)(key || id);
			this._checkUnique(key);
			this.schemas[key] = this._addSchema(schema, _meta, key, _validateSchema, true);
			return this;
		}
		addMetaSchema(schema, key, _validateSchema = this.opts.validateSchema) {
			this.addSchema(schema, key, true, _validateSchema);
			return this;
		}
		validateSchema(schema, throwOrLogError) {
			if (typeof schema == "boolean") return true;
			let $schema;
			$schema = schema.$schema;
			if ($schema !== void 0 && typeof $schema != "string") throw new Error("$schema must be a string");
			$schema = $schema || this.opts.defaultMeta || this.defaultMeta();
			if (!$schema) {
				this.logger.warn("meta-schema not available");
				this.errors = null;
				return true;
			}
			const valid = this.validate($schema, schema);
			if (!valid && throwOrLogError) {
				const message = "schema is invalid: " + this.errorsText();
				if (this.opts.validateSchema === "log") this.logger.error(message);
				else throw new Error(message);
			}
			return valid;
		}
		getSchema(keyRef) {
			let sch;
			while (typeof (sch = getSchEnv.call(this, keyRef)) == "string") keyRef = sch;
			if (sch === void 0) {
				const { schemaId } = this.opts;
				const root = new compile_1.SchemaEnv({
					schema: {},
					schemaId
				});
				sch = compile_1.resolveSchema.call(this, root, keyRef);
				if (!sch) return;
				this.refs[keyRef] = sch;
			}
			return sch.validate || this._compileSchemaEnv(sch);
		}
		removeSchema(schemaKeyRef) {
			if (schemaKeyRef instanceof RegExp) {
				this._removeAllSchemas(this.schemas, schemaKeyRef);
				this._removeAllSchemas(this.refs, schemaKeyRef);
				return this;
			}
			switch (typeof schemaKeyRef) {
				case "undefined":
					this._removeAllSchemas(this.schemas);
					this._removeAllSchemas(this.refs);
					this._cache.clear();
					return this;
				case "string": {
					const sch = getSchEnv.call(this, schemaKeyRef);
					if (typeof sch == "object") this._cache.delete(sch.schema);
					delete this.schemas[schemaKeyRef];
					delete this.refs[schemaKeyRef];
					return this;
				}
				case "object": {
					const cacheKey = schemaKeyRef;
					this._cache.delete(cacheKey);
					let id = schemaKeyRef[this.opts.schemaId];
					if (id) {
						id = (0, resolve_1.normalizeId)(id);
						delete this.schemas[id];
						delete this.refs[id];
					}
					return this;
				}
				default: throw new Error("ajv.removeSchema: invalid parameter");
			}
		}
		addVocabulary(definitions) {
			for (const def of definitions) this.addKeyword(def);
			return this;
		}
		addKeyword(kwdOrDef, def) {
			let keyword;
			if (typeof kwdOrDef == "string") {
				keyword = kwdOrDef;
				if (typeof def == "object") {
					this.logger.warn("these parameters are deprecated, see docs for addKeyword");
					def.keyword = keyword;
				}
			} else if (typeof kwdOrDef == "object" && def === void 0) {
				def = kwdOrDef;
				keyword = def.keyword;
				if (Array.isArray(keyword) && !keyword.length) throw new Error("addKeywords: keyword must be string or non-empty array");
			} else throw new Error("invalid addKeywords parameters");
			checkKeyword.call(this, keyword, def);
			if (!def) {
				(0, util_1.eachItem)(keyword, (kwd) => addRule.call(this, kwd));
				return this;
			}
			keywordMetaschema.call(this, def);
			const definition = {
				...def,
				type: (0, dataType_1.getJSONTypes)(def.type),
				schemaType: (0, dataType_1.getJSONTypes)(def.schemaType)
			};
			(0, util_1.eachItem)(keyword, definition.type.length === 0 ? (k) => addRule.call(this, k, definition) : (k) => definition.type.forEach((t) => addRule.call(this, k, definition, t)));
			return this;
		}
		getKeyword(keyword) {
			const rule = this.RULES.all[keyword];
			return typeof rule == "object" ? rule.definition : !!rule;
		}
		removeKeyword(keyword) {
			const { RULES } = this;
			delete RULES.keywords[keyword];
			delete RULES.all[keyword];
			for (const group of RULES.rules) {
				const i = group.rules.findIndex((rule) => rule.keyword === keyword);
				if (i >= 0) group.rules.splice(i, 1);
			}
			return this;
		}
		addFormat(name, format) {
			if (typeof format == "string") format = new RegExp(format);
			this.formats[name] = format;
			return this;
		}
		errorsText(errors = this.errors, { separator = ", ", dataVar = "data" } = {}) {
			if (!errors || errors.length === 0) return "No errors";
			return errors.map((e) => `${dataVar}${e.instancePath} ${e.message}`).reduce((text, msg) => text + separator + msg);
		}
		$dataMetaSchema(metaSchema, keywordsJsonPointers) {
			const rules = this.RULES.all;
			metaSchema = JSON.parse(JSON.stringify(metaSchema));
			for (const jsonPointer of keywordsJsonPointers) {
				const segments = jsonPointer.split("/").slice(1);
				let keywords = metaSchema;
				for (const seg of segments) keywords = keywords[seg];
				for (const key in rules) {
					const rule = rules[key];
					if (typeof rule != "object") continue;
					const { $data } = rule.definition;
					const schema = keywords[key];
					if ($data && schema) keywords[key] = schemaOrData(schema);
				}
			}
			return metaSchema;
		}
		_removeAllSchemas(schemas, regex) {
			for (const keyRef in schemas) {
				const sch = schemas[keyRef];
				if (!regex || regex.test(keyRef)) {
					if (typeof sch == "string") delete schemas[keyRef];
					else if (sch && !sch.meta) {
						this._cache.delete(sch.schema);
						delete schemas[keyRef];
					}
				}
			}
		}
		_addSchema(schema, meta, baseId, validateSchema = this.opts.validateSchema, addSchema = this.opts.addUsedSchema) {
			let id;
			const { schemaId } = this.opts;
			if (typeof schema == "object") id = schema[schemaId];
			else if (this.opts.jtd) throw new Error("schema must be object");
			else if (typeof schema != "boolean") throw new Error("schema must be object or boolean");
			let sch = this._cache.get(schema);
			if (sch !== void 0) return sch;
			baseId = (0, resolve_1.normalizeId)(id || baseId);
			const localRefs = resolve_1.getSchemaRefs.call(this, schema, baseId);
			sch = new compile_1.SchemaEnv({
				schema,
				schemaId,
				meta,
				baseId,
				localRefs
			});
			this._cache.set(sch.schema, sch);
			if (addSchema && !baseId.startsWith("#")) {
				if (baseId) this._checkUnique(baseId);
				this.refs[baseId] = sch;
			}
			if (validateSchema) this.validateSchema(schema, true);
			return sch;
		}
		_checkUnique(id) {
			if (this.schemas[id] || this.refs[id]) throw new Error(`schema with key or id "${id}" already exists`);
		}
		_compileSchemaEnv(sch) {
			if (sch.meta) this._compileMetaSchema(sch);
			else compile_1.compileSchema.call(this, sch);
			/* istanbul ignore if */
			if (!sch.validate) throw new Error("ajv implementation error");
			return sch.validate;
		}
		_compileMetaSchema(sch) {
			const currentOpts = this.opts;
			this.opts = this._metaOpts;
			try {
				compile_1.compileSchema.call(this, sch);
			} finally {
				this.opts = currentOpts;
			}
		}
	};
	Ajv.ValidationError = validation_error_1.default;
	Ajv.MissingRefError = ref_error_1.default;
	exports.default = Ajv;
	function checkOptions(checkOpts, options, msg, log = "error") {
		for (const key in checkOpts) {
			const opt = key;
			if (opt in options) this.logger[log](`${msg}: option ${key}. ${checkOpts[opt]}`);
		}
	}
	function getSchEnv(keyRef) {
		keyRef = (0, resolve_1.normalizeId)(keyRef);
		return this.schemas[keyRef] || this.refs[keyRef];
	}
	function addInitialSchemas() {
		const optsSchemas = this.opts.schemas;
		if (!optsSchemas) return;
		if (Array.isArray(optsSchemas)) this.addSchema(optsSchemas);
		else for (const key in optsSchemas) this.addSchema(optsSchemas[key], key);
	}
	function addInitialFormats() {
		for (const name in this.opts.formats) {
			const format = this.opts.formats[name];
			if (format) this.addFormat(name, format);
		}
	}
	function addInitialKeywords(defs) {
		if (Array.isArray(defs)) {
			this.addVocabulary(defs);
			return;
		}
		this.logger.warn("keywords option as map is deprecated, pass array");
		for (const keyword in defs) {
			const def = defs[keyword];
			if (!def.keyword) def.keyword = keyword;
			this.addKeyword(def);
		}
	}
	function getMetaSchemaOptions() {
		const metaOpts = { ...this.opts };
		for (const opt of META_IGNORE_OPTIONS) delete metaOpts[opt];
		return metaOpts;
	}
	var noLogs = {
		log() {},
		warn() {},
		error() {}
	};
	function getLogger(logger) {
		if (logger === false) return noLogs;
		if (logger === void 0) return console;
		if (logger.log && logger.warn && logger.error) return logger;
		throw new Error("logger must implement log, warn and error methods");
	}
	var KEYWORD_NAME = /^[a-z_$][a-z0-9_$:-]*$/i;
	function checkKeyword(keyword, def) {
		const { RULES } = this;
		(0, util_1.eachItem)(keyword, (kwd) => {
			if (RULES.keywords[kwd]) throw new Error(`Keyword ${kwd} is already defined`);
			if (!KEYWORD_NAME.test(kwd)) throw new Error(`Keyword ${kwd} has invalid name`);
		});
		if (!def) return;
		if (def.$data && !("code" in def || "validate" in def)) throw new Error("$data keyword must have \"code\" or \"validate\" function");
	}
	function addRule(keyword, definition, dataType) {
		var _a;
		const post = definition === null || definition === void 0 ? void 0 : definition.post;
		if (dataType && post) throw new Error("keyword with \"post\" flag cannot have \"type\"");
		const { RULES } = this;
		let ruleGroup = post ? RULES.post : RULES.rules.find(({ type: t }) => t === dataType);
		if (!ruleGroup) {
			ruleGroup = {
				type: dataType,
				rules: []
			};
			RULES.rules.push(ruleGroup);
		}
		RULES.keywords[keyword] = true;
		if (!definition) return;
		const rule = {
			keyword,
			definition: {
				...definition,
				type: (0, dataType_1.getJSONTypes)(definition.type),
				schemaType: (0, dataType_1.getJSONTypes)(definition.schemaType)
			}
		};
		if (definition.before) addBeforeRule.call(this, ruleGroup, rule, definition.before);
		else ruleGroup.rules.push(rule);
		RULES.all[keyword] = rule;
		(_a = definition.implements) === null || _a === void 0 || _a.forEach((kwd) => this.addKeyword(kwd));
	}
	function addBeforeRule(ruleGroup, rule, before) {
		const i = ruleGroup.rules.findIndex((_rule) => _rule.keyword === before);
		if (i >= 0) ruleGroup.rules.splice(i, 0, rule);
		else {
			ruleGroup.rules.push(rule);
			this.logger.warn(`rule ${before} is not defined`);
		}
	}
	function keywordMetaschema(def) {
		let { metaSchema } = def;
		if (metaSchema === void 0) return;
		if (def.$data && this.opts.$data) metaSchema = schemaOrData(metaSchema);
		def.validateSchema = this.compile(metaSchema, true);
	}
	var $dataRef = { $ref: "https://raw.githubusercontent.com/ajv-validator/ajv/master/lib/refs/data.json#" };
	function schemaOrData(schema) {
		return { anyOf: [schema, $dataRef] };
	}
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/core/id.js
var require_id = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.default = {
		keyword: "id",
		code() {
			throw new Error("NOT SUPPORTED: keyword \"id\", use \"$id\" for schema ID");
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/core/ref.js
var require_ref = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.callRef = exports.getValidate = void 0;
	var ref_error_1 = require_ref_error();
	var code_1 = require_code();
	var codegen_1 = require_codegen();
	var names_1 = require_names();
	var compile_1 = require_compile();
	var util_1 = require_util();
	var def = {
		keyword: "$ref",
		schemaType: "string",
		code(cxt) {
			const { gen, schema: $ref, it } = cxt;
			const { baseId, schemaEnv: env, validateName, opts, self } = it;
			const { root } = env;
			if (($ref === "#" || $ref === "#/") && baseId === root.baseId) return callRootRef();
			const schOrEnv = compile_1.resolveRef.call(self, root, baseId, $ref);
			if (schOrEnv === void 0) throw new ref_error_1.default(it.opts.uriResolver, baseId, $ref);
			if (schOrEnv instanceof compile_1.SchemaEnv) return callValidate(schOrEnv);
			return inlineRefSchema(schOrEnv);
			function callRootRef() {
				if (env === root) return callRef(cxt, validateName, env, env.$async);
				const rootName = gen.scopeValue("root", { ref: root });
				return callRef(cxt, (0, codegen_1._)`${rootName}.validate`, root, root.$async);
			}
			function callValidate(sch) {
				callRef(cxt, getValidate(cxt, sch), sch, sch.$async);
			}
			function inlineRefSchema(sch) {
				const schName = gen.scopeValue("schema", opts.code.source === true ? {
					ref: sch,
					code: (0, codegen_1.stringify)(sch)
				} : { ref: sch });
				const valid = gen.name("valid");
				const schCxt = cxt.subschema({
					schema: sch,
					dataTypes: [],
					schemaPath: codegen_1.nil,
					topSchemaRef: schName,
					errSchemaPath: $ref
				}, valid);
				cxt.mergeEvaluated(schCxt);
				cxt.ok(valid);
			}
		}
	};
	function getValidate(cxt, sch) {
		const { gen } = cxt;
		return sch.validate ? gen.scopeValue("validate", { ref: sch.validate }) : (0, codegen_1._)`${gen.scopeValue("wrapper", { ref: sch })}.validate`;
	}
	exports.getValidate = getValidate;
	function callRef(cxt, v, sch, $async) {
		const { gen, it } = cxt;
		const { allErrors, schemaEnv: env, opts } = it;
		const passCxt = opts.passContext ? names_1.default.this : codegen_1.nil;
		if ($async) callAsyncRef();
		else callSyncRef();
		function callAsyncRef() {
			if (!env.$async) throw new Error("async schema referenced by sync schema");
			const valid = gen.let("valid");
			gen.try(() => {
				gen.code((0, codegen_1._)`await ${(0, code_1.callValidateCode)(cxt, v, passCxt)}`);
				addEvaluatedFrom(v);
				if (!allErrors) gen.assign(valid, true);
			}, (e) => {
				gen.if((0, codegen_1._)`!(${e} instanceof ${it.ValidationError})`, () => gen.throw(e));
				addErrorsFrom(e);
				if (!allErrors) gen.assign(valid, false);
			});
			cxt.ok(valid);
		}
		function callSyncRef() {
			cxt.result((0, code_1.callValidateCode)(cxt, v, passCxt), () => addEvaluatedFrom(v), () => addErrorsFrom(v));
		}
		function addErrorsFrom(source) {
			const errs = (0, codegen_1._)`${source}.errors`;
			gen.assign(names_1.default.vErrors, (0, codegen_1._)`${names_1.default.vErrors} === null ? ${errs} : ${names_1.default.vErrors}.concat(${errs})`);
			gen.assign(names_1.default.errors, (0, codegen_1._)`${names_1.default.vErrors}.length`);
		}
		function addEvaluatedFrom(source) {
			var _a;
			if (!it.opts.unevaluated) return;
			const schEvaluated = (_a = sch === null || sch === void 0 ? void 0 : sch.validate) === null || _a === void 0 ? void 0 : _a.evaluated;
			if (it.props !== true) {
				if (schEvaluated && !schEvaluated.dynamicProps) {
					if (schEvaluated.props !== void 0) it.props = util_1.mergeEvaluated.props(gen, schEvaluated.props, it.props);
				} else {
					const props = gen.var("props", (0, codegen_1._)`${source}.evaluated.props`);
					it.props = util_1.mergeEvaluated.props(gen, props, it.props, codegen_1.Name);
				}
			}
			if (it.items !== true) {
				if (schEvaluated && !schEvaluated.dynamicItems) {
					if (schEvaluated.items !== void 0) it.items = util_1.mergeEvaluated.items(gen, schEvaluated.items, it.items);
				} else {
					const items = gen.var("items", (0, codegen_1._)`${source}.evaluated.items`);
					it.items = util_1.mergeEvaluated.items(gen, items, it.items, codegen_1.Name);
				}
			}
		}
	}
	exports.callRef = callRef;
	exports.default = def;
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/core/index.js
var require_core = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var id_1 = require_id();
	var ref_1 = require_ref();
	exports.default = [
		"$schema",
		"$id",
		"$defs",
		"$vocabulary",
		{ keyword: "$comment" },
		"definitions",
		id_1.default,
		ref_1.default
	];
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/validation/limitNumber.js
var require_limitNumber = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var codegen_1 = require_codegen();
	var ops = codegen_1.operators;
	var KWDs = {
		maximum: {
			okStr: "<=",
			ok: ops.LTE,
			fail: ops.GT
		},
		minimum: {
			okStr: ">=",
			ok: ops.GTE,
			fail: ops.LT
		},
		exclusiveMaximum: {
			okStr: "<",
			ok: ops.LT,
			fail: ops.GTE
		},
		exclusiveMinimum: {
			okStr: ">",
			ok: ops.GT,
			fail: ops.LTE
		}
	};
	exports.default = {
		keyword: Object.keys(KWDs),
		type: "number",
		schemaType: "number",
		$data: true,
		error: {
			message: ({ keyword, schemaCode }) => (0, codegen_1.str)`must be ${KWDs[keyword].okStr} ${schemaCode}`,
			params: ({ keyword, schemaCode }) => (0, codegen_1._)`{comparison: ${KWDs[keyword].okStr}, limit: ${schemaCode}}`
		},
		code(cxt) {
			const { keyword, data, schemaCode } = cxt;
			cxt.fail$data((0, codegen_1._)`${data} ${KWDs[keyword].fail} ${schemaCode} || isNaN(${data})`);
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/validation/multipleOf.js
var require_multipleOf = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var codegen_1 = require_codegen();
	exports.default = {
		keyword: "multipleOf",
		type: "number",
		schemaType: "number",
		$data: true,
		error: {
			message: ({ schemaCode }) => (0, codegen_1.str)`must be multiple of ${schemaCode}`,
			params: ({ schemaCode }) => (0, codegen_1._)`{multipleOf: ${schemaCode}}`
		},
		code(cxt) {
			const { gen, data, schemaCode, it } = cxt;
			const prec = it.opts.multipleOfPrecision;
			const res = gen.let("res");
			const invalid = prec ? (0, codegen_1._)`Math.abs(Math.round(${res}) - ${res}) > 1e-${prec}` : (0, codegen_1._)`${res} !== parseInt(${res})`;
			cxt.fail$data((0, codegen_1._)`(${schemaCode} === 0 || (${res} = ${data}/${schemaCode}, ${invalid}))`);
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/runtime/ucs2length.js
var require_ucs2length = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	function ucs2length(str) {
		const len = str.length;
		let length = 0;
		let pos = 0;
		let value;
		while (pos < len) {
			length++;
			value = str.charCodeAt(pos++);
			if (value >= 55296 && value <= 56319 && pos < len) {
				value = str.charCodeAt(pos);
				if ((value & 64512) === 56320) pos++;
			}
		}
		return length;
	}
	exports.default = ucs2length;
	ucs2length.code = "require(\"ajv/dist/runtime/ucs2length\").default";
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/validation/limitLength.js
var require_limitLength = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var codegen_1 = require_codegen();
	var util_1 = require_util();
	var ucs2length_1 = require_ucs2length();
	exports.default = {
		keyword: ["maxLength", "minLength"],
		type: "string",
		schemaType: "number",
		$data: true,
		error: {
			message({ keyword, schemaCode }) {
				const comp = keyword === "maxLength" ? "more" : "fewer";
				return (0, codegen_1.str)`must NOT have ${comp} than ${schemaCode} characters`;
			},
			params: ({ schemaCode }) => (0, codegen_1._)`{limit: ${schemaCode}}`
		},
		code(cxt) {
			const { keyword, data, schemaCode, it } = cxt;
			const op = keyword === "maxLength" ? codegen_1.operators.GT : codegen_1.operators.LT;
			const len = it.opts.unicode === false ? (0, codegen_1._)`${data}.length` : (0, codegen_1._)`${(0, util_1.useFunc)(cxt.gen, ucs2length_1.default)}(${data})`;
			cxt.fail$data((0, codegen_1._)`${len} ${op} ${schemaCode}`);
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/validation/pattern.js
var require_pattern = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var code_1 = require_code();
	var util_1 = require_util();
	var codegen_1 = require_codegen();
	exports.default = {
		keyword: "pattern",
		type: "string",
		schemaType: "string",
		$data: true,
		error: {
			message: ({ schemaCode }) => (0, codegen_1.str)`must match pattern "${schemaCode}"`,
			params: ({ schemaCode }) => (0, codegen_1._)`{pattern: ${schemaCode}}`
		},
		code(cxt) {
			const { gen, data, $data, schema, schemaCode, it } = cxt;
			const u = it.opts.unicodeRegExp ? "u" : "";
			if ($data) {
				const { regExp } = it.opts.code;
				const regExpCode = regExp.code === "new RegExp" ? (0, codegen_1._)`new RegExp` : (0, util_1.useFunc)(gen, regExp);
				const valid = gen.let("valid");
				gen.try(() => gen.assign(valid, (0, codegen_1._)`${regExpCode}(${schemaCode}, ${u}).test(${data})`), () => gen.assign(valid, false));
				cxt.fail$data((0, codegen_1._)`!${valid}`);
			} else {
				const regExp = (0, code_1.usePattern)(cxt, schema);
				cxt.fail$data((0, codegen_1._)`!${regExp}.test(${data})`);
			}
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/validation/limitProperties.js
var require_limitProperties = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var codegen_1 = require_codegen();
	exports.default = {
		keyword: ["maxProperties", "minProperties"],
		type: "object",
		schemaType: "number",
		$data: true,
		error: {
			message({ keyword, schemaCode }) {
				const comp = keyword === "maxProperties" ? "more" : "fewer";
				return (0, codegen_1.str)`must NOT have ${comp} than ${schemaCode} properties`;
			},
			params: ({ schemaCode }) => (0, codegen_1._)`{limit: ${schemaCode}}`
		},
		code(cxt) {
			const { keyword, data, schemaCode } = cxt;
			const op = keyword === "maxProperties" ? codegen_1.operators.GT : codegen_1.operators.LT;
			cxt.fail$data((0, codegen_1._)`Object.keys(${data}).length ${op} ${schemaCode}`);
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/validation/required.js
var require_required = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var code_1 = require_code();
	var codegen_1 = require_codegen();
	var util_1 = require_util();
	exports.default = {
		keyword: "required",
		type: "object",
		schemaType: "array",
		$data: true,
		error: {
			message: ({ params: { missingProperty } }) => (0, codegen_1.str)`must have required property '${missingProperty}'`,
			params: ({ params: { missingProperty } }) => (0, codegen_1._)`{missingProperty: ${missingProperty}}`
		},
		code(cxt) {
			const { gen, schema, schemaCode, data, $data, it } = cxt;
			const { opts } = it;
			if (!$data && schema.length === 0) return;
			const useLoop = schema.length >= opts.loopRequired;
			if (it.allErrors) allErrorsMode();
			else exitOnErrorMode();
			if (opts.strictRequired) {
				const props = cxt.parentSchema.properties;
				const { definedProperties } = cxt.it;
				for (const requiredKey of schema) if ((props === null || props === void 0 ? void 0 : props[requiredKey]) === void 0 && !definedProperties.has(requiredKey)) {
					const msg = `required property "${requiredKey}" is not defined at "${it.schemaEnv.baseId + it.errSchemaPath}" (strictRequired)`;
					(0, util_1.checkStrictMode)(it, msg, it.opts.strictRequired);
				}
			}
			function allErrorsMode() {
				if (useLoop || $data) cxt.block$data(codegen_1.nil, loopAllRequired);
				else for (const prop of schema) (0, code_1.checkReportMissingProp)(cxt, prop);
			}
			function exitOnErrorMode() {
				const missing = gen.let("missing");
				if (useLoop || $data) {
					const valid = gen.let("valid", true);
					cxt.block$data(valid, () => loopUntilMissing(missing, valid));
					cxt.ok(valid);
				} else {
					gen.if((0, code_1.checkMissingProp)(cxt, schema, missing));
					(0, code_1.reportMissingProp)(cxt, missing);
					gen.else();
				}
			}
			function loopAllRequired() {
				gen.forOf("prop", schemaCode, (prop) => {
					cxt.setParams({ missingProperty: prop });
					gen.if((0, code_1.noPropertyInData)(gen, data, prop, opts.ownProperties), () => cxt.error());
				});
			}
			function loopUntilMissing(missing, valid) {
				cxt.setParams({ missingProperty: missing });
				gen.forOf(missing, schemaCode, () => {
					gen.assign(valid, (0, code_1.propertyInData)(gen, data, missing, opts.ownProperties));
					gen.if((0, codegen_1.not)(valid), () => {
						cxt.error();
						gen.break();
					});
				}, codegen_1.nil);
			}
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/validation/limitItems.js
var require_limitItems = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var codegen_1 = require_codegen();
	exports.default = {
		keyword: ["maxItems", "minItems"],
		type: "array",
		schemaType: "number",
		$data: true,
		error: {
			message({ keyword, schemaCode }) {
				const comp = keyword === "maxItems" ? "more" : "fewer";
				return (0, codegen_1.str)`must NOT have ${comp} than ${schemaCode} items`;
			},
			params: ({ schemaCode }) => (0, codegen_1._)`{limit: ${schemaCode}}`
		},
		code(cxt) {
			const { keyword, data, schemaCode } = cxt;
			const op = keyword === "maxItems" ? codegen_1.operators.GT : codegen_1.operators.LT;
			cxt.fail$data((0, codegen_1._)`${data}.length ${op} ${schemaCode}`);
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/runtime/equal.js
var require_equal = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var equal = require_fast_deep_equal();
	equal.code = "require(\"ajv/dist/runtime/equal\").default";
	exports.default = equal;
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/validation/uniqueItems.js
var require_uniqueItems = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var dataType_1 = require_dataType();
	var codegen_1 = require_codegen();
	var util_1 = require_util();
	var equal_1 = require_equal();
	exports.default = {
		keyword: "uniqueItems",
		type: "array",
		schemaType: "boolean",
		$data: true,
		error: {
			message: ({ params: { i, j } }) => (0, codegen_1.str)`must NOT have duplicate items (items ## ${j} and ${i} are identical)`,
			params: ({ params: { i, j } }) => (0, codegen_1._)`{i: ${i}, j: ${j}}`
		},
		code(cxt) {
			const { gen, data, $data, schema, parentSchema, schemaCode, it } = cxt;
			if (!$data && !schema) return;
			const valid = gen.let("valid");
			const itemTypes = parentSchema.items ? (0, dataType_1.getSchemaTypes)(parentSchema.items) : [];
			cxt.block$data(valid, validateUniqueItems, (0, codegen_1._)`${schemaCode} === false`);
			cxt.ok(valid);
			function validateUniqueItems() {
				const i = gen.let("i", (0, codegen_1._)`${data}.length`);
				const j = gen.let("j");
				cxt.setParams({
					i,
					j
				});
				gen.assign(valid, true);
				gen.if((0, codegen_1._)`${i} > 1`, () => (canOptimize() ? loopN : loopN2)(i, j));
			}
			function canOptimize() {
				return itemTypes.length > 0 && !itemTypes.some((t) => t === "object" || t === "array");
			}
			function loopN(i, j) {
				const item = gen.name("item");
				const wrongType = (0, dataType_1.checkDataTypes)(itemTypes, item, it.opts.strictNumbers, dataType_1.DataType.Wrong);
				const indices = gen.const("indices", (0, codegen_1._)`{}`);
				gen.for((0, codegen_1._)`;${i}--;`, () => {
					gen.let(item, (0, codegen_1._)`${data}[${i}]`);
					gen.if(wrongType, (0, codegen_1._)`continue`);
					if (itemTypes.length > 1) gen.if((0, codegen_1._)`typeof ${item} == "string"`, (0, codegen_1._)`${item} += "_"`);
					gen.if((0, codegen_1._)`typeof ${indices}[${item}] == "number"`, () => {
						gen.assign(j, (0, codegen_1._)`${indices}[${item}]`);
						cxt.error();
						gen.assign(valid, false).break();
					}).code((0, codegen_1._)`${indices}[${item}] = ${i}`);
				});
			}
			function loopN2(i, j) {
				const eql = (0, util_1.useFunc)(gen, equal_1.default);
				const outer = gen.name("outer");
				gen.label(outer).for((0, codegen_1._)`;${i}--;`, () => gen.for((0, codegen_1._)`${j} = ${i}; ${j}--;`, () => gen.if((0, codegen_1._)`${eql}(${data}[${i}], ${data}[${j}])`, () => {
					cxt.error();
					gen.assign(valid, false).break(outer);
				})));
			}
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/validation/const.js
var require_const = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var codegen_1 = require_codegen();
	var util_1 = require_util();
	var equal_1 = require_equal();
	exports.default = {
		keyword: "const",
		$data: true,
		error: {
			message: "must be equal to constant",
			params: ({ schemaCode }) => (0, codegen_1._)`{allowedValue: ${schemaCode}}`
		},
		code(cxt) {
			const { gen, data, $data, schemaCode, schema } = cxt;
			if ($data || schema && typeof schema == "object") cxt.fail$data((0, codegen_1._)`!${(0, util_1.useFunc)(gen, equal_1.default)}(${data}, ${schemaCode})`);
			else cxt.fail((0, codegen_1._)`${schema} !== ${data}`);
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/validation/enum.js
var require_enum = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var codegen_1 = require_codegen();
	var util_1 = require_util();
	var equal_1 = require_equal();
	exports.default = {
		keyword: "enum",
		schemaType: "array",
		$data: true,
		error: {
			message: "must be equal to one of the allowed values",
			params: ({ schemaCode }) => (0, codegen_1._)`{allowedValues: ${schemaCode}}`
		},
		code(cxt) {
			const { gen, data, $data, schema, schemaCode, it } = cxt;
			if (!$data && schema.length === 0) throw new Error("enum must have non-empty array");
			const useLoop = schema.length >= it.opts.loopEnum;
			let eql;
			const getEql = () => eql !== null && eql !== void 0 ? eql : eql = (0, util_1.useFunc)(gen, equal_1.default);
			let valid;
			if (useLoop || $data) {
				valid = gen.let("valid");
				cxt.block$data(valid, loopEnum);
			} else {
				/* istanbul ignore if */
				if (!Array.isArray(schema)) throw new Error("ajv implementation error");
				const vSchema = gen.const("vSchema", schemaCode);
				valid = (0, codegen_1.or)(...schema.map((_x, i) => equalCode(vSchema, i)));
			}
			cxt.pass(valid);
			function loopEnum() {
				gen.assign(valid, false);
				gen.forOf("v", schemaCode, (v) => gen.if((0, codegen_1._)`${getEql()}(${data}, ${v})`, () => gen.assign(valid, true).break()));
			}
			function equalCode(vSchema, i) {
				const sch = schema[i];
				return typeof sch === "object" && sch !== null ? (0, codegen_1._)`${getEql()}(${data}, ${vSchema}[${i}])` : (0, codegen_1._)`${data} === ${sch}`;
			}
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/validation/index.js
var require_validation = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var limitNumber_1 = require_limitNumber();
	var multipleOf_1 = require_multipleOf();
	var limitLength_1 = require_limitLength();
	var pattern_1 = require_pattern();
	var limitProperties_1 = require_limitProperties();
	var required_1 = require_required();
	var limitItems_1 = require_limitItems();
	var uniqueItems_1 = require_uniqueItems();
	var const_1 = require_const();
	var enum_1 = require_enum();
	exports.default = [
		limitNumber_1.default,
		multipleOf_1.default,
		limitLength_1.default,
		pattern_1.default,
		limitProperties_1.default,
		required_1.default,
		limitItems_1.default,
		uniqueItems_1.default,
		{
			keyword: "type",
			schemaType: ["string", "array"]
		},
		{
			keyword: "nullable",
			schemaType: "boolean"
		},
		const_1.default,
		enum_1.default
	];
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/applicator/additionalItems.js
var require_additionalItems = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.validateAdditionalItems = void 0;
	var codegen_1 = require_codegen();
	var util_1 = require_util();
	var def = {
		keyword: "additionalItems",
		type: "array",
		schemaType: ["boolean", "object"],
		before: "uniqueItems",
		error: {
			message: ({ params: { len } }) => (0, codegen_1.str)`must NOT have more than ${len} items`,
			params: ({ params: { len } }) => (0, codegen_1._)`{limit: ${len}}`
		},
		code(cxt) {
			const { parentSchema, it } = cxt;
			const { items } = parentSchema;
			if (!Array.isArray(items)) {
				(0, util_1.checkStrictMode)(it, "\"additionalItems\" is ignored when \"items\" is not an array of schemas");
				return;
			}
			validateAdditionalItems(cxt, items);
		}
	};
	function validateAdditionalItems(cxt, items) {
		const { gen, schema, data, keyword, it } = cxt;
		it.items = true;
		const len = gen.const("len", (0, codegen_1._)`${data}.length`);
		if (schema === false) {
			cxt.setParams({ len: items.length });
			cxt.pass((0, codegen_1._)`${len} <= ${items.length}`);
		} else if (typeof schema == "object" && !(0, util_1.alwaysValidSchema)(it, schema)) {
			const valid = gen.var("valid", (0, codegen_1._)`${len} <= ${items.length}`);
			gen.if((0, codegen_1.not)(valid), () => validateItems(valid));
			cxt.ok(valid);
		}
		function validateItems(valid) {
			gen.forRange("i", items.length, len, (i) => {
				cxt.subschema({
					keyword,
					dataProp: i,
					dataPropType: util_1.Type.Num
				}, valid);
				if (!it.allErrors) gen.if((0, codegen_1.not)(valid), () => gen.break());
			});
		}
	}
	exports.validateAdditionalItems = validateAdditionalItems;
	exports.default = def;
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/applicator/items.js
var require_items = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.validateTuple = void 0;
	var codegen_1 = require_codegen();
	var util_1 = require_util();
	var code_1 = require_code();
	var def = {
		keyword: "items",
		type: "array",
		schemaType: [
			"object",
			"array",
			"boolean"
		],
		before: "uniqueItems",
		code(cxt) {
			const { schema, it } = cxt;
			if (Array.isArray(schema)) return validateTuple(cxt, "additionalItems", schema);
			it.items = true;
			if ((0, util_1.alwaysValidSchema)(it, schema)) return;
			cxt.ok((0, code_1.validateArray)(cxt));
		}
	};
	function validateTuple(cxt, extraItems, schArr = cxt.schema) {
		const { gen, parentSchema, data, keyword, it } = cxt;
		checkStrictTuple(parentSchema);
		if (it.opts.unevaluated && schArr.length && it.items !== true) it.items = util_1.mergeEvaluated.items(gen, schArr.length, it.items);
		const valid = gen.name("valid");
		const len = gen.const("len", (0, codegen_1._)`${data}.length`);
		schArr.forEach((sch, i) => {
			if ((0, util_1.alwaysValidSchema)(it, sch)) return;
			gen.if((0, codegen_1._)`${len} > ${i}`, () => cxt.subschema({
				keyword,
				schemaProp: i,
				dataProp: i
			}, valid));
			cxt.ok(valid);
		});
		function checkStrictTuple(sch) {
			const { opts, errSchemaPath } = it;
			const l = schArr.length;
			const fullTuple = l === sch.minItems && (l === sch.maxItems || sch[extraItems] === false);
			if (opts.strictTuples && !fullTuple) {
				const msg = `"${keyword}" is ${l}-tuple, but minItems or maxItems/${extraItems} are not specified or different at path "${errSchemaPath}"`;
				(0, util_1.checkStrictMode)(it, msg, opts.strictTuples);
			}
		}
	}
	exports.validateTuple = validateTuple;
	exports.default = def;
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/applicator/prefixItems.js
var require_prefixItems = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var items_1 = require_items();
	exports.default = {
		keyword: "prefixItems",
		type: "array",
		schemaType: ["array"],
		before: "uniqueItems",
		code: (cxt) => (0, items_1.validateTuple)(cxt, "items")
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/applicator/items2020.js
var require_items2020 = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var codegen_1 = require_codegen();
	var util_1 = require_util();
	var code_1 = require_code();
	var additionalItems_1 = require_additionalItems();
	exports.default = {
		keyword: "items",
		type: "array",
		schemaType: ["object", "boolean"],
		before: "uniqueItems",
		error: {
			message: ({ params: { len } }) => (0, codegen_1.str)`must NOT have more than ${len} items`,
			params: ({ params: { len } }) => (0, codegen_1._)`{limit: ${len}}`
		},
		code(cxt) {
			const { schema, parentSchema, it } = cxt;
			const { prefixItems } = parentSchema;
			it.items = true;
			if ((0, util_1.alwaysValidSchema)(it, schema)) return;
			if (prefixItems) (0, additionalItems_1.validateAdditionalItems)(cxt, prefixItems);
			else cxt.ok((0, code_1.validateArray)(cxt));
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/applicator/contains.js
var require_contains = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var codegen_1 = require_codegen();
	var util_1 = require_util();
	exports.default = {
		keyword: "contains",
		type: "array",
		schemaType: ["object", "boolean"],
		before: "uniqueItems",
		trackErrors: true,
		error: {
			message: ({ params: { min, max } }) => max === void 0 ? (0, codegen_1.str)`must contain at least ${min} valid item(s)` : (0, codegen_1.str)`must contain at least ${min} and no more than ${max} valid item(s)`,
			params: ({ params: { min, max } }) => max === void 0 ? (0, codegen_1._)`{minContains: ${min}}` : (0, codegen_1._)`{minContains: ${min}, maxContains: ${max}}`
		},
		code(cxt) {
			const { gen, schema, parentSchema, data, it } = cxt;
			let min;
			let max;
			const { minContains, maxContains } = parentSchema;
			if (it.opts.next) {
				min = minContains === void 0 ? 1 : minContains;
				max = maxContains;
			} else min = 1;
			const len = gen.const("len", (0, codegen_1._)`${data}.length`);
			cxt.setParams({
				min,
				max
			});
			if (max === void 0 && min === 0) {
				(0, util_1.checkStrictMode)(it, `"minContains" == 0 without "maxContains": "contains" keyword ignored`);
				return;
			}
			if (max !== void 0 && min > max) {
				(0, util_1.checkStrictMode)(it, `"minContains" > "maxContains" is always invalid`);
				cxt.fail();
				return;
			}
			if ((0, util_1.alwaysValidSchema)(it, schema)) {
				let cond = (0, codegen_1._)`${len} >= ${min}`;
				if (max !== void 0) cond = (0, codegen_1._)`${cond} && ${len} <= ${max}`;
				cxt.pass(cond);
				return;
			}
			it.items = true;
			const valid = gen.name("valid");
			if (max === void 0 && min === 1) validateItems(valid, () => gen.if(valid, () => gen.break()));
			else if (min === 0) {
				gen.let(valid, true);
				if (max !== void 0) gen.if((0, codegen_1._)`${data}.length > 0`, validateItemsWithCount);
			} else {
				gen.let(valid, false);
				validateItemsWithCount();
			}
			cxt.result(valid, () => cxt.reset());
			function validateItemsWithCount() {
				const schValid = gen.name("_valid");
				const count = gen.let("count", 0);
				validateItems(schValid, () => gen.if(schValid, () => checkLimits(count)));
			}
			function validateItems(_valid, block) {
				gen.forRange("i", 0, len, (i) => {
					cxt.subschema({
						keyword: "contains",
						dataProp: i,
						dataPropType: util_1.Type.Num,
						compositeRule: true
					}, _valid);
					block();
				});
			}
			function checkLimits(count) {
				gen.code((0, codegen_1._)`${count}++`);
				if (max === void 0) gen.if((0, codegen_1._)`${count} >= ${min}`, () => gen.assign(valid, true).break());
				else {
					gen.if((0, codegen_1._)`${count} > ${max}`, () => gen.assign(valid, false).break());
					if (min === 1) gen.assign(valid, true);
					else gen.if((0, codegen_1._)`${count} >= ${min}`, () => gen.assign(valid, true));
				}
			}
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/applicator/dependencies.js
var require_dependencies = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.validateSchemaDeps = exports.validatePropertyDeps = exports.error = void 0;
	var codegen_1 = require_codegen();
	var util_1 = require_util();
	var code_1 = require_code();
	exports.error = {
		message: ({ params: { property, depsCount, deps } }) => {
			const property_ies = depsCount === 1 ? "property" : "properties";
			return (0, codegen_1.str)`must have ${property_ies} ${deps} when property ${property} is present`;
		},
		params: ({ params: { property, depsCount, deps, missingProperty } }) => (0, codegen_1._)`{property: ${property},
    missingProperty: ${missingProperty},
    depsCount: ${depsCount},
    deps: ${deps}}`
	};
	var def = {
		keyword: "dependencies",
		type: "object",
		schemaType: "object",
		error: exports.error,
		code(cxt) {
			const [propDeps, schDeps] = splitDependencies(cxt);
			validatePropertyDeps(cxt, propDeps);
			validateSchemaDeps(cxt, schDeps);
		}
	};
	function splitDependencies({ schema }) {
		const propertyDeps = {};
		const schemaDeps = {};
		for (const key in schema) {
			if (key === "__proto__") continue;
			const deps = Array.isArray(schema[key]) ? propertyDeps : schemaDeps;
			deps[key] = schema[key];
		}
		return [propertyDeps, schemaDeps];
	}
	function validatePropertyDeps(cxt, propertyDeps = cxt.schema) {
		const { gen, data, it } = cxt;
		if (Object.keys(propertyDeps).length === 0) return;
		const missing = gen.let("missing");
		for (const prop in propertyDeps) {
			const deps = propertyDeps[prop];
			if (deps.length === 0) continue;
			const hasProperty = (0, code_1.propertyInData)(gen, data, prop, it.opts.ownProperties);
			cxt.setParams({
				property: prop,
				depsCount: deps.length,
				deps: deps.join(", ")
			});
			if (it.allErrors) gen.if(hasProperty, () => {
				for (const depProp of deps) (0, code_1.checkReportMissingProp)(cxt, depProp);
			});
			else {
				gen.if((0, codegen_1._)`${hasProperty} && (${(0, code_1.checkMissingProp)(cxt, deps, missing)})`);
				(0, code_1.reportMissingProp)(cxt, missing);
				gen.else();
			}
		}
	}
	exports.validatePropertyDeps = validatePropertyDeps;
	function validateSchemaDeps(cxt, schemaDeps = cxt.schema) {
		const { gen, data, keyword, it } = cxt;
		const valid = gen.name("valid");
		for (const prop in schemaDeps) {
			if ((0, util_1.alwaysValidSchema)(it, schemaDeps[prop])) continue;
			gen.if((0, code_1.propertyInData)(gen, data, prop, it.opts.ownProperties), () => {
				const schCxt = cxt.subschema({
					keyword,
					schemaProp: prop
				}, valid);
				cxt.mergeValidEvaluated(schCxt, valid);
			}, () => gen.var(valid, true));
			cxt.ok(valid);
		}
	}
	exports.validateSchemaDeps = validateSchemaDeps;
	exports.default = def;
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/applicator/propertyNames.js
var require_propertyNames = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var codegen_1 = require_codegen();
	var util_1 = require_util();
	exports.default = {
		keyword: "propertyNames",
		type: "object",
		schemaType: ["object", "boolean"],
		error: {
			message: "property name must be valid",
			params: ({ params }) => (0, codegen_1._)`{propertyName: ${params.propertyName}}`
		},
		code(cxt) {
			const { gen, schema, data, it } = cxt;
			if ((0, util_1.alwaysValidSchema)(it, schema)) return;
			const valid = gen.name("valid");
			gen.forIn("key", data, (key) => {
				cxt.setParams({ propertyName: key });
				cxt.subschema({
					keyword: "propertyNames",
					data: key,
					dataTypes: ["string"],
					propertyName: key,
					compositeRule: true
				}, valid);
				gen.if((0, codegen_1.not)(valid), () => {
					cxt.error(true);
					if (!it.allErrors) gen.break();
				});
			});
			cxt.ok(valid);
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/applicator/additionalProperties.js
var require_additionalProperties = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var code_1 = require_code();
	var codegen_1 = require_codegen();
	var names_1 = require_names();
	var util_1 = require_util();
	exports.default = {
		keyword: "additionalProperties",
		type: ["object"],
		schemaType: ["boolean", "object"],
		allowUndefined: true,
		trackErrors: true,
		error: {
			message: "must NOT have additional properties",
			params: ({ params }) => (0, codegen_1._)`{additionalProperty: ${params.additionalProperty}}`
		},
		code(cxt) {
			const { gen, schema, parentSchema, data, errsCount, it } = cxt;
			/* istanbul ignore if */
			if (!errsCount) throw new Error("ajv implementation error");
			const { allErrors, opts } = it;
			it.props = true;
			if (opts.removeAdditional !== "all" && (0, util_1.alwaysValidSchema)(it, schema)) return;
			const props = (0, code_1.allSchemaProperties)(parentSchema.properties);
			const patProps = (0, code_1.allSchemaProperties)(parentSchema.patternProperties);
			checkAdditionalProperties();
			cxt.ok((0, codegen_1._)`${errsCount} === ${names_1.default.errors}`);
			function checkAdditionalProperties() {
				gen.forIn("key", data, (key) => {
					if (!props.length && !patProps.length) additionalPropertyCode(key);
					else gen.if(isAdditional(key), () => additionalPropertyCode(key));
				});
			}
			function isAdditional(key) {
				let definedProp;
				if (props.length > 8) {
					const propsSchema = (0, util_1.schemaRefOrVal)(it, parentSchema.properties, "properties");
					definedProp = (0, code_1.isOwnProperty)(gen, propsSchema, key);
				} else if (props.length) definedProp = (0, codegen_1.or)(...props.map((p) => (0, codegen_1._)`${key} === ${p}`));
				else definedProp = codegen_1.nil;
				if (patProps.length) definedProp = (0, codegen_1.or)(definedProp, ...patProps.map((p) => (0, codegen_1._)`${(0, code_1.usePattern)(cxt, p)}.test(${key})`));
				return (0, codegen_1.not)(definedProp);
			}
			function deleteAdditional(key) {
				gen.code((0, codegen_1._)`delete ${data}[${key}]`);
			}
			function additionalPropertyCode(key) {
				if (opts.removeAdditional === "all" || opts.removeAdditional && schema === false) {
					deleteAdditional(key);
					return;
				}
				if (schema === false) {
					cxt.setParams({ additionalProperty: key });
					cxt.error();
					if (!allErrors) gen.break();
					return;
				}
				if (typeof schema == "object" && !(0, util_1.alwaysValidSchema)(it, schema)) {
					const valid = gen.name("valid");
					if (opts.removeAdditional === "failing") {
						applyAdditionalSchema(key, valid, false);
						gen.if((0, codegen_1.not)(valid), () => {
							cxt.reset();
							deleteAdditional(key);
						});
					} else {
						applyAdditionalSchema(key, valid);
						if (!allErrors) gen.if((0, codegen_1.not)(valid), () => gen.break());
					}
				}
			}
			function applyAdditionalSchema(key, valid, errors) {
				const subschema = {
					keyword: "additionalProperties",
					dataProp: key,
					dataPropType: util_1.Type.Str
				};
				if (errors === false) Object.assign(subschema, {
					compositeRule: true,
					createErrors: false,
					allErrors: false
				});
				cxt.subschema(subschema, valid);
			}
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/applicator/properties.js
var require_properties = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var validate_1 = require_validate();
	var code_1 = require_code();
	var util_1 = require_util();
	var additionalProperties_1 = require_additionalProperties();
	exports.default = {
		keyword: "properties",
		type: "object",
		schemaType: "object",
		code(cxt) {
			const { gen, schema, parentSchema, data, it } = cxt;
			if (it.opts.removeAdditional === "all" && parentSchema.additionalProperties === void 0) additionalProperties_1.default.code(new validate_1.KeywordCxt(it, additionalProperties_1.default, "additionalProperties"));
			const allProps = (0, code_1.allSchemaProperties)(schema);
			for (const prop of allProps) it.definedProperties.add(prop);
			if (it.opts.unevaluated && allProps.length && it.props !== true) it.props = util_1.mergeEvaluated.props(gen, (0, util_1.toHash)(allProps), it.props);
			const properties = allProps.filter((p) => !(0, util_1.alwaysValidSchema)(it, schema[p]));
			if (properties.length === 0) return;
			const valid = gen.name("valid");
			for (const prop of properties) {
				if (hasDefault(prop)) applyPropertySchema(prop);
				else {
					gen.if((0, code_1.propertyInData)(gen, data, prop, it.opts.ownProperties));
					applyPropertySchema(prop);
					if (!it.allErrors) gen.else().var(valid, true);
					gen.endIf();
				}
				cxt.it.definedProperties.add(prop);
				cxt.ok(valid);
			}
			function hasDefault(prop) {
				return it.opts.useDefaults && !it.compositeRule && schema[prop].default !== void 0;
			}
			function applyPropertySchema(prop) {
				cxt.subschema({
					keyword: "properties",
					schemaProp: prop,
					dataProp: prop
				}, valid);
			}
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/applicator/patternProperties.js
var require_patternProperties = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var code_1 = require_code();
	var codegen_1 = require_codegen();
	var util_1 = require_util();
	var util_2 = require_util();
	exports.default = {
		keyword: "patternProperties",
		type: "object",
		schemaType: "object",
		code(cxt) {
			const { gen, schema, data, parentSchema, it } = cxt;
			const { opts } = it;
			const patterns = (0, code_1.allSchemaProperties)(schema);
			const alwaysValidPatterns = patterns.filter((p) => (0, util_1.alwaysValidSchema)(it, schema[p]));
			if (patterns.length === 0 || alwaysValidPatterns.length === patterns.length && (!it.opts.unevaluated || it.props === true)) return;
			const checkProperties = opts.strictSchema && !opts.allowMatchingProperties && parentSchema.properties;
			const valid = gen.name("valid");
			if (it.props !== true && !(it.props instanceof codegen_1.Name)) it.props = (0, util_2.evaluatedPropsToName)(gen, it.props);
			const { props } = it;
			validatePatternProperties();
			function validatePatternProperties() {
				for (const pat of patterns) {
					if (checkProperties) checkMatchingProperties(pat);
					if (it.allErrors) validateProperties(pat);
					else {
						gen.var(valid, true);
						validateProperties(pat);
						gen.if(valid);
					}
				}
			}
			function checkMatchingProperties(pat) {
				for (const prop in checkProperties) if (new RegExp(pat).test(prop)) (0, util_1.checkStrictMode)(it, `property ${prop} matches pattern ${pat} (use allowMatchingProperties)`);
			}
			function validateProperties(pat) {
				gen.forIn("key", data, (key) => {
					gen.if((0, codegen_1._)`${(0, code_1.usePattern)(cxt, pat)}.test(${key})`, () => {
						const alwaysValid = alwaysValidPatterns.includes(pat);
						if (!alwaysValid) cxt.subschema({
							keyword: "patternProperties",
							schemaProp: pat,
							dataProp: key,
							dataPropType: util_2.Type.Str
						}, valid);
						if (it.opts.unevaluated && props !== true) gen.assign((0, codegen_1._)`${props}[${key}]`, true);
						else if (!alwaysValid && !it.allErrors) gen.if((0, codegen_1.not)(valid), () => gen.break());
					});
				});
			}
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/applicator/not.js
var require_not = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var util_1 = require_util();
	exports.default = {
		keyword: "not",
		schemaType: ["object", "boolean"],
		trackErrors: true,
		code(cxt) {
			const { gen, schema, it } = cxt;
			if ((0, util_1.alwaysValidSchema)(it, schema)) {
				cxt.fail();
				return;
			}
			const valid = gen.name("valid");
			cxt.subschema({
				keyword: "not",
				compositeRule: true,
				createErrors: false,
				allErrors: false
			}, valid);
			cxt.failResult(valid, () => cxt.reset(), () => cxt.error());
		},
		error: { message: "must NOT be valid" }
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/applicator/anyOf.js
var require_anyOf = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.default = {
		keyword: "anyOf",
		schemaType: "array",
		trackErrors: true,
		code: require_code().validateUnion,
		error: { message: "must match a schema in anyOf" }
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/applicator/oneOf.js
var require_oneOf = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var codegen_1 = require_codegen();
	var util_1 = require_util();
	exports.default = {
		keyword: "oneOf",
		schemaType: "array",
		trackErrors: true,
		error: {
			message: "must match exactly one schema in oneOf",
			params: ({ params }) => (0, codegen_1._)`{passingSchemas: ${params.passing}}`
		},
		code(cxt) {
			const { gen, schema, parentSchema, it } = cxt;
			/* istanbul ignore if */
			if (!Array.isArray(schema)) throw new Error("ajv implementation error");
			if (it.opts.discriminator && parentSchema.discriminator) return;
			const schArr = schema;
			const valid = gen.let("valid", false);
			const passing = gen.let("passing", null);
			const schValid = gen.name("_valid");
			cxt.setParams({ passing });
			gen.block(validateOneOf);
			cxt.result(valid, () => cxt.reset(), () => cxt.error(true));
			function validateOneOf() {
				schArr.forEach((sch, i) => {
					let schCxt;
					if ((0, util_1.alwaysValidSchema)(it, sch)) gen.var(schValid, true);
					else schCxt = cxt.subschema({
						keyword: "oneOf",
						schemaProp: i,
						compositeRule: true
					}, schValid);
					if (i > 0) gen.if((0, codegen_1._)`${schValid} && ${valid}`).assign(valid, false).assign(passing, (0, codegen_1._)`[${passing}, ${i}]`).else();
					gen.if(schValid, () => {
						gen.assign(valid, true);
						gen.assign(passing, i);
						if (schCxt) cxt.mergeEvaluated(schCxt, codegen_1.Name);
					});
				});
			}
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/applicator/allOf.js
var require_allOf = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var util_1 = require_util();
	exports.default = {
		keyword: "allOf",
		schemaType: "array",
		code(cxt) {
			const { gen, schema, it } = cxt;
			/* istanbul ignore if */
			if (!Array.isArray(schema)) throw new Error("ajv implementation error");
			const valid = gen.name("valid");
			schema.forEach((sch, i) => {
				if ((0, util_1.alwaysValidSchema)(it, sch)) return;
				const schCxt = cxt.subschema({
					keyword: "allOf",
					schemaProp: i
				}, valid);
				cxt.ok(valid);
				cxt.mergeEvaluated(schCxt);
			});
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/applicator/if.js
var require_if = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var codegen_1 = require_codegen();
	var util_1 = require_util();
	var def = {
		keyword: "if",
		schemaType: ["object", "boolean"],
		trackErrors: true,
		error: {
			message: ({ params }) => (0, codegen_1.str)`must match "${params.ifClause}" schema`,
			params: ({ params }) => (0, codegen_1._)`{failingKeyword: ${params.ifClause}}`
		},
		code(cxt) {
			const { gen, parentSchema, it } = cxt;
			if (parentSchema.then === void 0 && parentSchema.else === void 0) (0, util_1.checkStrictMode)(it, "\"if\" without \"then\" and \"else\" is ignored");
			const hasThen = hasSchema(it, "then");
			const hasElse = hasSchema(it, "else");
			if (!hasThen && !hasElse) return;
			const valid = gen.let("valid", true);
			const schValid = gen.name("_valid");
			validateIf();
			cxt.reset();
			if (hasThen && hasElse) {
				const ifClause = gen.let("ifClause");
				cxt.setParams({ ifClause });
				gen.if(schValid, validateClause("then", ifClause), validateClause("else", ifClause));
			} else if (hasThen) gen.if(schValid, validateClause("then"));
			else gen.if((0, codegen_1.not)(schValid), validateClause("else"));
			cxt.pass(valid, () => cxt.error(true));
			function validateIf() {
				const schCxt = cxt.subschema({
					keyword: "if",
					compositeRule: true,
					createErrors: false,
					allErrors: false
				}, schValid);
				cxt.mergeEvaluated(schCxt);
			}
			function validateClause(keyword, ifClause) {
				return () => {
					const schCxt = cxt.subschema({ keyword }, schValid);
					gen.assign(valid, schValid);
					cxt.mergeValidEvaluated(schCxt, valid);
					if (ifClause) gen.assign(ifClause, (0, codegen_1._)`${keyword}`);
					else cxt.setParams({ ifClause: keyword });
				};
			}
		}
	};
	function hasSchema(it, keyword) {
		const schema = it.schema[keyword];
		return schema !== void 0 && !(0, util_1.alwaysValidSchema)(it, schema);
	}
	exports.default = def;
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/applicator/thenElse.js
var require_thenElse = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var util_1 = require_util();
	exports.default = {
		keyword: ["then", "else"],
		schemaType: ["object", "boolean"],
		code({ keyword, parentSchema, it }) {
			if (parentSchema.if === void 0) (0, util_1.checkStrictMode)(it, `"${keyword}" without "if" is ignored`);
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/applicator/index.js
var require_applicator = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var additionalItems_1 = require_additionalItems();
	var prefixItems_1 = require_prefixItems();
	var items_1 = require_items();
	var items2020_1 = require_items2020();
	var contains_1 = require_contains();
	var dependencies_1 = require_dependencies();
	var propertyNames_1 = require_propertyNames();
	var additionalProperties_1 = require_additionalProperties();
	var properties_1 = require_properties();
	var patternProperties_1 = require_patternProperties();
	var not_1 = require_not();
	var anyOf_1 = require_anyOf();
	var oneOf_1 = require_oneOf();
	var allOf_1 = require_allOf();
	var if_1 = require_if();
	var thenElse_1 = require_thenElse();
	function getApplicator(draft2020 = false) {
		const applicator = [
			not_1.default,
			anyOf_1.default,
			oneOf_1.default,
			allOf_1.default,
			if_1.default,
			thenElse_1.default,
			propertyNames_1.default,
			additionalProperties_1.default,
			dependencies_1.default,
			properties_1.default,
			patternProperties_1.default
		];
		if (draft2020) applicator.push(prefixItems_1.default, items2020_1.default);
		else applicator.push(additionalItems_1.default, items_1.default);
		applicator.push(contains_1.default);
		return applicator;
	}
	exports.default = getApplicator;
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/dynamic/dynamicAnchor.js
var require_dynamicAnchor = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.dynamicAnchor = void 0;
	var codegen_1 = require_codegen();
	var names_1 = require_names();
	var compile_1 = require_compile();
	var ref_1 = require_ref();
	var def = {
		keyword: "$dynamicAnchor",
		schemaType: "string",
		code: (cxt) => dynamicAnchor(cxt, cxt.schema)
	};
	function dynamicAnchor(cxt, anchor) {
		const { gen, it } = cxt;
		it.schemaEnv.root.dynamicAnchors[anchor] = true;
		const v = (0, codegen_1._)`${names_1.default.dynamicAnchors}${(0, codegen_1.getProperty)(anchor)}`;
		const validate = it.errSchemaPath === "#" ? it.validateName : _getValidate(cxt);
		gen.if((0, codegen_1._)`!${v}`, () => gen.assign(v, validate));
	}
	exports.dynamicAnchor = dynamicAnchor;
	function _getValidate(cxt) {
		const { schemaEnv, schema, self } = cxt.it;
		const { root, baseId, localRefs, meta } = schemaEnv.root;
		const { schemaId } = self.opts;
		const sch = new compile_1.SchemaEnv({
			schema,
			schemaId,
			root,
			baseId,
			localRefs,
			meta
		});
		compile_1.compileSchema.call(self, sch);
		return (0, ref_1.getValidate)(cxt, sch);
	}
	exports.default = def;
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/dynamic/dynamicRef.js
var require_dynamicRef = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.dynamicRef = void 0;
	var codegen_1 = require_codegen();
	var names_1 = require_names();
	var ref_1 = require_ref();
	var def = {
		keyword: "$dynamicRef",
		schemaType: "string",
		code: (cxt) => dynamicRef(cxt, cxt.schema)
	};
	function dynamicRef(cxt, ref) {
		const { gen, keyword, it } = cxt;
		if (ref[0] !== "#") throw new Error(`"${keyword}" only supports hash fragment reference`);
		const anchor = ref.slice(1);
		if (it.allErrors) _dynamicRef();
		else {
			const valid = gen.let("valid", false);
			_dynamicRef(valid);
			cxt.ok(valid);
		}
		function _dynamicRef(valid) {
			if (it.schemaEnv.root.dynamicAnchors[anchor]) {
				const v = gen.let("_v", (0, codegen_1._)`${names_1.default.dynamicAnchors}${(0, codegen_1.getProperty)(anchor)}`);
				gen.if(v, _callRef(v, valid), _callRef(it.validateName, valid));
			} else _callRef(it.validateName, valid)();
		}
		function _callRef(validate, valid) {
			return valid ? () => gen.block(() => {
				(0, ref_1.callRef)(cxt, validate);
				gen.let(valid, true);
			}) : () => (0, ref_1.callRef)(cxt, validate);
		}
	}
	exports.dynamicRef = dynamicRef;
	exports.default = def;
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/dynamic/recursiveAnchor.js
var require_recursiveAnchor = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var dynamicAnchor_1 = require_dynamicAnchor();
	var util_1 = require_util();
	exports.default = {
		keyword: "$recursiveAnchor",
		schemaType: "boolean",
		code(cxt) {
			if (cxt.schema) (0, dynamicAnchor_1.dynamicAnchor)(cxt, "");
			else (0, util_1.checkStrictMode)(cxt.it, "$recursiveAnchor: false is ignored");
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/dynamic/recursiveRef.js
var require_recursiveRef = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var dynamicRef_1 = require_dynamicRef();
	exports.default = {
		keyword: "$recursiveRef",
		schemaType: "string",
		code: (cxt) => (0, dynamicRef_1.dynamicRef)(cxt, cxt.schema)
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/dynamic/index.js
var require_dynamic = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var dynamicAnchor_1 = require_dynamicAnchor();
	var dynamicRef_1 = require_dynamicRef();
	var recursiveAnchor_1 = require_recursiveAnchor();
	var recursiveRef_1 = require_recursiveRef();
	exports.default = [
		dynamicAnchor_1.default,
		dynamicRef_1.default,
		recursiveAnchor_1.default,
		recursiveRef_1.default
	];
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/validation/dependentRequired.js
var require_dependentRequired = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var dependencies_1 = require_dependencies();
	exports.default = {
		keyword: "dependentRequired",
		type: "object",
		schemaType: "object",
		error: dependencies_1.error,
		code: (cxt) => (0, dependencies_1.validatePropertyDeps)(cxt)
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/applicator/dependentSchemas.js
var require_dependentSchemas = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var dependencies_1 = require_dependencies();
	exports.default = {
		keyword: "dependentSchemas",
		type: "object",
		schemaType: "object",
		code: (cxt) => (0, dependencies_1.validateSchemaDeps)(cxt)
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/validation/limitContains.js
var require_limitContains = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var util_1 = require_util();
	exports.default = {
		keyword: ["maxContains", "minContains"],
		type: "array",
		schemaType: "number",
		code({ keyword, parentSchema, it }) {
			if (parentSchema.contains === void 0) (0, util_1.checkStrictMode)(it, `"${keyword}" without "contains" is ignored`);
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/next.js
var require_next = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var dependentRequired_1 = require_dependentRequired();
	var dependentSchemas_1 = require_dependentSchemas();
	var limitContains_1 = require_limitContains();
	exports.default = [
		dependentRequired_1.default,
		dependentSchemas_1.default,
		limitContains_1.default
	];
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/unevaluated/unevaluatedProperties.js
var require_unevaluatedProperties = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var codegen_1 = require_codegen();
	var util_1 = require_util();
	var names_1 = require_names();
	exports.default = {
		keyword: "unevaluatedProperties",
		type: "object",
		schemaType: ["boolean", "object"],
		trackErrors: true,
		error: {
			message: "must NOT have unevaluated properties",
			params: ({ params }) => (0, codegen_1._)`{unevaluatedProperty: ${params.unevaluatedProperty}}`
		},
		code(cxt) {
			const { gen, schema, data, errsCount, it } = cxt;
			/* istanbul ignore if */
			if (!errsCount) throw new Error("ajv implementation error");
			const { allErrors, props } = it;
			if (props instanceof codegen_1.Name) gen.if((0, codegen_1._)`${props} !== true`, () => gen.forIn("key", data, (key) => gen.if(unevaluatedDynamic(props, key), () => unevaluatedPropCode(key))));
			else if (props !== true) gen.forIn("key", data, (key) => props === void 0 ? unevaluatedPropCode(key) : gen.if(unevaluatedStatic(props, key), () => unevaluatedPropCode(key)));
			it.props = true;
			cxt.ok((0, codegen_1._)`${errsCount} === ${names_1.default.errors}`);
			function unevaluatedPropCode(key) {
				if (schema === false) {
					cxt.setParams({ unevaluatedProperty: key });
					cxt.error();
					if (!allErrors) gen.break();
					return;
				}
				if (!(0, util_1.alwaysValidSchema)(it, schema)) {
					const valid = gen.name("valid");
					cxt.subschema({
						keyword: "unevaluatedProperties",
						dataProp: key,
						dataPropType: util_1.Type.Str
					}, valid);
					if (!allErrors) gen.if((0, codegen_1.not)(valid), () => gen.break());
				}
			}
			function unevaluatedDynamic(evaluatedProps, key) {
				return (0, codegen_1._)`!${evaluatedProps} || !${evaluatedProps}[${key}]`;
			}
			function unevaluatedStatic(evaluatedProps, key) {
				const ps = [];
				for (const p in evaluatedProps) if (evaluatedProps[p] === true) ps.push((0, codegen_1._)`${key} !== ${p}`);
				return (0, codegen_1.and)(...ps);
			}
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/unevaluated/unevaluatedItems.js
var require_unevaluatedItems = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var codegen_1 = require_codegen();
	var util_1 = require_util();
	exports.default = {
		keyword: "unevaluatedItems",
		type: "array",
		schemaType: ["boolean", "object"],
		error: {
			message: ({ params: { len } }) => (0, codegen_1.str)`must NOT have more than ${len} items`,
			params: ({ params: { len } }) => (0, codegen_1._)`{limit: ${len}}`
		},
		code(cxt) {
			const { gen, schema, data, it } = cxt;
			const items = it.items || 0;
			if (items === true) return;
			const len = gen.const("len", (0, codegen_1._)`${data}.length`);
			if (schema === false) {
				cxt.setParams({ len: items });
				cxt.fail((0, codegen_1._)`${len} > ${items}`);
			} else if (typeof schema == "object" && !(0, util_1.alwaysValidSchema)(it, schema)) {
				const valid = gen.var("valid", (0, codegen_1._)`${len} <= ${items}`);
				gen.if((0, codegen_1.not)(valid), () => validateItems(valid, items));
				cxt.ok(valid);
			}
			it.items = true;
			function validateItems(valid, from) {
				gen.forRange("i", from, len, (i) => {
					cxt.subschema({
						keyword: "unevaluatedItems",
						dataProp: i,
						dataPropType: util_1.Type.Num
					}, valid);
					if (!it.allErrors) gen.if((0, codegen_1.not)(valid), () => gen.break());
				});
			}
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/unevaluated/index.js
var require_unevaluated = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var unevaluatedProperties_1 = require_unevaluatedProperties();
	var unevaluatedItems_1 = require_unevaluatedItems();
	exports.default = [unevaluatedProperties_1.default, unevaluatedItems_1.default];
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/format/format.js
var require_format$1 = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var codegen_1 = require_codegen();
	exports.default = {
		keyword: "format",
		type: ["number", "string"],
		schemaType: "string",
		$data: true,
		error: {
			message: ({ schemaCode }) => (0, codegen_1.str)`must match format "${schemaCode}"`,
			params: ({ schemaCode }) => (0, codegen_1._)`{format: ${schemaCode}}`
		},
		code(cxt, ruleType) {
			const { gen, data, $data, schema, schemaCode, it } = cxt;
			const { opts, errSchemaPath, schemaEnv, self } = it;
			if (!opts.validateFormats) return;
			if ($data) validate$DataFormat();
			else validateFormat();
			function validate$DataFormat() {
				const fmts = gen.scopeValue("formats", {
					ref: self.formats,
					code: opts.code.formats
				});
				const fDef = gen.const("fDef", (0, codegen_1._)`${fmts}[${schemaCode}]`);
				const fType = gen.let("fType");
				const format = gen.let("format");
				gen.if((0, codegen_1._)`typeof ${fDef} == "object" && !(${fDef} instanceof RegExp)`, () => gen.assign(fType, (0, codegen_1._)`${fDef}.type || "string"`).assign(format, (0, codegen_1._)`${fDef}.validate`), () => gen.assign(fType, (0, codegen_1._)`"string"`).assign(format, fDef));
				cxt.fail$data((0, codegen_1.or)(unknownFmt(), invalidFmt()));
				function unknownFmt() {
					if (opts.strictSchema === false) return codegen_1.nil;
					return (0, codegen_1._)`${schemaCode} && !${format}`;
				}
				function invalidFmt() {
					const callFormat = schemaEnv.$async ? (0, codegen_1._)`(${fDef}.async ? await ${format}(${data}) : ${format}(${data}))` : (0, codegen_1._)`${format}(${data})`;
					const validData = (0, codegen_1._)`(typeof ${format} == "function" ? ${callFormat} : ${format}.test(${data}))`;
					return (0, codegen_1._)`${format} && ${format} !== true && ${fType} === ${ruleType} && !${validData}`;
				}
			}
			function validateFormat() {
				const formatDef = self.formats[schema];
				if (!formatDef) {
					unknownFormat();
					return;
				}
				if (formatDef === true) return;
				const [fmtType, format, fmtRef] = getFormat(formatDef);
				if (fmtType === ruleType) cxt.pass(validCondition());
				function unknownFormat() {
					if (opts.strictSchema === false) {
						self.logger.warn(unknownMsg());
						return;
					}
					throw new Error(unknownMsg());
					function unknownMsg() {
						return `unknown format "${schema}" ignored in schema at path "${errSchemaPath}"`;
					}
				}
				function getFormat(fmtDef) {
					const code = fmtDef instanceof RegExp ? (0, codegen_1.regexpCode)(fmtDef) : opts.code.formats ? (0, codegen_1._)`${opts.code.formats}${(0, codegen_1.getProperty)(schema)}` : void 0;
					const fmt = gen.scopeValue("formats", {
						key: schema,
						ref: fmtDef,
						code
					});
					if (typeof fmtDef == "object" && !(fmtDef instanceof RegExp)) return [
						fmtDef.type || "string",
						fmtDef.validate,
						(0, codegen_1._)`${fmt}.validate`
					];
					return [
						"string",
						fmtDef,
						fmt
					];
				}
				function validCondition() {
					if (typeof formatDef == "object" && !(formatDef instanceof RegExp) && formatDef.async) {
						if (!schemaEnv.$async) throw new Error("async format in sync schema");
						return (0, codegen_1._)`await ${fmtRef}(${data})`;
					}
					return typeof format == "function" ? (0, codegen_1._)`${fmtRef}(${data})` : (0, codegen_1._)`${fmtRef}.test(${data})`;
				}
			}
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/format/index.js
var require_format = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.default = [require_format$1().default];
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/metadata.js
var require_metadata = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.contentVocabulary = exports.metadataVocabulary = void 0;
	exports.metadataVocabulary = [
		"title",
		"description",
		"default",
		"deprecated",
		"readOnly",
		"writeOnly",
		"examples"
	];
	exports.contentVocabulary = [
		"contentMediaType",
		"contentEncoding",
		"contentSchema"
	];
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/draft2020.js
var require_draft2020 = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var core_1 = require_core();
	var validation_1 = require_validation();
	var applicator_1 = require_applicator();
	var dynamic_1 = require_dynamic();
	var next_1 = require_next();
	var unevaluated_1 = require_unevaluated();
	var format_1 = require_format();
	var metadata_1 = require_metadata();
	exports.default = [
		dynamic_1.default,
		core_1.default,
		validation_1.default,
		(0, applicator_1.default)(true),
		format_1.default,
		metadata_1.metadataVocabulary,
		metadata_1.contentVocabulary,
		next_1.default,
		unevaluated_1.default
	];
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/discriminator/types.js
var require_types = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.DiscrError = void 0;
	var DiscrError;
	(function(DiscrError) {
		DiscrError["Tag"] = "tag";
		DiscrError["Mapping"] = "mapping";
	})(DiscrError || (exports.DiscrError = DiscrError = {}));
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/discriminator/index.js
var require_discriminator = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var codegen_1 = require_codegen();
	var types_1 = require_types();
	var compile_1 = require_compile();
	var ref_error_1 = require_ref_error();
	var util_1 = require_util();
	exports.default = {
		keyword: "discriminator",
		type: "object",
		schemaType: "object",
		error: {
			message: ({ params: { discrError, tagName } }) => discrError === types_1.DiscrError.Tag ? `tag "${tagName}" must be string` : `value of tag "${tagName}" must be in oneOf`,
			params: ({ params: { discrError, tag, tagName } }) => (0, codegen_1._)`{error: ${discrError}, tag: ${tagName}, tagValue: ${tag}}`
		},
		code(cxt) {
			const { gen, data, schema, parentSchema, it } = cxt;
			const { oneOf } = parentSchema;
			if (!it.opts.discriminator) throw new Error("discriminator: requires discriminator option");
			const tagName = schema.propertyName;
			if (typeof tagName != "string") throw new Error("discriminator: requires propertyName");
			if (schema.mapping) throw new Error("discriminator: mapping is not supported");
			if (!oneOf) throw new Error("discriminator: requires oneOf keyword");
			const valid = gen.let("valid", false);
			const tag = gen.const("tag", (0, codegen_1._)`${data}${(0, codegen_1.getProperty)(tagName)}`);
			gen.if((0, codegen_1._)`typeof ${tag} == "string"`, () => validateMapping(), () => cxt.error(false, {
				discrError: types_1.DiscrError.Tag,
				tag,
				tagName
			}));
			cxt.ok(valid);
			function validateMapping() {
				const mapping = getMapping();
				gen.if(false);
				for (const tagValue in mapping) {
					gen.elseIf((0, codegen_1._)`${tag} === ${tagValue}`);
					gen.assign(valid, applyTagSchema(mapping[tagValue]));
				}
				gen.else();
				cxt.error(false, {
					discrError: types_1.DiscrError.Mapping,
					tag,
					tagName
				});
				gen.endIf();
			}
			function applyTagSchema(schemaProp) {
				const _valid = gen.name("valid");
				const schCxt = cxt.subschema({
					keyword: "oneOf",
					schemaProp
				}, _valid);
				cxt.mergeEvaluated(schCxt, codegen_1.Name);
				return _valid;
			}
			function getMapping() {
				var _a;
				const oneOfMapping = {};
				const topRequired = hasRequired(parentSchema);
				let tagRequired = true;
				for (let i = 0; i < oneOf.length; i++) {
					let sch = oneOf[i];
					if ((sch === null || sch === void 0 ? void 0 : sch.$ref) && !(0, util_1.schemaHasRulesButRef)(sch, it.self.RULES)) {
						const ref = sch.$ref;
						sch = compile_1.resolveRef.call(it.self, it.schemaEnv.root, it.baseId, ref);
						if (sch instanceof compile_1.SchemaEnv) sch = sch.schema;
						if (sch === void 0) throw new ref_error_1.default(it.opts.uriResolver, it.baseId, ref);
					}
					const propSch = (_a = sch === null || sch === void 0 ? void 0 : sch.properties) === null || _a === void 0 ? void 0 : _a[tagName];
					if (typeof propSch != "object") throw new Error(`discriminator: oneOf subschemas (or referenced schemas) must have "properties/${tagName}"`);
					tagRequired = tagRequired && (topRequired || hasRequired(sch));
					addMappings(propSch, i);
				}
				if (!tagRequired) throw new Error(`discriminator: "${tagName}" must be required`);
				return oneOfMapping;
				function hasRequired({ required }) {
					return Array.isArray(required) && required.includes(tagName);
				}
				function addMappings(sch, i) {
					if (sch.const) addMapping(sch.const, i);
					else if (sch.enum) for (const tagValue of sch.enum) addMapping(tagValue, i);
					else throw new Error(`discriminator: "properties/${tagName}" must have "const" or "enum"`);
				}
				function addMapping(tagValue, i) {
					if (typeof tagValue != "string" || tagValue in oneOfMapping) throw new Error(`discriminator: "${tagName}" values must be unique strings`);
					oneOfMapping[tagValue] = i;
				}
			}
		}
	};
}));
//#endregion
//#region node_modules/ajv/dist/refs/json-schema-2020-12/schema.json
var schema_exports = /* @__PURE__ */ __exportAll({
	$comment: () => $comment,
	$dynamicAnchor: () => $dynamicAnchor$7,
	$id: () => $id$8,
	$schema: () => $schema$8,
	$vocabulary: () => $vocabulary$7,
	allOf: () => allOf,
	default: () => schema_default,
	properties: () => properties$8,
	title: () => title$8,
	type: () => type$8
});
var $schema$8, $id$8, $vocabulary$7, $dynamicAnchor$7, title$8, allOf, type$8, $comment, properties$8, schema_default;
var init_schema = __esmMin((() => {
	$schema$8 = "https://json-schema.org/draft/2020-12/schema";
	$id$8 = "https://json-schema.org/draft/2020-12/schema";
	$vocabulary$7 = {
		"https://json-schema.org/draft/2020-12/vocab/core": true,
		"https://json-schema.org/draft/2020-12/vocab/applicator": true,
		"https://json-schema.org/draft/2020-12/vocab/unevaluated": true,
		"https://json-schema.org/draft/2020-12/vocab/validation": true,
		"https://json-schema.org/draft/2020-12/vocab/meta-data": true,
		"https://json-schema.org/draft/2020-12/vocab/format-annotation": true,
		"https://json-schema.org/draft/2020-12/vocab/content": true
	};
	$dynamicAnchor$7 = "meta";
	title$8 = "Core and Validation specifications meta-schema";
	allOf = [
		{ "$ref": "meta/core" },
		{ "$ref": "meta/applicator" },
		{ "$ref": "meta/unevaluated" },
		{ "$ref": "meta/validation" },
		{ "$ref": "meta/meta-data" },
		{ "$ref": "meta/format-annotation" },
		{ "$ref": "meta/content" }
	];
	type$8 = ["object", "boolean"];
	$comment = "This meta-schema also defines keywords that have appeared in previous drafts in order to prevent incompatible extensions as they remain in common use.";
	properties$8 = {
		"definitions": {
			"$comment": "\"definitions\" has been replaced by \"$defs\".",
			"type": "object",
			"additionalProperties": { "$dynamicRef": "#meta" },
			"deprecated": true,
			"default": {}
		},
		"dependencies": {
			"$comment": "\"dependencies\" has been split and replaced by \"dependentSchemas\" and \"dependentRequired\" in order to serve their differing semantics.",
			"type": "object",
			"additionalProperties": { "anyOf": [{ "$dynamicRef": "#meta" }, { "$ref": "meta/validation#/$defs/stringArray" }] },
			"deprecated": true,
			"default": {}
		},
		"$recursiveAnchor": {
			"$comment": "\"$recursiveAnchor\" has been replaced by \"$dynamicAnchor\".",
			"$ref": "meta/core#/$defs/anchorString",
			"deprecated": true
		},
		"$recursiveRef": {
			"$comment": "\"$recursiveRef\" has been replaced by \"$dynamicRef\".",
			"$ref": "meta/core#/$defs/uriReferenceString",
			"deprecated": true
		}
	};
	schema_default = {
		$schema: $schema$8,
		$id: $id$8,
		$vocabulary: $vocabulary$7,
		$dynamicAnchor: $dynamicAnchor$7,
		title: title$8,
		allOf,
		type: type$8,
		$comment,
		properties: properties$8
	};
}));
//#endregion
//#region node_modules/ajv/dist/refs/json-schema-2020-12/meta/applicator.json
var applicator_exports = /* @__PURE__ */ __exportAll({
	$defs: () => $defs$2,
	$dynamicAnchor: () => $dynamicAnchor$6,
	$id: () => $id$7,
	$schema: () => $schema$7,
	$vocabulary: () => $vocabulary$6,
	default: () => applicator_default,
	properties: () => properties$7,
	title: () => title$7,
	type: () => type$7
});
var $schema$7, $id$7, $vocabulary$6, $dynamicAnchor$6, title$7, type$7, properties$7, $defs$2, applicator_default;
var init_applicator = __esmMin((() => {
	$schema$7 = "https://json-schema.org/draft/2020-12/schema";
	$id$7 = "https://json-schema.org/draft/2020-12/meta/applicator";
	$vocabulary$6 = { "https://json-schema.org/draft/2020-12/vocab/applicator": true };
	$dynamicAnchor$6 = "meta";
	title$7 = "Applicator vocabulary meta-schema";
	type$7 = ["object", "boolean"];
	properties$7 = {
		"prefixItems": { "$ref": "#/$defs/schemaArray" },
		"items": { "$dynamicRef": "#meta" },
		"contains": { "$dynamicRef": "#meta" },
		"additionalProperties": { "$dynamicRef": "#meta" },
		"properties": {
			"type": "object",
			"additionalProperties": { "$dynamicRef": "#meta" },
			"default": {}
		},
		"patternProperties": {
			"type": "object",
			"additionalProperties": { "$dynamicRef": "#meta" },
			"propertyNames": { "format": "regex" },
			"default": {}
		},
		"dependentSchemas": {
			"type": "object",
			"additionalProperties": { "$dynamicRef": "#meta" },
			"default": {}
		},
		"propertyNames": { "$dynamicRef": "#meta" },
		"if": { "$dynamicRef": "#meta" },
		"then": { "$dynamicRef": "#meta" },
		"else": { "$dynamicRef": "#meta" },
		"allOf": { "$ref": "#/$defs/schemaArray" },
		"anyOf": { "$ref": "#/$defs/schemaArray" },
		"oneOf": { "$ref": "#/$defs/schemaArray" },
		"not": { "$dynamicRef": "#meta" }
	};
	$defs$2 = { "schemaArray": {
		"type": "array",
		"minItems": 1,
		"items": { "$dynamicRef": "#meta" }
	} };
	applicator_default = {
		$schema: $schema$7,
		$id: $id$7,
		$vocabulary: $vocabulary$6,
		$dynamicAnchor: $dynamicAnchor$6,
		title: title$7,
		type: type$7,
		properties: properties$7,
		$defs: $defs$2
	};
}));
//#endregion
//#region node_modules/ajv/dist/refs/json-schema-2020-12/meta/unevaluated.json
var unevaluated_exports = /* @__PURE__ */ __exportAll({
	$dynamicAnchor: () => $dynamicAnchor$5,
	$id: () => $id$6,
	$schema: () => $schema$6,
	$vocabulary: () => $vocabulary$5,
	default: () => unevaluated_default,
	properties: () => properties$6,
	title: () => title$6,
	type: () => type$6
});
var $schema$6, $id$6, $vocabulary$5, $dynamicAnchor$5, title$6, type$6, properties$6, unevaluated_default;
var init_unevaluated = __esmMin((() => {
	$schema$6 = "https://json-schema.org/draft/2020-12/schema";
	$id$6 = "https://json-schema.org/draft/2020-12/meta/unevaluated";
	$vocabulary$5 = { "https://json-schema.org/draft/2020-12/vocab/unevaluated": true };
	$dynamicAnchor$5 = "meta";
	title$6 = "Unevaluated applicator vocabulary meta-schema";
	type$6 = ["object", "boolean"];
	properties$6 = {
		"unevaluatedItems": { "$dynamicRef": "#meta" },
		"unevaluatedProperties": { "$dynamicRef": "#meta" }
	};
	unevaluated_default = {
		$schema: $schema$6,
		$id: $id$6,
		$vocabulary: $vocabulary$5,
		$dynamicAnchor: $dynamicAnchor$5,
		title: title$6,
		type: type$6,
		properties: properties$6
	};
}));
//#endregion
//#region node_modules/ajv/dist/refs/json-schema-2020-12/meta/content.json
var content_exports = /* @__PURE__ */ __exportAll({
	$dynamicAnchor: () => $dynamicAnchor$4,
	$id: () => $id$5,
	$schema: () => $schema$5,
	$vocabulary: () => $vocabulary$4,
	default: () => content_default,
	properties: () => properties$5,
	title: () => title$5,
	type: () => type$5
});
var $schema$5, $id$5, $vocabulary$4, $dynamicAnchor$4, title$5, type$5, properties$5, content_default;
var init_content = __esmMin((() => {
	$schema$5 = "https://json-schema.org/draft/2020-12/schema";
	$id$5 = "https://json-schema.org/draft/2020-12/meta/content";
	$vocabulary$4 = { "https://json-schema.org/draft/2020-12/vocab/content": true };
	$dynamicAnchor$4 = "meta";
	title$5 = "Content vocabulary meta-schema";
	type$5 = ["object", "boolean"];
	properties$5 = {
		"contentEncoding": { "type": "string" },
		"contentMediaType": { "type": "string" },
		"contentSchema": { "$dynamicRef": "#meta" }
	};
	content_default = {
		$schema: $schema$5,
		$id: $id$5,
		$vocabulary: $vocabulary$4,
		$dynamicAnchor: $dynamicAnchor$4,
		title: title$5,
		type: type$5,
		properties: properties$5
	};
}));
//#endregion
//#region node_modules/ajv/dist/refs/json-schema-2020-12/meta/core.json
var core_exports = /* @__PURE__ */ __exportAll({
	$defs: () => $defs$1,
	$dynamicAnchor: () => $dynamicAnchor$3,
	$id: () => $id$4,
	$schema: () => $schema$4,
	$vocabulary: () => $vocabulary$3,
	default: () => core_default,
	properties: () => properties$4,
	title: () => title$4,
	type: () => type$4
});
var $schema$4, $id$4, $vocabulary$3, $dynamicAnchor$3, title$4, type$4, properties$4, $defs$1, core_default;
var init_core = __esmMin((() => {
	$schema$4 = "https://json-schema.org/draft/2020-12/schema";
	$id$4 = "https://json-schema.org/draft/2020-12/meta/core";
	$vocabulary$3 = { "https://json-schema.org/draft/2020-12/vocab/core": true };
	$dynamicAnchor$3 = "meta";
	title$4 = "Core vocabulary meta-schema";
	type$4 = ["object", "boolean"];
	properties$4 = {
		"$id": {
			"$ref": "#/$defs/uriReferenceString",
			"$comment": "Non-empty fragments not allowed.",
			"pattern": "^[^#]*#?$"
		},
		"$schema": { "$ref": "#/$defs/uriString" },
		"$ref": { "$ref": "#/$defs/uriReferenceString" },
		"$anchor": { "$ref": "#/$defs/anchorString" },
		"$dynamicRef": { "$ref": "#/$defs/uriReferenceString" },
		"$dynamicAnchor": { "$ref": "#/$defs/anchorString" },
		"$vocabulary": {
			"type": "object",
			"propertyNames": { "$ref": "#/$defs/uriString" },
			"additionalProperties": { "type": "boolean" }
		},
		"$comment": { "type": "string" },
		"$defs": {
			"type": "object",
			"additionalProperties": { "$dynamicRef": "#meta" }
		}
	};
	$defs$1 = {
		"anchorString": {
			"type": "string",
			"pattern": "^[A-Za-z_][-A-Za-z0-9._]*$"
		},
		"uriString": {
			"type": "string",
			"format": "uri"
		},
		"uriReferenceString": {
			"type": "string",
			"format": "uri-reference"
		}
	};
	core_default = {
		$schema: $schema$4,
		$id: $id$4,
		$vocabulary: $vocabulary$3,
		$dynamicAnchor: $dynamicAnchor$3,
		title: title$4,
		type: type$4,
		properties: properties$4,
		$defs: $defs$1
	};
}));
//#endregion
//#region node_modules/ajv/dist/refs/json-schema-2020-12/meta/format-annotation.json
var format_annotation_exports = /* @__PURE__ */ __exportAll({
	$dynamicAnchor: () => $dynamicAnchor$2,
	$id: () => $id$3,
	$schema: () => $schema$3,
	$vocabulary: () => $vocabulary$2,
	default: () => format_annotation_default,
	properties: () => properties$3,
	title: () => title$3,
	type: () => type$3
});
var $schema$3, $id$3, $vocabulary$2, $dynamicAnchor$2, title$3, type$3, properties$3, format_annotation_default;
var init_format_annotation = __esmMin((() => {
	$schema$3 = "https://json-schema.org/draft/2020-12/schema";
	$id$3 = "https://json-schema.org/draft/2020-12/meta/format-annotation";
	$vocabulary$2 = { "https://json-schema.org/draft/2020-12/vocab/format-annotation": true };
	$dynamicAnchor$2 = "meta";
	title$3 = "Format vocabulary meta-schema for annotation results";
	type$3 = ["object", "boolean"];
	properties$3 = { "format": { "type": "string" } };
	format_annotation_default = {
		$schema: $schema$3,
		$id: $id$3,
		$vocabulary: $vocabulary$2,
		$dynamicAnchor: $dynamicAnchor$2,
		title: title$3,
		type: type$3,
		properties: properties$3
	};
}));
//#endregion
//#region node_modules/ajv/dist/refs/json-schema-2020-12/meta/meta-data.json
var meta_data_exports = /* @__PURE__ */ __exportAll({
	$dynamicAnchor: () => $dynamicAnchor$1,
	$id: () => $id$2,
	$schema: () => $schema$2,
	$vocabulary: () => $vocabulary$1,
	default: () => meta_data_default,
	properties: () => properties$2,
	title: () => title$2,
	type: () => type$2
});
var $schema$2, $id$2, $vocabulary$1, $dynamicAnchor$1, title$2, type$2, properties$2, meta_data_default;
var init_meta_data = __esmMin((() => {
	$schema$2 = "https://json-schema.org/draft/2020-12/schema";
	$id$2 = "https://json-schema.org/draft/2020-12/meta/meta-data";
	$vocabulary$1 = { "https://json-schema.org/draft/2020-12/vocab/meta-data": true };
	$dynamicAnchor$1 = "meta";
	title$2 = "Meta-data vocabulary meta-schema";
	type$2 = ["object", "boolean"];
	properties$2 = {
		"title": { "type": "string" },
		"description": { "type": "string" },
		"default": true,
		"deprecated": {
			"type": "boolean",
			"default": false
		},
		"readOnly": {
			"type": "boolean",
			"default": false
		},
		"writeOnly": {
			"type": "boolean",
			"default": false
		},
		"examples": {
			"type": "array",
			"items": true
		}
	};
	meta_data_default = {
		$schema: $schema$2,
		$id: $id$2,
		$vocabulary: $vocabulary$1,
		$dynamicAnchor: $dynamicAnchor$1,
		title: title$2,
		type: type$2,
		properties: properties$2
	};
}));
//#endregion
//#region node_modules/ajv/dist/refs/json-schema-2020-12/meta/validation.json
var validation_exports = /* @__PURE__ */ __exportAll({
	$defs: () => $defs,
	$dynamicAnchor: () => $dynamicAnchor,
	$id: () => $id$1,
	$schema: () => $schema$1,
	$vocabulary: () => $vocabulary,
	default: () => validation_default,
	properties: () => properties$1,
	title: () => title$1,
	type: () => type$1
});
var $schema$1, $id$1, $vocabulary, $dynamicAnchor, title$1, type$1, properties$1, $defs, validation_default;
var init_validation = __esmMin((() => {
	$schema$1 = "https://json-schema.org/draft/2020-12/schema";
	$id$1 = "https://json-schema.org/draft/2020-12/meta/validation";
	$vocabulary = { "https://json-schema.org/draft/2020-12/vocab/validation": true };
	$dynamicAnchor = "meta";
	title$1 = "Validation vocabulary meta-schema";
	type$1 = ["object", "boolean"];
	properties$1 = {
		"type": { "anyOf": [{ "$ref": "#/$defs/simpleTypes" }, {
			"type": "array",
			"items": { "$ref": "#/$defs/simpleTypes" },
			"minItems": 1,
			"uniqueItems": true
		}] },
		"const": true,
		"enum": {
			"type": "array",
			"items": true
		},
		"multipleOf": {
			"type": "number",
			"exclusiveMinimum": 0
		},
		"maximum": { "type": "number" },
		"exclusiveMaximum": { "type": "number" },
		"minimum": { "type": "number" },
		"exclusiveMinimum": { "type": "number" },
		"maxLength": { "$ref": "#/$defs/nonNegativeInteger" },
		"minLength": { "$ref": "#/$defs/nonNegativeIntegerDefault0" },
		"pattern": {
			"type": "string",
			"format": "regex"
		},
		"maxItems": { "$ref": "#/$defs/nonNegativeInteger" },
		"minItems": { "$ref": "#/$defs/nonNegativeIntegerDefault0" },
		"uniqueItems": {
			"type": "boolean",
			"default": false
		},
		"maxContains": { "$ref": "#/$defs/nonNegativeInteger" },
		"minContains": {
			"$ref": "#/$defs/nonNegativeInteger",
			"default": 1
		},
		"maxProperties": { "$ref": "#/$defs/nonNegativeInteger" },
		"minProperties": { "$ref": "#/$defs/nonNegativeIntegerDefault0" },
		"required": { "$ref": "#/$defs/stringArray" },
		"dependentRequired": {
			"type": "object",
			"additionalProperties": { "$ref": "#/$defs/stringArray" }
		}
	};
	$defs = {
		"nonNegativeInteger": {
			"type": "integer",
			"minimum": 0
		},
		"nonNegativeIntegerDefault0": {
			"$ref": "#/$defs/nonNegativeInteger",
			"default": 0
		},
		"simpleTypes": { "enum": [
			"array",
			"boolean",
			"integer",
			"null",
			"number",
			"object",
			"string"
		] },
		"stringArray": {
			"type": "array",
			"items": { "type": "string" },
			"uniqueItems": true,
			"default": []
		}
	};
	validation_default = {
		$schema: $schema$1,
		$id: $id$1,
		$vocabulary,
		$dynamicAnchor,
		title: title$1,
		type: type$1,
		properties: properties$1,
		$defs
	};
}));
//#endregion
//#region node_modules/ajv/dist/refs/json-schema-2020-12/index.js
var require_json_schema_2020_12 = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var metaSchema = (init_schema(), __toCommonJS(schema_exports).default);
	var applicator = (init_applicator(), __toCommonJS(applicator_exports).default);
	var unevaluated = (init_unevaluated(), __toCommonJS(unevaluated_exports).default);
	var content = (init_content(), __toCommonJS(content_exports).default);
	var core = (init_core(), __toCommonJS(core_exports).default);
	var format = (init_format_annotation(), __toCommonJS(format_annotation_exports).default);
	var metadata = (init_meta_data(), __toCommonJS(meta_data_exports).default);
	var validation = (init_validation(), __toCommonJS(validation_exports).default);
	var META_SUPPORT_DATA = ["/properties"];
	function addMetaSchema2020($data) {
		[
			metaSchema,
			applicator,
			unevaluated,
			content,
			core,
			with$data(this, format),
			metadata,
			with$data(this, validation)
		].forEach((sch) => this.addMetaSchema(sch, void 0, false));
		return this;
		function with$data(ajv, sch) {
			return $data ? ajv.$dataMetaSchema(sch, META_SUPPORT_DATA) : sch;
		}
	}
	exports.default = addMetaSchema2020;
}));
//#endregion
//#region node_modules/ajv/dist/2020.js
var require__2020 = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.MissingRefError = exports.ValidationError = exports.CodeGen = exports.Name = exports.nil = exports.stringify = exports.str = exports._ = exports.KeywordCxt = exports.Ajv2020 = void 0;
	var core_1 = require_core$1();
	var draft2020_1 = require_draft2020();
	var discriminator_1 = require_discriminator();
	var json_schema_2020_12_1 = require_json_schema_2020_12();
	var META_SCHEMA_ID = "https://json-schema.org/draft/2020-12/schema";
	var Ajv2020 = class extends core_1.default {
		constructor(opts = {}) {
			super({
				...opts,
				dynamicRef: true,
				next: true,
				unevaluated: true
			});
		}
		_addVocabularies() {
			super._addVocabularies();
			draft2020_1.default.forEach((v) => this.addVocabulary(v));
			if (this.opts.discriminator) this.addKeyword(discriminator_1.default);
		}
		_addDefaultMetaSchema() {
			super._addDefaultMetaSchema();
			const { $data, meta } = this.opts;
			if (!meta) return;
			json_schema_2020_12_1.default.call(this, $data);
			this.refs["http://json-schema.org/schema"] = META_SCHEMA_ID;
		}
		defaultMeta() {
			return this.opts.defaultMeta = super.defaultMeta() || (this.getSchema(META_SCHEMA_ID) ? META_SCHEMA_ID : void 0);
		}
	};
	exports.Ajv2020 = Ajv2020;
	module.exports = exports = Ajv2020;
	module.exports.Ajv2020 = Ajv2020;
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.default = Ajv2020;
	var validate_1 = require_validate();
	Object.defineProperty(exports, "KeywordCxt", {
		enumerable: true,
		get: function() {
			return validate_1.KeywordCxt;
		}
	});
	var codegen_1 = require_codegen();
	Object.defineProperty(exports, "_", {
		enumerable: true,
		get: function() {
			return codegen_1._;
		}
	});
	Object.defineProperty(exports, "str", {
		enumerable: true,
		get: function() {
			return codegen_1.str;
		}
	});
	Object.defineProperty(exports, "stringify", {
		enumerable: true,
		get: function() {
			return codegen_1.stringify;
		}
	});
	Object.defineProperty(exports, "nil", {
		enumerable: true,
		get: function() {
			return codegen_1.nil;
		}
	});
	Object.defineProperty(exports, "Name", {
		enumerable: true,
		get: function() {
			return codegen_1.Name;
		}
	});
	Object.defineProperty(exports, "CodeGen", {
		enumerable: true,
		get: function() {
			return codegen_1.CodeGen;
		}
	});
	var validation_error_1 = require_validation_error();
	Object.defineProperty(exports, "ValidationError", {
		enumerable: true,
		get: function() {
			return validation_error_1.default;
		}
	});
	var ref_error_1 = require_ref_error();
	Object.defineProperty(exports, "MissingRefError", {
		enumerable: true,
		get: function() {
			return ref_error_1.default;
		}
	});
}));
//#endregion
//#region node_modules/ajv-formats/dist/formats.js
var require_formats = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.formatNames = exports.fastFormats = exports.fullFormats = void 0;
	function fmtDef(validate, compare) {
		return {
			validate,
			compare
		};
	}
	exports.fullFormats = {
		date: fmtDef(date, compareDate),
		time: fmtDef(getTime(true), compareTime),
		"date-time": fmtDef(getDateTime(true), compareDateTime),
		"iso-time": fmtDef(getTime(), compareIsoTime),
		"iso-date-time": fmtDef(getDateTime(), compareIsoDateTime),
		duration: /^P(?!$)((\d+Y)?(\d+M)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+S)?)?|(\d+W)?)$/,
		uri,
		"uri-reference": /^(?:[a-z][a-z0-9+\-.]*:)?(?:\/?\/(?:(?:[a-z0-9\-._~!$&'()*+,;=:]|%[0-9a-f]{2})*@)?(?:\[(?:(?:(?:(?:[0-9a-f]{1,4}:){6}|::(?:[0-9a-f]{1,4}:){5}|(?:[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){4}|(?:(?:[0-9a-f]{1,4}:){0,1}[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){3}|(?:(?:[0-9a-f]{1,4}:){0,2}[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){2}|(?:(?:[0-9a-f]{1,4}:){0,3}[0-9a-f]{1,4})?::[0-9a-f]{1,4}:|(?:(?:[0-9a-f]{1,4}:){0,4}[0-9a-f]{1,4})?::)(?:[0-9a-f]{1,4}:[0-9a-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?))|(?:(?:[0-9a-f]{1,4}:){0,5}[0-9a-f]{1,4})?::[0-9a-f]{1,4}|(?:(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{1,4})?::)|[Vv][0-9a-f]+\.[a-z0-9\-._~!$&'()*+,;=:]+)\]|(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)|(?:[a-z0-9\-._~!$&'"()*+,;=]|%[0-9a-f]{2})*)(?::\d*)?(?:\/(?:[a-z0-9\-._~!$&'"()*+,;=:@]|%[0-9a-f]{2})*)*|\/(?:(?:[a-z0-9\-._~!$&'"()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[a-z0-9\-._~!$&'"()*+,;=:@]|%[0-9a-f]{2})*)*)?|(?:[a-z0-9\-._~!$&'"()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[a-z0-9\-._~!$&'"()*+,;=:@]|%[0-9a-f]{2})*)*)?(?:\?(?:[a-z0-9\-._~!$&'"()*+,;=:@/?]|%[0-9a-f]{2})*)?(?:#(?:[a-z0-9\-._~!$&'"()*+,;=:@/?]|%[0-9a-f]{2})*)?$/i,
		"uri-template": /^(?:(?:[^\x00-\x20"'<>%\\^`{|}]|%[0-9a-f]{2})|\{[+#./;?&=,!@|]?(?:[a-z0-9_]|%[0-9a-f]{2})+(?::[1-9][0-9]{0,3}|\*)?(?:,(?:[a-z0-9_]|%[0-9a-f]{2})+(?::[1-9][0-9]{0,3}|\*)?)*\})*$/i,
		url: /^(?:https?|ftp):\/\/(?:\S+(?::\S*)?@)?(?:(?!(?:10|127)(?:\.\d{1,3}){3})(?!(?:169\.254|192\.168)(?:\.\d{1,3}){2})(?!172\.(?:1[6-9]|2\d|3[0-1])(?:\.\d{1,3}){2})(?:[1-9]\d?|1\d\d|2[01]\d|22[0-3])(?:\.(?:1?\d{1,2}|2[0-4]\d|25[0-5])){2}(?:\.(?:[1-9]\d?|1\d\d|2[0-4]\d|25[0-4]))|(?:(?:[a-z0-9\u{00a1}-\u{ffff}]+-)*[a-z0-9\u{00a1}-\u{ffff}]+)(?:\.(?:[a-z0-9\u{00a1}-\u{ffff}]+-)*[a-z0-9\u{00a1}-\u{ffff}]+)*(?:\.(?:[a-z\u{00a1}-\u{ffff}]{2,})))(?::\d{2,5})?(?:\/[^\s]*)?$/iu,
		email: /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i,
		hostname: /^(?=.{1,253}\.?$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[-0-9a-z]{0,61}[0-9a-z])?)*\.?$/i,
		ipv4: /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/,
		ipv6: /^((([0-9a-f]{1,4}:){7}([0-9a-f]{1,4}|:))|(([0-9a-f]{1,4}:){6}(:[0-9a-f]{1,4}|((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3})|:))|(([0-9a-f]{1,4}:){5}(((:[0-9a-f]{1,4}){1,2})|:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3})|:))|(([0-9a-f]{1,4}:){4}(((:[0-9a-f]{1,4}){1,3})|((:[0-9a-f]{1,4})?:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:))|(([0-9a-f]{1,4}:){3}(((:[0-9a-f]{1,4}){1,4})|((:[0-9a-f]{1,4}){0,2}:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:))|(([0-9a-f]{1,4}:){2}(((:[0-9a-f]{1,4}){1,5})|((:[0-9a-f]{1,4}){0,3}:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:))|(([0-9a-f]{1,4}:){1}(((:[0-9a-f]{1,4}){1,6})|((:[0-9a-f]{1,4}){0,4}:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:))|(:(((:[0-9a-f]{1,4}){1,7})|((:[0-9a-f]{1,4}){0,5}:((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))|:)))$/i,
		regex,
		uuid: /^(?:urn:uuid:)?[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i,
		"json-pointer": /^(?:\/(?:[^~/]|~0|~1)*)*$/,
		"json-pointer-uri-fragment": /^#(?:\/(?:[a-z0-9_\-.!$&'()*+,;:=@]|%[0-9a-f]{2}|~0|~1)*)*$/i,
		"relative-json-pointer": /^(?:0|[1-9][0-9]*)(?:#|(?:\/(?:[^~/]|~0|~1)*)*)$/,
		byte,
		int32: {
			type: "number",
			validate: validateInt32
		},
		int64: {
			type: "number",
			validate: validateInt64
		},
		float: {
			type: "number",
			validate: validateNumber
		},
		double: {
			type: "number",
			validate: validateNumber
		},
		password: true,
		binary: true
	};
	exports.fastFormats = {
		...exports.fullFormats,
		date: fmtDef(/^\d\d\d\d-[0-1]\d-[0-3]\d$/, compareDate),
		time: fmtDef(/^(?:[0-2]\d:[0-5]\d:[0-5]\d|23:59:60)(?:\.\d+)?(?:z|[+-]\d\d(?::?\d\d)?)$/i, compareTime),
		"date-time": fmtDef(/^\d\d\d\d-[0-1]\d-[0-3]\dt(?:[0-2]\d:[0-5]\d:[0-5]\d|23:59:60)(?:\.\d+)?(?:z|[+-]\d\d(?::?\d\d)?)$/i, compareDateTime),
		"iso-time": fmtDef(/^(?:[0-2]\d:[0-5]\d:[0-5]\d|23:59:60)(?:\.\d+)?(?:z|[+-]\d\d(?::?\d\d)?)?$/i, compareIsoTime),
		"iso-date-time": fmtDef(/^\d\d\d\d-[0-1]\d-[0-3]\d[t\s](?:[0-2]\d:[0-5]\d:[0-5]\d|23:59:60)(?:\.\d+)?(?:z|[+-]\d\d(?::?\d\d)?)?$/i, compareIsoDateTime),
		uri: /^(?:[a-z][a-z0-9+\-.]*:)(?:\/?\/)?[^\s]*$/i,
		"uri-reference": /^(?:(?:[a-z][a-z0-9+\-.]*:)?\/?\/)?(?:[^\\\s#][^\s#]*)?(?:#[^\\\s]*)?$/i,
		email: /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i
	};
	exports.formatNames = Object.keys(exports.fullFormats);
	function isLeapYear(year) {
		return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
	}
	var DATE = /^(\d\d\d\d)-(\d\d)-(\d\d)$/;
	var DAYS = [
		0,
		31,
		28,
		31,
		30,
		31,
		30,
		31,
		31,
		30,
		31,
		30,
		31
	];
	function date(str) {
		const matches = DATE.exec(str);
		if (!matches) return false;
		const year = +matches[1];
		const month = +matches[2];
		const day = +matches[3];
		return month >= 1 && month <= 12 && day >= 1 && day <= (month === 2 && isLeapYear(year) ? 29 : DAYS[month]);
	}
	function compareDate(d1, d2) {
		if (!(d1 && d2)) return void 0;
		if (d1 > d2) return 1;
		if (d1 < d2) return -1;
		return 0;
	}
	var TIME = /^(\d\d):(\d\d):(\d\d(?:\.\d+)?)(z|([+-])(\d\d)(?::?(\d\d))?)?$/i;
	function getTime(strictTimeZone) {
		return function time(str) {
			const matches = TIME.exec(str);
			if (!matches) return false;
			const hr = +matches[1];
			const min = +matches[2];
			const sec = +matches[3];
			const tz = matches[4];
			const tzSign = matches[5] === "-" ? -1 : 1;
			const tzH = +(matches[6] || 0);
			const tzM = +(matches[7] || 0);
			if (tzH > 23 || tzM > 59 || strictTimeZone && !tz) return false;
			if (hr <= 23 && min <= 59 && sec < 60) return true;
			const utcMin = min - tzM * tzSign;
			const utcHr = hr - tzH * tzSign - (utcMin < 0 ? 1 : 0);
			return (utcHr === 23 || utcHr === -1) && (utcMin === 59 || utcMin === -1) && sec < 61;
		};
	}
	function compareTime(s1, s2) {
		if (!(s1 && s2)) return void 0;
		const t1 = (/* @__PURE__ */ new Date("2020-01-01T" + s1)).valueOf();
		const t2 = (/* @__PURE__ */ new Date("2020-01-01T" + s2)).valueOf();
		if (!(t1 && t2)) return void 0;
		return t1 - t2;
	}
	function compareIsoTime(t1, t2) {
		if (!(t1 && t2)) return void 0;
		const a1 = TIME.exec(t1);
		const a2 = TIME.exec(t2);
		if (!(a1 && a2)) return void 0;
		t1 = a1[1] + a1[2] + a1[3];
		t2 = a2[1] + a2[2] + a2[3];
		if (t1 > t2) return 1;
		if (t1 < t2) return -1;
		return 0;
	}
	var DATE_TIME_SEPARATOR = /t|\s/i;
	function getDateTime(strictTimeZone) {
		const time = getTime(strictTimeZone);
		return function date_time(str) {
			const dateTime = str.split(DATE_TIME_SEPARATOR);
			return dateTime.length === 2 && date(dateTime[0]) && time(dateTime[1]);
		};
	}
	function compareDateTime(dt1, dt2) {
		if (!(dt1 && dt2)) return void 0;
		const d1 = new Date(dt1).valueOf();
		const d2 = new Date(dt2).valueOf();
		if (!(d1 && d2)) return void 0;
		return d1 - d2;
	}
	function compareIsoDateTime(dt1, dt2) {
		if (!(dt1 && dt2)) return void 0;
		const [d1, t1] = dt1.split(DATE_TIME_SEPARATOR);
		const [d2, t2] = dt2.split(DATE_TIME_SEPARATOR);
		const res = compareDate(d1, d2);
		if (res === void 0) return void 0;
		return res || compareTime(t1, t2);
	}
	var NOT_URI_FRAGMENT = /\/|:/;
	var URI = /^(?:[a-z][a-z0-9+\-.]*:)(?:\/?\/(?:(?:[a-z0-9\-._~!$&'()*+,;=:]|%[0-9a-f]{2})*@)?(?:\[(?:(?:(?:(?:[0-9a-f]{1,4}:){6}|::(?:[0-9a-f]{1,4}:){5}|(?:[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){4}|(?:(?:[0-9a-f]{1,4}:){0,1}[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){3}|(?:(?:[0-9a-f]{1,4}:){0,2}[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){2}|(?:(?:[0-9a-f]{1,4}:){0,3}[0-9a-f]{1,4})?::[0-9a-f]{1,4}:|(?:(?:[0-9a-f]{1,4}:){0,4}[0-9a-f]{1,4})?::)(?:[0-9a-f]{1,4}:[0-9a-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?))|(?:(?:[0-9a-f]{1,4}:){0,5}[0-9a-f]{1,4})?::[0-9a-f]{1,4}|(?:(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{1,4})?::)|[Vv][0-9a-f]+\.[a-z0-9\-._~!$&'()*+,;=:]+)\]|(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)|(?:[a-z0-9\-._~!$&'()*+,;=]|%[0-9a-f]{2})*)(?::\d*)?(?:\/(?:[a-z0-9\-._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*|\/(?:(?:[a-z0-9\-._~!$&'()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[a-z0-9\-._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*)?|(?:[a-z0-9\-._~!$&'()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[a-z0-9\-._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*)(?:\?(?:[a-z0-9\-._~!$&'()*+,;=:@/?]|%[0-9a-f]{2})*)?(?:#(?:[a-z0-9\-._~!$&'()*+,;=:@/?]|%[0-9a-f]{2})*)?$/i;
	function uri(str) {
		return NOT_URI_FRAGMENT.test(str) && URI.test(str);
	}
	var BYTE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/gm;
	function byte(str) {
		BYTE.lastIndex = 0;
		return BYTE.test(str);
	}
	var MIN_INT32 = -(2 ** 31);
	var MAX_INT32 = 2 ** 31 - 1;
	function validateInt32(value) {
		return Number.isInteger(value) && value <= MAX_INT32 && value >= MIN_INT32;
	}
	function validateInt64(value) {
		return Number.isInteger(value);
	}
	function validateNumber() {
		return true;
	}
	var Z_ANCHOR = /[^\\]\\Z/;
	function regex(str) {
		if (Z_ANCHOR.test(str)) return false;
		try {
			new RegExp(str);
			return true;
		} catch (e) {
			return false;
		}
	}
}));
//#endregion
//#region node_modules/ajv/dist/vocabularies/draft7.js
var require_draft7 = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var core_1 = require_core();
	var validation_1 = require_validation();
	var applicator_1 = require_applicator();
	var format_1 = require_format();
	var metadata_1 = require_metadata();
	exports.default = [
		core_1.default,
		validation_1.default,
		(0, applicator_1.default)(),
		format_1.default,
		metadata_1.metadataVocabulary,
		metadata_1.contentVocabulary
	];
}));
//#endregion
//#region node_modules/ajv/dist/refs/json-schema-draft-07.json
var json_schema_draft_07_exports = /* @__PURE__ */ __exportAll({
	$id: () => $id,
	$schema: () => $schema,
	default: () => json_schema_draft_07_default,
	definitions: () => definitions,
	properties: () => properties,
	title: () => title,
	type: () => type
});
var $schema, $id, title, definitions, type, properties, json_schema_draft_07_default;
var init_json_schema_draft_07 = __esmMin((() => {
	$schema = "http://json-schema.org/draft-07/schema#";
	$id = "http://json-schema.org/draft-07/schema#";
	title = "Core schema meta-schema";
	definitions = {
		"schemaArray": {
			"type": "array",
			"minItems": 1,
			"items": { "$ref": "#" }
		},
		"nonNegativeInteger": {
			"type": "integer",
			"minimum": 0
		},
		"nonNegativeIntegerDefault0": { "allOf": [{ "$ref": "#/definitions/nonNegativeInteger" }, { "default": 0 }] },
		"simpleTypes": { "enum": [
			"array",
			"boolean",
			"integer",
			"null",
			"number",
			"object",
			"string"
		] },
		"stringArray": {
			"type": "array",
			"items": { "type": "string" },
			"uniqueItems": true,
			"default": []
		}
	};
	type = ["object", "boolean"];
	properties = {
		"$id": {
			"type": "string",
			"format": "uri-reference"
		},
		"$schema": {
			"type": "string",
			"format": "uri"
		},
		"$ref": {
			"type": "string",
			"format": "uri-reference"
		},
		"$comment": { "type": "string" },
		"title": { "type": "string" },
		"description": { "type": "string" },
		"default": true,
		"readOnly": {
			"type": "boolean",
			"default": false
		},
		"examples": {
			"type": "array",
			"items": true
		},
		"multipleOf": {
			"type": "number",
			"exclusiveMinimum": 0
		},
		"maximum": { "type": "number" },
		"exclusiveMaximum": { "type": "number" },
		"minimum": { "type": "number" },
		"exclusiveMinimum": { "type": "number" },
		"maxLength": { "$ref": "#/definitions/nonNegativeInteger" },
		"minLength": { "$ref": "#/definitions/nonNegativeIntegerDefault0" },
		"pattern": {
			"type": "string",
			"format": "regex"
		},
		"additionalItems": { "$ref": "#" },
		"items": {
			"anyOf": [{ "$ref": "#" }, { "$ref": "#/definitions/schemaArray" }],
			"default": true
		},
		"maxItems": { "$ref": "#/definitions/nonNegativeInteger" },
		"minItems": { "$ref": "#/definitions/nonNegativeIntegerDefault0" },
		"uniqueItems": {
			"type": "boolean",
			"default": false
		},
		"contains": { "$ref": "#" },
		"maxProperties": { "$ref": "#/definitions/nonNegativeInteger" },
		"minProperties": { "$ref": "#/definitions/nonNegativeIntegerDefault0" },
		"required": { "$ref": "#/definitions/stringArray" },
		"additionalProperties": { "$ref": "#" },
		"definitions": {
			"type": "object",
			"additionalProperties": { "$ref": "#" },
			"default": {}
		},
		"properties": {
			"type": "object",
			"additionalProperties": { "$ref": "#" },
			"default": {}
		},
		"patternProperties": {
			"type": "object",
			"additionalProperties": { "$ref": "#" },
			"propertyNames": { "format": "regex" },
			"default": {}
		},
		"dependencies": {
			"type": "object",
			"additionalProperties": { "anyOf": [{ "$ref": "#" }, { "$ref": "#/definitions/stringArray" }] }
		},
		"propertyNames": { "$ref": "#" },
		"const": true,
		"enum": {
			"type": "array",
			"items": true,
			"minItems": 1,
			"uniqueItems": true
		},
		"type": { "anyOf": [{ "$ref": "#/definitions/simpleTypes" }, {
			"type": "array",
			"items": { "$ref": "#/definitions/simpleTypes" },
			"minItems": 1,
			"uniqueItems": true
		}] },
		"format": { "type": "string" },
		"contentMediaType": { "type": "string" },
		"contentEncoding": { "type": "string" },
		"if": { "$ref": "#" },
		"then": { "$ref": "#" },
		"else": { "$ref": "#" },
		"allOf": { "$ref": "#/definitions/schemaArray" },
		"anyOf": { "$ref": "#/definitions/schemaArray" },
		"oneOf": { "$ref": "#/definitions/schemaArray" },
		"not": { "$ref": "#" }
	};
	json_schema_draft_07_default = {
		$schema,
		$id,
		title,
		definitions,
		type,
		properties,
		"default": true
	};
}));
//#endregion
//#region node_modules/ajv/dist/ajv.js
var require_ajv = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.MissingRefError = exports.ValidationError = exports.CodeGen = exports.Name = exports.nil = exports.stringify = exports.str = exports._ = exports.KeywordCxt = exports.Ajv = void 0;
	var core_1 = require_core$1();
	var draft7_1 = require_draft7();
	var discriminator_1 = require_discriminator();
	var draft7MetaSchema = (init_json_schema_draft_07(), __toCommonJS(json_schema_draft_07_exports).default);
	var META_SUPPORT_DATA = ["/properties"];
	var META_SCHEMA_ID = "http://json-schema.org/draft-07/schema";
	var Ajv = class extends core_1.default {
		_addVocabularies() {
			super._addVocabularies();
			draft7_1.default.forEach((v) => this.addVocabulary(v));
			if (this.opts.discriminator) this.addKeyword(discriminator_1.default);
		}
		_addDefaultMetaSchema() {
			super._addDefaultMetaSchema();
			if (!this.opts.meta) return;
			const metaSchema = this.opts.$data ? this.$dataMetaSchema(draft7MetaSchema, META_SUPPORT_DATA) : draft7MetaSchema;
			this.addMetaSchema(metaSchema, META_SCHEMA_ID, false);
			this.refs["http://json-schema.org/schema"] = META_SCHEMA_ID;
		}
		defaultMeta() {
			return this.opts.defaultMeta = super.defaultMeta() || (this.getSchema(META_SCHEMA_ID) ? META_SCHEMA_ID : void 0);
		}
	};
	exports.Ajv = Ajv;
	module.exports = exports = Ajv;
	module.exports.Ajv = Ajv;
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.default = Ajv;
	var validate_1 = require_validate();
	Object.defineProperty(exports, "KeywordCxt", {
		enumerable: true,
		get: function() {
			return validate_1.KeywordCxt;
		}
	});
	var codegen_1 = require_codegen();
	Object.defineProperty(exports, "_", {
		enumerable: true,
		get: function() {
			return codegen_1._;
		}
	});
	Object.defineProperty(exports, "str", {
		enumerable: true,
		get: function() {
			return codegen_1.str;
		}
	});
	Object.defineProperty(exports, "stringify", {
		enumerable: true,
		get: function() {
			return codegen_1.stringify;
		}
	});
	Object.defineProperty(exports, "nil", {
		enumerable: true,
		get: function() {
			return codegen_1.nil;
		}
	});
	Object.defineProperty(exports, "Name", {
		enumerable: true,
		get: function() {
			return codegen_1.Name;
		}
	});
	Object.defineProperty(exports, "CodeGen", {
		enumerable: true,
		get: function() {
			return codegen_1.CodeGen;
		}
	});
	var validation_error_1 = require_validation_error();
	Object.defineProperty(exports, "ValidationError", {
		enumerable: true,
		get: function() {
			return validation_error_1.default;
		}
	});
	var ref_error_1 = require_ref_error();
	Object.defineProperty(exports, "MissingRefError", {
		enumerable: true,
		get: function() {
			return ref_error_1.default;
		}
	});
}));
//#endregion
//#region node_modules/ajv-formats/dist/limit.js
var require_limit = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.formatLimitDefinition = void 0;
	var ajv_1 = require_ajv();
	var codegen_1 = require_codegen();
	var ops = codegen_1.operators;
	var KWDs = {
		formatMaximum: {
			okStr: "<=",
			ok: ops.LTE,
			fail: ops.GT
		},
		formatMinimum: {
			okStr: ">=",
			ok: ops.GTE,
			fail: ops.LT
		},
		formatExclusiveMaximum: {
			okStr: "<",
			ok: ops.LT,
			fail: ops.GTE
		},
		formatExclusiveMinimum: {
			okStr: ">",
			ok: ops.GT,
			fail: ops.LTE
		}
	};
	exports.formatLimitDefinition = {
		keyword: Object.keys(KWDs),
		type: "string",
		schemaType: "string",
		$data: true,
		error: {
			message: ({ keyword, schemaCode }) => (0, codegen_1.str)`should be ${KWDs[keyword].okStr} ${schemaCode}`,
			params: ({ keyword, schemaCode }) => (0, codegen_1._)`{comparison: ${KWDs[keyword].okStr}, limit: ${schemaCode}}`
		},
		code(cxt) {
			const { gen, data, schemaCode, keyword, it } = cxt;
			const { opts, self } = it;
			if (!opts.validateFormats) return;
			const fCxt = new ajv_1.KeywordCxt(it, self.RULES.all.format.definition, "format");
			if (fCxt.$data) validate$DataFormat();
			else validateFormat();
			function validate$DataFormat() {
				const fmts = gen.scopeValue("formats", {
					ref: self.formats,
					code: opts.code.formats
				});
				const fmt = gen.const("fmt", (0, codegen_1._)`${fmts}[${fCxt.schemaCode}]`);
				cxt.fail$data((0, codegen_1.or)((0, codegen_1._)`typeof ${fmt} != "object"`, (0, codegen_1._)`${fmt} instanceof RegExp`, (0, codegen_1._)`typeof ${fmt}.compare != "function"`, compareCode(fmt)));
			}
			function validateFormat() {
				const format = fCxt.schema;
				const fmtDef = self.formats[format];
				if (!fmtDef || fmtDef === true) return;
				if (typeof fmtDef != "object" || fmtDef instanceof RegExp || typeof fmtDef.compare != "function") throw new Error(`"${keyword}": format "${format}" does not define "compare" function`);
				const fmt = gen.scopeValue("formats", {
					key: format,
					ref: fmtDef,
					code: opts.code.formats ? (0, codegen_1._)`${opts.code.formats}${(0, codegen_1.getProperty)(format)}` : void 0
				});
				cxt.fail$data(compareCode(fmt));
			}
			function compareCode(fmt) {
				return (0, codegen_1._)`${fmt}.compare(${data}, ${schemaCode}) ${KWDs[keyword].fail} 0`;
			}
		},
		dependencies: ["format"]
	};
	var formatLimitPlugin = (ajv) => {
		ajv.addKeyword(exports.formatLimitDefinition);
		return ajv;
	};
	exports.default = formatLimitPlugin;
}));
//#endregion
//#region node_modules/ajv-formats/dist/index.js
var require_dist = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	var formats_1 = require_formats();
	var limit_1 = require_limit();
	var codegen_1 = require_codegen();
	var fullName = new codegen_1.Name("fullFormats");
	var fastName = new codegen_1.Name("fastFormats");
	var formatsPlugin = (ajv, opts = { keywords: true }) => {
		if (Array.isArray(opts)) {
			addFormats(ajv, opts, formats_1.fullFormats, fullName);
			return ajv;
		}
		const [formats, exportName] = opts.mode === "fast" ? [formats_1.fastFormats, fastName] : [formats_1.fullFormats, fullName];
		addFormats(ajv, opts.formats || formats_1.formatNames, formats, exportName);
		if (opts.keywords) (0, limit_1.default)(ajv);
		return ajv;
	};
	formatsPlugin.get = (name, mode = "full") => {
		const f = (mode === "fast" ? formats_1.fastFormats : formats_1.fullFormats)[name];
		if (!f) throw new Error(`Unknown format "${name}"`);
		return f;
	};
	function addFormats(ajv, list, fs, exportName) {
		var _a;
		var _b;
		(_a = (_b = ajv.opts.code).formats) !== null && _a !== void 0 || (_b.formats = (0, codegen_1._)`require("ajv-formats/dist/formats").${exportName}`);
		for (const f of list) ajv.addFormat(f, fs[f]);
	}
	module.exports = exports = formatsPlugin;
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.default = formatsPlugin;
}));
//#endregion
//#region node_modules/mimic-function/index.js
var import__2020 = require__2020();
var import_dist = /* @__PURE__ */ __toESM(require_dist(), 1);
var copyProperty = (to, from, property, ignoreNonConfigurable) => {
	if (property === "length" || property === "prototype") return;
	if (property === "arguments" || property === "caller") return;
	const toDescriptor = Object.getOwnPropertyDescriptor(to, property);
	const fromDescriptor = Object.getOwnPropertyDescriptor(from, property);
	if (!canCopyProperty(toDescriptor, fromDescriptor) && ignoreNonConfigurable) return;
	Object.defineProperty(to, property, fromDescriptor);
};
var canCopyProperty = function(toDescriptor, fromDescriptor) {
	return toDescriptor === void 0 || toDescriptor.configurable || toDescriptor.writable === fromDescriptor.writable && toDescriptor.enumerable === fromDescriptor.enumerable && toDescriptor.configurable === fromDescriptor.configurable && (toDescriptor.writable || toDescriptor.value === fromDescriptor.value);
};
var changePrototype = (to, from) => {
	const fromPrototype = Object.getPrototypeOf(from);
	if (fromPrototype === Object.getPrototypeOf(to)) return;
	Object.setPrototypeOf(to, fromPrototype);
};
var wrappedToString = (withName, fromBody) => `/* Wrapped ${withName}*/\n${fromBody}`;
var toStringDescriptor = Object.getOwnPropertyDescriptor(Function.prototype, "toString");
var toStringName = Object.getOwnPropertyDescriptor(Function.prototype.toString, "name");
var changeToString = (to, from, name) => {
	const withName = name === "" ? "" : `with ${name.trim()}() `;
	const newToString = wrappedToString.bind(null, withName, from.toString());
	Object.defineProperty(newToString, "name", toStringName);
	const { writable, enumerable, configurable } = toStringDescriptor;
	Object.defineProperty(to, "toString", {
		value: newToString,
		writable,
		enumerable,
		configurable
	});
};
function mimicFunction(to, from, { ignoreNonConfigurable = false } = {}) {
	const { name } = to;
	for (const property of Reflect.ownKeys(from)) copyProperty(to, from, property, ignoreNonConfigurable);
	changePrototype(to, from);
	changeToString(to, from, name);
	return to;
}
//#endregion
//#region node_modules/debounce-fn/index.js
var debounceFunction = (inputFunction, options = {}) => {
	if (typeof inputFunction !== "function") throw new TypeError(`Expected the first argument to be a function, got \`${typeof inputFunction}\``);
	const { wait = 0, maxWait = Number.POSITIVE_INFINITY, before = false, after = true } = options;
	if (wait < 0 || maxWait < 0) throw new RangeError("`wait` and `maxWait` must not be negative.");
	if (!before && !after) throw new Error("Both `before` and `after` are false, function wouldn't be called.");
	let timeout;
	let maxTimeout;
	let result;
	const debouncedFunction = function(...arguments_) {
		const context = this;
		const later = () => {
			timeout = void 0;
			if (maxTimeout) {
				clearTimeout(maxTimeout);
				maxTimeout = void 0;
			}
			if (after) result = inputFunction.apply(context, arguments_);
		};
		const maxLater = () => {
			maxTimeout = void 0;
			if (timeout) {
				clearTimeout(timeout);
				timeout = void 0;
			}
			if (after) result = inputFunction.apply(context, arguments_);
		};
		const shouldCallNow = before && !timeout;
		clearTimeout(timeout);
		timeout = setTimeout(later, wait);
		if (maxWait > 0 && maxWait !== Number.POSITIVE_INFINITY && !maxTimeout) maxTimeout = setTimeout(maxLater, maxWait);
		if (shouldCallNow) result = inputFunction.apply(context, arguments_);
		return result;
	};
	mimicFunction(debouncedFunction, inputFunction);
	debouncedFunction.cancel = () => {
		if (timeout) {
			clearTimeout(timeout);
			timeout = void 0;
		}
		if (maxTimeout) {
			clearTimeout(maxTimeout);
			maxTimeout = void 0;
		}
	};
	return debouncedFunction;
};
//#endregion
//#region node_modules/conf/node_modules/semver/internal/constants.js
var require_constants = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	module.exports = {
		MAX_LENGTH: 256,
		MAX_SAFE_COMPONENT_LENGTH: 16,
		MAX_SAFE_BUILD_LENGTH: 250,
		MAX_SAFE_INTEGER: Number.MAX_SAFE_INTEGER || 
		/* istanbul ignore next */ 9007199254740991,
		RELEASE_TYPES: [
			"major",
			"premajor",
			"minor",
			"preminor",
			"patch",
			"prepatch",
			"prerelease"
		],
		SEMVER_SPEC_VERSION: "2.0.0",
		FLAG_INCLUDE_PRERELEASE: 1,
		FLAG_LOOSE: 2
	};
}));
//#endregion
//#region node_modules/conf/node_modules/semver/internal/debug.js
var require_debug = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	module.exports = typeof process === "object" && process.env && process.env.NODE_DEBUG && /\bsemver\b/i.test(process.env.NODE_DEBUG) ? (...args) => console.error("SEMVER", ...args) : () => {};
}));
//#endregion
//#region node_modules/conf/node_modules/semver/internal/re.js
var require_re = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var { MAX_SAFE_COMPONENT_LENGTH, MAX_SAFE_BUILD_LENGTH, MAX_LENGTH } = require_constants();
	var debug = require_debug();
	exports = module.exports = {};
	var re = exports.re = [];
	var safeRe = exports.safeRe = [];
	var src = exports.src = [];
	var safeSrc = exports.safeSrc = [];
	var t = exports.t = {};
	var R = 0;
	var LETTERDASHNUMBER = "[a-zA-Z0-9-]";
	var safeRegexReplacements = [
		["\\s", 1],
		["\\d", MAX_LENGTH],
		[LETTERDASHNUMBER, MAX_SAFE_BUILD_LENGTH]
	];
	var makeSafeRegex = (value) => {
		for (const [token, max] of safeRegexReplacements) value = value.split(`${token}*`).join(`${token}{0,${max}}`).split(`${token}+`).join(`${token}{1,${max}}`);
		return value;
	};
	var createToken = (name, value, isGlobal) => {
		const safe = makeSafeRegex(value);
		const index = R++;
		debug(name, index, value);
		t[name] = index;
		src[index] = value;
		safeSrc[index] = safe;
		re[index] = new RegExp(value, isGlobal ? "g" : void 0);
		safeRe[index] = new RegExp(safe, isGlobal ? "g" : void 0);
	};
	createToken("NUMERICIDENTIFIER", "0|[1-9]\\d*");
	createToken("NUMERICIDENTIFIERLOOSE", "\\d+");
	createToken("NONNUMERICIDENTIFIER", `\\d*[a-zA-Z-]${LETTERDASHNUMBER}*`);
	createToken("MAINVERSION", `(${src[t.NUMERICIDENTIFIER]})\\.(${src[t.NUMERICIDENTIFIER]})\\.(${src[t.NUMERICIDENTIFIER]})`);
	createToken("MAINVERSIONLOOSE", `(${src[t.NUMERICIDENTIFIERLOOSE]})\\.(${src[t.NUMERICIDENTIFIERLOOSE]})\\.(${src[t.NUMERICIDENTIFIERLOOSE]})`);
	createToken("PRERELEASEIDENTIFIER", `(?:${src[t.NONNUMERICIDENTIFIER]}|${src[t.NUMERICIDENTIFIER]})`);
	createToken("PRERELEASEIDENTIFIERLOOSE", `(?:${src[t.NONNUMERICIDENTIFIER]}|${src[t.NUMERICIDENTIFIERLOOSE]})`);
	createToken("PRERELEASE", `(?:-(${src[t.PRERELEASEIDENTIFIER]}(?:\\.${src[t.PRERELEASEIDENTIFIER]})*))`);
	createToken("PRERELEASELOOSE", `(?:-?(${src[t.PRERELEASEIDENTIFIERLOOSE]}(?:\\.${src[t.PRERELEASEIDENTIFIERLOOSE]})*))`);
	createToken("BUILDIDENTIFIER", `${LETTERDASHNUMBER}+`);
	createToken("BUILD", `(?:\\+(${src[t.BUILDIDENTIFIER]}(?:\\.${src[t.BUILDIDENTIFIER]})*))`);
	createToken("FULLPLAIN", `v?${src[t.MAINVERSION]}${src[t.PRERELEASE]}?${src[t.BUILD]}?`);
	createToken("FULL", `^${src[t.FULLPLAIN]}$`);
	createToken("LOOSEPLAIN", `[v=\\s]*${src[t.MAINVERSIONLOOSE]}${src[t.PRERELEASELOOSE]}?${src[t.BUILD]}?`);
	createToken("LOOSE", `^${src[t.LOOSEPLAIN]}$`);
	createToken("GTLT", "((?:<|>)?=?)");
	createToken("XRANGEIDENTIFIERLOOSE", `${src[t.NUMERICIDENTIFIERLOOSE]}|x|X|\\*`);
	createToken("XRANGEIDENTIFIER", `${src[t.NUMERICIDENTIFIER]}|x|X|\\*`);
	createToken("XRANGEPLAIN", `[v=\\s]*(${src[t.XRANGEIDENTIFIER]})(?:\\.(${src[t.XRANGEIDENTIFIER]})(?:\\.(${src[t.XRANGEIDENTIFIER]})(?:${src[t.PRERELEASE]})?${src[t.BUILD]}?)?)?`);
	createToken("XRANGEPLAINLOOSE", `[v=\\s]*(${src[t.XRANGEIDENTIFIERLOOSE]})(?:\\.(${src[t.XRANGEIDENTIFIERLOOSE]})(?:\\.(${src[t.XRANGEIDENTIFIERLOOSE]})(?:${src[t.PRERELEASELOOSE]})?${src[t.BUILD]}?)?)?`);
	createToken("XRANGE", `^${src[t.GTLT]}\\s*${src[t.XRANGEPLAIN]}$`);
	createToken("XRANGELOOSE", `^${src[t.GTLT]}\\s*${src[t.XRANGEPLAINLOOSE]}$`);
	createToken("COERCEPLAIN", `(^|[^\\d])(\\d{1,${MAX_SAFE_COMPONENT_LENGTH}})(?:\\.(\\d{1,${MAX_SAFE_COMPONENT_LENGTH}}))?(?:\\.(\\d{1,${MAX_SAFE_COMPONENT_LENGTH}}))?`);
	createToken("COERCE", `${src[t.COERCEPLAIN]}(?:$|[^\\d])`);
	createToken("COERCEFULL", src[t.COERCEPLAIN] + `(?:${src[t.PRERELEASE]})?(?:${src[t.BUILD]})?(?:$|[^\\d])`);
	createToken("COERCERTL", src[t.COERCE], true);
	createToken("COERCERTLFULL", src[t.COERCEFULL], true);
	createToken("LONETILDE", "(?:~>?)");
	createToken("TILDETRIM", `(\\s*)${src[t.LONETILDE]}\\s+`, true);
	exports.tildeTrimReplace = "$1~";
	createToken("TILDE", `^${src[t.LONETILDE]}${src[t.XRANGEPLAIN]}$`);
	createToken("TILDELOOSE", `^${src[t.LONETILDE]}${src[t.XRANGEPLAINLOOSE]}$`);
	createToken("LONECARET", "(?:\\^)");
	createToken("CARETTRIM", `(\\s*)${src[t.LONECARET]}\\s+`, true);
	exports.caretTrimReplace = "$1^";
	createToken("CARET", `^${src[t.LONECARET]}${src[t.XRANGEPLAIN]}$`);
	createToken("CARETLOOSE", `^${src[t.LONECARET]}${src[t.XRANGEPLAINLOOSE]}$`);
	createToken("COMPARATORLOOSE", `^${src[t.GTLT]}\\s*(${src[t.LOOSEPLAIN]})$|^$`);
	createToken("COMPARATOR", `^${src[t.GTLT]}\\s*(${src[t.FULLPLAIN]})$|^$`);
	createToken("COMPARATORTRIM", `(\\s*)${src[t.GTLT]}\\s*(${src[t.LOOSEPLAIN]}|${src[t.XRANGEPLAIN]})`, true);
	exports.comparatorTrimReplace = "$1$2$3";
	createToken("HYPHENRANGE", `^\\s*(${src[t.XRANGEPLAIN]})\\s+-\\s+(${src[t.XRANGEPLAIN]})\\s*$`);
	createToken("HYPHENRANGELOOSE", `^\\s*(${src[t.XRANGEPLAINLOOSE]})\\s+-\\s+(${src[t.XRANGEPLAINLOOSE]})\\s*$`);
	createToken("STAR", "(<|>)?=?\\s*\\*");
	createToken("GTE0", "^\\s*>=\\s*0\\.0\\.0\\s*$");
	createToken("GTE0PRE", "^\\s*>=\\s*0\\.0\\.0-0\\s*$");
}));
//#endregion
//#region node_modules/conf/node_modules/semver/internal/parse-options.js
var require_parse_options = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var looseOption = Object.freeze({ loose: true });
	var emptyOpts = Object.freeze({});
	var parseOptions = (options) => {
		if (!options) return emptyOpts;
		if (typeof options !== "object") return looseOption;
		return options;
	};
	module.exports = parseOptions;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/internal/identifiers.js
var require_identifiers = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var numeric = /^[0-9]+$/;
	var compareIdentifiers = (a, b) => {
		if (typeof a === "number" && typeof b === "number") return a === b ? 0 : a < b ? -1 : 1;
		const anum = numeric.test(a);
		const bnum = numeric.test(b);
		if (anum && bnum) {
			a = +a;
			b = +b;
		}
		return a === b ? 0 : anum && !bnum ? -1 : bnum && !anum ? 1 : a < b ? -1 : 1;
	};
	var rcompareIdentifiers = (a, b) => compareIdentifiers(b, a);
	module.exports = {
		compareIdentifiers,
		rcompareIdentifiers
	};
}));
//#endregion
//#region node_modules/conf/node_modules/semver/classes/semver.js
var require_semver$1 = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var debug = require_debug();
	var { MAX_LENGTH, MAX_SAFE_INTEGER } = require_constants();
	var { safeRe: re, t } = require_re();
	var parseOptions = require_parse_options();
	var { compareIdentifiers } = require_identifiers();
	var isPrereleaseIdentifier = (prerelease, identifier) => {
		const identifiers = identifier.split(".");
		if (identifiers.length > prerelease.length) return false;
		for (let i = 0; i < identifiers.length; i++) if (compareIdentifiers(prerelease[i], identifiers[i]) !== 0) return false;
		return true;
	};
	module.exports = class SemVer {
		constructor(version, options) {
			options = parseOptions(options);
			if (version instanceof SemVer) {
				if (version.loose === !!options.loose && version.includePrerelease === !!options.includePrerelease) return version;
				else version = version.version;
			} else if (typeof version !== "string") throw new TypeError(`Invalid version. Must be a string. Got type "${typeof version}".`);
			if (version.length > MAX_LENGTH) throw new TypeError(`version is longer than ${MAX_LENGTH} characters`);
			debug("SemVer", version, options);
			this.options = options;
			this.loose = !!options.loose;
			this.includePrerelease = !!options.includePrerelease;
			const m = version.trim().match(options.loose ? re[t.LOOSE] : re[t.FULL]);
			if (!m) throw new TypeError(`Invalid Version: ${version}`);
			this.raw = version;
			this.major = +m[1];
			this.minor = +m[2];
			this.patch = +m[3];
			if (this.major > MAX_SAFE_INTEGER || this.major < 0) throw new TypeError("Invalid major version");
			if (this.minor > MAX_SAFE_INTEGER || this.minor < 0) throw new TypeError("Invalid minor version");
			if (this.patch > MAX_SAFE_INTEGER || this.patch < 0) throw new TypeError("Invalid patch version");
			if (!m[4]) this.prerelease = [];
			else this.prerelease = m[4].split(".").map((id) => {
				if (/^[0-9]+$/.test(id)) {
					const num = +id;
					if (num >= 0 && num < MAX_SAFE_INTEGER) return num;
				}
				return id;
			});
			this.build = m[5] ? m[5].split(".") : [];
			this.format();
		}
		format() {
			this.version = `${this.major}.${this.minor}.${this.patch}`;
			if (this.prerelease.length) this.version += `-${this.prerelease.join(".")}`;
			return this.version;
		}
		toString() {
			return this.version;
		}
		compare(other) {
			debug("SemVer.compare", this.version, this.options, other);
			if (!(other instanceof SemVer)) {
				if (typeof other === "string" && other === this.version) return 0;
				other = new SemVer(other, this.options);
			}
			if (other.version === this.version) return 0;
			return this.compareMain(other) || this.comparePre(other);
		}
		compareMain(other) {
			if (!(other instanceof SemVer)) other = new SemVer(other, this.options);
			if (this.major < other.major) return -1;
			if (this.major > other.major) return 1;
			if (this.minor < other.minor) return -1;
			if (this.minor > other.minor) return 1;
			if (this.patch < other.patch) return -1;
			if (this.patch > other.patch) return 1;
			return 0;
		}
		comparePre(other) {
			if (!(other instanceof SemVer)) other = new SemVer(other, this.options);
			if (this.prerelease.length && !other.prerelease.length) return -1;
			else if (!this.prerelease.length && other.prerelease.length) return 1;
			else if (!this.prerelease.length && !other.prerelease.length) return 0;
			let i = 0;
			do {
				const a = this.prerelease[i];
				const b = other.prerelease[i];
				debug("prerelease compare", i, a, b);
				if (a === void 0 && b === void 0) return 0;
				else if (b === void 0) return 1;
				else if (a === void 0) return -1;
				else if (a === b) continue;
				else return compareIdentifiers(a, b);
			} while (++i);
		}
		compareBuild(other) {
			if (!(other instanceof SemVer)) other = new SemVer(other, this.options);
			let i = 0;
			do {
				const a = this.build[i];
				const b = other.build[i];
				debug("build compare", i, a, b);
				if (a === void 0 && b === void 0) return 0;
				else if (b === void 0) return 1;
				else if (a === void 0) return -1;
				else if (a === b) continue;
				else return compareIdentifiers(a, b);
			} while (++i);
		}
		inc(release, identifier, identifierBase) {
			if (release.startsWith("pre")) {
				if (!identifier && identifierBase === false) throw new Error("invalid increment argument: identifier is empty");
				if (identifier) {
					const match = `-${identifier}`.match(this.options.loose ? re[t.PRERELEASELOOSE] : re[t.PRERELEASE]);
					if (!match || match[1] !== identifier) throw new Error(`invalid identifier: ${identifier}`);
				}
			}
			switch (release) {
				case "premajor":
					this.prerelease.length = 0;
					this.patch = 0;
					this.minor = 0;
					this.major++;
					this.inc("pre", identifier, identifierBase);
					break;
				case "preminor":
					this.prerelease.length = 0;
					this.patch = 0;
					this.minor++;
					this.inc("pre", identifier, identifierBase);
					break;
				case "prepatch":
					this.prerelease.length = 0;
					this.inc("patch", identifier, identifierBase);
					this.inc("pre", identifier, identifierBase);
					break;
				case "prerelease":
					if (this.prerelease.length === 0) this.inc("patch", identifier, identifierBase);
					this.inc("pre", identifier, identifierBase);
					break;
				case "release":
					if (this.prerelease.length === 0) throw new Error(`version ${this.raw} is not a prerelease`);
					this.prerelease.length = 0;
					break;
				case "major":
					if (this.minor !== 0 || this.patch !== 0 || this.prerelease.length === 0) this.major++;
					this.minor = 0;
					this.patch = 0;
					this.prerelease = [];
					break;
				case "minor":
					if (this.patch !== 0 || this.prerelease.length === 0) this.minor++;
					this.patch = 0;
					this.prerelease = [];
					break;
				case "patch":
					if (this.prerelease.length === 0) this.patch++;
					this.prerelease = [];
					break;
				case "pre": {
					const base = Number(identifierBase) ? 1 : 0;
					if (this.prerelease.length === 0) this.prerelease = [base];
					else {
						let i = this.prerelease.length;
						while (--i >= 0) if (typeof this.prerelease[i] === "number") {
							this.prerelease[i]++;
							i = -2;
						}
						if (i === -1) {
							if (identifier === this.prerelease.join(".") && identifierBase === false) throw new Error("invalid increment argument: identifier already exists");
							this.prerelease.push(base);
						}
					}
					if (identifier) {
						let prerelease = [identifier, base];
						if (identifierBase === false) prerelease = [identifier];
						if (isPrereleaseIdentifier(this.prerelease, identifier)) {
							const prereleaseBase = this.prerelease[identifier.split(".").length];
							if (isNaN(prereleaseBase)) this.prerelease = prerelease;
						} else this.prerelease = prerelease;
					}
					break;
				}
				default: throw new Error(`invalid increment argument: ${release}`);
			}
			this.raw = this.format();
			if (this.build.length) this.raw += `+${this.build.join(".")}`;
			return this;
		}
	};
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/parse.js
var require_parse = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var SemVer = require_semver$1();
	var parse = (version, options, throwErrors = false) => {
		if (version instanceof SemVer) return version;
		try {
			return new SemVer(version, options);
		} catch (er) {
			if (!throwErrors) return null;
			throw er;
		}
	};
	module.exports = parse;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/valid.js
var require_valid$1 = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var parse = require_parse();
	var valid = (version, options) => {
		const v = parse(version, options);
		return v ? v.version : null;
	};
	module.exports = valid;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/clean.js
var require_clean = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var parse = require_parse();
	var clean = (version, options) => {
		const s = parse(version.trim().replace(/^[=v]+/, ""), options);
		return s ? s.version : null;
	};
	module.exports = clean;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/inc.js
var require_inc = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var SemVer = require_semver$1();
	var inc = (version, release, options, identifier, identifierBase) => {
		if (typeof options === "string") {
			identifierBase = identifier;
			identifier = options;
			options = void 0;
		}
		try {
			return new SemVer(version instanceof SemVer ? version.version : version, options).inc(release, identifier, identifierBase).version;
		} catch (er) {
			return null;
		}
	};
	module.exports = inc;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/diff.js
var require_diff = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var parse = require_parse();
	var diff = (version1, version2) => {
		const v1 = parse(version1, null, true);
		const v2 = parse(version2, null, true);
		const comparison = v1.compare(v2);
		if (comparison === 0) return null;
		const v1Higher = comparison > 0;
		const highVersion = v1Higher ? v1 : v2;
		const lowVersion = v1Higher ? v2 : v1;
		const highHasPre = !!highVersion.prerelease.length;
		if (!!lowVersion.prerelease.length && !highHasPre) {
			if (!lowVersion.patch && !lowVersion.minor) return "major";
			if (lowVersion.compareMain(highVersion) === 0) {
				if (lowVersion.minor && !lowVersion.patch) return "minor";
				return "patch";
			}
		}
		const prefix = highHasPre ? "pre" : "";
		if (v1.major !== v2.major) return prefix + "major";
		if (v1.minor !== v2.minor) return prefix + "minor";
		if (v1.patch !== v2.patch) return prefix + "patch";
		return "prerelease";
	};
	module.exports = diff;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/major.js
var require_major = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var SemVer = require_semver$1();
	var major = (a, loose) => new SemVer(a, loose).major;
	module.exports = major;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/minor.js
var require_minor = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var SemVer = require_semver$1();
	var minor = (a, loose) => new SemVer(a, loose).minor;
	module.exports = minor;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/patch.js
var require_patch = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var SemVer = require_semver$1();
	var patch = (a, loose) => new SemVer(a, loose).patch;
	module.exports = patch;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/prerelease.js
var require_prerelease = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var parse = require_parse();
	var prerelease = (version, options) => {
		const parsed = parse(version, options);
		return parsed && parsed.prerelease.length ? parsed.prerelease : null;
	};
	module.exports = prerelease;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/compare.js
var require_compare = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var SemVer = require_semver$1();
	var compare = (a, b, loose) => new SemVer(a, loose).compare(new SemVer(b, loose));
	module.exports = compare;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/rcompare.js
var require_rcompare = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var compare = require_compare();
	var rcompare = (a, b, loose) => compare(b, a, loose);
	module.exports = rcompare;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/compare-loose.js
var require_compare_loose = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var compare = require_compare();
	var compareLoose = (a, b) => compare(a, b, true);
	module.exports = compareLoose;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/compare-build.js
var require_compare_build = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var SemVer = require_semver$1();
	var compareBuild = (a, b, loose) => {
		const versionA = new SemVer(a, loose);
		const versionB = new SemVer(b, loose);
		return versionA.compare(versionB) || versionA.compareBuild(versionB);
	};
	module.exports = compareBuild;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/sort.js
var require_sort = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var compareBuild = require_compare_build();
	var sort = (list, loose) => list.sort((a, b) => compareBuild(a, b, loose));
	module.exports = sort;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/rsort.js
var require_rsort = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var compareBuild = require_compare_build();
	var rsort = (list, loose) => list.sort((a, b) => compareBuild(b, a, loose));
	module.exports = rsort;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/gt.js
var require_gt = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var compare = require_compare();
	var gt = (a, b, loose) => compare(a, b, loose) > 0;
	module.exports = gt;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/lt.js
var require_lt = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var compare = require_compare();
	var lt = (a, b, loose) => compare(a, b, loose) < 0;
	module.exports = lt;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/eq.js
var require_eq = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var compare = require_compare();
	var eq = (a, b, loose) => compare(a, b, loose) === 0;
	module.exports = eq;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/neq.js
var require_neq = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var compare = require_compare();
	var neq = (a, b, loose) => compare(a, b, loose) !== 0;
	module.exports = neq;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/gte.js
var require_gte = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var compare = require_compare();
	var gte = (a, b, loose) => compare(a, b, loose) >= 0;
	module.exports = gte;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/lte.js
var require_lte = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var compare = require_compare();
	var lte = (a, b, loose) => compare(a, b, loose) <= 0;
	module.exports = lte;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/cmp.js
var require_cmp = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var eq = require_eq();
	var neq = require_neq();
	var gt = require_gt();
	var gte = require_gte();
	var lt = require_lt();
	var lte = require_lte();
	var cmp = (a, op, b, loose) => {
		switch (op) {
			case "===":
				if (typeof a === "object") a = a.version;
				if (typeof b === "object") b = b.version;
				return a === b;
			case "!==":
				if (typeof a === "object") a = a.version;
				if (typeof b === "object") b = b.version;
				return a !== b;
			case "":
			case "=":
			case "==": return eq(a, b, loose);
			case "!=": return neq(a, b, loose);
			case ">": return gt(a, b, loose);
			case ">=": return gte(a, b, loose);
			case "<": return lt(a, b, loose);
			case "<=": return lte(a, b, loose);
			default: throw new TypeError(`Invalid operator: ${op}`);
		}
	};
	module.exports = cmp;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/coerce.js
var require_coerce = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var SemVer = require_semver$1();
	var parse = require_parse();
	var { safeRe: re, t } = require_re();
	var coerce = (version, options) => {
		if (version instanceof SemVer) return version;
		if (typeof version === "number") version = String(version);
		if (typeof version !== "string") return null;
		options = options || {};
		let match = null;
		if (!options.rtl) match = version.match(options.includePrerelease ? re[t.COERCEFULL] : re[t.COERCE]);
		else {
			const coerceRtlRegex = options.includePrerelease ? re[t.COERCERTLFULL] : re[t.COERCERTL];
			let next;
			while ((next = coerceRtlRegex.exec(version)) && (!match || match.index + match[0].length !== version.length)) {
				if (!match || next.index + next[0].length !== match.index + match[0].length) match = next;
				coerceRtlRegex.lastIndex = next.index + next[1].length + next[2].length;
			}
			coerceRtlRegex.lastIndex = -1;
		}
		if (match === null) return null;
		const major = match[2];
		return parse(`${major}.${match[3] || "0"}.${match[4] || "0"}${options.includePrerelease && match[5] ? `-${match[5]}` : ""}${options.includePrerelease && match[6] ? `+${match[6]}` : ""}`, options);
	};
	module.exports = coerce;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/truncate.js
var require_truncate = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var parse = require_parse();
	var constants = require_constants();
	var SemVer = require_semver$1();
	var truncate = (version, truncation, options) => {
		if (!constants.RELEASE_TYPES.includes(truncation)) return null;
		const clonedVersion = cloneInputVersion(version, options);
		return clonedVersion && doTruncation(clonedVersion, truncation);
	};
	var cloneInputVersion = (version, options) => {
		return parse(version instanceof SemVer ? version.version : version, options);
	};
	var doTruncation = (version, truncation) => {
		if (isPrerelease(truncation)) return version.version;
		version.prerelease = [];
		switch (truncation) {
			case "major":
				version.minor = 0;
				version.patch = 0;
				break;
			case "minor": version.patch = 0;
		}
		return version.format();
	};
	var isPrerelease = (type) => {
		return type.startsWith("pre");
	};
	module.exports = truncate;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/internal/lrucache.js
var require_lrucache = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var LRUCache = class {
		constructor() {
			this.max = 1e3;
			this.map = /* @__PURE__ */ new Map();
		}
		get(key) {
			const value = this.map.get(key);
			if (value === void 0) return;
			else {
				this.map.delete(key);
				this.map.set(key, value);
				return value;
			}
		}
		delete(key) {
			return this.map.delete(key);
		}
		set(key, value) {
			if (!this.delete(key) && value !== void 0) {
				if (this.map.size >= this.max) {
					const firstKey = this.map.keys().next().value;
					this.delete(firstKey);
				}
				this.map.set(key, value);
			}
			return this;
		}
	};
	module.exports = LRUCache;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/classes/range.js
var require_range = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var SPACE_CHARACTERS = /\s+/g;
	module.exports = class Range {
		constructor(range, options) {
			options = parseOptions(options);
			if (range instanceof Range) {
				if (range.loose === !!options.loose && range.includePrerelease === !!options.includePrerelease) return range;
				else return new Range(range.raw, options);
			}
			if (range instanceof Comparator) {
				this.raw = range.value;
				this.set = [[range]];
				this.formatted = void 0;
				return this;
			}
			this.options = options;
			this.loose = !!options.loose;
			this.includePrerelease = !!options.includePrerelease;
			this.raw = range.trim().replace(SPACE_CHARACTERS, " ");
			this.set = this.raw.split("||").map((r) => this.parseRange(r.trim())).filter((c) => c.length);
			if (!this.set.length) throw new TypeError(`Invalid SemVer Range: ${this.raw}`);
			if (this.set.length > 1) {
				const first = this.set[0];
				this.set = this.set.filter((c) => !isNullSet(c[0]));
				if (this.set.length === 0) this.set = [first];
				else if (this.set.length > 1) {
					for (const c of this.set) if (c.length === 1 && isAny(c[0])) {
						this.set = [c];
						break;
					}
				}
			}
			this.formatted = void 0;
		}
		get range() {
			if (this.formatted === void 0) {
				this.formatted = "";
				for (let i = 0; i < this.set.length; i++) {
					if (i > 0) this.formatted += "||";
					const comps = this.set[i];
					for (let k = 0; k < comps.length; k++) {
						if (k > 0) this.formatted += " ";
						this.formatted += comps[k].toString().trim();
					}
				}
			}
			return this.formatted;
		}
		format() {
			return this.range;
		}
		toString() {
			return this.range;
		}
		parseRange(range) {
			range = range.replace(BUILDSTRIPRE, "");
			const memoKey = ((this.options.includePrerelease && FLAG_INCLUDE_PRERELEASE) | (this.options.loose && FLAG_LOOSE)) + ":" + range;
			const cached = cache.get(memoKey);
			if (cached) return cached;
			const loose = this.options.loose;
			const hr = loose ? re[t.HYPHENRANGELOOSE] : re[t.HYPHENRANGE];
			range = range.replace(hr, hyphenReplace(this.options.includePrerelease));
			debug("hyphen replace", range);
			range = range.replace(re[t.COMPARATORTRIM], comparatorTrimReplace);
			debug("comparator trim", range);
			range = range.replace(re[t.TILDETRIM], tildeTrimReplace);
			debug("tilde trim", range);
			range = range.replace(re[t.CARETTRIM], caretTrimReplace);
			debug("caret trim", range);
			let rangeList = range.split(" ").map((comp) => parseComparator(comp, this.options)).join(" ").split(/\s+/).map((comp) => replaceGTE0(comp, this.options));
			if (loose) rangeList = rangeList.filter((comp) => {
				debug("loose invalid filter", comp, this.options);
				return !!comp.match(re[t.COMPARATORLOOSE]);
			});
			debug("range list", rangeList);
			const rangeMap = /* @__PURE__ */ new Map();
			const comparators = rangeList.map((comp) => new Comparator(comp, this.options));
			for (const comp of comparators) {
				if (isNullSet(comp)) return [comp];
				rangeMap.set(comp.value, comp);
			}
			if (rangeMap.size > 1 && rangeMap.has("")) rangeMap.delete("");
			const result = [...rangeMap.values()];
			cache.set(memoKey, result);
			return result;
		}
		intersects(range, options) {
			if (!(range instanceof Range)) throw new TypeError("a Range is required");
			return this.set.some((thisComparators) => {
				return isSatisfiable(thisComparators, options) && range.set.some((rangeComparators) => {
					return isSatisfiable(rangeComparators, options) && thisComparators.every((thisComparator) => {
						return rangeComparators.every((rangeComparator) => {
							return thisComparator.intersects(rangeComparator, options);
						});
					});
				});
			});
		}
		test(version) {
			if (!version) return false;
			if (typeof version === "string") try {
				version = new SemVer(version, this.options);
			} catch (er) {
				return false;
			}
			for (let i = 0; i < this.set.length; i++) if (testSet(this.set[i], version, this.options)) return true;
			return false;
		}
	};
	var cache = new (require_lrucache())();
	var parseOptions = require_parse_options();
	var Comparator = require_comparator();
	var debug = require_debug();
	var SemVer = require_semver$1();
	var { safeRe: re, src, t, comparatorTrimReplace, tildeTrimReplace, caretTrimReplace } = require_re();
	var { FLAG_INCLUDE_PRERELEASE, FLAG_LOOSE } = require_constants();
	var BUILDSTRIPRE = new RegExp(src[t.BUILD], "g");
	var isNullSet = (c) => c.value === "<0.0.0-0";
	var isAny = (c) => c.value === "";
	var isSatisfiable = (comparators, options) => {
		let result = true;
		const remainingComparators = comparators.slice();
		let testComparator = remainingComparators.pop();
		while (result && remainingComparators.length) {
			result = remainingComparators.every((otherComparator) => {
				return testComparator.intersects(otherComparator, options);
			});
			testComparator = remainingComparators.pop();
		}
		return result;
	};
	var parseComparator = (comp, options) => {
		comp = comp.replace(re[t.BUILD], "");
		debug("comp", comp, options);
		comp = replaceCarets(comp, options);
		debug("caret", comp);
		comp = replaceTildes(comp, options);
		debug("tildes", comp);
		comp = replaceXRanges(comp, options);
		debug("xrange", comp);
		comp = replaceStars(comp, options);
		debug("stars", comp);
		return comp;
	};
	var isX = (id) => !id || id.toLowerCase() === "x" || id === "*";
	var invalidXRangeOrder = (M, m, p) => isX(M) && !isX(m) || isX(m) && p && !isX(p);
	var replaceTildes = (comp, options) => {
		return comp.trim().split(/\s+/).map((c) => replaceTilde(c, options)).join(" ");
	};
	var replaceTilde = (comp, options) => {
		const r = options.loose ? re[t.TILDELOOSE] : re[t.TILDE];
		const z = options.includePrerelease ? "-0" : "";
		return comp.replace(r, (_, M, m, p, pr) => {
			debug("tilde", comp, _, M, m, p, pr);
			let ret;
			if (isX(M)) ret = "";
			else if (isX(m)) ret = `>=${M}.0.0${z} <${+M + 1}.0.0-0`;
			else if (isX(p)) ret = `>=${M}.${m}.0${z} <${M}.${+m + 1}.0-0`;
			else if (pr) {
				debug("replaceTilde pr", pr);
				ret = `>=${M}.${m}.${p}-${pr} <${M}.${+m + 1}.0-0`;
			} else ret = `>=${M}.${m}.${p} <${M}.${+m + 1}.0-0`;
			debug("tilde return", ret);
			return ret;
		});
	};
	var replaceCarets = (comp, options) => {
		return comp.trim().split(/\s+/).map((c) => replaceCaret(c, options)).join(" ");
	};
	var replaceCaret = (comp, options) => {
		debug("caret", comp, options);
		const r = options.loose ? re[t.CARETLOOSE] : re[t.CARET];
		const z = options.includePrerelease ? "-0" : "";
		return comp.replace(r, (_, M, m, p, pr) => {
			debug("caret", comp, _, M, m, p, pr);
			let ret;
			if (isX(M)) ret = "";
			else if (isX(m)) ret = `>=${M}.0.0${z} <${+M + 1}.0.0-0`;
			else if (isX(p)) {
				if (M === "0") ret = `>=${M}.${m}.0${z} <${M}.${+m + 1}.0-0`;
				else ret = `>=${M}.${m}.0${z} <${+M + 1}.0.0-0`;
			} else if (pr) {
				debug("replaceCaret pr", pr);
				if (M === "0") {
					if (m === "0") ret = `>=${M}.${m}.${p}-${pr} <${M}.${m}.${+p + 1}-0`;
					else ret = `>=${M}.${m}.${p}-${pr} <${M}.${+m + 1}.0-0`;
				} else ret = `>=${M}.${m}.${p}-${pr} <${+M + 1}.0.0-0`;
			} else {
				debug("no pr");
				if (M === "0") {
					if (m === "0") ret = `>=${M}.${m}.${p} <${M}.${m}.${+p + 1}-0`;
					else ret = `>=${M}.${m}.${p} <${M}.${+m + 1}.0-0`;
				} else ret = `>=${M}.${m}.${p} <${+M + 1}.0.0-0`;
			}
			debug("caret return", ret);
			return ret;
		});
	};
	var replaceXRanges = (comp, options) => {
		debug("replaceXRanges", comp, options);
		return comp.split(/\s+/).map((c) => replaceXRange(c, options)).join(" ");
	};
	var replaceXRange = (comp, options) => {
		comp = comp.trim();
		const r = options.loose ? re[t.XRANGELOOSE] : re[t.XRANGE];
		return comp.replace(r, (ret, gtlt, M, m, p, pr) => {
			debug("xRange", comp, ret, gtlt, M, m, p, pr);
			if (invalidXRangeOrder(M, m, p)) return comp;
			const xM = isX(M);
			const xm = xM || isX(m);
			const xp = xm || isX(p);
			const anyX = xp;
			if (gtlt === "=" && anyX) gtlt = "";
			pr = options.includePrerelease ? "-0" : "";
			if (xM) {
				if (gtlt === ">" || gtlt === "<") ret = "<0.0.0-0";
				else ret = "*";
			} else if (gtlt && anyX) {
				if (xm) m = 0;
				p = 0;
				if (gtlt === ">") {
					gtlt = ">=";
					if (xm) {
						M = +M + 1;
						m = 0;
						p = 0;
					} else {
						m = +m + 1;
						p = 0;
					}
				} else if (gtlt === "<=") {
					gtlt = "<";
					if (xm) M = +M + 1;
					else m = +m + 1;
				}
				if (gtlt === "<") pr = "-0";
				ret = `${gtlt + M}.${m}.${p}${pr}`;
			} else if (xm) ret = `>=${M}.0.0${pr} <${+M + 1}.0.0-0`;
			else if (xp) ret = `>=${M}.${m}.0${pr} <${M}.${+m + 1}.0-0`;
			debug("xRange return", ret);
			return ret;
		});
	};
	var replaceStars = (comp, options) => {
		debug("replaceStars", comp, options);
		return comp.trim().replace(re[t.STAR], "");
	};
	var replaceGTE0 = (comp, options) => {
		debug("replaceGTE0", comp, options);
		return comp.trim().replace(re[options.includePrerelease ? t.GTE0PRE : t.GTE0], "");
	};
	var hyphenReplace = (incPr) => ($0, from, fM, fm, fp, fpr, fb, to, tM, tm, tp, tpr) => {
		if (isX(fM)) from = "";
		else if (isX(fm)) from = `>=${fM}.0.0${incPr ? "-0" : ""}`;
		else if (isX(fp)) from = `>=${fM}.${fm}.0${incPr ? "-0" : ""}`;
		else if (fpr) from = `>=${from}`;
		else from = `>=${from}${incPr ? "-0" : ""}`;
		if (isX(tM)) to = "";
		else if (isX(tm)) to = `<${+tM + 1}.0.0-0`;
		else if (isX(tp)) to = `<${tM}.${+tm + 1}.0-0`;
		else if (tpr) to = `<=${tM}.${tm}.${tp}-${tpr}`;
		else if (incPr) to = `<${tM}.${tm}.${+tp + 1}-0`;
		else to = `<=${to}`;
		return `${from} ${to}`.trim();
	};
	var testSet = (set, version, options) => {
		for (let i = 0; i < set.length; i++) if (!set[i].test(version)) return false;
		if (version.prerelease.length && !options.includePrerelease) {
			for (let i = 0; i < set.length; i++) {
				debug(set[i].semver);
				if (set[i].semver === Comparator.ANY) continue;
				if (set[i].semver.prerelease.length > 0) {
					const allowed = set[i].semver;
					if (allowed.major === version.major && allowed.minor === version.minor && allowed.patch === version.patch) return true;
				}
			}
			return false;
		}
		return true;
	};
}));
//#endregion
//#region node_modules/conf/node_modules/semver/classes/comparator.js
var require_comparator = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var ANY = Symbol("SemVer ANY");
	module.exports = class Comparator {
		static get ANY() {
			return ANY;
		}
		constructor(comp, options) {
			options = parseOptions(options);
			if (comp instanceof Comparator) {
				if (comp.loose === !!options.loose) return comp;
				else comp = comp.value;
			}
			comp = comp.trim().split(/\s+/).join(" ");
			debug("comparator", comp, options);
			this.options = options;
			this.loose = !!options.loose;
			this.parse(comp);
			if (this.semver === ANY) this.value = "";
			else this.value = this.operator + this.semver.version;
			debug("comp", this);
		}
		parse(comp) {
			const r = this.options.loose ? re[t.COMPARATORLOOSE] : re[t.COMPARATOR];
			const m = comp.match(r);
			if (!m) throw new TypeError(`Invalid comparator: ${comp}`);
			this.operator = m[1] !== void 0 ? m[1] : "";
			if (this.operator === "=") this.operator = "";
			if (!m[2]) this.semver = ANY;
			else this.semver = new SemVer(m[2], this.options.loose);
		}
		toString() {
			return this.value;
		}
		test(version) {
			debug("Comparator.test", version, this.options.loose);
			if (this.semver === ANY || version === ANY) return true;
			if (typeof version === "string") try {
				version = new SemVer(version, this.options);
			} catch (er) {
				return false;
			}
			return cmp(version, this.operator, this.semver, this.options);
		}
		intersects(comp, options) {
			if (!(comp instanceof Comparator)) throw new TypeError("a Comparator is required");
			if (this.operator === "") {
				if (this.value === "") return true;
				return new Range(comp.value, options).test(this.value);
			} else if (comp.operator === "") {
				if (comp.value === "") return true;
				return new Range(this.value, options).test(comp.semver);
			}
			options = parseOptions(options);
			if (options.includePrerelease && (this.value === "<0.0.0-0" || comp.value === "<0.0.0-0")) return false;
			if (!options.includePrerelease && (this.value.startsWith("<0.0.0") || comp.value.startsWith("<0.0.0"))) return false;
			if (this.operator.startsWith(">") && comp.operator.startsWith(">")) return true;
			if (this.operator.startsWith("<") && comp.operator.startsWith("<")) return true;
			if (this.semver.version === comp.semver.version && this.operator.includes("=") && comp.operator.includes("=")) return true;
			if (cmp(this.semver, "<", comp.semver, options) && this.operator.startsWith(">") && comp.operator.startsWith("<")) return true;
			if (cmp(this.semver, ">", comp.semver, options) && this.operator.startsWith("<") && comp.operator.startsWith(">")) return true;
			return false;
		}
	};
	var parseOptions = require_parse_options();
	var { safeRe: re, t } = require_re();
	var cmp = require_cmp();
	var debug = require_debug();
	var SemVer = require_semver$1();
	var Range = require_range();
}));
//#endregion
//#region node_modules/conf/node_modules/semver/functions/satisfies.js
var require_satisfies = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var Range = require_range();
	var satisfies = (version, range, options) => {
		try {
			range = new Range(range, options);
		} catch (er) {
			return false;
		}
		return range.test(version);
	};
	module.exports = satisfies;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/ranges/to-comparators.js
var require_to_comparators = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var Range = require_range();
	var toComparators = (range, options) => new Range(range, options).set.map((comp) => comp.map((c) => c.value).join(" ").trim().split(" "));
	module.exports = toComparators;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/ranges/max-satisfying.js
var require_max_satisfying = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var SemVer = require_semver$1();
	var Range = require_range();
	var maxSatisfying = (versions, range, options) => {
		let max = null;
		let maxSV = null;
		let rangeObj = null;
		try {
			rangeObj = new Range(range, options);
		} catch (er) {
			return null;
		}
		versions.forEach((v) => {
			if (rangeObj.test(v)) {
				if (!max || maxSV.compare(v) === -1) {
					max = v;
					maxSV = new SemVer(max, options);
				}
			}
		});
		return max;
	};
	module.exports = maxSatisfying;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/ranges/min-satisfying.js
var require_min_satisfying = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var SemVer = require_semver$1();
	var Range = require_range();
	var minSatisfying = (versions, range, options) => {
		let min = null;
		let minSV = null;
		let rangeObj = null;
		try {
			rangeObj = new Range(range, options);
		} catch (er) {
			return null;
		}
		versions.forEach((v) => {
			if (rangeObj.test(v)) {
				if (!min || minSV.compare(v) === 1) {
					min = v;
					minSV = new SemVer(min, options);
				}
			}
		});
		return min;
	};
	module.exports = minSatisfying;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/ranges/min-version.js
var require_min_version = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var SemVer = require_semver$1();
	var Range = require_range();
	var gt = require_gt();
	var minVersion = (range, loose) => {
		range = new Range(range, loose);
		let minver = new SemVer("0.0.0");
		if (range.test(minver)) return minver;
		minver = new SemVer("0.0.0-0");
		if (range.test(minver)) return minver;
		minver = null;
		for (let i = 0; i < range.set.length; ++i) {
			const comparators = range.set[i];
			let setMin = null;
			comparators.forEach((comparator) => {
				const compver = new SemVer(comparator.semver.version);
				switch (comparator.operator) {
					case ">":
						if (compver.prerelease.length === 0) compver.patch++;
						else compver.prerelease.push(0);
						compver.raw = compver.format();
					case "":
					case ">=":
						if (!setMin || gt(compver, setMin)) setMin = compver;
						break;
					case "<":
					case "<=": break;
					/* istanbul ignore next */
					default: throw new Error(`Unexpected operation: ${comparator.operator}`);
				}
			});
			if (setMin && (!minver || gt(minver, setMin))) minver = setMin;
		}
		if (minver && range.test(minver)) return minver;
		return null;
	};
	module.exports = minVersion;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/ranges/valid.js
var require_valid = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var Range = require_range();
	var validRange = (range, options) => {
		try {
			return new Range(range, options).range || "*";
		} catch (er) {
			return null;
		}
	};
	module.exports = validRange;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/ranges/outside.js
var require_outside = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var SemVer = require_semver$1();
	var Comparator = require_comparator();
	var { ANY } = Comparator;
	var Range = require_range();
	var satisfies = require_satisfies();
	var gt = require_gt();
	var lt = require_lt();
	var lte = require_lte();
	var gte = require_gte();
	var outside = (version, range, hilo, options) => {
		version = new SemVer(version, options);
		range = new Range(range, options);
		let gtfn, ltefn, ltfn, comp, ecomp;
		switch (hilo) {
			case ">":
				gtfn = gt;
				ltefn = lte;
				ltfn = lt;
				comp = ">";
				ecomp = ">=";
				break;
			case "<":
				gtfn = lt;
				ltefn = gte;
				ltfn = gt;
				comp = "<";
				ecomp = "<=";
				break;
			default: throw new TypeError("Must provide a hilo val of \"<\" or \">\"");
		}
		if (satisfies(version, range, options)) return false;
		for (let i = 0; i < range.set.length; ++i) {
			const comparators = range.set[i];
			let high = null;
			let low = null;
			comparators.forEach((comparator) => {
				if (comparator.semver === ANY) comparator = new Comparator(">=0.0.0");
				high = high || comparator;
				low = low || comparator;
				if (gtfn(comparator.semver, high.semver, options)) high = comparator;
				else if (ltfn(comparator.semver, low.semver, options)) low = comparator;
			});
			if (high.operator === comp || high.operator === ecomp) return false;
			if ((!low.operator || low.operator === comp) && ltefn(version, low.semver)) return false;
			else if (low.operator === ecomp && ltfn(version, low.semver)) return false;
		}
		return true;
	};
	module.exports = outside;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/ranges/gtr.js
var require_gtr = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var outside = require_outside();
	var gtr = (version, range, options) => outside(version, range, ">", options);
	module.exports = gtr;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/ranges/ltr.js
var require_ltr = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var outside = require_outside();
	var ltr = (version, range, options) => outside(version, range, "<", options);
	module.exports = ltr;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/ranges/intersects.js
var require_intersects = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var Range = require_range();
	var intersects = (r1, r2, options) => {
		r1 = new Range(r1, options);
		r2 = new Range(r2, options);
		return r1.intersects(r2, options);
	};
	module.exports = intersects;
}));
//#endregion
//#region node_modules/conf/node_modules/semver/ranges/simplify.js
var require_simplify = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var satisfies = require_satisfies();
	var compare = require_compare();
	module.exports = (versions, range, options) => {
		const set = [];
		let first = null;
		let prev = null;
		const v = versions.sort((a, b) => compare(a, b, options));
		for (const version of v) if (satisfies(version, range, options)) {
			prev = version;
			if (!first) first = version;
		} else {
			if (prev) set.push([first, prev]);
			prev = null;
			first = null;
		}
		if (first) set.push([first, null]);
		const ranges = [];
		for (const [min, max] of set) if (min === max) ranges.push(min);
		else if (!max && min === v[0]) ranges.push("*");
		else if (!max) ranges.push(`>=${min}`);
		else if (min === v[0]) ranges.push(`<=${max}`);
		else ranges.push(`${min} - ${max}`);
		const simplified = ranges.join(" || ");
		const original = typeof range.raw === "string" ? range.raw : String(range);
		return simplified.length < original.length ? simplified : range;
	};
}));
//#endregion
//#region node_modules/conf/node_modules/semver/ranges/subset.js
var require_subset = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	var Range = require_range();
	var Comparator = require_comparator();
	var { ANY } = Comparator;
	var satisfies = require_satisfies();
	var compare = require_compare();
	var subset = (sub, dom, options = {}) => {
		if (sub === dom) return true;
		sub = new Range(sub, options);
		dom = new Range(dom, options);
		let sawNonNull = false;
		OUTER: for (const simpleSub of sub.set) {
			for (const simpleDom of dom.set) {
				const isSub = simpleSubset(simpleSub, simpleDom, options);
				sawNonNull = sawNonNull || isSub !== null;
				if (isSub) continue OUTER;
			}
			if (sawNonNull) return false;
		}
		return true;
	};
	var minimumVersionWithPreRelease = [new Comparator(">=0.0.0-0")];
	var minimumVersion = [new Comparator(">=0.0.0")];
	var simpleSubset = (sub, dom, options) => {
		if (sub === dom) return true;
		if (sub.length === 1 && sub[0].semver === ANY) {
			if (dom.length === 1 && dom[0].semver === ANY) return true;
			else if (options.includePrerelease) sub = minimumVersionWithPreRelease;
			else sub = minimumVersion;
		}
		if (dom.length === 1 && dom[0].semver === ANY) {
			if (options.includePrerelease) return true;
			else dom = minimumVersion;
		}
		const eqSet = /* @__PURE__ */ new Set();
		let gt, lt;
		for (const c of sub) if (c.operator === ">" || c.operator === ">=") gt = higherGT(gt, c, options);
		else if (c.operator === "<" || c.operator === "<=") lt = lowerLT(lt, c, options);
		else eqSet.add(c.semver);
		if (eqSet.size > 1) return null;
		let gtltComp;
		if (gt && lt) {
			gtltComp = compare(gt.semver, lt.semver, options);
			if (gtltComp > 0) return null;
			else if (gtltComp === 0 && (gt.operator !== ">=" || lt.operator !== "<=")) return null;
		}
		for (const eq of eqSet) {
			if (gt && !satisfies(eq, String(gt), options)) return null;
			if (lt && !satisfies(eq, String(lt), options)) return null;
			for (const c of dom) if (!satisfies(eq, String(c), options)) return false;
			return true;
		}
		let higher, lower;
		let hasDomLT, hasDomGT;
		let needDomLTPre = lt && !options.includePrerelease && lt.semver.prerelease.length ? lt.semver : false;
		let needDomGTPre = gt && !options.includePrerelease && gt.semver.prerelease.length ? gt.semver : false;
		if (needDomLTPre && needDomLTPre.prerelease.length === 1 && lt.operator === "<" && needDomLTPre.prerelease[0] === 0) needDomLTPre = false;
		for (const c of dom) {
			hasDomGT = hasDomGT || c.operator === ">" || c.operator === ">=";
			hasDomLT = hasDomLT || c.operator === "<" || c.operator === "<=";
			if (gt) {
				if (needDomGTPre) {
					if (c.semver.prerelease && c.semver.prerelease.length && c.semver.major === needDomGTPre.major && c.semver.minor === needDomGTPre.minor && c.semver.patch === needDomGTPre.patch) needDomGTPre = false;
				}
				if (c.operator === ">" || c.operator === ">=") {
					higher = higherGT(gt, c, options);
					if (higher === c && higher !== gt) return false;
				} else if (gt.operator === ">=" && !c.test(gt.semver)) return false;
			}
			if (lt) {
				if (needDomLTPre) {
					if (c.semver.prerelease && c.semver.prerelease.length && c.semver.major === needDomLTPre.major && c.semver.minor === needDomLTPre.minor && c.semver.patch === needDomLTPre.patch) needDomLTPre = false;
				}
				if (c.operator === "<" || c.operator === "<=") {
					lower = lowerLT(lt, c, options);
					if (lower === c && lower !== lt) return false;
				} else if (lt.operator === "<=" && !c.test(lt.semver)) return false;
			}
			if (!c.operator && (lt || gt) && gtltComp !== 0) return false;
		}
		if (gt && hasDomLT && !lt && gtltComp !== 0) return false;
		if (lt && hasDomGT && !gt && gtltComp !== 0) return false;
		if (needDomGTPre || needDomLTPre) return false;
		return true;
	};
	var higherGT = (a, b, options) => {
		if (!a) return b;
		const comp = compare(a.semver, b.semver, options);
		return comp > 0 ? a : comp < 0 ? b : b.operator === ">" && a.operator === ">=" ? b : a;
	};
	var lowerLT = (a, b, options) => {
		if (!a) return b;
		const comp = compare(a.semver, b.semver, options);
		return comp < 0 ? a : comp > 0 ? b : b.operator === "<" && a.operator === "<=" ? b : a;
	};
	module.exports = subset;
}));
//#endregion
//#region node_modules/uint8array-extras/index.js
var import_semver = /* @__PURE__ */ __toESM((/* @__PURE__ */ __commonJSMin(((exports, module) => {
	var internalRe = require_re();
	var constants = require_constants();
	var SemVer = require_semver$1();
	var identifiers = require_identifiers();
	module.exports = {
		parse: require_parse(),
		valid: require_valid$1(),
		clean: require_clean(),
		inc: require_inc(),
		diff: require_diff(),
		major: require_major(),
		minor: require_minor(),
		patch: require_patch(),
		prerelease: require_prerelease(),
		compare: require_compare(),
		rcompare: require_rcompare(),
		compareLoose: require_compare_loose(),
		compareBuild: require_compare_build(),
		sort: require_sort(),
		rsort: require_rsort(),
		gt: require_gt(),
		lt: require_lt(),
		eq: require_eq(),
		neq: require_neq(),
		gte: require_gte(),
		lte: require_lte(),
		cmp: require_cmp(),
		coerce: require_coerce(),
		truncate: require_truncate(),
		Comparator: require_comparator(),
		Range: require_range(),
		satisfies: require_satisfies(),
		toComparators: require_to_comparators(),
		maxSatisfying: require_max_satisfying(),
		minSatisfying: require_min_satisfying(),
		minVersion: require_min_version(),
		validRange: require_valid(),
		outside: require_outside(),
		gtr: require_gtr(),
		ltr: require_ltr(),
		intersects: require_intersects(),
		simplifyRange: require_simplify(),
		subset: require_subset(),
		SemVer,
		re: internalRe.re,
		src: internalRe.src,
		tokens: internalRe.t,
		SEMVER_SPEC_VERSION: constants.SEMVER_SPEC_VERSION,
		RELEASE_TYPES: constants.RELEASE_TYPES,
		compareIdentifiers: identifiers.compareIdentifiers,
		rcompareIdentifiers: identifiers.rcompareIdentifiers
	};
})))(), 1);
var objectToString = Object.prototype.toString;
var uint8ArrayStringified = "[object Uint8Array]";
var arrayBufferStringified = "[object ArrayBuffer]";
function isType(value, typeConstructor, typeStringified) {
	if (!value) return false;
	if (value.constructor === typeConstructor) return true;
	return objectToString.call(value) === typeStringified;
}
function isUint8Array(value) {
	return isType(value, Uint8Array, uint8ArrayStringified);
}
function isArrayBuffer(value) {
	return isType(value, ArrayBuffer, arrayBufferStringified);
}
function isUint8ArrayOrArrayBuffer(value) {
	return isUint8Array(value) || isArrayBuffer(value);
}
function toUint8ArrayIfArrayBuffer(value) {
	return isArrayBuffer(value) ? new Uint8Array(value) : value;
}
function assertUint8ArrayOrArrayBuffer(value) {
	if (!isUint8ArrayOrArrayBuffer(value)) throw new TypeError(`Expected \`Uint8Array\` or \`ArrayBuffer\`, got \`${typeof value}\``);
}
function concatUint8Arrays(arrays, totalLength) {
	if (arrays.length === 0) return /* @__PURE__ */ new Uint8Array(0);
	totalLength ??= arrays.reduce((accumulator, currentValue) => accumulator + currentValue.byteLength, 0);
	const returnValue = new Uint8Array(totalLength);
	let offset = 0;
	for (let array of arrays) {
		assertUint8ArrayOrArrayBuffer(array);
		array = toUint8ArrayIfArrayBuffer(array);
		returnValue.set(array, offset);
		offset += array.length;
	}
	return returnValue;
}
var cachedDecoders = { utf8: new globalThis.TextDecoder("utf8") };
function uint8ArrayToString(array, encoding = "utf8") {
	assertUint8ArrayOrArrayBuffer(array);
	cachedDecoders[encoding] ??= new globalThis.TextDecoder(encoding);
	return cachedDecoders[encoding].decode(array);
}
new globalThis.TextEncoder();
Array.from({ length: 256 }, (_, index) => index.toString(16).padStart(2, "0"));
//#endregion
//#region node_modules/conf/dist/source/index.js
var defaultEncryptionAlgorithm = "aes-256-cbc";
var maxConfigFileMode = 4095;
/**
The `configFileMode` option as the number it stands for.

`fs` reads a mode given as a string as an octal number and stops at the first character that is not one, so `0o644` reaches it as `0` and leaves a config file that nobody can read back. Only a string of octal digits is read here, and anything of another type is refused, since a mode nobody asked for is worse than a report. The option is typed as a number, so a string takes a cast to reach this.
*/
var readConfigFileMode = (mode) => {
	if (mode === void 0 || mode === null) return;
	if (typeof mode === "number") {
		if (!Number.isInteger(mode) || mode < 0 || mode > maxConfigFileMode) throw new TypeError(`The \`configFileMode\` option must be a whole number between 0 and ${maxConfigFileMode}, got ${mode}`);
		return mode;
	}
	if (typeof mode === "string" && /^[0-7]+$/.test(mode)) {
		const parsed = Number.parseInt(mode, 8);
		if (parsed > maxConfigFileMode) throw new TypeError(`The \`configFileMode\` option must be a whole number between 0 and ${maxConfigFileMode}, got \`${mode}\``);
		return parsed;
	}
	throw new TypeError(`The \`configFileMode\` option must be a number or a string of octal digits, got ${typeof mode === "string" ? `\`${mode}\`` : typeof mode}`);
};
/**
Refuse an option that is documented as an object and that is not one, so a caller is told which of its options is wrong rather than what the operation on it happens to report. `'properties' in rootSchema` refuses a primitive with a message about the `in` operator, and spreading a primitive `ajvOptions` into the validator hands it a set of numbered keys that is silently ignored. A `null` is the same as not passing the option, which is how every option here is read.
*/
var assertObjectOption = (name, value) => {
	if (value !== void 0 && value !== null && typeof value !== "object") throw new TypeError(`The \`${name}\` option must be an object.`);
};
/**
Refuse a `migrations` option that is not an object of steps, so a caller is told which of its options is wrong rather than what one of its steps did. A key is read as the version it names, so a list of steps is an option whose keys name no version and none of which runs, and a step that is not a function is one the engine refuses to call, which blames the step rather than the option it came from. A key that is neither a version nor a range is left alone, since that is a spelling of a key and not the shape of the option.
*/
var assertMigrations = (migrations) => {
	if (migrations === void 0 || migrations === null) return;
	if (typeof migrations !== "object" || Array.isArray(migrations)) throw new TypeError("The `migrations` option must be an object whose keys are the versions to migrate and whose values are the steps to run.");
	for (const [version, step] of Object.entries(migrations)) if (typeof step !== "function") throw new TypeError(`The \`migrations\` option must be an object of steps, got ${step === null ? "null" : typeof step} for the version \`${version}\`.`);
};
var supportedEncryptionAlgorithms = /* @__PURE__ */ new Set([
	"aes-256-cbc",
	"aes-256-gcm",
	"aes-256-ctr"
]);
/**
The error a file comes down to when the key does not decrypt it, and nothing else.

A type of its own rather than a message a read matches, since a `deserialize` of the caller can throw an error of the same text, which is the caller's own and says nothing about a file this store could not decrypt. Telling the two apart is what keeps such an error from being taken for a decryption failure, which `clearInvalidConfig` clears the file for.
*/
var DecryptionError = class extends Error {};
/**
The error a store the schema rejects is reported with, which is what `clearInvalidConfig` clears a config file for. A type of its own for the reason `DecryptionError` is one.
*/
var SchemaViolationError = class extends Error {};
var createPlainObject = () => Object.create(null);
/**
A copy of a store that has to be changed before it is written, so a write below it cannot reach the value the caller gave. The prototype is kept, since `JSON.stringify` uses a `toJSON` the value inherits from it, and a copy that is a plain object would write the own properties of a class instance rather than what its `toJSON` answers with.
*/
var copyStore = (value) => {
	const prototype = Object.getPrototypeOf(value);
	const copy = Object.assign(createPlainObject(), value);
	if (prototype !== null) Object.setPrototypeOf(copy, prototype);
	return copy;
};
/**
A copy of an object without the keys whose value is `undefined`. An option or a key that is set to `undefined` is the same as one that is not passed, so such a key is dropped rather than carried along. The copy has no prototype, so a key named for a member of `Object.prototype` is a key the caller wrote and not one the copy answers for.
*/
var omitUndefined = (object) => Object.assign(createPlainObject(), Object.fromEntries(Object.entries(object).filter(([, value]) => value !== void 0)));
/**
A value that is not a whole object cannot hold items, so it is taken as an empty store, the way an array or `null` reads back as one. JSON writes a string as its characters and a number as itself, which would otherwise read back as the items `0`, `1`, … rather than as an empty store.
*/
var asStore = (value) => value === null || typeof value !== "object" || Array.isArray(value) ? createPlainObject() : value;
/**
Whether what a key of the store holds is an item of it. An own key holding `undefined`, which a custom deserializer can hand back where JSON cannot, counts as missing for `get()` and `has()`, so it is no item either.
*/
var isItem = (value) => value !== void 0;
/**
The store a read makes of a config file, which is a plain object of its own rather than the value a deserializer returned.

A `toJSON` that value carries is not the store's own, and `JSON.stringify` writes the whole store as whatever it answers with, which is what makes every write after the one that read it hold nothing at all. A `toJSON` that is not a function is a key of the store, which the file does hold and is written as itself, so it is left alone.
*/
var storeFromDeserialized = (deserialized) => {
	const store = Object.assign(createPlainObject(), asStore(deserialized));
	if (typeof store.toJSON === "function") delete store.toJSON;
	return store;
};
/**
The items a store holds, one at a time. A generator rather than a list of them, since an iteration that stops early must not have made the items past where it stopped, and there is nothing to gain from making the ones before it up front.
*/
function* storeItems(store) {
	for (const key of Object.keys(store)) {
		const value = store[key];
		if (isItem(value)) yield [key, value];
	}
}
var nonJsonTypes = /* @__PURE__ */ new Set([
	"undefined",
	"symbol",
	"function"
]);
var maximumWalkedDepth = 1e3;
/**
The item inside a value that JSON cannot write as itself, with the path from the top of the value down to it, or nothing where the value holds none.

A `bigint` has no JSON form at all, so `JSON.stringify` refuses it with an error from deep inside the serializer that names neither the key nor the type. It is refused at the key already, and the same is true of one below it, so a value is looked through rather than only at. A number JSON has no form of, such as `NaN`, is written as the `null` JSON writes it as, like `JSON.stringify` does.

A value that writes itself is not looked through, since JSON writes what it writes rather than the keys below it, and a cycle inside one is therefore not a cycle in the file. What is left on the path once a value is looked through is a value that reaches itself, where a value still to come that is on no path is the same object in two places, which JSON writes twice. A value JSON drops out of what it holds, which is what it does to an `undefined`, a `symbol` and a function in an object, is left to it, since that is what the store has always written.
*/
var unwritableItem = (value, path, onPath, depth = 0) => {
	if (depth > maximumWalkedDepth) return {
		at: path.join("."),
		type: "deep",
		value
	};
	if (typeof value === "bigint") return {
		at: path.join("."),
		type: "bigint",
		value
	};
	if (value === null || typeof value !== "object") return;
	if (!holdsKeysOfItsOwn(value)) return;
	if (onPath.has(value)) return {
		at: path.join("."),
		type: "cycle",
		value
	};
	onPath.add(value);
	try {
		for (const [key, item] of Object.entries(value)) {
			const found = unwritableItem(item, [...path, key], onPath, depth + 1);
			if (found !== void 0) return found;
		}
	} finally {
		onPath.delete(value);
	}
};
/**
Refuse a value the store cannot hold. A `serialize` of the caller writes a format of its own, which can hold a `bigint`, a number JSON has no form of, or a value that holds itself, so only what no serializer is given a key for, which is `undefined`, a function and a symbol, is refused for it.
*/
var checkValueType = (key, value, writesJson) => {
	const type = typeof value;
	if (nonJsonTypes.has(type)) throw new TypeError(`Setting a value of type \`${type}\` for key \`${key}\` is not allowed as it's not supported by JSON`);
	if (!writesJson) return;
	const unwritable = unwritableItem(value, [], /* @__PURE__ */ new Set());
	if (unwritable !== void 0) throwUnwritableType(key, unwritable);
};
/**
Refuse a value nested deeper than a whole-store write can walk, which is the same depth limit `checkValueType()` uses for a key.

A `bigint` and a value that holds itself are left to `JSON.stringify`, which throws for both, so neither can put a value in the file that the caller did not write.
*/
var checkWrittenValueTypes = (store) => {
	if (store === null || typeof store !== "object") return;
	for (const [key, value] of Object.entries(store)) {
		const unwritable = unwritableItem(value, [], /* @__PURE__ */ new Set());
		if (unwritable?.type === "deep") throwUnwritableType(key, unwritable);
	}
};
var throwUnwritableType = (key, unwritable) => {
	const at = unwritable.at === "" ? "" : ` at \`${unwritable.at}\``;
	if (unwritable.type === "bigint") throw new TypeError(`Setting a value of type \`bigint\` for key \`${key}\`${at} is not allowed as it's not supported by JSON`);
	if (unwritable.type === "deep") throw new TypeError(`Setting a value for key \`${key}\` is not allowed as a value nested more than \`${maximumWalkedDepth}\` levels deep is not one the store can hold`);
	throw new TypeError(`Setting a value for key \`${key}\`${at} is not allowed as a value that holds itself is not supported by JSON, which refuses one as a circular structure`);
};
/**
Throw for a key that is not a string, the way `get()` has always reported it. Every method that takes a key reports it the same way, so neither the method a caller used nor dot notation changes the error for the same input.
*/
var assertStringKey = (key) => {
	if (typeof key !== "string") throw new TypeError(`Expected \`key\` to be of type \`string\`, got ${typeof key}`);
};
var INTERNAL_KEY = "__internal__";
var MIGRATION_KEY = `${INTERNAL_KEY}.migrations.version`;
var COMPLETED_RANGE_MIGRATIONS_KEY = `${INTERNAL_KEY}.migrations.completedRanges`;
var separatorCodePoint = ":".codePointAt(0);
var missingKey = Symbol("missingKey");
/**
The path the atomic write renames over, which is where a symlink at the config path points. A read and the in-place write both follow the link, so the atomic write does too. A link that points nowhere is followed by the walk below, since renaming over the link itself would lose it and leave what it was for nowhere.

A chain of links that resolves is followed in one go by `fs.realpathSync()`. One that does not is walked a link at a time, since the file a write belongs in is the one at the end of the chain and the links ahead of it are the caller's to keep, where stopping at the first one would take one of them for the file. A chain that leads back to itself has no end to it, so a link that is already behind the walk is where the walk stops.
*/
var atomicWritePath = (filePath) => {
	if (!node_fs.default.lstatSync(filePath, { throwIfNoEntry: false })?.isSymbolicLink()) return filePath;
	try {
		return node_fs.default.realpathSync(filePath);
	} catch {
		let target = filePath;
		const walked = /* @__PURE__ */ new Set();
		while (!walked.has(target)) {
			walked.add(target);
			if (!node_fs.default.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) break;
			const destination = node_fs.default.readlinkSync(target);
			target = node_path.default.resolve(node_fs.default.realpathSync(node_path.default.dirname(target)), destination);
		}
		return node_fs.default.existsSync(target) ? target : node_path.default.join(atomicWritePath(node_path.default.dirname(target)), node_path.default.basename(target));
	}
};
/**
A value of a store, copied, so a write into the copy cannot reach the value it was taken from.

A plain object and an array are copied, with or without a prototype, since those are what a path is written through. Anything else is taken as it is, since a value that writes itself is written as what it writes and a copy of it would be of nothing. An object reached twice is copied once, so a value that reaches itself is copied as one that reaches its copy rather than for ever, and the same object in two places is one copy in two places.

A value nested deeper than `maximumWalkedDepth` is handed back as it is below that depth, since the copy is a recursion one level of it per level of the value, and one a few thousand levels deep takes the stack out. A file nested that deep is a megabyte of it as this module writes it, so this is the shape a `deserialize` of the caller brings rather than one a file has.
*/
var copyStoreValue = (value, copies = /* @__PURE__ */ new Map(), depth = 0) => {
	if (typeof value !== "object" || value === null || depth > maximumWalkedDepth) return value;
	if (copies.has(value)) return copies.get(value);
	if (Array.isArray(value)) {
		const copy = [];
		copy.length = value.length;
		copies.set(value, copy);
		for (const [index, item] of value.entries()) if (index in value) copy[index] = copyStoreValue(item, copies, depth + 1);
		return copy;
	}
	const prototype = Object.getPrototypeOf(value);
	if (prototype !== Object.prototype && prototype !== null) return value;
	const copy = prototype === null ? createPlainObject() : {};
	copies.set(value, copy);
	for (const key of Object.keys(value)) {
		const item = copyStoreValue(value[key], copies, depth + 1);
		if (key === "__proto__") Object.defineProperty(copy, key, {
			value: item,
			writable: true,
			enumerable: true,
			configurable: true
		});
		else copy[key] = item;
	}
	return copy;
};
/**
A value of a store, frozen, which is what a read of a store that keeps itself in memory hands back. A plain object and an array are frozen, with or without a prototype, for the reason `copyStoreValue()` copies only those, and the walk stops at the depth it does for the same reason. A frozen value can still hold mutable descendants, so visited values are tracked separately to avoid walking shared values and cycles again.
*/
var freezeStoreValue = (value, depth = 0, visited = /* @__PURE__ */ new Set()) => {
	if (typeof value !== "object" || value === null || depth > maximumWalkedDepth || visited.has(value)) return value;
	const prototype = Object.getPrototypeOf(value);
	if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) return value;
	visited.add(value);
	Object.freeze(value);
	for (const item of Object.values(value)) freezeStoreValue(item, depth + 1, visited);
	return value;
};
/**
Whether a value holds a key the store can keep.

An item is an enumerable own property, since that is what a JSON file holds. An array answers for `length`, which is neither an item nor written to the file, and a value that a custom deserializer added as a hidden property is not one either.
*/
var hasStoreKey = (value, key) => {
	if (value === null || typeof value !== "object") return false;
	return Object.prototype.propertyIsEnumerable.call(value, key);
};
/**
A default as the config file holds it, which is a copy taken through JSON where the store writes JSON. The copy is the store's own, so a write below it cannot reach the object it was taken from, and a value with a `toJSON` at any depth, such as a `Date`, is what it writes, which is what the validator is asked about and what a reset of the key writes back. A value JSON writes as nothing, or cannot write at all, is copied by hand instead, which leaves what the write makes of it to the write.
*/
var ownValue = (value, writesJson) => {
	if (value === null || typeof value !== "object") return value;
	if (!writesJson) return copyStoreValue(value);
	let written;
	try {
		written = JSON.stringify(value);
	} catch {
		return copyStoreValue(value);
	}
	return written === void 0 ? copyStoreValue(value) : JSON.parse(written);
};
/**
The key a path of the validator names, which is a JSON pointer. A pointer writes a `/` inside one key as `~1` and a `~` as `~0`, so a key the caller wrote with either of them in it comes back escaped and cannot be found anywhere, and the two are read back here.
*/
var keyFromInstancePath = (instancePath) => instancePath.slice(1).replaceAll(/~([01])/g, (_match, code) => code === "0" ? "~" : "/");
/**
The key an error of the validator is about. A rule about a value names it in the path, as a JSON pointer, and a rule about the keys of a level names it in the parameters of the error instead, since the key is not a value below the level it is in. The path is the whole of the key where there is no rule about a key, and an error that puts a key in the parameters and the path is only the level it is in, so the two are read together.
*/
var keyFromError = ({ instancePath, params }) => {
	const { additionalProperty, unevaluatedProperty, propertyName } = params;
	const key = additionalProperty ?? unevaluatedProperty ?? propertyName;
	const level = keyFromInstancePath(instancePath);
	if (key === void 0) return level;
	return level === "" ? key : `${level}/${key}`;
};
/**
A path written back as the key it stands for, where a part that is a name of its own is escaped and a part that is an index is written as one.

A path is joined back into a key to name the value a key above it was recorded under, and a name holding a `.` of its own becomes a path again the moment it is joined. Reading the key back therefore has to give the same parts, which is what escaping the characters a path is written with is for, and a part that is an index is left as one so that a path into an array stays one.
*/
var keyOfPath = (parts) => parts.map((part) => typeof part === "number" ? String(part) : part.replaceAll(/[\\.[\]]/g, String.raw`\$&`)).join(".");
/**
The parts of a key's path, for a caller that reports a key the parser cannot read at all.

A key the parser names no parts for, such as `__proto__`, is left to the caller, which is the same answer every write gives it. A key the parser throws for is reported with a message that names the key, where the parser's own error names neither the key nor what the store was asked to do with it.
*/
var keyPathOrReport = (key) => {
	try {
		const path = parsePath(key);
		return path.length > 0 ? path : void 0;
	} catch {
		throw new TypeError(`The key \`${key}\` is not a key a value can be written to.`);
	}
};
/**
The parts of a key's path, or nothing for a key `dot-prop` refuses. It refuses some keys by naming no parts for them, such as `__proto__`, and refuses others by throwing, such as one with an index it never closes. The two are not the same to this module: the first is a key a write leaves alone, and the second is one a caller is told about. A caller that tells is written against `keyPathOrReport()`.
*/
var keyPath = (key) => {
	try {
		return keyPathOrReport(key);
	} catch {
		return;
	}
};
var unwritableKeyReason = "which is not a key a value can be written to.";
/**
What a key of the `schema` option is refused for, for a key the validator writes into the store under the name it is given, which only a key of its own is read back by. There is nothing wrong with a key that is one, which is what nothing here means.

A key that names a path into the root is held by the `properties` of the key above it instead. A name `dot-prop` refuses, such as `constructor` or one with an index it never closes, is a key nothing can be written to, and the `properties` of a key do not apply to it. A name below the root is only asked the second question, since it is a key of its own whatever it holds.
*/
var whyKeyIsRefused = (key) => {
	const path = keyPath(key);
	if (path?.length === 1 && String(path[0]) === key) return;
	if (path === void 0) return unwritableKeyReason;
	return "which is not a key of its own. Use the `properties` of a key for the keys below the root.";
};
/**
Whether a value is a container the rest of a path can be written into.

A value that writes itself is not one. A `Date` writes itself as its ISO string, and `copyStore()` copying one along a path is what left a `Date` with nothing behind it, which made writing the store fail inside `JSON.stringify` with an error from the engine rather than one from this module. A class instance is one, since `JSON.stringify` writes the keys of its own.
*/
var holdsKeysOfItsOwn = (value) => {
	if (value === null || typeof value !== "object") return false;
	return typeof value.toJSON !== "function";
};
/**
The part of a key's path that a value the store holds there cannot be written into, and nothing where the store can take the path the key names. An array along the path holds nothing but its elements, a value that is not an object holds nothing at all, and a value that writes itself is not held as a container at all, so none of them can take the place the rest of the path needs. The store keeps what it has there, instead of a default replacing it.

It is a part of the path and never the key itself, since the key is what a write puts the value under and nothing stands in the way of that, so a reader of a refused write is told where to look rather than which key is at fault.

`from` is the part of the path the given value is the container of, which is past the top of the path for the part of a path that goes below a key a `default` is written into, since that value is the one the rest of the path goes into. A walk that starts there names the part above it, since the value it was given is what that part holds.
*/
var whereWriteIsBlocked = (store, key, from = 0) => {
	const path = keyPath(key);
	if (path === void 0) return;
	let value = store;
	let heldAt = from > 0 ? path[from - 1] : void 0;
	for (const [index, part] of path.entries()) {
		if (index < from) continue;
		if (Array.isArray(value) && typeof part !== "number") return heldAt;
		if (index === path.length - 1) return;
		if (!hasStoreKey(value, part)) return;
		heldAt = part;
		value = value[part];
		if (!holdsKeysOfItsOwn(value)) return heldAt;
	}
};
/**
A copy of a store and of every plain object and array in it, so a write anywhere below it lands in the copy and never in an object the caller still holds. The top keeps its prototype, for the reason `copyStore()` gives.
*/
var copyStoreDeep = (value) => {
	const copy = copyStore(value);
	const copies = /* @__PURE__ */ new Map();
	for (const key of Object.keys(copy)) copy[key] = copyStoreValue(copy[key], copies);
	return copy;
};
/**
The regular expressions the patterns of a `patternProperties` have been compiled into, kept between stores so that a pattern is compiled once rather than once for every key of every `defaults` path it is checked against, and once per store that has the same schema. A pattern is a key of the caller's schema, so the number of them is the number of distinct patterns a process has stores with, which is the number of keys its schemas have and is nothing that grows with what a store holds. Each is compiled without flags and is neither global nor sticky, which leaves nothing on it that testing it would carry into the next test. Nothing is ever removed, so a process that builds stores from schemas assembled at runtime grows this by every pattern it ever used.
*/
var compiledPatterns = /* @__PURE__ */ new Map();
/**
Whether a key is one the `patternProperties` of a schema covers, so that a key the `defaults` option adds that a pattern covers is left to the pattern, which checks the value just the same.

A key that is named in `properties` AND covered by a pattern is what this is here to avoid: `ajv` refuses to compile a schema that says both for one key (`property <name> matches pattern <pattern> (use allowMatchingProperties)`), so a `defaults` key a pattern covers must not also be given a `properties` entry of its own. A schema that already names a key in `properties` and also matches it with a pattern is one the caller wrote and `ajv` refuses, which is the caller's to fix rather than this module's to work around.
*/
var matchesPatternProperty = (definition, key) => {
	const patterns = definition?.patternProperties;
	if (!patterns || typeof patterns !== "object") return false;
	return Object.keys(patterns).some((pattern) => {
		let regExp = compiledPatterns.get(pattern);
		if (!regExp) {
			regExp = new RegExp(pattern);
			compiledPatterns.set(pattern, regExp);
		}
		return regExp.test(key);
	});
};
/**
Whether a level of the schema says what a value held under a key the `schema` option does not name has to be, which is what the value the `defaults` option gives that key is left to be checked against rather than named in the `properties` for it.

An `additionalProperties` or an `unevaluatedProperties` written as a schema is one, and so is a pattern of a `patternProperties` that covers the key. The same two keywords written as `false` are not: they say which keys there are rather than what they hold, and a key the `defaults` option names is one the store has, so it is named in the `properties` and the rule is satisfied. A key left to a rule that is about the value is checked by the same rule a `set()` of that value is checked by.
*/
var holdsValueRule = (definition, key) => {
	const { additionalProperties, unevaluatedProperties } = definition ?? {};
	return matchesPatternProperty(definition, key) || additionalProperties !== void 0 && additionalProperties !== false || unevaluatedProperties !== void 0 && unevaluatedProperties !== false;
};
/**
The branch of a range the project version matches, or the range itself where it has only one branch. A branch is written back in the text `semver` parses it from.
*/
var rangeBranchFor = (range, version) => {
	const branches = new import_semver.default.Range(range).set.map((comparators) => comparators.map(String).join(" "));
	if (branches.length < 2) return range;
	return branches.find((branch) => import_semver.default.satisfies(version, branch)) ?? range;
};
/**
The completion marker of a range migration. A single branch keeps the migration key itself, while a disjunction records both the key and the branch so another migration matching the same branch is not marked as completed and a later branch can still run.
*/
var completedRangeFor = (range, version) => {
	const branch = rangeBranchFor(range, version);
	return branch === range ? range : JSON.stringify([range, branch]);
};
/**
The entries of the `defaults` option in the order they are written into the store. A key that names a path is written after a key it is a prefix of, so the more specific of the two lands on the place the more general one filled in, rather than replacing it and losing what the specific key said.
*/
var orderedDefaults = (defaults, dotNotation) => {
	const entries = Object.entries(defaults);
	if (!dotNotation) return entries;
	const pathLengths = /* @__PURE__ */ new Map();
	for (const [key] of entries) pathLengths.set(key, keyPath(key)?.length ?? 0);
	return entries.toSorted(([first], [second]) => pathLengths.get(first) - pathLengths.get(second));
};
/**
Whether two paths are one file, which is what asks a volume that spells a name its own way whether a change it reported under a spelling of its own is a change to the config file.

A volume that keeps names apart does not have to spell them the way the caller wrote them, since macOS spells a name with a case and a form of its own, and a file reached under one spelling is a file the volume holds and reports under the other. A watcher that answers only from the bytes the name stands for is then watching a name no event is ever reported under, and every change to the file goes unseen. The file system is the one that keeps the names apart, so it is the one asked.

A path is asked for through itself rather than through what a link points at, since a watcher is made both for the config path and for the file a link there points at, and the two have to stay apart for a change to one of them to be a change to the config alone.
*/
var isSameFile = (one, other) => {
	try {
		const oneStat = node_fs.default.lstatSync(one);
		const otherStat = node_fs.default.lstatSync(other);
		return oneStat.dev === otherStat.dev && oneStat.ino === otherStat.ino;
	} catch {
		return false;
	}
};
/**
Whether a version is one the recorded version in the file moves forward to, which is what keeps the recorded version from ever moving backwards. A file that holds no version, or one that holds a range where an earlier version of this module left one, is not a version to compare with, so any version moves it forward.
*/
var movesForward = (version, recorded) => recorded === void 0 || isVersionInRangeFormat(recorded) || import_semver.default.gt(version, recorded);
/**
The version a key of the `migrations` option names, which is a version a hook can compare. A range names the lowest version of the branch of it the project version is in, which is where the store enters it, so `1.x || 3.x` runs at `3.0.0` for a store moving from `2.0.0` to `3.1.0`. A concrete version is already one to compare, so it is passed on as the option writes it, which keeps the build metadata `semver` leaves out of a version it reports.
*/
var versionToCompare = (version, versionToMigrate) => {
	if (!isVersionInRangeFormat(version)) return version;
	return import_semver.default.minVersion(rangeBranchFor(version, versionToMigrate))?.version ?? versionToMigrate;
};
var isVersionInRangeFormat = (version) => import_semver.default.valid(version) === null;
var shouldPerformMigration = (candidateVersion, previousMigratedVersion, versionToMigrate) => {
	if (isVersionInRangeFormat(candidateVersion)) {
		if (!import_semver.default.satisfies(versionToMigrate, candidateVersion)) return false;
		if (previousMigratedVersion === void 0) return true;
		return import_semver.default.gt(versionToMigrate, previousMigratedVersion) && !import_semver.default.satisfies(previousMigratedVersion, candidateVersion);
	}
	if (previousMigratedVersion !== void 0 && import_semver.default.lte(candidateVersion, previousMigratedVersion)) return false;
	if (import_semver.default.gt(candidateVersion, versionToMigrate)) return false;
	return true;
};
/**
Whether the file says the step for this range has already run, which is what an entry among the completed ranges says. A disjunction is recorded with its key and the branch the step ran for, so a store that enters a later branch is a branch the record does not name and the step runs there the way it runs for any other store that enters the range.
*/
var isCompletedRange = (version, versionToMigrate, completedRanges) => isVersionInRangeFormat(version) && completedRanges.has(completedRangeFor(version, versionToMigrate));
/**
Read a key written in dot notation, following own properties only. `getProperty()` from `dot-prop` also follows the prototype chain of nested values, so it would answer for the members `Object.prototype` has, such as `toString`, which a store of JSON data must not do. `defaultValue` is returned when the key does not exist, and when the value it holds is `undefined`, which a custom deserializer can hand back where JSON cannot.
*/
var getOwnProperty = (target, key, defaultValue) => {
	const path = keyPathOrReport(key);
	if (path === void 0) return defaultValue;
	let value = target;
	for (const part of path) {
		if (!hasStoreKey(value, part)) return defaultValue;
		value = value[part];
	}
	return value === void 0 ? defaultValue : value;
};
/**
Set a key written in dot notation, creating the objects and arrays the rest of the path needs.

Only own properties are followed. `setProperty()` from `dot-prop` follows the prototype chain of nested values, so a key such as `a.valueOf.polluted` would write onto the function `valueOf` on `Object.prototype` instead of into the store, which loses the value and changes a shared built-in.

`asKeys` is for a path whose parts are the names of the keys of an object rather than the parts of a path the caller wrote, which is what the `properties` of a schema is: a name in a schema is a key and never an index, so a numeric one is a key and not an array.
*/
var setOwnProperty = (store, key, value, asKeys = false) => {
	const path = keyPathOrReport(key);
	if (path === void 0) return;
	const lastIndex = path.length - 1;
	let object = store;
	for (const [index, part] of path.entries()) {
		if (Array.isArray(object) && typeof part !== "number") throw new TypeError(`The key \`${key}\` only holds the elements of an array, so \`${part}\` cannot be set on it`);
		if (index === lastIndex) {
			object[part] = value;
			return;
		}
		const child = hasStoreKey(object, part) ? object[part] : void 0;
		if (child !== null && typeof child === "object") {
			if (!holdsKeysOfItsOwn(child)) throw new TypeError(`The key \`${key}\` cannot be set, since the value the store holds for it cannot be written through.`);
			object = child;
			continue;
		}
		const nextPart = path[index + 1];
		const container = !asKeys && typeof nextPart === "number" ? [] : {};
		object[part] = container;
		object = container;
	}
};
/**
Delete a key written in dot notation.

Only own properties are followed, for the same reason as `getOwnProperty()`. An element of an array is taken out of the array, since JSON cannot hold the hole a plain delete would leave, and writing that hole turns it into an element that holds `null`.
*/
var deleteOwnProperty = (store, key) => {
	const path = keyPathOrReport(key);
	if (path === void 0) return;
	const lastIndex = path.length - 1;
	let object = store;
	for (const [index, part] of path.entries()) {
		if (index === lastIndex) {
			if (Array.isArray(object)) {
				if (typeof part === "number") object.splice(part, 1);
				return;
			}
			if (!hasStoreKey(object, part)) return;
			delete object[part];
			return;
		}
		const child = hasStoreKey(object, part) ? object[part] : void 0;
		if (child === null || typeof child !== "object") return;
		object = child;
	}
};
/**
Take away a value along the path of a bookkeeping key that is an array, which is the one value that is an object and holds no key of its own. A file can hold an array under the key this module reserves, and the bookkeeping is read out of it as nothing, so the write below puts the object the bookkeeping lives in there instead of failing on a value nothing can be read out of. A value that is not an object is left alone, since the write replaces it with the container the rest of the path needs anyway, and the walk stops there since nothing is left below it to look at.
*/
var detachUnwritableBookkeeping = (store, path) => {
	let container = store;
	for (const part of path.slice(0, -1)) {
		const child = container[part];
		if (child === null || typeof child !== "object") return;
		if (Array.isArray(child)) {
			delete container[part];
			return;
		}
		container = child;
	}
};
var Conf = class {
	/**
	Get the path to the config file.
	*/
	path;
	/**
	Dispatches a `change` event on every write of this instance, and when the `watch` option reports a change to the config file. `onDidChange()` and `onDidAnyChange()` listen on it, and you can also listen to it directly.
	*/
	events;
	#validator;
	#encryptionKey;
	#encryptionAlgorithm;
	#options;
	#orderedDefaults;
	/**
	The mode the config file is given, with the process umask already applied to it. Absent when the caller gives no mode, which leaves the mode of a file the write creates to the kernel.
	*/
	#configFileMode;
	#defaultValues = createPlainObject();
	#cachedStore;
	#isInMigration = false;
	#watchers = /* @__PURE__ */ new Map();
	#knownFileData;
	#watchFileListener;
	#debouncedChangeHandler;
	#isClearing = false;
	constructor(partialOptions = {}) {
		const options = this.#prepareOptions(partialOptions);
		this.#options = options;
		this.#orderedDefaults = orderedDefaults(options.defaults ?? {}, options.accessPropertiesByDotNotation);
		this.#setupValidator(options);
		this.#configureSerialization(options);
		this.events = new EventTarget();
		this.#encryptionKey = options.encryptionKey;
		this.#encryptionAlgorithm = options.encryptionAlgorithm ?? defaultEncryptionAlgorithm;
		const configFileMode = readConfigFileMode(options.configFileMode);
		if (configFileMode !== void 0) {
			const umask = node_process.default.umask();
			this.#configFileMode = configFileMode & ~umask;
			if ((this.#configFileMode & 256) === 0) throw new TypeError(`The \`configFileMode\` option must give the file a mode its owner can read, since a file its owner cannot read is not one the store that wrote it can read back. ${JSON.stringify(options.configFileMode)} leaves the file at mode \`0o${this.#configFileMode.toString(8)}\`, which has no owner read bit.`);
		}
		this.path = this.#resolvePath(options);
		this.#initializeStore(options);
		if (options.watch) this.#watch();
	}
	get(key, defaultValue) {
		assertStringKey(key);
		return this.#getItem(this.#readableStore(), key, defaultValue);
	}
	set(key, value) {
		if (key === null || typeof key !== "string" && typeof key !== "object") throw new TypeError(`Expected \`key\` to be of type \`string\` or \`object\`, got ${key === null ? "null" : typeof key}`);
		if (typeof key !== "object" && value === void 0) throw new TypeError("Use `delete()` to clear values");
		this.#throwIfReservedKey(key);
		if (typeof key === "object") for (const [objectKey, objectValue] of Object.entries(key)) {
			this.#throwIfKeyCannotBeWritten(objectKey);
			checkValueType(objectKey, objectValue, this.#writesJson);
		}
		else {
			this.#throwIfKeyCannotBeWritten(key);
			checkValueType(key, value, this.#writesJson);
		}
		const store = this.#readStore();
		if (typeof key === "object") for (const [objectKey, objectValue] of orderedDefaults(key, this.#options.accessPropertiesByDotNotation)) this.#setValue(store, objectKey, copyStoreValue(objectValue));
		else this.#setValue(store, key, copyStoreValue(value));
		this.#writeStore(store, true);
	}
	has(key) {
		assertStringKey(key);
		return this.#getItem(this.#readableStore(), key, missingKey) !== missingKey;
	}
	appendToArray(key, value) {
		assertStringKey(key);
		checkValueType(key, value, this.#writesJson);
		this.#throwIfReservedKey(key);
		this.#throwIfKeyCannotBeWritten(key);
		const store = this.#readStore();
		const array = this.#getItem(store, key, []);
		if (!Array.isArray(array)) throw new TypeError(`The key \`${key}\` is already set to a non-array value`);
		this.#setValue(store, key, [...array, copyStoreValue(value)]);
		this.#writeStore(store, true);
	}
	reset(...keys) {
		for (const key of keys) {
			assertStringKey(key);
			this.#throwIfKeyCannotBeWritten(key);
		}
		for (const key of keys) {
			const defaultValue = this.#getItem(this.#defaultValues, key);
			if (isItem(defaultValue)) this.set(key, defaultValue);
		}
	}
	delete(key) {
		assertStringKey(key);
		this.#throwIfReservedKey(key);
		this.#throwIfKeyCannotBeWritten(key);
		const store = this.#readStore();
		if (this.#options.accessPropertiesByDotNotation) deleteOwnProperty(store, key);
		else delete store[key];
		this.#writeStore(store, true);
	}
	/**
	Delete all items.
	
	This resets known items to their default values, if defined by the `defaults` or `schema` option. The `default` values of the `schema` option are not used when `ajvOptions.useDefaults` is `false`.
	*/
	clear() {
		this.store = createPlainObject();
	}
	onDidChange(key, callback) {
		assertStringKey(key);
		if (typeof callback !== "function") throw new TypeError(`Expected \`callback\` to be of type \`function\`, got ${typeof callback}`);
		return this.#handleValueChange(() => this.get(key), callback);
	}
	/**
	Watches the whole config object, calling `callback` on any changes.
	
	A change noticed while the config file cannot be read, for example while another process is writing it, is not reported.
	
	`oldValue` and `newValue` will be the config object before and after the change, respectively. You must compare `oldValue` to `newValue` to find out what changed.
	
	@param callback - A callback function that is called on any changes.
	@returns A function that unsubscribes when called.
	
	@example
	```
	const unsubscribe = config.onDidAnyChange(callback);
	
	unsubscribe();
	```
	*/
	onDidAnyChange(callback) {
		if (typeof callback !== "function") throw new TypeError(`Expected \`callback\` to be of type \`function\`, got ${typeof callback}`);
		return this.#handleValueChange(() => this.store, callback);
	}
	/**
	Get the item count.
	*/
	get size() {
		const store = this.#readableStore();
		let count = 0;
		for (const key of Object.keys(store)) if (isItem(store[key])) count++;
		return count;
	}
	/**
	Get all the config as an object or replace the current config with an object.
	
	@example
	```
	console.log(config.store);
	//=> [Object: null prototype] {name: 'John', age: 30}
	```
	
	Unlike `set()`, a whole-store write drops a function or a symbol, like `JSON.stringify` does, instead of throwing. A `bigint` still throws, unless you use a custom `serialize`.
	
	@example
	```
	config.store = {
	hello: 'world'
	};
	```
	*/
	get store() {
		return this.#readableStore();
	}
	set store(value) {
		this.#writeStore(value, false);
	}
	*[Symbol.iterator]() {
		yield* storeItems(this.#readableStore());
	}
	/**
	Close the file watcher if one exists. This is useful in tests to prevent the process from hanging.
	*/
	_closeWatcher() {
		for (const watcher of this.#watchers.values()) watcher.close();
		this.#watchers.clear();
		if (this.#watchFileListener) {
			node_fs.default.unwatchFile(this.path, this.#watchFileListener);
			this.#watchFileListener = void 0;
		}
		this.#debouncedChangeHandler?.cancel();
		this.#debouncedChangeHandler = void 0;
		this.#cachedStore = void 0;
	}
	/**
	Write the store to the config file.
	
	`isFromFile` says the value was read from the config file, so the bookkeeping it holds is the file's own, which is neither taken off it nor looked up in the file again. A write reads the file for itself, so that a change made by another process is not lost, and reading it once more only to bring back the bookkeeping it already has is a second parse of the whole file, and for an encrypted store a second key derivation, on every single write.
	*/
	#writeStore(value, isFromFile) {
		this.#ensureDirectory();
		value = asStore(value);
		if (this.#writesJson && typeof value.toJSON === "function") {
			const written = JSON.stringify(value);
			value = asStore(written === void 0 ? void 0 : JSON.parse(written));
		}
		if (!isFromFile && !this.#isInMigration && this.#containsReservedKey(value)) {
			value = copyStore(value);
			this.#detachReservedKeys(value);
		}
		if (!isFromFile && !hasStoreKey(value, INTERNAL_KEY)) try {
			const currentStore = this.#readConfigFile();
			if (hasStoreKey(currentStore, INTERNAL_KEY)) {
				value = copyStore(value);
				setOwnProperty(value, INTERNAL_KEY, currentStore[INTERNAL_KEY]);
			}
		} catch {}
		value = this.#fillInDefaults(value);
		if (!this.#isInMigration && this.#validator) {
			if (!isFromFile) value = copyStoreDeep(value);
			this.#validate(value);
		}
		if (!isFromFile && this.#writesJson) checkWrittenValueTypes(value);
		this.#write(value);
		this.events.dispatchEvent(new Event("change"));
	}
	/**
	The item a store holds under a key, or `fallback` where it holds none. A key is read the way the mode writes it: as the path it names with dot notation, and as the key itself without it, which is also how the defaults a key is reset to are recorded.
	
	An own key can hold `undefined`, which a custom deserializer can hand back where JSON cannot, and that counts as missing in both modes.
	*/
	#getItem(store, key, fallback) {
		if (this.#options.accessPropertiesByDotNotation) return getOwnProperty(store, key, fallback);
		const value = store[key];
		return value === void 0 ? fallback : value;
	}
	/**
	The store a read of the config file makes, which is a store the `defaults` option and the `default`s of its schema make where there is no file to read.
	
	A read made while a clearing is in hand does not clear the file again, whichever method made it, since the write of the cleared store can leave it as unreadable as the read that cleared it found it, which is what a `serialize` of the caller's that a `deserialize` does not read back does. Clearing it again would be a store that is written and cleared over and over until the stack runs out, so the read reports what it cannot read instead.
	*/
	#readStore(shouldValidate = true) {
		let parsedStore;
		try {
			const store = storeFromDeserialized(this.#readConfigFile());
			parsedStore = store;
			if (shouldValidate && !this.#isInMigration) this.#validate(store);
			return store;
		} catch (error) {
			if (error?.code === "ENOENT") {
				this.#ensureDirectory();
				if (!shouldValidate || this.#isInMigration) return createPlainObject();
				const store = this.#fillInDefaults(createPlainObject());
				this.#validator?.(store);
				return store;
			}
			if (this.#options.clearInvalidConfig && !this.#isClearing && (error instanceof SchemaViolationError || error instanceof DecryptionError || error?.name === "SyntaxError")) return this.#clearStore(parsedStore);
			throw error;
		}
	}
	/**
	The store as the user sees it. The keys this module keeps for its own bookkeeping are removed, so they never reach the public API.
	*/
	#readUserStore() {
		const store = this.#readStore();
		this.#detachReservedKeys(store);
		return store;
	}
	/**
	Remove the keys this module reserves for its own bookkeeping and return them, so the schema validator and the public API never see them. The passed store is changed in place, and every caller passes an object.
	*/
	#detachReservedKeys(store) {
		const reservedData = createPlainObject();
		for (const key of Object.keys(store)) if (this.#isReservedKey(key)) {
			reservedData[key] = store[key];
			delete store[key];
		}
		return reservedData;
	}
	/**
	The plaintext of an encrypted config file. Only the legacy key salt is tried when `legacySaltOnly` is set, which `#readConfigFile()` uses for its second attempt.
	*/
	#decryptData(data, encryptionKey, legacySaltOnly = false) {
		const encryptionAlgorithm = this.#encryptionAlgorithm;
		if (data[16] !== separatorCodePoint) {
			if (encryptionAlgorithm === "aes-256-cbc") return uint8ArrayToString(data);
			throw new DecryptionError("Failed to decrypt config data.");
		}
		const initializationVector = data.slice(0, 16);
		let ciphertext = data.slice(17);
		let authenticationTag;
		if (encryptionAlgorithm === "aes-256-gcm") {
			const authenticationTagStart = ciphertext.length - 16;
			if (authenticationTagStart < 0) throw new DecryptionError("Failed to decrypt config data.");
			authenticationTag = ciphertext.slice(authenticationTagStart);
			ciphertext = ciphertext.slice(0, authenticationTagStart);
		}
		const salts = legacySaltOnly ? [initializationVector.toString()] : [initializationVector, initializationVector.toString()];
		for (const salt of salts) try {
			const password = node_crypto.default.pbkdf2Sync(encryptionKey, salt, 1e4, 32, "sha512");
			const decipher = node_crypto.default.createDecipheriv(encryptionAlgorithm, password, initializationVector);
			if (authenticationTag) decipher.setAuthTag(authenticationTag);
			return uint8ArrayToString(concatUint8Arrays([decipher.update(ciphertext), decipher.final()]));
		} catch {}
		if (encryptionAlgorithm === "aes-256-cbc") return uint8ArrayToString(data);
		throw new DecryptionError("Failed to decrypt config data.");
	}
	#handleValueChange(getter, callback) {
		let currentValue;
		try {
			currentValue = getter();
		} catch {}
		const onChange = () => {
			let newValue;
			try {
				newValue = getter();
			} catch {
				return;
			}
			const oldValue = currentValue;
			if ((0, node_util.isDeepStrictEqual)(newValue, oldValue)) return;
			currentValue = newValue;
			callback.call(this, newValue, oldValue);
		};
		this.events.addEventListener("change", onChange);
		return () => {
			this.events.removeEventListener("change", onChange);
		};
	}
	#deserialize = (value) => {
		const text = value.replace(/^\uFEFF/, "");
		try {
			return JSON.parse(text);
		} catch {
			throw new SyntaxError(`The config file \`${this.path}\` is not valid JSON.`);
		}
	};
	#serialize = (value) => JSON.stringify(value, void 0, "	");
	#validate(store) {
		if (!this.#validator) return;
		const reservedData = this.#detachReservedKeys(store);
		const valid = this.#validator(store);
		const { errors } = this.#validator;
		Object.assign(store, reservedData);
		if (valid || !errors) return;
		throw new SchemaViolationError("Config schema violation: " + errors.map((error) => `\`${keyFromError(error)}\` ${error.message ?? ""}`).join("; "));
	}
	#ensureDirectory() {
		node_fs.default.mkdirSync(node_path.default.dirname(this.path), { recursive: true });
	}
	#write(value) {
		this.#cachedStore = void 0;
		const serialized = this.#serialize(value);
		if (typeof serialized !== "string" && !(serialized instanceof Uint8Array)) throw new TypeError(`The \`serialize\` option must return a string or a \`Uint8Array\`, got ${serialized === null ? "null" : typeof serialized}`);
		let data = serialized;
		const encryptionKey = this.#encryptionKey;
		if (encryptionKey) {
			const initializationVector = node_crypto.default.randomBytes(16);
			const password = node_crypto.default.pbkdf2Sync(encryptionKey, initializationVector, 1e4, 32, "sha512");
			const cipher = node_crypto.default.createCipheriv(this.#encryptionAlgorithm, password, initializationVector);
			const encryptedData = concatUint8Arrays([cipher.update(data), cipher.final()]);
			const encryptedParts = [
				initializationVector,
				Uint8Array.of(separatorCodePoint),
				encryptedData
			];
			if (this.#encryptionAlgorithm === "aes-256-gcm") encryptedParts.push(cipher.getAuthTag());
			data = concatUint8Arrays(encryptedParts);
		}
		this.#writeFile(data, this.#configFileMode);
		if (this.#options.watch) this.#knownFileData = data;
	}
	/**
	Write the given bytes to the config file, atomically where the platform allows it. A `mode` is given to the file, and without one a file that is already there keeps the mode it has.
	*/
	#writeFile(data, mode) {
		if (node_process.default.env.SNAP) this.#writeInPlace(data, mode);
		else try {
			writeFileSync(atomicWritePath(this.path), data, { mode });
		} catch (error) {
			if (error?.code !== "EXDEV") throw error;
			this.#writeInPlace(data, mode);
		}
	}
	/**
	Write the store without the temporary file and the rename, which the Snap workaround and the `EXDEV` fallback do.
	
	The write gives the mode to a file it creates, where the kernel reduces it, and leaves the mode of a file that is already there alone. A mode the caller gives is set on the second as well, since the option names the mode the file is given.
	*/
	#writeInPlace(data, mode) {
		node_fs.default.mkdirSync(node_path.default.dirname(atomicWritePath(this.path)), { recursive: true });
		const before = node_fs.default.statSync(this.path, { throwIfNoEntry: false })?.mode;
		const wasUnwritable = before !== void 0 && (before & 128) === 0;
		if (wasUnwritable) node_fs.default.chmodSync(this.path, before | 128);
		let written = false;
		try {
			node_fs.default.writeFileSync(this.path, data, { mode });
			written = true;
		} finally {
			if (node_fs.default.existsSync(this.path)) {
				if (written && mode !== void 0) node_fs.default.chmodSync(this.path, mode);
				else if (wasUnwritable) node_fs.default.chmodSync(this.path, before);
			}
		}
	}
	#watch() {
		this.#ensureDirectory();
		if (!node_fs.default.existsSync(this.path)) this.#write(createPlainObject());
		const reportChange = () => {
			this.#cachedStore = void 0;
			const knownData = this.#knownFileData;
			this.#knownFileData = void 0;
			if (knownData !== void 0 && this.#fileHolds(knownData)) return;
			this.events.dispatchEvent(new Event("change"));
		};
		if (node_process.default.platform === "win32" || node_process.default.platform === "darwin") {
			this.#debouncedChangeHandler = debounceFunction(reportChange, { wait: 100 });
			this.#watchFile(atomicWritePath(this.path));
			this.#watchFile(this.path);
			return;
		}
		this.#debouncedChangeHandler = debounceFunction(reportChange, { wait: 1e3 });
		this.#watchFileListener = () => {
			this.#debouncedChangeHandler?.();
		};
		node_fs.default.watchFile(this.path, {
			persistent: false,
			interval: 500
		}, this.#watchFileListener);
	}
	/**
	Watch the directory one of the files the config is read from is in, so that a change to either of them is reported however the file itself was written. A file that already has a watcher is left as it is, since one watcher for a directory is told about the events of every file in it and answers for the name of only one of them.
	
	The name the watcher reports is compared as the bytes it stands for rather than as text, since a name holding half of a surrogate pair is written to the file system as a replacement character and read back as one, so the string that comes back is not the string the file was written under and every change to the file is then taken for a change to a file beside it.
	
	A name that is not the bytes the path was written with is still a name the file system may be holding this file under, since a volume is free to spell a name with a case and a form of its own, so the file system is asked whether the two are one file.
	*/
	#watchFile(file) {
		if (this.#watchers.has(file)) return;
		const directory = node_path.default.dirname(file);
		const basename = node_buffer.Buffer.from(node_path.default.basename(file));
		node_fs.default.mkdirSync(directory, { recursive: true });
		this.#watchers.set(file, node_fs.default.watch(directory, {
			persistent: false,
			encoding: "buffer"
		}, (_eventType, filename) => {
			if (filename && !filename.equals(basename) && !isSameFile(node_path.default.join(directory, filename.toString("utf8")), file)) return;
			this.#debouncedChangeHandler?.();
		}));
	}
	/**
	Run the steps the store has not run yet. `storedData` is the store as the file holds it, bookkeeping included, which the caller has just read.
	*/
	#migrate(migrations, versionToMigrate, beforeEachMigration, storedData) {
		const storedVersion = getOwnProperty(storedData, MIGRATION_KEY);
		const storedCompletedRanges = getOwnProperty(storedData, COMPLETED_RANGE_MIGRATIONS_KEY);
		const completedRanges = new Set(Array.isArray(storedCompletedRanges) ? storedCompletedRanges.filter((item) => typeof item === "string") : []);
		const previousMigratedVersion = storedVersion === void 0 || isVersionInRangeFormat(storedVersion) ? void 0 : storedVersion;
		const steps = Object.keys(migrations).filter((candidateVersion) => shouldPerformMigration(candidateVersion, previousMigratedVersion, versionToMigrate) && !isCompletedRange(candidateVersion, versionToMigrate, completedRanges)).map((version) => ({
			version,
			toVersion: versionToCompare(version, versionToMigrate)
		})).sort((first, second) => import_semver.default.compare(first.toVersion, second.toVersion));
		const versionsToRun = steps.map(({ toVersion }) => toVersion);
		let fromVersion = previousMigratedVersion ?? "0.0.0";
		let storeBackup = storedData;
		for (const { version, toVersion } of steps) {
			let snapshot;
			try {
				if (beforeEachMigration) beforeEachMigration(this, {
					fromVersion,
					toVersion,
					finalVersion: versionToMigrate,
					versions: [...versionsToRun]
				});
				const migration = migrations[version];
				migration?.(this);
				fromVersion = toVersion;
				if (isVersionInRangeFormat(version)) {
					completedRanges.add(completedRangeFor(version, versionToMigrate));
					snapshot = this.#setBookkeeping(COMPLETED_RANGE_MIGRATIONS_KEY, [...completedRanges], this.#readStore());
				} else {
					const store = this.#readStore();
					snapshot = movesForward(version, getOwnProperty(store, MIGRATION_KEY)) ? this.#setBookkeeping(MIGRATION_KEY, version, store) : store;
				}
				storeBackup = snapshot;
			} catch (error) {
				this.#writeStore(storeBackup, true);
				const errorMessage = error instanceof Error ? error.message : String(error);
				throw new Error(`Something went wrong during the migration! Changes applied to the store until this failed migration will be restored. ${errorMessage}`);
			}
		}
		const store = steps.length > 0 ? this.#readStore() : storedData;
		if (movesForward(versionToMigrate, getOwnProperty(store, MIGRATION_KEY))) this.#setBookkeeping(MIGRATION_KEY, versionToMigrate, store);
	}
	#throwIfReservedKey(key) {
		if (this.#containsReservedKey(key)) throw new TypeError(`Please don't use the ${INTERNAL_KEY} key, as it's used to manage this module internal operations.`);
	}
	#containsReservedKey(key) {
		if (typeof key === "string") return this.#isReservedKey(key);
		if (!key || typeof key !== "object") return false;
		return Object.keys(key).some((candidateKey) => this.#isReservedKey(candidateKey));
	}
	/**
	Whether a key that is passed to `set()` or `delete()` reaches the key this module keeps its bookkeeping under, which both refuse, and whether a key of the store is that bookkeeping itself, which `#detachReservedKeys()` takes out of the caller's view. `dot-prop` normalizes a dot-notation key before it writes, so a key such as `\__internal__` or `__internal__[0]` reaches it as well. Without dot notation the key is used as it is, so only the exact key is the module's own there, and a literal `__internal__.foo` is the caller's data.
	*/
	#isReservedKey(key) {
		if (!this.#options.accessPropertiesByDotNotation) return key === INTERNAL_KEY;
		if (!key.includes(".") && !key.includes("[") && !key.includes("]") && !key.includes("\\")) return key === INTERNAL_KEY;
		const path = keyPath(key);
		if (path === void 0) return false;
		const [first] = path;
		return first === INTERNAL_KEY || keyPath(String(first))?.[0] === INTERNAL_KEY;
	}
	/**
	Write a key of the module's own bookkeeping into a store the caller has read, and put that store in the file. The store is taken as an argument so that a caller which has already read the file does not read it again only to write back what it has. The store it returns is the one the write was given, which is what the file holds afterwards except where the `defaults` option filled a key into it and the write filled that into a copy instead.
	
	A file can hold anything under the key this module reserves for itself, and an array along the path of a bookkeeping key cannot hold the key. Such a value is no bookkeeping at all, since it holds neither the `migrations` nor the `version` to read it out of, so it is taken away first rather than refusing every write for the rest of the life of the file.
	*/
	#setBookkeeping(key, value, store) {
		detachUnwritableBookkeeping(store, parsePath(key));
		setOwnProperty(store, key, value);
		this.#writeStore(store, true);
		return store;
	}
	/**
	Write one key into a store the caller has already read and is going to write back. It is what `set()` and `appendToArray()` both write through, so that the array an append reads and the one it writes are the same store rather than two reads of a file that another process can change in between.
	*/
	#setValue(store, key, value) {
		if (this.#options.accessPropertiesByDotNotation) {
			setOwnProperty(store, key, value);
			return;
		}
		store[key] = value;
	}
	/**
	Refuse a key the path parser cannot read, which is a question about the key and not about the store, so `set()` asks it before the file is read rather than leaving it to the write below, which has already read a file that a read may have cleared. `reset()`, `delete()` and `appendToArray()` ask the same question the same way, for the same reason. Without dot notation no key is read as a path, so there is no path for the parser to refuse.
	*/
	#throwIfKeyCannotBeWritten(key) {
		if (this.#options.accessPropertiesByDotNotation) keyPathOrReport(key);
	}
	/**
	The store as it is held in the config file. A wrong key salt does not always throw, since the cipher can also decrypt to data with valid padding, so a plaintext that does not deserialize is tried again with the legacy key salt.
	*/
	#readConfigFile() {
		const encryptionKey = this.#encryptionKey;
		if (!encryptionKey) return this.#deserialize(node_fs.default.readFileSync(this.path, "utf8"));
		const data = node_fs.default.readFileSync(this.path);
		const plaintext = this.#decryptData(data, encryptionKey);
		try {
			return this.#deserialize(plaintext);
		} catch (error) {
			try {
				return this.#deserialize(this.#decryptData(data, encryptionKey, true));
			} catch {
				if (this.#encryptionAlgorithm === "aes-256-cbc") try {
					return this.#deserialize(uint8ArrayToString(data));
				} catch {}
				throw error;
			}
		}
	}
	/**
	Whether the store is written as JSON, which is what the checks of a value against what JSON can hold are for.
	*/
	get #writesJson() {
		return !this.#options.serialize;
	}
	/**
	The store the reads answer from, which is the cache itself where the `cache` option keeps one. The cache is frozen, so a caller that changes what it was handed is told so rather than changing the cache, which every later read would then be wrong about. Freezing it once costs about what one read of the file does, where a copy on every read would cost that on every read.
	*/
	#readableStore() {
		if (!this.#options.cache) return this.#readUserStore();
		this.#cachedStore ??= freezeStoreValue(this.#readUserStore());
		return this.#cachedStore;
	}
	/**
	Whether the config file still holds the given bytes, which is what a write of this store put in it and already dispatched a change for.
	*/
	#fileHolds(data) {
		try {
			const file = node_fs.default.readFileSync(this.path);
			return file.length === node_buffer.Buffer.byteLength(data) && file.equals(node_buffer.Buffer.from(data));
		} catch {
			return false;
		}
	}
	/**
	An empty store, written over a file that is damaged, so the damage is not read as an empty store again on every read and the file is left as a store. Nothing is written from a migration, where the file is what the migrations repair.
	*/
	#clearStore(parsedStore) {
		const store = this.#fillInDefaults(createPlainObject());
		if (this.#isInMigration) this.#validator?.(store);
		else this.#validate(store);
		const bookkeeping = parsedStore?.[INTERNAL_KEY];
		if (bookkeeping !== void 0) store[INTERNAL_KEY] = bookkeeping;
		if (!this.#isInMigration) {
			this.#ensureDirectory();
			this.#isClearing = true;
			try {
				this.#write(store);
				this.events.dispatchEvent(new Event("change"));
				return this.#readStore();
			} finally {
				this.#isClearing = false;
			}
		}
		return store;
	}
	#prepareOptions(partialOptions) {
		const definedOptions = omitUndefined(partialOptions);
		const options = {
			...definedOptions,
			configName: definedOptions.configName ?? "config",
			fileExtension: definedOptions.fileExtension ?? "json",
			projectSuffix: definedOptions.projectSuffix ?? "nodejs",
			clearInvalidConfig: definedOptions.clearInvalidConfig ?? false,
			accessPropertiesByDotNotation: definedOptions.accessPropertiesByDotNotation ?? true
		};
		if (options.defaults !== void 0 && options.defaults !== null) {
			const definedDefaults = Object.entries(omitUndefined(options.defaults));
			for (const [key, value] of definedDefaults) checkValueType(key, value, !options.serialize);
			options.defaults = Object.fromEntries(definedDefaults.map(([key, value]) => [key, ownValue(value, !options.serialize)]));
		}
		options.encryptionAlgorithm ??= defaultEncryptionAlgorithm;
		if (!supportedEncryptionAlgorithms.has(options.encryptionAlgorithm)) throw new TypeError(`The \`encryptionAlgorithm\` option must be one of: ${[...supportedEncryptionAlgorithms].join(", ")}`);
		if ("encryptionKey" in options && options.encryptionKey !== null && !options.encryptionKey) throw new TypeError("The `encryptionKey` option must not be empty, since an empty key leaves the store in plain text.");
		assertMigrations(options.migrations);
		if (!options.cwd) {
			if (!options.projectName) throw new Error("Please specify the `projectName` option.");
			options.cwd = envPaths(options.projectName, { suffix: options.projectSuffix }).config;
		}
		return options;
	}
	#setupValidator(options) {
		assertObjectOption("schema", options.schema);
		assertObjectOption("rootSchema", options.rootSchema);
		assertObjectOption("ajvOptions", options.ajvOptions);
		if (!(options.schema ?? options.ajvOptions ?? options.rootSchema)) {
			this.#applyDefaultValues(options);
			return;
		}
		if (options.rootSchema && "properties" in options.rootSchema) throw new TypeError("The `rootSchema` option must not contain a `properties` key. Use the `schema` option for properties.");
		const namedType = options.rootSchema?.type;
		if (namedType !== void 0 && !(Array.isArray(namedType) ? namedType : [namedType]).includes("object")) throw new TypeError(`The \`rootSchema\` option must not name a \`type\` other than \`object\`, since a store is always an object, got \`${JSON.stringify(namedType)}\`.`);
		const ajvOptions = omitUndefined(options.ajvOptions ?? {});
		const ajvFormats = import_dist.default.default;
		const ajv = new import__2020.Ajv2020({
			allErrors: true,
			useDefaults: true,
			...ajvOptions
		});
		ajvFormats(ajv);
		this.#captureSchemaDefaults(options.schema, "", ajvOptions.useDefaults !== false);
		this.#applyDefaultValues(options);
		this.#captureSchemaDefaults(options.schema, "", ajvOptions.useDefaults !== false);
		const schema = {
			...options.rootSchema,
			type: "object",
			properties: this.#propertiesWithOverriddenDefaults(options.schema)
		};
		this.#validator = ajv.compile(schema);
	}
	/**
	The keys along a `defaults` path, named in the `properties` of the schema so a rule that covers the keys the schema does not know does not take the path for one of them. Naming a key says nothing about the value it holds, which is what keeps a store that holds something else there from being reported over a default the store could not write, and only the keys on the way to the one the path names are named, since those are the ones such a rule would take. The path is filled in by the `defaults` option and not by the validator, so none of the keys on the way is given a `default`, and a key the schema already names keeps what it says about it. The last key is given the value the option gives it as its `default`, so a `default` the schema gives it does not win where the validator fills one in. A key a rule of the level says what the value under it has to be is left to that rule instead, which checks it the way it checks a `set()` of the same value.
	*/
	#declareDefaultsPath(level, properties, path, value) {
		for (const [index, part] of path.entries()) {
			const key = String(part);
			if (properties[key] === void 0) {
				if (holdsValueRule(level, key)) return;
				properties[key] = true;
			}
			let definition = properties[key];
			if (index === path.length - 1) {
				if (definition !== false) properties[key] = definition === true ? { default: value } : {
					...definition,
					default: value
				};
				return;
			}
			if (typeof definition !== "object" || definition === null) return;
			if (definition.default !== void 0) {
				const parentKey = keyOfPath(path.slice(0, index + 1));
				definition = {
					...definition,
					default: ownValue(this.#getItem(this.#defaultValues, parentKey), this.#writesJson)
				};
				properties[key] = definition;
			}
			const existing = typeof definition.properties === "object" && definition.properties !== null && !Array.isArray(definition.properties) ? definition.properties : void 0;
			const { additionalProperties, unevaluatedProperties } = definition;
			if (existing === void 0 && !(additionalProperties === false || unevaluatedProperties === false)) return;
			const nested = Object.assign(createPlainObject(), existing);
			level = {
				...definition,
				properties: nested
			};
			properties[key] = level;
			properties = nested;
		}
	}
	/**
	The `properties` of the schema, where the `default` of a key the `defaults` option covers is the value the option gives it.
	
	The option overwrites the `default` of the schema, and the validator inserts that default for a key the store does not hold, which happens before the option is merged in. The option's value is what it inserts instead, so that key reads as the option says. The default is given a value rather than taken away, since the validator applies it before it checks a rule the default satisfies, such as `required`.
	*/
	#propertiesWithOverriddenDefaults(schema) {
		if (!this.#options.defaults) return schema ?? void 0;
		const properties = omitUndefined(schema ?? {});
		for (const [key, value] of this.#orderedDefaults) {
			const path = this.#options.accessPropertiesByDotNotation ? keyPath(key) : [key];
			if (path === void 0) continue;
			if (this.#options.accessPropertiesByDotNotation && path.length > 1) {
				this.#declareDefaultsPath(this.#options.rootSchema, properties, path, value);
				continue;
			}
			const name = this.#options.accessPropertiesByDotNotation ? String(path[0]) : key;
			if (properties[name] === false) continue;
			if (properties[name] === void 0 && holdsValueRule(this.#options.rootSchema, name)) continue;
			const definition = properties[name];
			properties[name] = definition === true || definition === void 0 ? { default: value } : {
				...definition,
				default: value
			};
		}
		return properties;
	}
	/**
	The `default` of every key of the schema, which is what a `reset()` or a `clear()` writes back for it.
	
	With dot notation the properties below the root are known by the path to them, so a `default` that sits below the root is captured under that path and a reset of it restores the value, the same as for a `default` at the root. An optional object omitted from a parent default must have a default of its own for its descendants to be captured. Without dot notation a key below the root has no key of its own to be reset through, so only the root is looked at.
	*/
	#captureSchemaDefaults(schemaConfig, prefix, recordDefaults) {
		const parentDefault = prefix === "" ? missingKey : this.#getItem(this.#defaultValues, prefix, missingKey);
		const schemaEntries = Object.entries(schemaConfig ?? {});
		for (const [key, schemaDefinition] of schemaEntries) {
			if (!schemaDefinition || typeof schemaDefinition !== "object") continue;
			const dotKey = prefix === "" ? key : `${prefix}.${keyOfPath([key])}`;
			if (prefix === "" && this.#isReservedKey(key)) throw new TypeError(`The \`schema\` option must not contain the key \`${dotKey}\`, which is the one this module keeps its bookkeeping under.`);
			if (this.#options.accessPropertiesByDotNotation) {
				const refusedFor = prefix === "" ? whyKeyIsRefused(key) : keyPath(dotKey) === void 0 ? unwritableKeyReason : void 0;
				if (refusedFor !== void 0) throw new TypeError(`The \`schema\` option must not contain the key \`${dotKey}\`, ${refusedFor}`);
			}
			const { default: defaultValue, properties } = schemaDefinition;
			if (Object.hasOwn(schemaDefinition, "default") && defaultValue !== void 0 && this.#options.ajvOptions?.useDefaults !== false) {
				checkValueType(dotKey, defaultValue, this.#writesJson);
				if (recordDefaults) this.#storeSchemaDefault(dotKey, defaultValue);
			}
			const effectiveDefault = this.#getItem(this.#defaultValues, dotKey, missingKey);
			const canHoldChildren = effectiveDefault === missingKey || typeof effectiveDefault === "object" && effectiveDefault !== null;
			if (this.#options.accessPropertiesByDotNotation && typeof properties === "object" && properties !== null && !Array.isArray(properties)) {
				const recordChildren = recordDefaults && canHoldChildren && (parentDefault === missingKey || effectiveDefault !== missingKey);
				this.#captureSchemaDefaults(properties, dotKey, recordChildren);
			}
		}
	}
	/**
	A `default` of the schema stored under the key the item is known by.
	
	With dot notation the key names a path, and a path write below it, from a `defaults` key such as `a.b`, merges into an object stored here, so an object is stored as its own copy and the write cannot reach into the schema the caller gave.
	*/
	#storeSchemaDefault(dotKey, defaultValue) {
		if (this.#getItem(this.#defaultValues, dotKey, missingKey) !== missingKey) return;
		if (!this.#options.accessPropertiesByDotNotation) {
			this.#defaultValues[dotKey] = ownValue(defaultValue, this.#writesJson);
			return;
		}
		if (whereWriteIsBlocked(this.#defaultValues, dotKey) !== void 0) return;
		setOwnProperty(this.#defaultValues, dotKey, ownValue(defaultValue, this.#writesJson), true);
	}
	#applyDefaultValues(options) {
		if (!options.defaults) return;
		this.#throwIfReservedKey(options.defaults);
		if (this.#options.accessPropertiesByDotNotation) {
			for (const [key, value] of this.#orderedDefaults) {
				if (keyPath(key) === void 0) throw new TypeError(`The \`defaults\` option cannot hold the key \`${key}\`, ${unwritableKeyReason}`);
				if (whereWriteIsBlocked(this.#defaultValues, key) !== void 0) continue;
				setOwnProperty(this.#defaultValues, key, ownValue(value, this.#writesJson));
			}
			return;
		}
		Object.assign(this.#defaultValues, Object.fromEntries(this.#orderedDefaults.map(([key, value]) => [key, ownValue(value, this.#writesJson)])));
	}
	/**
	A copy of the given value with the `defaults` option applied for the keys it covers that the value does not hold, which is what a store that is written whole looks like.
	
	With dot notation the key of a default names a path, so it is looked for and written the way `get()` and `set()` take it. The copy is only made when a default is filled in, and it keeps the prototype of the value, since `JSON.stringify` uses a `toJSON` the value inherits from it. The given value is never changed, but it is returned as it is when no default is filled in, so a caller that validates the result, which writes into it, and still needs the original passes a copy in.
	*/
	#fillInDefaults(value) {
		const dotNotation = this.#options.accessPropertiesByDotNotation;
		let filled;
		for (const [key, defaultValue] of this.#orderedDefaults) {
			if (!(dotNotation ? getOwnProperty(value, key, missingKey) === missingKey : !hasStoreKey(value, key) || value[key] === void 0)) continue;
			const target = filled ?? value;
			if (dotNotation) {
				if (whereWriteIsBlocked(target, key) !== void 0) continue;
				filled ??= copyStoreDeep(value);
				if (!this.#seedDefaultPath(filled, key)) continue;
				setOwnProperty(filled, key, ownValue(defaultValue, this.#writesJson));
			} else {
				filled ??= copyStore(value);
				Object.defineProperty(filled, key, {
					value: ownValue(defaultValue, this.#writesJson),
					writable: true,
					enumerable: true,
					configurable: true
				});
			}
		}
		return filled ?? value;
	}
	/**
	Prepare the given store for a `defaults` key, and say whether the key can be written into it.
	
	A path below a key the schema gives a `default` to is written into that default, since the validator skips a key the store already holds and would leave the rest of the default out. The rest of the path is asked of that default on its own, rather than the default being written in first, so a path the default cannot take leaves the store exactly as it was. During migrations, only the `defaults` option is applied, since schema defaults are added after the migrations have run.
	*/
	#seedDefaultPath(store, key) {
		if (this.#isInMigration) return true;
		const path = keyPath(key) ?? [];
		for (const [index, part] of path.entries()) {
			if (index === 0) continue;
			const parentKey = keyOfPath(path.slice(0, index));
			if (getOwnProperty(store, parentKey, missingKey) !== missingKey) continue;
			const parentDefault = getOwnProperty(this.#defaultValues, parentKey, missingKey);
			if (parentDefault === missingKey) continue;
			const own = ownValue(parentDefault, this.#writesJson);
			if (own === null || typeof own !== "object" || whereWriteIsBlocked(own, key, index) !== void 0) return false;
			setOwnProperty(store, parentKey, own);
			return true;
		}
		return true;
	}
	#configureSerialization(options) {
		if (options.serialize) this.#serialize = options.serialize;
		if (options.deserialize) this.#deserialize = options.deserialize;
	}
	#resolvePath(options) {
		const cwd = node_path.default.resolve(options.cwd);
		const extension = typeof options.fileExtension === "string" ? options.fileExtension.replace(/^\.+/, "") : "";
		const fileExtension = extension === "" ? "" : `.${extension}`;
		const name = `${options.configName ?? "config"}${fileExtension}`;
		const resolved = node_path.default.resolve(cwd, name);
		if (name.includes("\0")) throw new TypeError(`The \`configName\` and \`fileExtension\` options must not hold a NUL byte, got \`${name.replaceAll("\0", String.raw`\0`)}\`.`);
		const relative = node_path.default.relative(cwd, resolved);
		if (relative === "" || relative === ".." || relative.startsWith(`..${node_path.default.sep}`) || node_path.default.isAbsolute(relative)) throw new TypeError(`The \`configName\` and \`fileExtension\` options must name a file inside \`cwd\`, got \`${name}\`, which resolves to \`${resolved}\`.`);
		return resolved;
	}
	/**
	What the config file holds, so it can be put back after a construction that cannot finish. `'absent'` is a file that does not exist yet, and `undefined` is one that cannot be read, which is left alone rather than replaced with something else.
	*/
	#snapshotFile() {
		try {
			return node_fs.default.readFileSync(this.path);
		} catch {
			return node_fs.default.existsSync(this.path) ? void 0 : "absent";
		}
	}
	/**
	The config file put back to the state `#snapshotFile()` found it in.
	*/
	#restoreFile(snapshot) {
		if (snapshot === "absent") {
			node_fs.default.rmSync(atomicWritePath(this.path), { force: true });
			return;
		}
		if (snapshot !== void 0) this.#writeFile(snapshot, void 0);
	}
	#initializeStore(options) {
		const snapshot = options.migrations ? this.#snapshotFile() : void 0;
		this.#runMigrations(options);
		const fileStore = this.#readStore(false);
		const storeWithDefaults = this.#fillInDefaults(copyStoreValue(fileStore));
		try {
			this.#validate(storeWithDefaults);
		} catch (error) {
			if (!options.clearInvalidConfig || !(error instanceof SchemaViolationError)) {
				this.#restoreFile(snapshot);
				throw error;
			}
			try {
				const clearedStore = this.#fillInDefaults(createPlainObject());
				this.#validate(clearedStore);
				this.store = clearedStore;
			} catch (clearError) {
				this.#restoreFile(snapshot);
				throw clearError;
			}
			return;
		}
		if (!(0, node_util.isDeepStrictEqual)(fileStore, storeWithDefaults)) this.store = fileStore;
	}
	#runMigrations(options) {
		const { migrations, projectVersion } = options;
		if (!migrations) return;
		if (!projectVersion) throw new Error("Please specify the `projectVersion` option.");
		if (import_semver.default.valid(projectVersion) === null) throw new Error(`The \`projectVersion\` option must be a valid semantic version, got \`${projectVersion}\``);
		this.#isInMigration = true;
		try {
			const isNewStore = !node_fs.default.existsSync(this.path);
			const fileStore = this.#readStore();
			const storeWithDefaults = this.#fillInDefaults(fileStore);
			if (isNewStore) {
				this.#setBookkeeping(MIGRATION_KEY, projectVersion, storeWithDefaults);
				return;
			}
			if (!(0, node_util.isDeepStrictEqual)(fileStore, storeWithDefaults)) this.#write(storeWithDefaults);
			this.#migrate(migrations, projectVersion, options.beforeEachMigration, storeWithDefaults);
		} finally {
			this.#isInMigration = false;
		}
	}
};
//#endregion
//#region node_modules/electron-store/index.js
var { app: app$4, ipcMain: ipcMain$2, shell: shell$1 } = electron.default;
var isInitialized = false;
var initDataListener = () => {
	if (!ipcMain$2 || !app$4) throw new Error("Electron Store: You need to call `.initRenderer()` from the main process.");
	const appData = {
		defaultCwd: app$4.getPath("userData"),
		appVersion: app$4.getVersion()
	};
	if (isInitialized) return appData;
	ipcMain$2.on("electron-store-get-data", (event) => {
		event.returnValue = appData;
	});
	isInitialized = true;
	return appData;
};
var ElectronStore = class extends Conf {
	static initRenderer() {
		initDataListener();
	}
	constructor(options) {
		let defaultCwd;
		let appVersion;
		if (node_process.default.type === "renderer") {
			const appData = electron.default.ipcRenderer.sendSync("electron-store-get-data");
			if (!appData) throw new Error("Electron Store: You need to call `.initRenderer()` from the main process.");
			({defaultCwd, appVersion} = appData);
		} else if (ipcMain$2 && app$4) ({defaultCwd, appVersion} = initDataListener());
		else if (!options?.cwd || !node_path.default.isAbsolute(options.cwd)) throw new Error("Electron Store: You can only use this module from the Electron main process or the renderer process, unless you pass an absolute `cwd`.");
		options = {
			name: "config",
			...options
		};
		options.projectVersion ||= appVersion;
		if (options.cwd) options.cwd = node_path.default.isAbsolute(options.cwd) ? options.cwd : node_path.default.join(defaultCwd, options.cwd);
		else options.cwd = defaultCwd;
		options.configName = options.name;
		delete options.name;
		super(options);
	}
	async openInEditor() {
		const error = await shell$1.openPath(this.path);
		if (error) throw new Error(error);
	}
};
//#endregion
//#region src/main/applesummarizer.ts
var HINTS = {
	deviceNotEligible: "This Mac does not support Apple Intelligence",
	appleIntelligenceNotEnabled: "Enable Apple Intelligence in System Settings for commit summaries",
	modelNotReady: "Apple Intelligence model is downloading — summaries will appear when ready",
	other: "On-device summarizer unavailable"
};
var RECHECK_MS = 6e4;
function resolveHelper() {
	const candidates = [(0, path.join)(process.resourcesPath, "bin", "commit-summarizer"), (0, path.join)(electron.app.getAppPath(), "resources", "bin", "commit-summarizer")];
	for (const c of candidates) try {
		(0, fs.accessSync)(c);
		return c;
	} catch {}
	return null;
}
/** Gates that can't change while the process is alive (hardware / OS / bundle). */
function staticGate() {
	if (process.platform !== "darwin" || process.arch !== "arm64" || parseInt((0, os.release)(), 10) < 25) return {
		available: false,
		hint: "Requires an Apple Silicon Mac on macOS 26 or later"
	};
	if (!resolveHelper()) return {
		available: false,
		hint: "Summarizer helper not bundled (build with Xcode 26+)"
	};
	return null;
}
var cached = null;
function shouldProbe() {
	if (!cached) return true;
	if (cached.result.available) return false;
	if (cached.reason === "deviceNotEligible") return false;
	return Date.now() - cached.at >= RECHECK_MS;
}
function noteStatus(parsed) {
	const reason = typeof parsed.reason === "string" ? parsed.reason : "other";
	const result = parsed.available === true ? { available: true } : {
		available: false,
		hint: HINTS[reason] ?? HINTS.other
	};
	cached = {
		result,
		reason,
		at: Date.now()
	};
	return result;
}
async function checkAvailability() {
	const gate = staticGate();
	if (gate) return gate;
	if (!shouldProbe()) return cached.result;
	const helper = resolveHelper();
	const line = await new Promise((resolve) => {
		const child = (0, child_process.spawn)(helper, ["--check"], { stdio: [
			"ignore",
			"pipe",
			"ignore"
		] });
		let out = "";
		let settled = false;
		const finish = (v) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(v);
		};
		const timer = setTimeout(() => {
			child.kill("SIGKILL");
			finish(null);
		}, 5e3);
		child.stdout.on("data", (d) => {
			out += d.toString();
			const nl = out.indexOf("\n");
			if (nl !== -1) finish(out.slice(0, nl));
		});
		child.on("close", () => finish(out.split("\n")[0] || null));
		child.on("error", () => finish(null));
	});
	try {
		if (line) return noteStatus(JSON.parse(line));
	} catch {}
	return noteStatus({
		available: false,
		reason: "other"
	});
}
/**
* Summarize a batch of commits with one helper process. Results stream back via
* `onResult` as the model finishes each item; ids the helper never answers
* (timeout, model went away) simply get no callback so callers can retry later.
*/
async function summarizeBatch(items, onResult) {
	const helper = resolveHelper();
	if (!helper || items.length === 0) return;
	await new Promise((resolve) => {
		const child = (0, child_process.spawn)(helper, [], { stdio: [
			"pipe",
			"pipe",
			"pipe"
		] });
		let buffer = "";
		let stderr = "";
		let sawStatus = false;
		let settled = false;
		const finish = () => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			if (stderr.trim()) console.warn("commit-summarizer:", stderr.trim());
			resolve();
		};
		const timer = setTimeout(() => child.kill("SIGKILL"), Math.min(12e4, 1e4 + 8e3 * items.length));
		const handleLine = (line) => {
			if (!line.trim()) return;
			let parsed;
			try {
				parsed = JSON.parse(line);
			} catch {
				return;
			}
			if (!sawStatus) {
				sawStatus = true;
				noteStatus(parsed);
				return;
			}
			const id = typeof parsed.id === "string" ? parsed.id : null;
			if (!id) return;
			if (typeof parsed.summary === "string") onResult(id, parsed.summary);
			else onResult(id, null, typeof parsed.error === "string" ? parsed.error : "other");
		};
		child.stdout.on("data", (d) => {
			buffer += d.toString();
			let nl = buffer.indexOf("\n");
			while (nl !== -1) {
				handleLine(buffer.slice(0, nl));
				buffer = buffer.slice(nl + 1);
				nl = buffer.indexOf("\n");
			}
		});
		child.stderr.on("data", (d) => {
			stderr += d.toString();
		});
		child.on("close", finish);
		child.on("error", finish);
		child.stdin.on("error", () => {});
		try {
			for (const item of items) child.stdin.write(JSON.stringify(item) + "\n");
			child.stdin.end();
		} catch {}
	});
}
//#endregion
//#region src/main/commitfeed.ts
var SEP$2 = String.fromCharCode(31);
var MAX_PER_CYCLE = 15;
var MAX_CONTEXT_CHARS = 2500;
var MAX_MESSAGE_CHARS = 1200;
var MAX_STAT_LINES = 15;
var summaryCache = /* @__PURE__ */ new Map();
var cacheStore = new ElectronStore({
	name: "summary-cache",
	defaults: { summaries: [] }
});
for (const [hash, text] of cacheStore.get("summaries")) summaryCache.set(hash, {
	text,
	fromModel: true
});
var summarizationRunning = false;
function persistCache() {
	const persisted = [];
	for (const [hash, entry] of summaryCache) if (entry.fromModel) persisted.push([hash, entry.text]);
	cacheStore.set("summaries", persisted.slice(-1e3));
}
function plausible(s) {
	return s.length > 0 && s.length <= 90 && s.split(/\s+/).length <= 14;
}
/** Full message plus per-file change stats — more signal than the subject line. */
async function commitContext(e) {
	try {
		const git = (0, simple_git.simpleGit)(e.repoPath);
		const [message, numstat] = await Promise.all([git.raw([
			"show",
			e.hash,
			"--no-patch",
			"--format=%B"
		]), git.raw([
			"show",
			e.hash,
			"--numstat",
			"--format="
		])]);
		const body = message.trim().slice(0, MAX_MESSAGE_CHARS);
		const stats = numstat.trim().split("\n").filter(Boolean).slice(0, MAX_STAT_LINES).map((l) => l.trim()).join("\n");
		return (stats ? `${body}\n\nFiles changed (added\tremoved\tpath):\n${stats}` : body).slice(0, MAX_CONTEXT_CHARS);
	} catch {
		return e.message;
	}
}
async function runSummarization(entries) {
	const pending = entries.filter((e) => !summaryCache.has(e.hash)).slice(0, MAX_PER_CYCLE);
	if (pending.length === 0) return;
	const byHash = new Map(pending.map((e) => [e.hash, e]));
	const items = await Promise.all(pending.map(async (e) => ({
		id: e.hash,
		text: await commitContext(e)
	})));
	let gotSummaries = false;
	await summarizeBatch(items, (id, summary, errorCode) => {
		const entry = byHash.get(id);
		if (!entry) return;
		if (summary && plausible(summary)) {
			summaryCache.set(id, {
				text: summary,
				fromModel: true
			});
			entry.summary = summary;
			gotSummaries = true;
		} else if (errorCode !== "unavailable") summaryCache.set(id, {
			text: entry.message,
			fromModel: false
		});
	});
	if (gotSummaries) persistCache();
}
function relativeTime(dateStr) {
	const then = new Date(dateStr).getTime();
	if (Number.isNaN(then)) return "";
	const s = Math.max(0, Math.floor((Date.now() - then) / 1e3));
	if (s < 60) return "just now";
	const m = Math.floor(s / 60);
	if (m < 60) return `${m}m ago`;
	const h = Math.floor(m / 60);
	if (h < 24) return `${h}h ago`;
	const d = Math.floor(h / 24);
	return d < 7 ? `${d}d ago` : `${Math.floor(d / 7)}w ago`;
}
async function repoEntries(repoPath) {
	try {
		const git = (0, simple_git.simpleGit)(repoPath);
		if (!await git.checkIsRepo()) return [];
		let remoteUrl = null;
		try {
			remoteUrl = webUrlFromRemote(await git.remote(["get-url", "origin"]));
		} catch {}
		return (await git.raw([
			"log",
			"--all",
			"--no-merges",
			"-5",
			`--pretty=format:%h${SEP$2}%s${SEP$2}%an${SEP$2}%aI`
		])).split("\n").filter(Boolean).map((line) => {
			const [hash, message, author, date] = line.split(SEP$2);
			const cached = summaryCache.get(hash ?? "")?.text;
			return {
				repoPath,
				repoName: (0, path.basename)(repoPath),
				hash: hash ?? "",
				message: message ?? "",
				summary: cached ?? message ?? "",
				author: author ?? "",
				date: date ?? "",
				relative: relativeTime(date ?? ""),
				remoteUrl
			};
		}).filter((e) => e.hash);
	} catch {
		return [];
	}
}
async function getCommitFeed(repoPaths) {
	const [availability, perRepo] = await Promise.all([checkAvailability(), Promise.all(repoPaths.map(repoEntries))]);
	const allEntries = perRepo.flat();
	allEntries.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
	const entries = allEntries.slice(0, 40);
	if (availability.available && !summarizationRunning) {
		summarizationRunning = true;
		runSummarization(entries).finally(() => {
			summarizationRunning = false;
		});
	}
	return {
		entries,
		aiAvailable: availability.available,
		aiModel: availability.available ? "Apple Intelligence" : null,
		aiHint: availability.hint
	};
}
//#endregion
//#region src/main/agentsessions.ts
/**
* Heuristic Claude Code session states (plan §3, layer L3b).
*
* For every live interactive `claude` process we map its cwd to the matching
* `~/.claude/projects/<encoded-cwd>` folder, read the *tail* of the newest
* transcript, and classify what the session is doing right now:
*
*   - transcript written seconds ago                    → working
*   - last record ends the turn (`turn_duration`,
*     assistant `end_turn`)                             → input ("your turn")
*   - assistant `tool_use` with no tool_result after it,
*     process + descendants idle                        → permission (likely)
*
* These are *inferences* (confidence: 'heuristic'); the hook-fed layer of
* phase 2 replaces them with exact states. Known limit: two sessions in the
* same project share that project's newest transcript, so both terminals show
* the same state until hooks disambiguate by session id.
*/
var PROJECTS_DIR = (0, path.join)((0, os.homedir)(), ".claude", "projects");
var TAIL_BYTES = 32768;
/** A transcript written this recently is conclusive evidence of work. */
var FRESH_MS = 8e3;
/** A pending tool younger than this is presumed still starting/running. */
var PENDING_TOOL_MS = 12e3;
function lastToolUseName(content) {
	if (!Array.isArray(content)) return void 0;
	for (let i = content.length - 1; i >= 0; i--) {
		const item = content[i];
		if (item && item.type === "tool_use") return item.name;
	}
}
function firstLine$1(s, max) {
	const line = s.split("\n", 1)[0].trim();
	return line.length > max ? line.slice(0, max - 1) + "…" : line;
}
/** Parse the final records of a transcript, newest-first, collecting the last
*  state-bearing event plus the metadata records Claude Code keeps at the tail
*  (ai-title / permission-mode / last-prompt). */
async function readTail(file) {
	const out = { event: null };
	let text;
	try {
		const fd = await (0, fs_promises.open)(file, "r");
		try {
			const size = (await fd.stat()).size;
			const offset = Math.max(0, size - TAIL_BYTES);
			const buf = Buffer.alloc(Math.min(size, TAIL_BYTES));
			await fd.read(buf, 0, buf.length, offset);
			text = buf.toString("utf8");
			if (offset > 0) text = text.slice(text.indexOf("\n") + 1);
		} finally {
			await fd.close();
		}
	} catch {
		return out;
	}
	const lines = text.split("\n").filter(Boolean);
	for (let i = lines.length - 1; i >= 0; i--) {
		let rec;
		try {
			rec = JSON.parse(lines[i]);
		} catch {
			continue;
		}
		if (rec.type === "ai-title" && rec.aiTitle && out.title === void 0) out.title = rec.aiTitle;
		if (rec.type === "permission-mode" && rec.permissionMode && out.permissionMode === void 0) out.permissionMode = rec.permissionMode;
		if (rec.type === "last-prompt" && rec.lastPrompt && out.lastPrompt === void 0) out.lastPrompt = firstLine$1(rec.lastPrompt, 100);
		if (rec.type === "assistant" && rec.message?.model && out.model === void 0) out.model = rec.message.model;
		if (out.event) continue;
		const ts = rec.timestamp ?? null;
		if (rec.type === "system" && rec.subtype === "turn_duration") out.event = {
			kind: "turn-end",
			ts
		};
		else if (rec.type === "assistant") {
			const msg = rec.message;
			const tool = lastToolUseName(msg?.content);
			if (msg?.stop_reason === "tool_use" || tool) out.event = {
				kind: "pending-tool",
				ts,
				tool
			};
			else if (msg?.stop_reason === "end_turn") out.event = {
				kind: "turn-end",
				ts
			};
			else out.event = {
				kind: "busy",
				ts
			};
		} else if (rec.type === "user") out.event = {
			kind: "busy",
			ts
		};
	}
	return out;
}
/** Newest transcript in a project folder, or null. */
async function newestTranscript(dir) {
	let files;
	try {
		files = (await (0, fs_promises.readdir)(dir)).filter((f) => f.endsWith(".jsonl"));
	} catch {
		return null;
	}
	let best = null;
	await Promise.all(files.map(async (f) => {
		try {
			const st = await (0, fs_promises.stat)((0, path.join)(dir, f));
			if (!best || st.mtimeMs > best.mtimeMs) best = {
				file: (0, path.join)(dir, f),
				mtimeMs: st.mtimeMs,
				sessionId: f.replace(/\.jsonl$/, "")
			};
		} catch {}
	}));
	return best;
}
function classify(tail, mtimeMs, proc, rows) {
	const mtimeIso = new Date(mtimeMs).toISOString();
	if (Date.now() - mtimeMs < FRESH_MS) return {
		state: "working",
		since: mtimeIso
	};
	const ev = tail.event;
	if (!ev) return {
		state: "unknown",
		since: mtimeIso
	};
	const since = ev.ts ?? mtimeIso;
	switch (ev.kind) {
		case "turn-end": return {
			state: "input",
			since
		};
		case "pending-tool":
			if (Date.now() - new Date(since).getTime() < PENDING_TOOL_MS) return {
				state: "working",
				since
			};
			if (proc.pcpu >= 5 || hasActiveDescendant(rows, proc.pid)) return {
				state: "working",
				since
			};
			return {
				state: "permission",
				since,
				tool: ev.tool
			};
		case "busy": return {
			state: "working",
			since
		};
	}
}
async function sessionOf(proc, rows, repoPaths) {
	const cwd = await cwdOfPid(proc.pid);
	const repoPath = cwd === null ? null : repoPaths.find((r) => cwd === r || cwd.startsWith(r + "/")) ?? null;
	const base = {
		sessionId: null,
		state: "unknown",
		confidence: "heuristic",
		since: null,
		pid: proc.pid,
		tty: proc.tty,
		cwd,
		repoPath
	};
	if (!cwd) return base;
	for (const name of encodedNames(cwd)) {
		const newest = await newestTranscript((0, path.join)(PROJECTS_DIR, name));
		if (!newest) continue;
		const tail = await readTail(newest.file);
		const cls = classify(tail, newest.mtimeMs, proc, rows);
		return {
			...base,
			sessionId: newest.sessionId,
			state: cls.state,
			since: cls.since,
			detail: cls.tool ? { tool: cls.tool } : void 0,
			model: tail.model,
			permissionMode: tail.permissionMode,
			title: tail.title,
			lastPrompt: tail.lastPrompt
		};
	}
	return base;
}
/**
* One session per controlling terminal: forks and helpers share the CLI's tty,
* so the eldest claude pid per tty is the session process.
*
* Hook-fed sessions (agentevents.ts) take precedence wherever they cover a
* terminal — they're exact. The heuristic layer fills everything they don't:
* hooks not installed, or sessions started before the install.
*/
async function getAgentSessions(rows, repoPaths) {
	const byTty = /* @__PURE__ */ new Map();
	if (!process.env.ACC_DEMO) for (const r of rows) {
		if (!r.tty || !isClaudeCli(r)) continue;
		const cur = byTty.get(r.tty);
		if (!cur || r.pid < cur.pid) byTty.set(r.tty, r);
	}
	const repoOf = (cwd) => cwd === null ? null : repoPaths.find((r) => cwd === r || cwd.startsWith(r + "/")) ?? null;
	const out = [];
	const coveredTtys = /* @__PURE__ */ new Set();
	const coveredIds = /* @__PURE__ */ new Set();
	const livePids = new Set(rows.map((r) => r.pid));
	for (const ev of getEventSessions()) {
		if (ev.pid > 0 && !livePids.has(ev.pid)) continue;
		out.push({
			...ev,
			repoPath: repoOf(ev.cwd)
		});
		if (ev.tty) coveredTtys.add(ev.tty);
		if (ev.sessionId) coveredIds.add(ev.sessionId);
	}
	const uncovered = [...byTty.values()].filter((p) => !p.tty || !coveredTtys.has(p.tty));
	const heuristic = await Promise.all(uncovered.map((proc) => sessionOf(proc, rows, repoPaths)));
	out.push(...heuristic.filter((h) => !h.sessionId || !coveredIds.has(h.sessionId)));
	return out;
}
//#endregion
//#region src/main/tmux.ts
var execFileAsync$1 = (0, util.promisify)(child_process.execFile);
var SEP$1 = "";
function resolveTmux() {
	for (const c of [
		"/opt/homebrew/bin/tmux",
		"/usr/local/bin/tmux",
		"/usr/bin/tmux"
	]) try {
		(0, fs.accessSync)(c);
		return c;
	} catch {}
	return "tmux";
}
var tmuxBin = process.env.ACC_TMUX_BIN || resolveTmux();
var normTty = (raw) => raw.trim().replace(/^\/dev\//, "");
async function tmux(args) {
	const { stdout } = await execFileAsync$1(tmuxBin, args, { timeout: 3e3 });
	return stdout;
}
var CACHE_MS$2 = 4e3;
var cache$2 = null;
/** Pane/client topology of the running tmux server, or null when there isn't
*  one (the common case — resolved with a single fast failing call). */
async function getTmuxMap() {
	if (cache$2 && Date.now() - cache$2.at < CACHE_MS$2) return cache$2.value;
	let value = null;
	try {
		const [panesOut, clientsOut] = await Promise.all([tmux([
			"list-panes",
			"-a",
			"-F",
			`#{pane_tty}${SEP$1}#{session_name}${SEP$1}#{window_index}${SEP$1}#{pane_id}`
		]), tmux([
			"list-clients",
			"-F",
			`#{client_tty}${SEP$1}#{session_name}`
		])]);
		const panesByTty = /* @__PURE__ */ new Map();
		for (const line of panesOut.split("\n")) {
			if (!line.trim()) continue;
			const [tty, session, windowIndex, pane] = line.split(SEP$1);
			if (!tty || !pane) continue;
			panesByTty.set(normTty(tty), {
				tty: normTty(tty),
				session: session ?? "",
				windowIndex: Number(windowIndex) || 0,
				pane
			});
		}
		const clientsBySession = /* @__PURE__ */ new Map();
		for (const line of clientsOut.split("\n")) {
			if (!line.trim()) continue;
			const [tty, session] = line.split(SEP$1);
			if (!tty || session === void 0) continue;
			const list = clientsBySession.get(session) ?? [];
			list.push(normTty(tty));
			clientsBySession.set(session, list);
		}
		value = {
			panesByTty,
			clientsBySession
		};
	} catch {
		value = null;
	}
	cache$2 = {
		at: Date.now(),
		value
	};
	return value;
}
/** Reveal a pane: point the client at its session, then select window + pane.
*  The caller follows up by focusing the client's terminal tab. */
async function revealTmuxPane(ref, clientTty) {
	if (!/^%\d+$/.test(ref.pane) || !/^ttys\d{1,5}$/.test(clientTty)) throw new Error("Invalid tmux focus target.");
	const windowTarget = `${ref.session}:${ref.windowIndex}`;
	await tmux([
		"switch-client",
		"-c",
		`/dev/${clientTty}`,
		"-t",
		ref.session
	]);
	await tmux([
		"select-window",
		"-t",
		windowTarget
	]);
	await tmux([
		"select-pane",
		"-t",
		ref.pane
	]);
}
/**
* Type `continue` into every tmux pane the user marked with
* `tmux set-option -p -t <pane> @insomnia-nudge on` (after a network outage,
* so a stalled agent retries). A keystroke can't be taken back, so before each
* pane: `stillWanted()` must hold, the mark is re-read on the pane itself
* (`show-options -p`, never inherited from the window or session), and the
* pane must be live, not in copy/choose mode, and accepting input. Enter only
* follows when `pressEnter` — it would also submit anything already typed.
* Returns how many panes were nudged.
*/
async function nudgeMarkedPanes(pressEnter, stillWanted) {
	let ids;
	try {
		ids = (await tmux([
			"list-panes",
			"-a",
			"-F",
			"#{pane_id}"
		])).split("\n").map((s) => s.trim()).filter((s) => /^%\d+$/.test(s));
	} catch {
		return 0;
	}
	let sent = 0;
	for (const id of ids) {
		if (!stillWanted()) break;
		try {
			if ((await tmux([
				"show-options",
				"-qpv",
				"-t",
				id,
				"@insomnia-nudge"
			])).trim() !== "on") continue;
			const flags = (await tmux([
				"display-message",
				"-p",
				"-t",
				id,
				"-F",
				"#{pane_id} #{pane_dead} #{pane_in_mode} #{pane_input_off}"
			])).trim().split(" ");
			if (flags.length !== 4 || flags[0] !== id || flags.slice(1).some((f) => f !== "0")) continue;
			if (!stillWanted()) break;
			await tmux([
				"send-keys",
				"-t",
				id,
				"-l",
				"continue"
			]);
			if (pressEnter) await tmux([
				"send-keys",
				"-t",
				id,
				"Enter"
			]);
			sent++;
		} catch {}
	}
	return sent;
}
//#endregion
//#region src/main/terminals.ts
/**
* Terminal topology + process join (plan §3, layers L1+L2).
*
* One osascript per running terminal app enumerates every window/tab with its
* tty; one ps pass identifies each tty's foreground process; lsof maps the
* interesting pids to working directories; agentsessions.ts contributes the
* Claude state per tty. Everything is read-only and local. Each layer degrades
* alone: no Automation consent only hides that app's tabs — Claude sessions
* still surface via the process table as "unbound" entries.
*/
var execFileAsync = (0, util.promisify)(child_process.execFile);
var OSA = "/usr/bin/osascript";
var OSA_TIMEOUT_MS = 5e3;
var SEP = "|||";
var CACHE_MS$1 = 4e3;
var cache$1 = null;
var inflight$1 = null;
var TERMINAL_ENUM = `set out to ""
tell application "Terminal"
  repeat with w in windows
    set tabIdx to 0
    repeat with t in tabs of w
      set tabIdx to tabIdx + 1
      set ttyName to ""
      try
        set ttyName to tty of t
      end try
      set titleText to ""
      try
        set titleText to custom title of t
      end try
      set out to out & (id of w) & "${SEP}" & tabIdx & "${SEP}" & ttyName & "${SEP}" & (busy of t) & "${SEP}" & titleText & linefeed
    end repeat
  end repeat
end tell
return out`;
var ITERM_ENUM = `set out to ""
tell application "iTerm2"
  repeat with w in windows
    set tabIdx to 0
    repeat with t in tabs of w
      set tabIdx to tabIdx + 1
      repeat with s in sessions of t
        set out to out & (id of w) & "${SEP}" & tabIdx & "${SEP}" & (tty of s) & "${SEP}" & (is processing of s) & "${SEP}" & (name of s) & linefeed
      end repeat
    end repeat
  end repeat
end tell
return out`;
/** "/dev/ttys004" / "ttys004" → "ttys004" (ps's notation, our join key). */
function normalizeTty(raw) {
	const t = raw.trim().replace(/^\/dev\//, "");
	return /^tty[\w]+$/.test(t) ? t : null;
}
function parseEnum(stdout) {
	const out = [];
	for (const line of stdout.split("\n")) {
		if (!line.trim()) continue;
		const parts = line.split(SEP);
		if (parts.length < 5) continue;
		const [winId, tabIdx, tty, busy, ...title] = parts;
		out.push({
			windowId: Number(winId) || 0,
			tabIndex: Number(tabIdx) || 0,
			tty: normalizeTty(tty ?? ""),
			busy: /true/i.test(busy ?? ""),
			title: title.join(SEP).trim()
		});
	}
	return out;
}
async function enumerate(script) {
	try {
		const { stdout } = await execFileAsync(OSA, ["-e", script], {
			timeout: OSA_TIMEOUT_MS,
			maxBuffer: 1048576
		});
		return {
			state: "ok",
			surfaces: parseEnum(stdout)
		};
	} catch (err) {
		const text = String(err?.stderr ?? err);
		return {
			state: "denied",
			surfaces: [],
			error: /-1743|not authori[sz]ed|not allowed/i.test(text) ? void 0 : redactError(err)
		};
	}
}
/** Strip the path and login-shell dash: "/bin/zsh -il" → "zsh". */
function humanCommand(args) {
	const tokens = args.trim().split(/\s+/);
	let base = (tokens[0] ?? "").slice((tokens[0] ?? "").lastIndexOf("/") + 1);
	if (base.startsWith("-")) base = base.slice(1);
	const text = [base, ...tokens.slice(1).filter((t) => !/^-(il?|l)$/.test(t))].join(" ");
	return text.length > 48 ? text.slice(0, 47) + "…" : text;
}
function repoOf(repoPaths, cwd) {
	if (!cwd) return null;
	return repoPaths.find((r) => cwd === r || cwd.startsWith(r + "/")) ?? null;
}
function fixtureSurfaces() {
	const file = process.env.ACC_DEMO_SURFACES;
	if (!file) return null;
	try {
		const fix = JSON.parse((0, fs.readFileSync)(file, "utf8"));
		return {
			term: {
				state: "ok",
				surfaces: fix.terminal ?? []
			},
			iterm: {
				state: "ok",
				surfaces: fix.iterm ?? []
			}
		};
	} catch {
		return null;
	}
}
async function compute(repoPaths) {
	const rows = await psScan();
	const terminalRunning = rows.some((r) => r.args.includes(".app/Contents/MacOS/Terminal"));
	const itermRunning = rows.some((r) => r.args.includes(".app/Contents/MacOS/iTerm2"));
	const fixture = fixtureSurfaces();
	const notRunning = {
		state: "not-running",
		surfaces: []
	};
	const [term, iterm, sessions] = await Promise.all([
		fixture ? Promise.resolve(fixture.term) : terminalRunning ? enumerate(TERMINAL_ENUM) : Promise.resolve(notRunning),
		fixture ? Promise.resolve(fixture.iterm) : itermRunning ? enumerate(ITERM_ENUM) : Promise.resolve(notRunning),
		getAgentSessions(rows, repoPaths)
	]);
	const sessionByTty = new Map(sessions.filter((s) => s.tty).map((s) => [s.tty, s]));
	const boundTtys = /* @__PURE__ */ new Set();
	const SPINNER = /^[⠀-⣿]/;
	const toEntry = async (app, raw) => {
		const fg = raw.tty ? foregroundOf(rows, raw.tty) : null;
		const cwd = fg ? await cwdOfPid(fg.pid) : null;
		let agent = raw.tty ? sessionByTty.get(raw.tty) ?? null : null;
		if (agent && SPINNER.test(raw.title)) agent = {
			...agent,
			state: "working"
		};
		else if (agent?.state === "working" && raw.title.startsWith("✳")) agent = {
			...agent,
			state: "input"
		};
		if (raw.tty && agent) boundTtys.add(raw.tty);
		return {
			app,
			windowId: raw.windowId,
			tabIndex: raw.tabIndex,
			tty: raw.tty,
			title: raw.title,
			command: fg ? humanCommand(fg.args) : null,
			cwd,
			repoPath: repoOf(repoPaths, agent?.cwd ?? cwd),
			busy: raw.busy,
			agent
		};
	};
	const entries = await Promise.all([...term.surfaces.map((s) => toEntry("Terminal", s)), ...iterm.surfaces.map((s) => toEntry("iTerm2", s))]);
	const tmuxMap = await getTmuxMap();
	if (tmuxMap) {
		const entryByTty = new Map(entries.filter((e) => e.tty).map((e) => [e.tty, e]));
		for (const s of sessions) {
			if (!s.tty || boundTtys.has(s.tty)) continue;
			const pane = tmuxMap.panesByTty.get(s.tty);
			if (!pane) continue;
			const hostEntry = (tmuxMap.clientsBySession.get(pane.session) ?? []).map((c) => entryByTty.get(c)).find((e) => e !== void 0);
			if (!hostEntry) continue;
			boundTtys.add(s.tty);
			entries.push({
				app: hostEntry.app,
				windowId: hostEntry.windowId,
				tabIndex: hostEntry.tabIndex,
				tty: hostEntry.tty,
				title: `tmux · ${pane.session}:${pane.windowIndex}`,
				command: "claude",
				cwd: s.cwd,
				repoPath: repoOf(repoPaths, s.cwd),
				busy: hostEntry.busy,
				agent: s,
				tmux: {
					pane: pane.pane,
					session: pane.session,
					windowIndex: pane.windowIndex
				}
			});
		}
	}
	return {
		entries,
		unbound: sessions.filter((s) => !s.tty || !boundTtys.has(s.tty)).map((s) => ({
			...s,
			host: s.tty ? ttyHostApp(rows, s.tty) ?? void 0 : void 0
		})),
		automation: {
			terminal: term.state,
			iterm: iterm.state
		},
		error: term.error ?? iterm.error
	};
}
/** Drop the snapshot cache so push-driven refreshes see new state at once. */
function invalidateTerminalsCache() {
	cache$1 = null;
}
async function getTerminals(repoPaths) {
	const key = [...repoPaths].sort().join("\n");
	const now = Date.now();
	if (cache$1 && cache$1.key === key && now - cache$1.at < CACHE_MS$1) return cache$1.value;
	if (inflight$1) return inflight$1;
	inflight$1 = compute(repoPaths).then((value) => {
		cache$1 = {
			at: Date.now(),
			key,
			value
		};
		return value;
	}).finally(() => {
		inflight$1 = null;
	});
	return inflight$1;
}
function focusScript(target) {
	const dev = `/dev/${target.tty}`;
	if (target.app === "iTerm2") return `tell application "iTerm2"
  repeat with w in windows
    repeat with t in tabs of w
      repeat with s in sessions of t
        if tty of s is "${dev}" then
          select w
          select t
          select s
          activate
          return "ok"
        end if
      end repeat
    end repeat
  end repeat
end tell
return "notfound"`;
	return `tell application "Terminal"
  repeat with w in windows
    repeat with t in tabs of w
      set ttyName to ""
      try
        set ttyName to tty of t
      end try
      if ttyName is "${dev}" then
        set selected tab of w to t
        set index of w to 1
        activate
        return "ok"
      end if
    end repeat
  end repeat
end tell
return "notfound"`;
}
var HOST_APPS = {
	Terminal: "Terminal",
	iTerm2: "iTerm2",
	Cursor: "Cursor",
	"VS Code": "Visual Studio Code",
	Ghostty: "Ghostty"
};
/** App-level focus fallback for unbound sessions: just activate the host. */
async function activateHostApp(host) {
	const app = HOST_APPS[host];
	if (!app) return {
		success: false,
		error: "No focusable app for that session."
	};
	try {
		await execFileAsync("/usr/bin/open", ["-a", app]);
		return { success: true };
	} catch (err) {
		return {
			success: false,
			error: redactError(err)
		};
	}
}
/** Bring the window/tab owning a tty to the front. UI focus only — nothing else. */
async function focusTerminal(target) {
	if (target.app !== "Terminal" && target.app !== "iTerm2" || !/^ttys\d{1,5}$/.test(target.tty)) return {
		success: false,
		error: "Invalid focus target."
	};
	try {
		if (target.tmux) await revealTmuxPane(target.tmux, target.tty);
		const { stdout } = await execFileAsync(OSA, ["-e", focusScript(target)], { timeout: OSA_TIMEOUT_MS });
		if (stdout.trim() === "ok") return { success: true };
		return {
			success: false,
			error: "That terminal tab is gone."
		};
	} catch (err) {
		return {
			success: false,
			error: redactError(err)
		};
	}
}
//#endregion
//#region src/main/routines.ts
var SESSIONS_HOSTS = ["https://api.anthropic.com/v1/code/sessions", "https://claude.ai/v1/code/sessions"];
var sessionsUrl = null;
/** Web page for a task and for a single run, so rows can be opened in Claude. */
var taskUrl = (id) => `https://claude.ai/code/routines/${encodeURIComponent(id)}`;
var runUrl = (id) => `https://claude.ai/code/session/${encodeURIComponent(id)}`;
var CACHE_MS = 6e4;
var ERROR_CACHE_MS = 15e3;
var BACKOFF_MS = 3e5;
/** Recent runs pulled per refresh — enough to cover every task's last few. */
var RUN_PAGE = 50;
/** Runs kept per task in the snapshot; the panel shows the newest. */
var RUNS_PER_ROUTINE = 5;
var cache = null;
var lastGood = null;
var backoffUntil = 0;
var inflight = null;
/** Log the listing's field names once per run, so a server-side rename is
*  diagnosable from the app's own log without printing any task content. */
var shapeLogged = false;
var EMPTY = {
	routines: [],
	available: false,
	fetchedAt: null
};
/** Drop cached tasks so the next fetch re-reads credentials and refetches. */
function invalidateRoutinesCache() {
	cache = null;
	lastGood = null;
	backoffUntil = 0;
}
var isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
/** First non-empty string among `keys`, searched one level into nested objects
*  named in `nests` — the listing nests a trigger's settings under its own key
*  and the exact nesting has changed before. */
function pickString(src, keys, nests = []) {
	for (const k of keys) {
		const v = src[k];
		if (typeof v === "string" && v.trim()) return v.trim();
	}
	for (const n of nests) {
		const nested = src[n];
		if (isObj(nested)) {
			const hit = pickString(nested, keys);
			if (hit) return hit;
		}
		if (Array.isArray(nested)) {
			for (const item of nested) if (isObj(item)) {
				const hit = pickString(item, keys);
				if (hit) return hit;
			}
		}
	}
	return null;
}
/** First boolean among `keys`, or null when the listing names none of them. */
function pickBool(src, keys, nests = []) {
	for (const k of keys) {
		const v = src[k];
		if (typeof v === "boolean") return v;
	}
	for (const n of nests) {
		const nested = src[n];
		if (isObj(nested)) {
			const hit = pickBool(nested, keys);
			if (hit !== null) return hit;
		}
	}
	return null;
}
/** Normalize an ISO-ish timestamp; anything unparseable becomes null. */
function iso(value) {
	if (typeof value === "number" && Number.isFinite(value)) {
		const ms = value > 0xe8d4a51000 ? value : value * 1e3;
		const d = new Date(ms);
		return Number.isNaN(d.getTime()) ? null : d.toISOString();
	}
	if (typeof value !== "string" || !value.trim()) return null;
	const d = new Date(value);
	return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
var firstLine = (text) => {
	if (!text) return null;
	const line = text.split("\n").find((l) => l.trim()) ?? "";
	return line.trim() ? line.trim() : null;
};
var DOW = [
	"Sunday",
	"Monday",
	"Tuesday",
	"Wednesday",
	"Thursday",
	"Friday",
	"Saturday"
];
/** True for a plausible 5-field cron expression. */
function isCron(expr) {
	return !!expr && expr.trim().split(/\s+/).length === 5;
}
/** Expand one cron field to the minutes/hours/… it matches, within [min,max]. */
function cronField(field, min, max) {
	const out = /* @__PURE__ */ new Set();
	if (!field) return [];
	for (const part of field.split(",")) {
		const [range, stepRaw] = part.split("/");
		const step = stepRaw ? Number(stepRaw) : 1;
		if (!Number.isFinite(step) || step <= 0) continue;
		let lo = min;
		let hi = max;
		if (range !== "*" && range !== "?") {
			const [a, b] = range.split("-");
			lo = Number(a);
			hi = b === void 0 ? stepRaw ? max : Number(a) : Number(b);
		}
		if (!Number.isFinite(lo) || !Number.isFinite(hi)) continue;
		for (let v = Math.max(lo, min); v <= Math.min(hi, max); v += step) out.add(v);
	}
	return [...out].sort((a, b) => a - b);
}
var clock = (h, m) => {
	const suffix = h < 12 ? "AM" : "PM";
	return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${suffix}`;
};
/**
* Render a cron expression the way the routines page reads it — "Every day at
* 9:17 AM", "Every 2 hours", "Every Friday at 6:00 PM". Anything this doesn't
* recognize falls back to the raw expression, which is still informative.
*/
function describeCron(expr) {
	if (!isCron(expr)) return expr;
	const [min, hour, dom, mon, dow] = expr.trim().split(/\s+/);
	const everyMinute = min === "*";
	const mins = cronField(min, 0, 59);
	const hours = cronField(hour, 0, 23);
	if (everyMinute && hour === "*") return "Every minute";
	const minStep = /^\*\/(\d+)$/.exec(min);
	if (minStep && hour === "*") return `Every ${minStep[1]} minutes`;
	const hourStep = /^\*\/(\d+)$/.exec(hour);
	if (hourStep && mins.length === 1) {
		const every = `Every ${hourStep[1]} hours`;
		return mins[0] === 0 ? every : `${every} at :${String(mins[0]).padStart(2, "0")}`;
	}
	if (hour === "*" && mins.length === 1) return `Hourly at :${String(mins[0]).padStart(2, "0")}`;
	if (mins.length !== 1 || hours.length === 0 || hours.length > 4) return expr;
	const times = hours.map((h) => clock(h, mins[0])).join(" and ");
	const at = hours.length > 1 ? `At ${times}` : `at ${times}`;
	if (dow !== "*" && dow !== "?") {
		const days = cronField(dow, 0, 6).map((d) => DOW[d % 7]);
		if (days.length === 5 && days.includes("Monday") && days.includes("Friday")) return hours.length > 1 ? `${at}, every weekday` : `Every weekday ${at}`;
		const label = days.length === 1 ? `Every ${days[0]}` : `Every ${days.join(", ")}`;
		return hours.length > 1 ? `${at}, ${label.toLowerCase()}` : `${label} ${at}`;
	}
	if (dom !== "*" && dom !== "?") {
		const on = `on day ${cronField(dom, 1, 31).join(", ")} of the month`;
		return hours.length > 1 ? `${at}, ${on}` : `${on.charAt(0).toUpperCase()}${on.slice(1)} ${at}`;
	}
	if (mon !== "*" && mon !== "?") return expr;
	return hours.length > 1 ? `${at}, every day` : `Every day ${at}`;
}
/**
* Next local time a cron expression fires, as an ISO string. Walks forward a
* minute at a time (capped at 90 days) — simple, and only ever run for the
* handful of tasks on screen. Returns null when nothing matches in range.
*/
function nextCronRun(expr, from = /* @__PURE__ */ new Date()) {
	if (!isCron(expr)) return null;
	const [min, hour, dom, mon, dow] = expr.trim().split(/\s+/);
	const mins = new Set(cronField(min, 0, 59));
	const hours = new Set(cronField(hour, 0, 23));
	const doms = dom === "*" || dom === "?" ? null : new Set(cronField(dom, 1, 31));
	const mons = mon === "*" || mon === "?" ? null : new Set(cronField(mon, 1, 12));
	const dows = dow === "*" || dow === "?" ? null : new Set(cronField(dow, 0, 6).map((d) => d % 7));
	if (mins.size === 0 || hours.size === 0) return null;
	const t = new Date(from.getTime() + 6e4);
	t.setSeconds(0, 0);
	const limit = 129600;
	for (let i = 0; i < limit; i++) {
		const dayOk = doms && dows ? doms.has(t.getDate()) || dows.has(t.getDay()) : (!doms || doms.has(t.getDate())) && (!dows || dows.has(t.getDay()));
		if (mins.has(t.getMinutes()) && hours.has(t.getHours()) && dayOk && (!mons || mons.has(t.getMonth() + 1))) return t.toISOString();
		t.setMinutes(t.getMinutes() + 1);
	}
	return null;
}
/** Map a session's status to the run vocabulary the History list uses. */
function toOutcome(status, extra) {
	const s = (status ?? "").toLowerCase();
	if (s.includes("fail") || s === "error" || s === "errored") return "failed";
	if (s.includes("cancel") || s === "archived" || s === "stopped") return "cancelled";
	if (s.includes("succe") || s === "complete" || s === "completed" || s === "done") return "succeeded";
	if (s === "active" || s === "running" || s === "in_progress" || s === "working") return "running";
	const alt = pickString(extra, [
		"result",
		"outcome",
		"conclusion",
		"exit_status"
	]);
	if (alt) return toOutcome(alt, {});
	return "unknown";
}
/** Which trigger kinds a task carries, from however the listing spells them. */
function toTriggers(src, cron) {
	const found = /* @__PURE__ */ new Set();
	const text = JSON.stringify([
		src.trigger,
		src.triggers,
		src.trigger_type,
		src.trigger_types,
		src.type
	].filter(Boolean)).toLowerCase();
	if (cron || text.includes("schedul") || text.includes("cron")) found.add("schedule");
	if (text.includes("github") || text.includes("repo_event")) found.add("github");
	if (/\bapi\b/.test(text) || text.includes("webhook")) found.add("api");
	if (found.size === 0) found.add(cron ? "schedule" : "other");
	return [...found];
}
/** Shape one entry of the trigger-session listing into a CloudRoutine. */
function toRoutine(src) {
	const id = pickString(src, [
		"trigger_id",
		"triggerId",
		"id",
		"uuid",
		"session_id",
		"sessionId"
	]);
	if (!id) return null;
	const cron = pickString(src, [
		"cron",
		"cron_expression",
		"cronExpression",
		"schedule_expression",
		"expression"
	], [
		"trigger",
		"triggers",
		"schedule",
		"settings",
		"config",
		"metadata"
	]);
	const prompt = pickString(src, [
		"prompt",
		"initial_prompt",
		"initialPrompt",
		"task",
		"instructions",
		"body"
	], [
		"trigger",
		"settings",
		"config"
	]);
	const name = pickString(src, [
		"name",
		"title",
		"display_name",
		"summary"
	], ["trigger", "settings"]) ?? firstLine(prompt) ?? "Scheduled task";
	const paused = pickBool(src, [
		"is_paused",
		"paused",
		"disabled"
	], ["trigger", "settings"]);
	const on = pickBool(src, [
		"enabled",
		"is_enabled",
		"is_active",
		"active"
	], ["trigger", "settings"]);
	const enabled = paused !== null ? !paused : on ?? true;
	const apiNext = iso(src.next_run_at ?? src.nextRunAt ?? src.next_fire_at ?? src.next_run ?? src.scheduled_for ?? (isObj(src.trigger) ? src.trigger.next_run_at ?? src.trigger.next_run : void 0));
	const described = pickString(src, [
		"schedule_description",
		"human_schedule",
		"schedule_summary",
		"frequency",
		"recurrence"
	], [
		"trigger",
		"schedule",
		"settings"
	]);
	return {
		id,
		name,
		enabled,
		triggers: toTriggers(src, cron),
		cron: isCron(cron) ? cron : null,
		schedule: described ?? (isCron(cron) ? describeCron(cron) : cron),
		timezone: pickString(src, [
			"timezone",
			"time_zone",
			"tz"
		], [
			"trigger",
			"schedule",
			"settings"
		]),
		nextRunAt: apiNext ?? (enabled && isCron(cron) ? nextCronRun(cron) : null),
		prompt: firstLine(prompt),
		repo: pickString(src, [
			"repo",
			"repository",
			"repo_full_name",
			"full_name",
			"repo_name",
			"slug"
		], [
			"repository",
			"repositories",
			"source",
			"git",
			"settings"
		]),
		url: taskUrl(id),
		runs: [],
		running: false
	};
}
/** Shape one entry of the recent-sessions listing into a run, when it belongs
*  to a trigger (a hand-started session carries no trigger id). */
function toRun(src) {
	const triggerId = pickString(src, ["trigger_id", "triggerId"], ["trigger", "metadata"]);
	const sessionId = pickString(src, [
		"session_id",
		"sessionId",
		"id",
		"uuid"
	]);
	if (!triggerId || !sessionId) return null;
	const status = pickString(src, [
		"status",
		"state",
		"session_status",
		"run_status"
	]);
	const startedAt = iso(src.created_at ?? src.createdAt ?? src.started_at ?? src.startedAt);
	return {
		triggerId,
		run: {
			sessionId,
			outcome: toOutcome(status, src),
			startedAt,
			updatedAt: iso(src.updated_at ?? src.updatedAt ?? src.last_activity_at) ?? startedAt,
			url: runUrl(sessionId)
		}
	};
}
/** Pull an array of sessions out of whichever envelope the API wraps it in. */
function toArray(payload) {
	if (Array.isArray(payload)) return payload.filter(isObj);
	if (!isObj(payload)) return [];
	for (const key of [
		"sessions",
		"data",
		"items",
		"results",
		"triggers",
		"records"
	]) {
		const v = payload[key];
		if (Array.isArray(v)) return v.filter(isObj);
	}
	return [];
}
/** Query forms the listing has accepted, tried in order until one answers with
*  trigger sessions. The endpoint is undocumented and has changed its filter
*  parameter before, so the working form is discovered rather than assumed, and
*  then reused for the rest of the run. */
var LIST_QUERIES = [
	"only_trigger_sessions=true&limit=100&exclude_tags=-",
	"only_trigger_sessions=true&limit=100",
	"include_trigger_sessions=true&limit=100&exclude_tags=-",
	"limit=100&exclude_tags=-"
];
var listQuery = null;
async function getJson(token, base, query) {
	let res;
	try {
		res = await fetch(`${base}?${query}`, { headers: {
			Authorization: `Bearer ${token}`,
			"anthropic-beta": OAUTH_BETA,
			Accept: "application/json"
		} });
	} catch (err) {
		return {
			failure: "error",
			status: 0,
			message: redactError(err)
		};
	}
	if (res.status === 429) {
		const retry = Number(res.headers.get("retry-after"));
		backoffUntil = Date.now() + (Number.isFinite(retry) && retry > 0 ? retry * 1e3 : BACKOFF_MS);
		return {
			failure: "throttled",
			status: 429,
			message: "Rate limited by Claude (429)"
		};
	}
	if (res.status === 401) return {
		failure: "signed-out",
		status: 401,
		message: "Claude Code is not signed in (401)"
	};
	if (res.status === 403) {
		const challenged = res.headers.has("cf-mitigated") || res.headers.get("server") === "cloudflare";
		return {
			failure: challenged ? "challenged" : "error",
			status: 403,
			message: challenged ? "Blocked by a browser check on this host (403) — not a sign-in problem" : "Request refused (403)"
		};
	}
	if (!res.ok) return {
		failure: "error",
		status: res.status,
		message: `Request failed (${res.status})`
	};
	try {
		return {
			failure: null,
			status: res.status,
			payload: await res.json()
		};
	} catch (err) {
		return {
			failure: "error",
			status: res.status,
			message: redactError(err)
		};
	}
}
/** True for a listing entry that is a scheduled task rather than one of its
*  runs: a task is its own trigger, and carries the schedule. */
function isTriggerSession(src) {
	const id = pickString(src, [
		"session_id",
		"sessionId",
		"id",
		"uuid"
	]);
	const triggerId = pickString(src, ["trigger_id", "triggerId"], ["trigger", "metadata"]);
	if (triggerId && id && triggerId === id) return true;
	if (!triggerId && !isObj(src.trigger) && !Array.isArray(src.triggers)) return !!pickString(src, [
		"cron",
		"cron_expression",
		"schedule_expression"
	]);
	return !!(pickString(src, [
		"cron",
		"cron_expression",
		"schedule_expression"
	], ["trigger", "schedule"]) || pickBool(src, ["is_paused", "paused"], ["trigger"]));
}
/** Raised when no host/query combination produced a listing; carries the most
*  informative failure so the panel can say the right thing. */
var ListingError = class extends Error {
	failure;
	constructor(failure, message) {
		super(message);
		this.failure = failure;
	}
};
/** Fetch the trigger-session listing, probing hosts and query forms until one
*  yields scheduled tasks. The winning pair is remembered for the run. */
async function fetchListing(token) {
	const hosts = sessionsUrl ? [sessionsUrl, ...SESSIONS_HOSTS.filter((h) => h !== sessionsUrl)] : SESSIONS_HOSTS;
	const queries = listQuery ? [listQuery, ...LIST_QUERIES.filter((q) => q !== listQuery)] : LIST_QUERIES;
	let worst = null;
	let emptyOk = false;
	for (const base of hosts) for (const query of queries) {
		const attempt = await getJson(token, base, query);
		if (attempt.failure === "throttled") throw new ListingError("throttled", attempt.message);
		if (attempt.failure === "challenged" || attempt.failure === "signed-out") {
			worst = worst?.failure === "signed-out" ? worst : attempt;
			break;
		}
		if (attempt.failure) {
			worst = worst ?? attempt;
			continue;
		}
		const all = toArray(attempt.payload);
		const entries = all.filter(isTriggerSession);
		if (entries.length > 0) {
			if (sessionsUrl !== base) console.log("[routines] listing host:", base);
			if (listQuery !== query) console.log("[routines] listing query:", query);
			sessionsUrl = base;
			listQuery = query;
			return entries;
		}
		if (all.length === 0) {
			emptyOk = true;
			sessionsUrl = base;
		}
	}
	if (emptyOk) return [];
	if (worst) throw new ListingError(worst.failure ?? "error", worst.message ?? "Request failed");
	return [];
}
async function fetchRoutines() {
	try {
		const creds = await readCredentials();
		if (isExpired(creds)) return {
			...EMPTY,
			error: "stale"
		};
		const listing = await fetchListing(creds.accessToken);
		if (!shapeLogged) {
			shapeLogged = true;
			console.log(`[routines] listing: ${listing.length} entries; fields:`, [...new Set(listing.flatMap((r) => Object.keys(r)))].sort().join(",") || "(none)");
		}
		const routines = listing.map(toRoutine).filter((r) => r !== null).sort((a, b) => {
			if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
			const an = a.nextRunAt ? Date.parse(a.nextRunAt) : Number.MAX_SAFE_INTEGER;
			const bn = b.nextRunAt ? Date.parse(b.nextRunAt) : Number.MAX_SAFE_INTEGER;
			return an === bn ? a.name.localeCompare(b.name) : an - bn;
		});
		if (routines.length > 0 && sessionsUrl) {
			const attempt = await getJson(creds.accessToken, sessionsUrl, `include_trigger_sessions=true&limit=${RUN_PAGE}&exclude_tags=-`);
			if (attempt.failure) console.error("[routines] run history unavailable:", attempt.message);
			else {
				const recent = toArray(attempt.payload);
				const byTrigger = /* @__PURE__ */ new Map();
				for (const raw of recent) {
					const hit = toRun(raw);
					if (!hit || hit.triggerId === hit.run.sessionId) continue;
					const list = byTrigger.get(hit.triggerId) ?? [];
					list.push(hit.run);
					byTrigger.set(hit.triggerId, list);
				}
				for (const routine of routines) {
					const at = (r) => r.startedAt ? Date.parse(r.startedAt) || 0 : 0;
					const runs = (byTrigger.get(routine.id) ?? []).sort((a, b) => at(b) - at(a));
					routine.runs = runs.slice(0, RUNS_PER_ROUTINE);
					routine.running = runs.some((r) => r.outcome === "running");
				}
			}
		}
		return {
			routines,
			available: true,
			fetchedAt: (/* @__PURE__ */ new Date()).toISOString()
		};
	} catch (err) {
		const error = err instanceof ListingError && err.failure === "signed-out" ? "signed-out" : redactError(err);
		console.error("[routines] unavailable:", redactError(err));
		return {
			...EMPTY,
			error
		};
	}
}
/**
* The signed-in account's cloud scheduled tasks. Cached, coalesced and
* backed off exactly like the quota bars: the panel polls this freely and a
* transient failure keeps showing the last good list rather than blanking.
*/
async function getRoutines() {
	const now = Date.now();
	if (cache && now - cache.at < (cache.value.error ? ERROR_CACHE_MS : CACHE_MS)) return cache.value;
	if (now < backoffUntil && lastGood) return { ...lastGood };
	if (inflight) return inflight;
	inflight = (async () => {
		const result = await fetchRoutines();
		if (!result.error) {
			lastGood = result;
			cache = {
				at: Date.now(),
				value: result
			};
			return result;
		}
		if (lastGood) {
			const stale = {
				...lastGood,
				error: result.error
			};
			cache = {
				at: Date.now(),
				value: stale
			};
			return stale;
		}
		cache = {
			at: Date.now(),
			value: result
		};
		return result;
	})().finally(() => {
		inflight = null;
	});
	return inflight;
}
//#endregion
//#region src/main/store.ts
var DEFAULT_PANEL_PREFS = {
	notifyPermission: true,
	notifyInput: false,
	notifyStale: true,
	showPlainTerminals: true
};
/** Awake-session defaults, the same as Insomnia's. */
var DEFAULT_AWAKE_CONFIG = {
	darkenDisplayOnLidClose: true,
	muteOnLidClose: true,
	lowPowerOnLidClose: true,
	freezeList: [
		"com.tinyspeck.slackmacgap",
		"net.whatsapp.WhatsApp",
		"com.hnc.Discord"
	],
	lowPowerFloor: 40,
	endFloor: 10,
	thermalRules: true,
	extendWhileAgentsWork: false,
	autoStartWithAgents: false,
	tmuxNudge: false,
	tmuxNudgePressesEnter: false,
	disableAppNapForAgents: false
};
var store = new ElectronStore({ defaults: {
	repos: [],
	viewMode: "dashboard",
	repoMeta: {},
	panelPrefs: DEFAULT_PANEL_PREFS,
	awakeConfig: DEFAULT_AWAKE_CONFIG
} });
function listRepos() {
	return store.get("repos");
}
function addRepo(repoPath) {
	const repos = store.get("repos");
	if (!repos.includes(repoPath)) {
		repos.push(repoPath);
		store.set("repos", repos);
	}
	return repos;
}
function removeRepo(repoPath) {
	const repos = store.get("repos").filter((p) => p !== repoPath);
	store.set("repos", repos);
	const meta = store.get("repoMeta");
	if (meta[repoPath]) {
		delete meta[repoPath];
		store.set("repoMeta", meta);
	}
	return repos;
}
function getViewMode() {
	return store.get("viewMode");
}
function setViewMode(mode) {
	store.set("viewMode", mode);
	return mode;
}
function getRepoMeta() {
	return store.get("repoMeta");
}
/** Merge a patch into one repo's metadata; clears the entry when it empties. */
function setRepoMeta(repoPath, patch) {
	const meta = store.get("repoMeta");
	const next = {
		...meta[repoPath],
		...patch
	};
	if (!next.favorite) delete next.favorite;
	if (!next.group) delete next.group;
	if (Object.keys(next).length === 0) delete meta[repoPath];
	else meta[repoPath] = next;
	store.set("repoMeta", meta);
	return meta;
}
/** Terminals-panel preferences. Defaults fill any keys missing from disk so
*  new preferences pick up their default on existing installs. */
function getPanelPrefs() {
	return {
		...DEFAULT_PANEL_PREFS,
		...store.get("panelPrefs")
	};
}
function setPanelPrefs(patch) {
	const next = {
		...getPanelPrefs(),
		...patch
	};
	store.set("panelPrefs", next);
	return next;
}
function getAwakeConfig() {
	return {
		...DEFAULT_AWAKE_CONFIG,
		...store.get("awakeConfig")
	};
}
/** Merge a patch, keeping the floors sane: the end floor stays below the Low
*  Power floor (so Low Power Mode gets a chance first) unless it is 0 (off). */
function setAwakeConfig(patch) {
	const next = {
		...getAwakeConfig(),
		...patch
	};
	const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number.isFinite(n) ? n : lo)));
	next.lowPowerFloor = clamp(next.lowPowerFloor, 5, 95);
	next.endFloor = clamp(next.endFloor, 0, 90);
	if (next.endFloor >= next.lowPowerFloor) {
		if ("endFloor" in patch && !("lowPowerFloor" in patch)) next.lowPowerFloor = Math.min(95, next.endFloor + 5);
		else if (next.endFloor > 0) next.endFloor = Math.max(0, next.lowPowerFloor - 5);
	}
	next.freezeList = [...new Set(next.freezeList.filter((id) => typeof id === "string" && id))];
	store.set("awakeConfig", next);
	return next;
}
function exportSettings() {
	return {
		repos: store.get("repos"),
		viewMode: store.get("viewMode"),
		repoMeta: store.get("repoMeta"),
		awakeConfig: getAwakeConfig()
	};
}
/** Keep only known awake keys whose type matches the default, so an old or
*  hand-edited export can't smuggle in anything else. */
function sanitizeAwakeConfig(raw) {
	if (!raw || typeof raw !== "object") return {};
	const src = raw;
	const out = {};
	for (const [key, def] of Object.entries(DEFAULT_AWAKE_CONFIG)) {
		const v = src[key];
		if (Array.isArray(def)) {
			if (Array.isArray(v)) out[key] = v.filter((id) => typeof id === "string" && /^[A-Za-z0-9.-]+$/.test(id));
		} else if (typeof v === typeof def) out[key] = v;
	}
	return out;
}
/** Replace settings from an imported object (for moving between machines). */
function importSettings(data) {
	if (Array.isArray(data.repos)) store.set("repos", data.repos);
	if (data.viewMode === "compact" || data.viewMode === "dashboard") store.set("viewMode", data.viewMode);
	if (data.repoMeta && typeof data.repoMeta === "object") store.set("repoMeta", data.repoMeta);
	if (data.awakeConfig) setAwakeConfig(sanitizeAwakeConfig(data.awakeConfig));
	return exportSettings();
}
//#endregion
//#region src/main/safesend.ts
/**
* Send an IPC message to a window without ever throwing. During quit Electron
* can destroy a window's webContents before the window itself (and before the
* docked panels finish closing), so `win.isDestroyed()` alone isn't enough:
* `webContents.send` then throws "Object has been destroyed", and an uncaught
* error in the main process puts up a modal alert that blocks quitting.
*/
function safeSend(win, channel, ...args) {
	if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
	try {
		win.webContents.send(channel, ...args);
	} catch {}
}
//#endregion
//#region src/main/browsers.ts
/**
* Chromium browsers throttle windows macOS reports as hidden — and with the
* lid closed, every window is hidden — so a browser-driven agent (or any web
* app left working) stalls. Two launch flags turn that off. This detects
* running Chromium browsers that lack them and, on request, relaunches one
* with them, carrying over the profile arguments.
*
* Relaunching quits the browser, so it is never automatic: the caller
* confirms first. If the browser won't quit within 10 s nothing is launched —
* a second copy beside the first would be worse than a throttled one.
*/
var UNTHROTTLE_FLAGS = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"];
var KNOWN_BROWSERS = [
	"com.google.Chrome",
	"org.chromium.Chromium",
	"company.thebrowser.Browser",
	"ai.perplexity.comet"
];
var QUIT_TIMEOUT_MS = 1e4;
var START_TIMEOUT_MS = 5e3;
function run$1(file, args, timeout = 1e4) {
	return new Promise((resolve) => {
		(0, child_process.execFile)(file, args, { timeout }, (err, stdout) => resolve({
			ok: !err,
			stdout: String(stdout)
		}));
	});
}
/** ACC_EXTRA_BROWSERS (comma-separated bundle ids) adds test stand-ins. */
function browserIds() {
	const extra = (process.env.ACC_EXTRA_BROWSERS ?? "").split(",").map((s) => s.trim());
	return [...KNOWN_BROWSERS, ...extra.filter((id) => /^[A-Za-z0-9.-]+$/.test(id))];
}
async function runningPid(bundleId) {
	const r = await run$1("/usr/bin/lsappinfo", [
		"info",
		"-only",
		"pid",
		bundleId
	], 5e3);
	const m = /"pid"\s*=\s*(\d+)/.exec(r.stdout);
	return m ? Number(m[1]) : null;
}
async function bundleName(bundleId) {
	const r = await run$1("/usr/bin/lsappinfo", [
		"info",
		"-only",
		"bundlepath",
		bundleId
	], 5e3);
	const path$10 = /"LSBundlePath"="([^"]+)"/.exec(r.stdout)?.[1];
	return path$10 ? (0, path.basename)(path$10, ".app") : bundleId;
}
/** Full argument line and start time of a pid, read together. */
async function procInfo(pid) {
	const args = await run$1("/bin/ps", [
		"-ww",
		"-o",
		"args=",
		"-p",
		String(pid)
	], 5e3);
	const start = await run$1("/bin/ps", [
		"-o",
		"lstart=",
		"-p",
		String(pid)
	], 5e3);
	const a = args.stdout.trim();
	const s = start.stdout.trim().replace(/\s+/g, " ");
	return a && s ? {
		args: a,
		startedAt: s
	} : null;
}
var hasFlag = (args, flag) => new RegExp(`(^|\\s)${flag}(=|\\s|$)`).test(args);
var isUnthrottled = (args) => UNTHROTTLE_FLAGS.every((f) => hasFlag(args, f));
/** `--user-data-dir=` / `--profile-directory=` so the same profile reopens. */
function preservedArgs(args) {
	return args.match(/--(?:user-data-dir|profile-directory)=\S+/g) ?? [];
}
/** Running Chromium browsers missing either unthrottling flag. */
async function scanThrottledBrowsers() {
	const out = [];
	for (const bundleId of browserIds()) {
		const pid = await runningPid(bundleId);
		if (pid === null) continue;
		const info = await procInfo(pid);
		if (info && !isUnthrottled(info.args)) out.push({
			bundleId,
			name: await bundleName(bundleId)
		});
	}
	return out;
}
/** Quit a throttled browser and reopen it with the unthrottling flags.
*  Returns null on success or a sentence saying why nothing (more) happened. */
async function relaunchUnthrottled(bundleId) {
	if (!browserIds().includes(bundleId)) return "That app is not a supported browser.";
	const name = await bundleName(bundleId);
	const pid = await runningPid(bundleId);
	if (pid === null) return `${name} is not running, so nothing was relaunched.`;
	const before = await procInfo(pid);
	if (!before) return `${name}'s launch arguments couldn't be read, so it was left running.`;
	const again = await procInfo(pid);
	if (!again || again.startedAt !== before.startedAt) return `${name} changed while its arguments were read, so it was left running.`;
	const extra = preservedArgs(before.args);
	await run$1("/usr/bin/osascript", ["-e", `tell application id "${bundleId}" to quit`], QUIT_TIMEOUT_MS);
	const deadline = Date.now() + QUIT_TIMEOUT_MS;
	while (await runningPid(bundleId) !== null) {
		if (Date.now() > deadline) return `${name} hadn't quit after 10 s, so nothing was launched. It will need reopening by hand once it closes.`;
		await new Promise((r) => setTimeout(r, 300));
	}
	if (!(await run$1("/usr/bin/open", [
		"-b",
		bundleId,
		"--args",
		...UNTHROTTLE_FLAGS,
		...extra
	], 15e3)).ok) return `${name} quit but couldn't be reopened — open it by hand.`;
	const startBy = Date.now() + START_TIMEOUT_MS;
	while (await runningPid(bundleId) === null) {
		if (Date.now() > startBy) return `${name} was asked to reopen but isn't running after 5 s.`;
		await new Promise((r) => setTimeout(r, 300));
	}
	return null;
}
//#endregion
//#region src/main/awake.ts
/**
* Awake sessions: keep the Mac awake — lid closed included — until a
* user-chosen end time, then put everything back.
*
* Sleep is held by `pmset -a disablesleep 1`, run through a passwordless
* sudoers rule limited to four exact pmset commands (the same four Insomnia
* uses, so either app's rule works for both). Without the rule a power
* assertion still keeps the Mac awake while the lid is open.
*
* Every change is written to a journal *before* it is made, so a crash never
* leaves something changed that nothing remembers. On launch the journal is
* reconciled, and a launchd backstop undoes an expired session's changes if
* the app is gone when it should have ended.
*/
var PMSET = "/usr/bin/pmset";
var SUDO = "/usr/bin/sudo";
var SUDOERS_FILE = "/etc/sudoers.d/agentic-command-center";
var BACKSTOP_BASE_LABEL = "com.jashan.agenticcommandcenter.awake-backstop";
/** The launchd label for this profile's backstop. The default profile keeps
*  the plain label (so upgrades find the job they armed); any other profile
*  (ACC_USER_DATA) gets a suffix from its journal path, so a second copy of
*  the app — a dev build, a test profile — can never boot out another copy's
*  crash protection when its own session ends. Set in initAwake(). */
var backstopLabel = BACKSTOP_BASE_LABEL;
var MAX_SESSION_S = 2592e3;
var MIN_SESSION_S = 60;
/** Agent-aware extension: step size and the most it may add in total. */
var AGENT_STEP_S = 900;
var AGENT_CAP_S = 43200;
/** Length of a session the agent watcher starts (then agent-extended). */
var AUTO_START_S = 1800;
/** How often the agent watcher looks for working Claude sessions. */
var AUTO_WATCH_MS = 6e4;
/** An outage at least this long earns marked tmux panes a `continue`. */
var NUDGE_AFTER_MS = 9e4;
/** Apps the freeze list may never stop: system processes, agent hosts and
*  terminals (the work the session exists for), and this app. */
var FREEZE_DENYLIST = /* @__PURE__ */ new Set([
	"com.jashan.agenticcommandcenter",
	"com.github.Electron",
	"com.anthropic.claudefordesktop",
	"com.openai.codex",
	"com.googlecode.iterm2",
	"com.mitchellh.ghostty",
	"dev.warp.Warp-Stable",
	"com.microsoft.VSCode",
	"com.todesktop.230313mzl4w4u92",
	"dev.zed.Zed",
	"com.docker.docker",
	"io.tailscale.ipn.macsys"
]);
var cleanRuntime = () => ({
	sleepDisabledByUs: false,
	lowPowerByUs: false,
	mutedByUs: false,
	frozen: [],
	appNap: []
});
var runtimeDirty = (r) => r.sleepDisabledByUs || r.lowPowerByUs || r.mutedByUs || r.frozen.length > 0 || r.appNap.length > 0;
function run(file, args, timeout = 2e4) {
	return new Promise((resolve) => {
		(0, child_process.execFile)(file, args, {
			timeout,
			maxBuffer: 8388608
		}, (err, stdout, stderr) => {
			const timedOut = !!err && err.killed === true;
			resolve({
				ok: !err,
				stdout: String(stdout),
				stderr: String(stderr),
				timedOut
			});
		});
	});
}
/** `sudo -n pmset …` — never prompts; fails fast if the sudoers rule is missing. */
async function sudoPmset(args) {
	return run(SUDO, [
		"-n",
		PMSET,
		...args
	]);
}
/** `ps` start time, whitespace-collapsed so the shell backstop compares equal. */
async function processStart(pid) {
	const r = await run("/bin/ps", [
		"-o",
		"lstart=",
		"-p",
		String(pid)
	], 5e3);
	const s = r.stdout.trim().replace(/\s+/g, " ");
	return r.ok && s ? s : null;
}
async function isSleepDisabled() {
	const r = await run(PMSET, ["-g"], 1e4);
	return /SleepDisabled\s+1/.test(r.stdout);
}
/** Battery-profile Low Power Mode (what `pmset -b lowpowermode` sets). */
async function isLowPowerOn() {
	const r = await run(PMSET, ["-g", "custom"], 1e4);
	if (!r.ok) return null;
	const battery = r.stdout.split(/^AC Power:/m)[0].split(/^Battery Power:/m)[1] ?? r.stdout;
	const m = /lowpowermode\s+(\d)/.exec(battery);
	return m ? m[1] === "1" : null;
}
async function readBattery() {
	const simulated = process.env.ACC_SIMULATE_BATTERY;
	if (simulated) try {
		const [pct, source] = (await (0, fs_promises.readFile)(simulated, "utf8")).trim().split(/\s+/);
		return {
			onBattery: source === "battery",
			percent: Number.isFinite(Number(pct)) ? Number(pct) : null
		};
	} catch {
		return {
			onBattery: false,
			percent: null
		};
	}
	const r = await run(PMSET, ["-g", "batt"], 1e4);
	const pct = /(\d+)%/.exec(r.stdout);
	return {
		onBattery: /'Battery Power'/.test(r.stdout),
		percent: pct ? Number(pct[1]) : null
	};
}
async function readLidClosed() {
	const simulated = process.env.ACC_SIMULATE_LID;
	if (simulated) try {
		return (await (0, fs_promises.readFile)(simulated, "utf8")).trim() === "closed";
	} catch {
		return false;
	}
	const r = await run("/usr/sbin/ioreg", [
		"-r",
		"-k",
		"AppleClamshellState",
		"-d",
		"1"
	], 5e3);
	return /"AppleClamshellState"\s*=\s*Yes/.test(r.stdout);
}
/** An external display is attached. Test hook: ACC_SIMULATE_DISPLAY=<file>
*  reads `external` / `internal` from the file instead. */
async function hasExternalDisplay() {
	const simulated = process.env.ACC_SIMULATE_DISPLAY;
	if (simulated) try {
		return (await (0, fs_promises.readFile)(simulated, "utf8")).trim() === "external";
	} catch {
		return false;
	}
	try {
		return electron.screen.getAllDisplays().some((d) => !d.internal);
	} catch {
		return false;
	}
}
/** Lid state plus whether nobody is at the Mac: a closed lid with an external
*  display attached is clamshell use, not "walked away". */
async function readLid() {
	const closed = await readLidClosed();
	const clamshell = closed && await hasExternalDisplay();
	return {
		closed,
		clamshell,
		away: closed && !clamshell
	};
}
async function isMuted() {
	const r = await run("/usr/bin/osascript", ["-e", "output muted of (get volume settings)"], 5e3);
	if (!r.ok) return null;
	return r.stdout.trim() === "true";
}
async function setMuted(muted) {
	return (await run("/usr/bin/osascript", ["-e", muted ? "set volume with output muted" : "set volume without output muted"], 5e3)).ok;
}
var bundlePathCache = /* @__PURE__ */ new Map();
/** Where an app bundle lives. A running app is asked of LaunchServices first —
*  it knows bundles Spotlight never indexed (hidden folders, external disks,
*  Spotlight off), and only running apps can be frozen anyway. Spotlight is
*  the fallback for display names. Only hits are cached, so an app installed
*  after launch is still found. */
async function bundlePath(bundleId) {
	if (!/^[A-Za-z0-9.-]+$/.test(bundleId)) return null;
	const running = await run("/usr/bin/lsappinfo", [
		"info",
		"-only",
		"bundlepath",
		bundleId
	], 5e3);
	const live = /"LSBundlePath"="([^"]+)"/.exec(running.stdout)?.[1];
	if (live) {
		bundlePathCache.set(bundleId, live);
		return live;
	}
	const cached = bundlePathCache.get(bundleId);
	if (cached) return cached;
	const path = (await run("/usr/bin/mdfind", [`kMDItemCFBundleIdentifier == '${bundleId}'`], 1e4)).stdout.split("\n").find((p) => p.endsWith(".app")) ?? null;
	if (path) bundlePathCache.set(bundleId, path);
	return path;
}
/** Accept a bundle id or an app name ("Slack") and resolve it to both. */
async function resolveApp(input) {
	const q = input.trim();
	if (!q) return { error: "Enter an app name or bundle id." };
	let bundleId = q;
	if (!/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(q)) {
		const r = await run("/usr/bin/osascript", ["-e", `id of application "${q.replace(/["\\]/g, "")}"`], 1e4);
		if (!r.ok || !r.stdout.trim()) return { error: `No app named "${q}" was found.` };
		bundleId = r.stdout.trim();
	}
	if (bundleId.startsWith("com.apple.") || FREEZE_DENYLIST.has(bundleId)) return { error: "That app keeps your agents or macOS running, so it is never frozen." };
	const path$6 = await bundlePath(bundleId);
	return {
		bundleId,
		name: path$6 ? (0, path.basename)(path$6, ".app") : bundleId
	};
}
async function listProcesses() {
	const r = await run("/bin/ps", [
		"-axww",
		"-o",
		"pid=,stat=,lstart=,comm="
	], 1e4);
	const rows = [];
	for (const line of r.stdout.split("\n")) {
		const m = /^\s*(\d+)\s+(\S+)\s+(\S+\s+\S+\s+\d+\s+[\d:]+\s+\d+)\s+(.+)$/.exec(line);
		if (m) rows.push({
			pid: Number(m[1]),
			stat: m[2],
			startedAt: m[3].replace(/\s+/g, " "),
			command: m[4]
		});
	}
	return rows;
}
var dir = "";
var journalPath = "";
var journal = null;
var blockerId = null;
var endTimer = null;
var tickTimer = null;
var lidTimer = null;
var batteryTimer = null;
var netTimer = null;
var appStartedAt = "";
var quitting = false;
/** Pid of another running copy that owns this profile's journal. While set,
*  this copy is passive: it never writes the journal, never touches the
*  backstop, and keeps an empty journal in memory so no handler acts on the
*  other copy's session. */
var passiveOwner = null;
/** The owner's `ps` start time, so a reused pid is never mistaken for it. */
var passiveOwnerStart = "";
var passiveMessage = (pid) => `Another copy of the command center (pid ${pid}) is running awake sessions for this profile, so this copy won't change anything. Use that one, or quit it and relaunch this one.`;
/** Serializes start / extend / end / lid / floor work so they never interleave. */
var chain = Promise.resolve();
var live = {
	lidReady: false,
	lidClosed: false,
	onBattery: false,
	batteryPercent: null,
	thermal: "unknown",
	foreignSleepHold: false,
	warnings: [],
	lastEnd: null,
	agentsWorking: 0,
	/** Lid closed with an external display: in use, so lid actions are skipped. */
	clamshell: false,
	offlineSince: null,
	throttledBrowsers: []
};
function exclusive(fn) {
	const next = chain.then(fn, fn);
	chain = next.catch(() => void 0);
	return next;
}
function warn(msg) {
	if (!live.warnings.includes(msg)) live.warnings.push(msg);
}
function clearWarnings() {
	live.warnings = [];
}
function emptyJournal() {
	return {
		version: 1,
		session: null,
		mode: null,
		endsAtEpoch: 0,
		appPid: process.pid,
		appStartedAt,
		runtime: cleanRuntime()
	};
}
/** Atomic, owner-only journal write. Throws so callers never change what
*  they could not record. */
async function writeJournal(j) {
	if (passiveOwner !== null) throw new Error("awake journal is owned by another running copy");
	j.appPid = process.pid;
	j.appStartedAt = appStartedAt;
	const tmp = `${journalPath}.${process.pid}.tmp`;
	await (0, fs_promises.writeFile)(tmp, JSON.stringify(j, null, 2), { mode: 384 });
	await (0, fs_promises.rename)(tmp, journalPath);
	journal = j;
}
async function readJournal() {
	try {
		const j = JSON.parse(await (0, fs_promises.readFile)(journalPath, "utf8"));
		if (!j || typeof j !== "object" || !j.runtime) return null;
		j.runtime = {
			...cleanRuntime(),
			...j.runtime,
			frozen: j.runtime.frozen ?? [],
			appNap: j.runtime.appNap ?? []
		};
		return j;
	} catch {
		return null;
	}
}
function J() {
	if (!journal) journal = emptyJournal();
	return journal;
}
var freezeNames = {};
var appNapNames = {};
async function refreshFreezeNames(config) {
	const out = {};
	for (const id of config.freezeList) {
		const path$7 = await bundlePath(id);
		out[id] = path$7 ? (0, path.basename)(path$7, ".app") : id;
	}
	freezeNames = out;
}
function getAwakeState() {
	const j = J();
	const config = getAwakeConfig();
	return {
		session: j.session,
		mode: j.session ? j.mode : null,
		lidReady: live.lidReady,
		ruleOwned: (0, fs.existsSync)(SUDOERS_FILE),
		lidClosed: live.lidClosed,
		clamshell: live.clamshell,
		onBattery: live.onBattery,
		batteryPercent: live.batteryPercent,
		thermal: live.thermal,
		lowPowerByUs: j.runtime.lowPowerByUs,
		mutedByUs: j.runtime.mutedByUs,
		frozen: j.runtime.frozen,
		foreignSleepHold: live.foreignSleepHold,
		warnings: [...live.warnings],
		config,
		freezeApps: config.freezeList.map((id) => ({
			bundleId: id,
			name: freezeNames[id] ?? id
		})),
		lastEnd: live.lastEnd,
		restorePending: !j.session && runtimeDirty(j.runtime),
		agentsWorking: live.agentsWorking,
		offlineSince: live.offlineSince ? new Date(live.offlineSince).toISOString() : null,
		throttledBrowsers: live.throttledBrowsers,
		appNapApps: j.runtime.appNap.map((o) => appNapNames[o.bundleId] ?? o.bundleId),
		managedElsewhere: passiveOwner
	};
}
function push() {
	const state = getAwakeState();
	for (const w of electron.BrowserWindow.getAllWindows()) safeSend(w, "awake:update", state);
}
/** Bring the main window forward with the awake popover open — every awake
*  notification is about the session, so that's where a click should land. */
function revealAwake() {
	const main = electron.BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && !/#(feed|terminals)$/.test(w.webContents.getURL()));
	if (!main) return;
	if (main.isMinimized()) main.restore();
	main.show();
	main.focus();
	safeSend(main, "awake:open");
}
function notify(title, body) {
	if (!electron.Notification.isSupported()) return;
	const n = new electron.Notification({
		title,
		body,
		silent: false
	});
	n.on("click", revealAwake);
	n.show();
}
async function checkLidReady() {
	const r = await run(SUDO, [
		"-n",
		"-l",
		PMSET,
		"-a",
		"disablesleep",
		"1"
	], 1e4);
	live.lidReady = r.ok;
	return r.ok;
}
/** AppleScript string literal for a shell command. */
var asString = (s) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"`;
async function withAdmin(shell) {
	return run("/usr/bin/osascript", ["-e", `do shell script ${asString(shell)} with prompt ${asString("Agentic Command Center wants to let your account run four pmset commands without a password, so awake sessions can keep the Mac awake with the lid closed.")} with administrator privileges`], 12e4);
}
/** Install the four-command sudoers rule (validated with visudo first). */
async function installLidSetup() {
	const user = (0, os.userInfo)().username;
	if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(user)) {
		warn(`Can't write a sudoers rule for the account name "${user}".`);
		push();
		return getAwakeState();
	}
	const r = await withAdmin([
		"tmp=$(/usr/bin/mktemp /tmp/acc-sudoers.XXXXXX) || exit 1",
		`printf '%s\\n' '${`${user} ALL=(root) NOPASSWD: ${PMSET} -a disablesleep 1, ${PMSET} -a disablesleep 0, ${PMSET} -b lowpowermode 1, ${PMSET} -b lowpowermode 0`}' > "$tmp"`,
		"/usr/sbin/visudo -cf \"$tmp\" >/dev/null",
		"rc=$?",
		`[ $rc -eq 0 ] && /usr/bin/install -m 0440 -o root -g wheel "$tmp" ${SUDOERS_FILE}`,
		"rc2=$?",
		"/bin/rm -f \"$tmp\"",
		"[ $rc -eq 0 ] && exit $rc2",
		"exit $rc"
	].join("; "));
	if (r.timedOut) warn("The administrator prompt went unanswered for 2 minutes, so nothing was installed. Click Set up… to try again.");
	else if (!r.ok && !/User canceled|-128/.test(r.stderr)) warn(`Lid-close setup failed: ${r.stderr.trim() || "unknown error"}`);
	await checkLidReady();
	push();
	return getAwakeState();
}
/** Remove the rule this app installed. Refused while it is in use. */
async function removeLidSetup() {
	const j = J();
	if (j.session || runtimeDirty(j.runtime)) warn("End the awake session before removing lid-close setup.");
	else if ((0, fs.existsSync)(SUDOERS_FILE)) {
		await withAdmin(`/bin/rm -f ${SUDOERS_FILE}`);
		await checkLidReady();
	}
	push();
	return getAwakeState();
}
var BACKSTOP_SH = `#!/bin/sh
# Awake-session recovery backstop, run by launchd every minute while a
# session (or an unfinished restore) exists. If the app is gone once the
# session should have ended, undo what the journal says the app changed.
J="$1"
LABEL="$2"
PLIST="$3"
get() { /usr/bin/plutil -extract "$1" raw "$J" 2>/dev/null; }
retire() {
  /bin/rm -f "$PLIST"
  /bin/launchctl bootout "gui/$(/usr/bin/id -u)/$LABEL" >/dev/null 2>&1
  exit 0
}
[ -f "$J" ] || retire

PID=$(get appPid)
if [ -n "$PID" ] && [ "$(echo $(/bin/ps -o lstart= -p "$PID" 2>/dev/null))" = "$(get appStartedAt)" ]; then
  exit 0  # the app is running and owns the session
fi
SID=$(get session.id)
if [ -n "$SID" ]; then
  END=$(get endsAtEpoch)
  [ "$(/bin/date +%s)" -ge "\${END:-0}" ] || exit 0  # a valid session: leave it alone
fi

ok=1
if [ "$(get runtime.sleepDisabledByUs)" = "true" ]; then
  /usr/bin/sudo -n /usr/bin/pmset -a disablesleep 0 >/dev/null 2>&1 || ok=0
fi
if [ "$(get runtime.lowPowerByUs)" = "true" ]; then
  /usr/bin/sudo -n /usr/bin/pmset -b lowpowermode 0 >/dev/null 2>&1
fi
if [ "$(get runtime.mutedByUs)" = "true" ]; then
  /usr/bin/osascript -e 'set volume without output muted' >/dev/null 2>&1
fi
N=$(get runtime.frozen)
i=0
while [ "$i" -lt "\${N:-0}" ]; do
  P=$(get "runtime.frozen.$i.pid")
  S=$(get "runtime.frozen.$i.startedAt")
  if [ -n "$P" ] && [ "$(echo $(/bin/ps -o lstart= -p "$P" 2>/dev/null))" = "$S" ]; then
    /bin/kill -CONT "$P" 2>/dev/null
  fi
  i=$((i + 1))
done

N=$(get runtime.appNap)
i=0
while [ "$i" -lt "\${N:-0}" ]; do
  ID=$(get "runtime.appNap.$i.bundleId")
  PREV=$(get "runtime.appNap.$i.previous")
  case "$ID" in
    ''|-*|*/*|NSGlobalDomain) ;;
    *)
      if [ "$PREV" = "true" ]; then /usr/bin/defaults write "$ID" NSAppSleepDisabled -bool YES || ok=0
      elif [ "$PREV" = "false" ]; then /usr/bin/defaults write "$ID" NSAppSleepDisabled -bool NO || ok=0
      else /usr/bin/defaults delete "$ID" NSAppSleepDisabled >/dev/null 2>&1
      fi ;;
  esac
  i=$((i + 1))
done

[ "$ok" = 1 ] || exit 1
printf '%s\\n' '{"version":1,"session":null,"mode":null,"endsAtEpoch":0,"appPid":0,"appStartedAt":"","runtime":{"sleepDisabledByUs":false,"lowPowerByUs":false,"mutedByUs":false,"frozen":[],"appNap":[]}}' > "$J.tmp" && /bin/mv "$J.tmp" "$J"
retire
`;
var plistPath = () => (0, path.join)((0, os.homedir)(), "Library", "LaunchAgents", `${backstopLabel}.plist`);
var xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
async function armBackstop() {
	if (passiveOwner !== null) return;
	const script = (0, path.join)(dir, "backstop.sh");
	await (0, fs_promises.writeFile)(script, BACKSTOP_SH, { mode: 448 });
	await (0, fs_promises.chmod)(script, 448);
	const args = [
		"/bin/sh",
		script,
		journalPath,
		backstopLabel,
		plistPath()
	];
	const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${backstopLabel}</string>
  <key>ProgramArguments</key>
  <array>${args.map((a) => `<string>${xml(a)}</string>`).join("")}</array>
  <key>StartInterval</key><integer>60</integer>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
`;
	await (0, fs_promises.mkdir)((0, path.join)((0, os.homedir)(), "Library", "LaunchAgents"), { recursive: true });
	await (0, fs_promises.writeFile)(plistPath(), plist, { mode: 420 });
	const uid = String(process.getuid?.() ?? (0, os.userInfo)().uid);
	if (!(await run("/bin/launchctl", ["print", `gui/${uid}/${backstopLabel}`], 5e3)).ok) {
		if (!(await run("/bin/launchctl", [
			"bootstrap",
			`gui/${uid}`,
			plistPath()
		], 1e4)).ok) warn("The crash-recovery backstop could not be armed; keep the app open until the session ends.");
	}
}
async function disarmBackstop() {
	if (passiveOwner !== null) return;
	await run("/bin/launchctl", ["bootout", `gui/${String(process.getuid?.() ?? (0, os.userInfo)().uid)}/${backstopLabel}`], 1e4);
	await (0, fs_promises.rm)(plistPath(), { force: true });
}
async function freezeApps(config) {
	if (config.freezeList.length === 0) return;
	const procs = await listProcesses();
	for (const bundleId of config.freezeList) {
		if (bundleId.startsWith("com.apple.") || FREEZE_DENYLIST.has(bundleId)) continue;
		const path$8 = await bundlePath(bundleId);
		if (!path$8) continue;
		const targets = procs.filter((p) => p.command.startsWith(path$8 + "/") && p.pid !== process.pid && !p.stat.startsWith("T") && !J().runtime.frozen.some((f) => f.pid === p.pid));
		if (targets.length === 0) continue;
		const entries = targets.map((p) => ({
			pid: p.pid,
			startedAt: p.startedAt,
			bundleId
		}));
		const j = J();
		try {
			await writeJournal({
				...j,
				runtime: {
					...j.runtime,
					frozen: [...j.runtime.frozen, ...entries]
				}
			});
		} catch {
			warn(`Couldn't record the freeze for ${(0, path.basename)(path$8, ".app")}, so it was left running.`);
			continue;
		}
		const stopped = [];
		for (const e of entries) try {
			process.kill(e.pid, "SIGSTOP");
			stopped.push(e);
		} catch {}
		const missed = new Set(entries.filter((e) => !stopped.includes(e)).map((e) => e.pid));
		const k = J();
		await writeJournal({
			...k,
			runtime: {
				...k.runtime,
				frozen: k.runtime.frozen.filter((f) => !missed.has(f.pid))
			}
		}).catch(() => void 0);
	}
}
/** Resume only processes whose start time still matches what was frozen. */
async function resumeFrozen(keep = () => false) {
	const toResume = J().runtime.frozen.filter((f) => !keep(f));
	if (toResume.length === 0) return;
	for (const f of toResume) if (await processStart(f.pid) === f.startedAt) try {
		process.kill(f.pid, "SIGCONT");
	} catch {}
	const k = J();
	await writeJournal({
		...k,
		runtime: {
			...k.runtime,
			frozen: k.runtime.frozen.filter(keep)
		}
	});
}
async function muteForLid() {
	if (J().runtime.mutedByUs) return;
	if (await isMuted() !== false) return;
	const j = J();
	await writeJournal({
		...j,
		runtime: {
			...j.runtime,
			mutedByUs: true
		}
	});
	if (!await setMuted(true)) {
		const k = J();
		await writeJournal({
			...k,
			runtime: {
				...k.runtime,
				mutedByUs: false
			}
		});
	}
}
async function unmute() {
	if (!J().runtime.mutedByUs) return;
	if (await isMuted() === true && !await setMuted(false)) {
		warn("Audio was muted on lid close and could not be unmuted.");
		return;
	}
	const j = J();
	await writeJournal({
		...j,
		runtime: {
			...j.runtime,
			mutedByUs: false
		}
	});
}
async function onLidClosed() {
	if (J().mode !== "lid" && !process.env.ACC_SIMULATE_LID) return;
	const config = getAwakeConfig();
	if (config.muteOnLidClose) await muteForLid().catch(() => void 0);
	await freezeApps(config).catch(() => void 0);
	await evaluateFloors();
	if (config.darkenDisplayOnLidClose) await run(PMSET, ["displaysleepnow"], 5e3);
}
async function onLidOpened() {
	await resumeFrozen().catch(() => warn("Some frozen apps could not be resumed."));
	await unmute().catch(() => void 0);
	await evaluateFloors();
}
async function setLowPower(on) {
	const j = J();
	if (on) {
		if (j.runtime.lowPowerByUs || !live.lidReady) return;
		if (await isLowPowerOn() !== false) return;
		await writeJournal({
			...j,
			runtime: {
				...j.runtime,
				lowPowerByUs: true
			}
		});
		if (!(await sudoPmset([
			"-b",
			"lowpowermode",
			"1"
		])).ok) {
			const k = J();
			await writeJournal({
				...k,
				runtime: {
					...k.runtime,
					lowPowerByUs: false
				}
			});
		}
	} else if (j.runtime.lowPowerByUs) {
		if (!(await sudoPmset([
			"-b",
			"lowpowermode",
			"0"
		])).ok) {
			warn("Low Power Mode could not be switched back off.");
			return;
		}
		const k = J();
		await writeJournal({
			...k,
			runtime: {
				...k.runtime,
				lowPowerByUs: false
			}
		});
	}
}
/** Battery / thermal / lid rules. Ends the session or toggles Low Power Mode. */
async function evaluateFloors() {
	if (!J().session) return;
	const c = getAwakeConfig();
	const pct = live.batteryPercent;
	if (c.thermalRules && live.thermal === "critical") {
		await endNow("thermal");
		return;
	}
	if (live.onBattery && c.endFloor > 0 && pct !== null && pct < c.endFloor) {
		await endNow("battery");
		return;
	}
	await setLowPower(live.lidClosed && !live.clamshell && c.lowPowerOnLidClose || live.onBattery && pct !== null && pct < c.lowPowerFloor || c.thermalRules && live.thermal === "serious").catch(() => void 0);
}
/** Agent apps App Nap must not throttle mid-session (Insomnia's list). */
var AGENT_APPS = [
	"com.apple.Terminal",
	"com.googlecode.iterm2",
	"com.mitchellh.ghostty",
	"dev.warp.Warp-Stable",
	"com.microsoft.VSCode",
	"com.todesktop.230313mzl4w4u92",
	"dev.zed.Zed",
	"com.google.antigravity",
	"com.anthropic.claudefordesktop",
	"com.openai.codex",
	"com.t3tools.t3code",
	"com.conductor.app",
	"com.google.Chrome",
	"org.chromium.Chromium",
	"company.thebrowser.Browser",
	"com.docker.docker",
	"io.tailscale.ipn.macsys",
	"ai.elementlabs.lmstudio",
	"com.electron.ollama"
];
/** Only plain bundle ids — never NSGlobalDomain, a path, or a flag. */
var safeDomain = (id) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) && id !== "NSGlobalDomain";
function agentApps() {
	const override = process.env.ACC_APPNAP_APPS;
	return override ? override.split(",").map((s) => s.trim()).filter(Boolean) : AGENT_APPS;
}
async function readSleepDisabled(id) {
	const r = await run("/usr/bin/defaults", [
		"read",
		id,
		"NSAppSleepDisabled"
	], 5e3);
	if (r.ok) return r.stdout.trim() === "1";
	return /does not exist/.test(r.stderr) ? null : "error";
}
async function writeSleepDisabled(id, value) {
	return (await run("/usr/bin/defaults", value === null ? [
		"delete",
		id,
		"NSAppSleepDisabled"
	] : [
		"write",
		id,
		"NSAppSleepDisabled",
		"-bool",
		value ? "YES" : "NO"
	], 5e3)).ok;
}
/** Turn App Nap off for each installed agent app, journaling the previous
*  value first. Apps already set to YES are skipped — nothing to put back. */
async function holdAppNap() {
	for (const id of agentApps()) {
		if (!safeDomain(id) || J().runtime.appNap.some((o) => o.bundleId === id)) continue;
		const path$9 = await bundlePath(id);
		if (!path$9) continue;
		appNapNames[id] = (0, path.basename)(path$9, ".app");
		const previous = await readSleepDisabled(id);
		if (previous === "error" || previous === true) continue;
		try {
			await writeJournal({
				...J(),
				runtime: {
					...J().runtime,
					appNap: [...J().runtime.appNap, {
						bundleId: id,
						previous
					}]
				}
			});
		} catch {
			continue;
		}
		if (!await writeSleepDisabled(id, true)) await writeJournal({
			...J(),
			runtime: {
				...J().runtime,
				appNap: J().runtime.appNap.filter((o) => o.bundleId !== id)
			}
		}).catch(() => void 0);
	}
}
/** Put each recorded value back; an entry is cleared only once that worked. */
async function releaseAppNap() {
	let ok = true;
	for (const o of [...J().runtime.appNap]) if (await writeSleepDisabled(o.bundleId, o.previous)) await writeJournal({
		...J(),
		runtime: {
			...J().runtime,
			appNap: J().runtime.appNap.filter((x) => x.bundleId !== o.bundleId)
		}
	});
	else ok = false;
	if (!ok) warn("Some apps' App Nap settings couldn't be put back; the next session end or launch retries.");
	return ok;
}
async function rescanBrowsers() {
	const found = await scanThrottledBrowsers().catch(() => live.throttledBrowsers);
	const changed = JSON.stringify(found) !== JSON.stringify(live.throttledBrowsers);
	live.throttledBrowsers = found;
	if (changed) push();
}
/** Quit and reopen a browser with the unthrottling flags (the popover has
*  already asked). Anything that stopped it shows as a warning. */
async function relaunchBrowser(bundleId) {
	const problem = await relaunchUnthrottled(bundleId);
	if (problem) warn(problem);
	await rescanBrowsers();
	push();
	return getAwakeState();
}
async function isOnline() {
	const simulated = process.env.ACC_SIMULATE_OFFLINE;
	if (simulated) try {
		return (await (0, fs_promises.readFile)(simulated, "utf8")).trim() !== "offline";
	} catch {
		return true;
	}
	return electron.net.isOnline();
}
/** Track outages during a session; when the network returns after 90 s or
*  more, nudge marked tmux panes (if enabled) so stalled agents retry. */
async function pollNetwork() {
	const s = J().session;
	if (!s) return;
	if (!await isOnline()) {
		if (live.offlineSince === null) {
			live.offlineSince = Date.now();
			push();
		}
		return;
	}
	if (live.offlineSince === null) return;
	const gap = Date.now() - live.offlineSince;
	live.offlineSince = null;
	push();
	const c = getAwakeConfig();
	if (gap < NUDGE_AFTER_MS || !c.tmuxNudge) return;
	const sid = s.id;
	const n = await nudgeMarkedPanes(c.tmuxNudgePressesEnter, () => J().session?.id === sid);
	if (n > 0) notify("Network back — agents nudged", `Typed "continue" into ${n} tmux pane${n === 1 ? "" : "s"} after ${Math.round(gap / 6e4)} min offline.`);
}
function startMonitors() {
	stopMonitors();
	lidTimer = setInterval(() => {
		readLid().then(({ closed, clamshell, away }) => {
			const wasAway = live.lidClosed && !live.clamshell;
			if (closed === live.lidClosed && clamshell === live.clamshell) return;
			live.lidClosed = closed;
			live.clamshell = clamshell;
			exclusive(async () => {
				if (!J().session) return;
				if (away && !wasAway) await onLidClosed();
				else if (!away && wasAway) await onLidOpened();
				push();
			});
		});
	}, 2e3);
	netTimer = setInterval(() => void pollNetwork(), 5e3);
	const floorPollMs = Number(process.env.ACC_FLOOR_POLL_MS) || 6e4;
	batteryTimer = setInterval(() => {
		pollBattery();
		rescanBrowsers();
		if (getAwakeConfig().extendWhileAgentsWork) countWorkingAgents().then((n) => {
			if (n !== live.agentsWorking) {
				live.agentsWorking = n;
				push();
			}
		});
	}, floorPollMs);
	tickTimer = setInterval(() => {
		const s = J().session;
		if (s && Date.now() >= new Date(s.endsAt).getTime()) expire();
	}, 15e3);
	armEndTimer();
}
function stopMonitors() {
	for (const t of [
		lidTimer,
		batteryTimer,
		tickTimer,
		netTimer
	]) if (t) clearInterval(t);
	if (endTimer) clearTimeout(endTimer);
	lidTimer = batteryTimer = tickTimer = endTimer = netTimer = null;
	live.offlineSince = null;
}
function armEndTimer() {
	if (endTimer) clearTimeout(endTimer);
	const s = J().session;
	if (!s) return;
	const ms = Math.max(0, new Date(s.endsAt).getTime() - Date.now());
	endTimer = setTimeout(() => void expire(), Math.min(ms, 2e9));
}
/** Test hook: ACC_SIMULATE_THERMAL=<file> holding nominal / fair / serious / critical. */
async function readSimulatedThermal() {
	const simulated = process.env.ACC_SIMULATE_THERMAL;
	if (!simulated) return null;
	try {
		const s = (await (0, fs_promises.readFile)(simulated, "utf8")).trim();
		return s === "nominal" || s === "fair" || s === "serious" || s === "critical" ? s : null;
	} catch {
		return null;
	}
}
async function pollBattery() {
	const b = await readBattery();
	const thermal = await readSimulatedThermal();
	const thermalChanged = thermal !== null && thermal !== live.thermal;
	if (thermal !== null) live.thermal = thermal;
	const changed = thermalChanged || b.onBattery !== live.onBattery || b.percent !== live.batteryPercent;
	live.onBattery = b.onBattery;
	live.batteryPercent = b.percent;
	if (changed && J().session) {
		await exclusive(evaluateFloors);
		push();
	}
}
function holdAssertion() {
	if (blockerId === null || !electron.powerSaveBlocker.isStarted(blockerId)) blockerId = electron.powerSaveBlocker.start("prevent-app-suspension");
}
function releaseAssertion() {
	if (blockerId !== null && electron.powerSaveBlocker.isStarted(blockerId)) electron.powerSaveBlocker.stop(blockerId);
	blockerId = null;
}
/** While passive, refuse an action with the explanation; true = refused. */
function refusePassive() {
	if (passiveOwner === null) return false;
	warn(passiveMessage(passiveOwner));
	push();
	return true;
}
function startSession(seconds, auto = false) {
	return exclusive(async () => {
		if (refusePassive()) return getAwakeState();
		if (J().session) return extendNow(seconds);
		if (runtimeDirty(J().runtime)) await restore();
		clearWarnings();
		const b0 = await readBattery();
		live.onBattery = b0.onBattery;
		live.batteryPercent = b0.percent;
		const t0 = await readSimulatedThermal();
		if (t0) live.thermal = t0;
		const floors = getAwakeConfig();
		if (floors.thermalRules && live.thermal === "critical") {
			warn("The Mac is at critical heat, so no session was started. Let it cool down first.");
			push();
			return getAwakeState();
		}
		if (b0.onBattery && floors.endFloor > 0 && b0.percent !== null && b0.percent < floors.endFloor) {
			warn(`Battery is at ${b0.percent}%, below the ${floors.endFloor}% end limit, so no session was started. Plug in, or lower the limit under ⚙.`);
			push();
			return getAwakeState();
		}
		const secs = Math.round(Math.min(MAX_SESSION_S, Math.max(MIN_SESSION_S, seconds)));
		const now = Date.now();
		const session = {
			id: (0, crypto.randomUUID)(),
			startedAt: new Date(now).toISOString(),
			endsAt: new Date(now + secs * 1e3).toISOString(),
			extendedBy: [],
			...auto ? { auto: true } : {}
		};
		await checkLidReady();
		let mode = live.lidReady ? "lid" : "assertion";
		try {
			await writeJournal({
				...emptyJournal(),
				session,
				mode,
				endsAtEpoch: Math.floor(new Date(session.endsAt).getTime() / 1e3)
			});
		} catch (err) {
			warn(`Couldn't write the session journal, so nothing was changed: ${String(err)}`);
			return getAwakeState();
		}
		holdAssertion();
		live.foreignSleepHold = false;
		if (mode === "lid") {
			if (await isSleepDisabled()) live.foreignSleepHold = true;
			else {
				await writeJournal({
					...J(),
					runtime: {
						...J().runtime,
						sleepDisabledByUs: true
					}
				});
				const r = await sudoPmset([
					"-a",
					"disablesleep",
					"1"
				]);
				let held = false;
				if (r.ok) {
					await new Promise((res) => setTimeout(res, 1200));
					held = await isSleepDisabled();
				}
				if (!held) {
					if (r.ok) await sudoPmset([
						"-a",
						"disablesleep",
						"0"
					]);
					await writeJournal({
						...J(),
						mode: "assertion",
						runtime: {
							...J().runtime,
							sleepDisabledByUs: false
						}
					});
					mode = "assertion";
					warn("Lid-close sleep couldn't be turned off, so this session only holds while the lid is open.");
				}
			}
		}
		await armBackstop().catch(() => warn("The crash-recovery backstop could not be armed; keep the app open until the session ends."));
		if (getAwakeConfig().disableAppNapForAgents) await holdAppNap().catch(() => void 0);
		const lid = await readLid();
		live.lidClosed = lid.closed;
		live.clamshell = lid.clamshell;
		const b = await readBattery();
		live.onBattery = b.onBattery;
		live.batteryPercent = b.percent;
		startMonitors();
		if (lid.away) await onLidClosed();
		else await evaluateFloors();
		push();
		return getAwakeState();
	});
}
async function extendNow(seconds) {
	const j = J();
	if (!j.session) return getAwakeState();
	const now = Date.now();
	const base = Math.max(now, new Date(j.session.endsAt).getTime());
	const endsAt = Math.min(base + Math.max(0, seconds) * 1e3, now + MAX_SESSION_S * 1e3);
	const added = Math.round((endsAt - new Date(j.session.endsAt).getTime()) / 1e3);
	if (added <= 0) return getAwakeState();
	const session = {
		...j.session,
		endsAt: new Date(endsAt).toISOString(),
		extendedBy: [...j.session.extendedBy, added]
	};
	await writeJournal({
		...j,
		session,
		endsAtEpoch: Math.floor(endsAt / 1e3)
	});
	armEndTimer();
	push();
	return getAwakeState();
}
/** Claude sessions currently mid-turn, from the terminals panel's snapshot. */
async function countWorkingAgents() {
	try {
		const snap = await getTerminals(listRepos());
		return snap.entries.filter((e) => e.agent?.state === "working").length + snap.unbound.filter((u) => u.state === "working").length;
	} catch {
		return 0;
	}
}
/** The timer ran out. With "stay awake while agents work" on and a Claude
*  session still mid-turn, add 15 minutes (bounded at 12 hours in total) —
*  otherwise end. Re-checks the deadline, since an extend may have landed. */
function expire() {
	return exclusive(async () => {
		const s = J().session;
		if (!s || Date.now() < new Date(s.endsAt).getTime()) return getAwakeState();
		const auto = (s.autoExtendedBy ?? []).reduce((a, b) => a + b, 0);
		if ((getAwakeConfig().extendWhileAgentsWork || s.auto) && auto < AGENT_CAP_S) {
			live.agentsWorking = await countWorkingAgents();
			if (live.agentsWorking > 0) {
				const step = Math.min(AGENT_STEP_S, AGENT_CAP_S - auto);
				const endsAt = Date.now() + step * 1e3;
				const session = {
					...s,
					endsAt: new Date(endsAt).toISOString(),
					autoExtendedBy: [...s.autoExtendedBy ?? [], step]
				};
				await writeJournal({
					...J(),
					session,
					endsAtEpoch: Math.floor(endsAt / 1e3)
				});
				armEndTimer();
				if (auto === 0) notify("Staying awake — agents still working", `${live.agentsWorking} Claude session${live.agentsWorking === 1 ? " is" : "s are"} mid-turn, so the session keeps going 15 minutes at a time.`);
				push();
				return getAwakeState();
			}
		}
		return endNow("expired");
	});
}
function extendSession(seconds) {
	return exclusive(async () => refusePassive() ? getAwakeState() : extendNow(seconds));
}
/** Undo everything the journal says this app changed. Leaves an entry in
*  place (and a warning up) for anything that could not be restored. */
async function restore() {
	let complete = true;
	await resumeFrozen().catch(() => {
		complete = false;
		warn("Some frozen apps could not be resumed.");
	});
	await unmute().catch(() => void 0);
	if (J().runtime.mutedByUs) complete = false;
	if (J().runtime.appNap.length > 0 && !await releaseAppNap().catch(() => false)) complete = false;
	if (J().runtime.lowPowerByUs) {
		await setLowPower(false).catch(() => void 0);
		if (J().runtime.lowPowerByUs) complete = false;
	}
	if (J().runtime.sleepDisabledByUs) {
		if ((await sudoPmset([
			"-a",
			"disablesleep",
			"0"
		])).ok && !await isSleepDisabled()) await writeJournal({
			...J(),
			runtime: {
				...J().runtime,
				sleepDisabledByUs: false
			}
		});
		else {
			complete = false;
			warn("Sleep could not be turned back on. Run \"sudo pmset -a disablesleep 0\" in Terminal, or retry from the awake panel.");
		}
	}
	return complete;
}
function endSession(reason) {
	return exclusive(() => endNow(reason));
}
/** End without queueing — for callers already inside `exclusive`. */
async function endNow(reason) {
	const had = J().session;
	stopMonitors();
	releaseAssertion();
	if (had) await writeJournal({
		...J(),
		session: null,
		mode: null,
		endsAtEpoch: 0
	}).catch(() => void 0);
	const complete = await restore();
	if (complete) await disarmBackstop().catch(() => void 0);
	live.foreignSleepHold = false;
	if (had && reason === "user") autoSuppressed = true;
	if (had) {
		live.lastEnd = {
			at: (/* @__PURE__ */ new Date()).toISOString(),
			reason
		};
		const why = {
			expired: "The timer ran out.",
			user: "Ended early.",
			battery: `Battery fell below ${getAwakeConfig().endFloor}%.`,
			thermal: "The Mac reached critical heat.",
			quit: "The app quit.",
			recovered: "Recovered after the app restarted."
		};
		if (reason !== "user" && reason !== "quit") notify(complete ? "Awake session ended" : "Awake session ended — restore incomplete", complete ? `${why[reason]} Your Mac can sleep again.` : "Open the command center to finish restoring.");
	}
	push();
	return getAwakeState();
}
var autoSuppressed = false;
/** With "start automatically when agents work" on and no session running,
*  start a 30-minute session once a Claude session is working; it then
*  extends while they keep working. Ending it by hand stands until every
*  agent has gone idle, so the watcher never fights the user. */
async function autoStartTick() {
	if (passiveOwner !== null) return;
	if (!getAwakeConfig().autoStartWithAgents) {
		autoSuppressed = false;
		return;
	}
	const n = await countWorkingAgents();
	if (n === 0) {
		autoSuppressed = false;
		return;
	}
	if (autoSuppressed || J().session || runtimeDirty(J().runtime)) return;
	live.agentsWorking = n;
	await startSession(AUTO_START_S, true);
	if (J().session) notify("Keeping your Mac awake", `${n} Claude session${n === 1 ? " is" : "s are"} working — awake until they finish (up to 12 hours).`);
}
function dismissAwakeWarnings() {
	clearWarnings();
	live.lastEnd = null;
	push();
	return getAwakeState();
}
function retryRestore() {
	return exclusive(async () => {
		if (refusePassive()) return getAwakeState();
		clearWarnings();
		if (await restore()) await disarmBackstop().catch(() => void 0);
		push();
		return getAwakeState();
	});
}
async function updateAwakeConfig(patch) {
	const config = setAwakeConfig(patch);
	await refreshFreezeNames(config);
	if (J().session) await exclusive(async () => {
		if (config.disableAppNapForAgents) await holdAppNap().catch(() => void 0);
		else if (J().runtime.appNap.length > 0) await releaseAppNap().catch(() => void 0);
		if (live.lidClosed && !live.clamshell && (J().mode === "lid" || !!process.env.ACC_SIMULATE_LID)) {
			if (config.muteOnLidClose) await muteForLid().catch(() => void 0);
			else await unmute().catch(() => void 0);
			await resumeFrozen((f) => config.freezeList.includes(f.bundleId)).catch(() => void 0);
			await freezeApps(config).catch(() => void 0);
		}
		await evaluateFloors();
	});
	push();
	return getAwakeState();
}
/** Re-read access and battery (the popover calls this as it opens) and push,
*  so a rule installed from Terminal or a charger plugged in shows at once. */
async function refreshAwake() {
	await adoptIfOwnerGone().catch(() => void 0);
	await checkLidReady();
	const b = await readBattery();
	live.onBattery = b.onBattery;
	live.batteryPercent = b.percent;
	await rescanBrowsers();
	push();
	return getAwakeState();
}
/** Reconcile the journal at launch: resume a session still in progress, or
*  undo whatever an earlier run left changed. */
/** Pick up whatever the journal holds: take over a session still in progress
*  (the journal then names this process), or undo what an ended or
*  interrupted one left changed. Runs at launch and when a passive copy
*  adopts the journal after its owner quits. */
async function reconcile(found) {
	journal = found ?? emptyJournal();
	const b = await readBattery();
	live.onBattery = b.onBattery;
	live.batteryPercent = b.percent;
	const lid = await readLid();
	live.lidClosed = lid.closed;
	live.clamshell = lid.clamshell;
	const s = journal.session;
	if (s && new Date(s.endsAt).getTime() > Date.now()) {
		await writeJournal(journal).catch(() => void 0);
		holdAssertion();
		await armBackstop().catch(() => void 0);
		startMonitors();
		if (!lid.away) await exclusive(onLidOpened).catch(() => void 0);
	} else if (s || runtimeDirty(journal.runtime)) await endSession("recovered");
}
/** While passive: once the owning copy has quit (its pid is gone, or now
*  belongs to a different process), adopt the journal — re-read fresh, since
*  the owner may have changed it right up to the end. */
async function adoptIfOwnerGone() {
	if (passiveOwner === null) return;
	if (await processStart(passiveOwner) === passiveOwnerStart) return;
	passiveOwner = null;
	passiveOwnerStart = "";
	clearWarnings();
	await reconcile(await readJournal());
	push();
}
async function initAwake() {
	dir = (0, path.join)(electron.app.getPath("userData"), "awake");
	journalPath = (0, path.join)(dir, "journal.json");
	backstopLabel = process.env.ACC_USER_DATA ? `${BACKSTOP_BASE_LABEL}.${(0, crypto.createHash)("sha256").update(journalPath).digest("hex").slice(0, 10)}` : BACKSTOP_BASE_LABEL;
	await (0, fs_promises.mkdir)(dir, {
		recursive: true,
		mode: 448
	});
	appStartedAt = await processStart(process.pid) ?? "";
	await refreshFreezeNames(getAwakeConfig());
	await checkLidReady();
	electron.powerMonitor.on("thermal-state-change", (...args) => {
		const s = args.find((a) => a && typeof a === "object" && "state" in a)?.state;
		if (s === "nominal" || s === "fair" || s === "serious" || s === "critical") live.thermal = s;
		if (J().session) exclusive(evaluateFloors).then(push);
	});
	electron.powerMonitor.on("on-battery", () => void pollBattery());
	electron.powerMonitor.on("on-ac", () => void pollBattery());
	const found = await readJournal();
	if (found && found.appPid > 0 && found.appPid !== process.pid && found.appStartedAt && await processStart(found.appPid) === found.appStartedAt) {
		passiveOwner = found.appPid;
		passiveOwnerStart = found.appStartedAt;
		journal = emptyJournal();
		warn(passiveMessage(found.appPid));
	} else await reconcile(found);
	setInterval(() => {
		adoptIfOwnerGone().then(() => autoStartTick()).catch(() => void 0);
	}, AUTO_WATCH_MS);
	electron.app.on("before-quit", (e) => {
		if (quitting || passiveOwner !== null) return;
		const j = J();
		if (!j.session && !runtimeDirty(j.runtime)) return;
		e.preventDefault();
		quitting = true;
		endSession("quit").finally(() => electron.app.quit());
	});
}
//#endregion
//#region src/main/ipc.ts
function registerIpc() {
	electron.ipcMain.handle("repos:list", () => listRepos());
	electron.ipcMain.handle("repos:add", (_e, p) => addRepo(p));
	electron.ipcMain.handle("repos:remove", (_e, p) => removeRepo(p));
	electron.ipcMain.handle("repos:status", (_e, p) => getStatus(p));
	electron.ipcMain.handle("repos:commitPush", (_e, p, message) => commitAndPush(p, message));
	electron.ipcMain.handle("repos:fetch", (_e, p) => fetchRepo(p));
	electron.ipcMain.handle("repos:insights", (_e, p) => getInsights(p));
	electron.ipcMain.handle("repos:scripts", (_e, p) => getScripts(p));
	electron.ipcMain.handle("repos:meta", () => getRepoMeta());
	electron.ipcMain.handle("repos:setMeta", (_e, p, patch) => setRepoMeta(p, patch));
	electron.ipcMain.handle("actions:openEditor", (_e, p) => openInEditor(p));
	electron.ipcMain.handle("actions:openTerminal", (_e, p) => openInTerminal(p));
	electron.ipcMain.handle("actions:reveal", (_e, p) => revealInFinder(p));
	electron.ipcMain.handle("actions:openRemote", (_e, p) => openRemote(p));
	electron.ipcMain.handle("actions:runScript", (_e, p, name) => runScript(p, name));
	electron.ipcMain.handle("actions:launchAgent", (_e, p) => launchAgent(p));
	electron.ipcMain.handle("actions:openClaudeUrl", (_e, url) => openClaudeUrl(String(url)));
	electron.ipcMain.handle("contrib:get", () => getContributions());
	electron.ipcMain.handle("usage:get", () => getClaudeUsage());
	electron.ipcMain.handle("claude:activity", (_e, paths) => getClaudeActivity(paths));
	electron.ipcMain.handle("devservers:list", (_e, paths) => listDevServers(paths));
	electron.ipcMain.handle("inbox:get", () => getInbox());
	electron.ipcMain.handle("standup:get", (_e, paths, sinceIso) => getStandup(paths, sinceIso));
	electron.ipcMain.handle("system:get", () => getSystemStats());
	electron.ipcMain.handle("calendar:get", () => getCalendar());
	electron.ipcMain.handle("feed:get", (_e, paths) => getCommitFeed(paths));
	electron.ipcMain.handle("terminals:list", (_e, paths) => getTerminals(paths));
	electron.ipcMain.handle("terminals:focus", (_e, target) => focusTerminal(target));
	electron.ipcMain.handle("hooks:status", () => getHooksStatus());
	electron.ipcMain.handle("hooks:install", (_e, detailed) => installHooks(!!detailed));
	electron.ipcMain.handle("hooks:uninstall", () => uninstallHooks());
	electron.ipcMain.handle("sessions:timeline", (_e, paths) => getAgentTimeline().map((ev) => ({
		...ev,
		repoPath: ev.cwd === null ? null : paths.find((r) => ev.cwd === r || ev.cwd.startsWith(r + "/")) ?? null
	})));
	electron.ipcMain.handle("routines:get", () => getRoutines());
	electron.ipcMain.handle("terminals:activateApp", (_e, host) => activateHostApp(String(host)));
	electron.ipcMain.handle("prefs:get", () => getPanelPrefs());
	electron.ipcMain.handle("prefs:set", (_e, patch) => setPanelPrefs(patch));
	let lastBadge = 0;
	electron.ipcMain.handle("badge:set", (_e, n) => {
		const count = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
		if (count > lastBadge) electron.app.dock?.bounce("informational");
		lastBadge = count;
		electron.app.setBadgeCount(count);
	});
	electron.ipcMain.handle("awake:get", () => getAwakeState());
	electron.ipcMain.handle("awake:refresh", () => refreshAwake());
	electron.ipcMain.handle("awake:start", (_e, seconds) => startSession(Number(seconds)));
	electron.ipcMain.handle("awake:extend", (_e, seconds) => extendSession(Number(seconds)));
	electron.ipcMain.handle("awake:end", () => endSession("user"));
	electron.ipcMain.handle("awake:retryRestore", () => retryRestore());
	electron.ipcMain.handle("awake:dismiss", () => dismissAwakeWarnings());
	electron.ipcMain.handle("awake:setConfig", (_e, patch) => updateAwakeConfig(patch));
	electron.ipcMain.handle("awake:setup", () => installLidSetup());
	electron.ipcMain.handle("awake:removeSetup", () => removeLidSetup());
	electron.ipcMain.handle("awake:resolveApp", (_e, input) => resolveApp(String(input)));
	electron.ipcMain.handle("awake:relaunchBrowser", (_e, bundleId) => relaunchBrowser(String(bundleId)));
	electron.ipcMain.handle("app:version", () => electron.app.getVersion());
	electron.ipcMain.handle("view:get", () => getViewMode());
	electron.ipcMain.handle("view:set", (_e, mode) => setViewMode(mode));
	electron.ipcMain.handle("dialog:pickDirectory", async () => {
		const win = electron.BrowserWindow.getFocusedWindow() ?? void 0;
		const result = await electron.dialog.showOpenDialog(win, {
			title: "Select local git repositories",
			properties: ["openDirectory", "multiSelections"]
		});
		return result.canceled ? [] : result.filePaths;
	});
	electron.ipcMain.handle("discover:scan", async () => {
		const win = electron.BrowserWindow.getFocusedWindow() ?? void 0;
		const result = await electron.dialog.showOpenDialog(win, {
			title: "Choose a folder to scan for git repositories",
			properties: ["openDirectory"]
		});
		if (result.canceled || !result.filePaths[0]) return [];
		return discoverRepos(result.filePaths[0]);
	});
	electron.ipcMain.handle("settings:export", async () => {
		const win = electron.BrowserWindow.getFocusedWindow() ?? void 0;
		const result = await electron.dialog.showSaveDialog(win, {
			title: "Export settings",
			defaultPath: "command-center-settings.json"
		});
		if (result.canceled || !result.filePath) return { success: false };
		try {
			await (0, fs_promises.writeFile)(result.filePath, JSON.stringify(exportSettings(), null, 2), "utf8");
			return { success: true };
		} catch (err) {
			return {
				success: false,
				error: String(err)
			};
		}
	});
	electron.ipcMain.handle("settings:import", async () => {
		const win = electron.BrowserWindow.getFocusedWindow() ?? void 0;
		const result = await electron.dialog.showOpenDialog(win, {
			title: "Import settings",
			properties: ["openFile"],
			filters: [{
				name: "JSON",
				extensions: ["json"]
			}]
		});
		if (result.canceled || !result.filePaths[0]) return { success: false };
		try {
			importSettings(JSON.parse(await (0, fs_promises.readFile)(result.filePaths[0], "utf8")));
			await updateAwakeConfig({});
			return { success: true };
		} catch (err) {
			return {
				success: false,
				error: String(err)
			};
		}
	});
	electron.ipcMain.handle("window:isPinned", (e) => {
		return electron.BrowserWindow.fromWebContents(e.sender)?.isAlwaysOnTop() ?? false;
	});
	electron.ipcMain.handle("window:togglePin", (e) => {
		const win = electron.BrowserWindow.fromWebContents(e.sender);
		if (!win) return false;
		const next = !win.isAlwaysOnTop();
		win.setAlwaysOnTop(next, "floating");
		for (const child of win.getChildWindows()) child.setAlwaysOnTop(next, "floating");
		return next;
	});
}
//#endregion
//#region src/main/index.ts
electron.app.setName("Agentic Command Center");
/** Gap between the main window and a docked panel so each window's native
*  rounded corners stay clear of the other instead of colliding edge-to-edge. */
var DOCK_GAP = 8;
var DOCKS = {
	feed: {
		hash: "feed",
		width: 320,
		prefer: "right"
	},
	terminals: {
		hash: "terminals",
		width: 360,
		prefer: "left"
	}
};
var DOCK_ORDER = ["feed", "terminals"];
var mainWindow = null;
var dockWindows = {};
/** Route external links to the OS browser; block in-app navigation. Shared by
*  all windows so none can navigate away or spawn Electron child windows. */
function lockDownNavigation(win) {
	win.webContents.on("will-navigate", (e, url) => {
		if (url !== win.webContents.getURL()) e.preventDefault();
	});
	win.webContents.setWindowOpenHandler(({ url }) => {
		const isLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(url);
		if (url.startsWith("https://") || isLocalhost) electron.shell.openExternal(url);
		return { action: "deny" };
	});
}
/** Re-dock every visible panel (and `showing`, which is about to become
*  visible) beside the main window, matching its height. The main window is
*  never moved or resized — docks are independent surfaces extending beyond it. */
function positionDocks(showing) {
	if (!mainWindow || mainWindow.isDestroyed()) return;
	const b = mainWindow.getBounds();
	const { workArea } = electron.screen.getDisplayMatching(b);
	let rightEdge = b.x + b.width;
	let leftEdge = b.x;
	for (const key of DOCK_ORDER) {
		const win = dockWindows[key];
		if (!win || win.isDestroyed()) continue;
		if (!win.isVisible() && key !== showing) continue;
		const spec = DOCKS[key];
		const fitsRight = rightEdge + DOCK_GAP + spec.width <= workArea.x + workArea.width;
		const fitsLeft = leftEdge - DOCK_GAP - spec.width >= workArea.x;
		let side = spec.prefer;
		if (side === "right" && !fitsRight && fitsLeft) side = "left";
		if (side === "left" && !fitsLeft && fitsRight) side = "right";
		let x;
		if (side === "right") {
			x = rightEdge + DOCK_GAP;
			rightEdge = x + spec.width;
		} else {
			x = leftEdge - DOCK_GAP - spec.width;
			leftEdge = x;
		}
		x = Math.max(workArea.x, Math.min(x, workArea.x + workArea.width - spec.width));
		win.setBounds({
			x,
			y: b.y,
			width: spec.width,
			height: b.height
		});
	}
}
function createDockWindow(key) {
	const spec = DOCKS[key];
	const b = mainWindow.getBounds();
	const win = new electron.BrowserWindow({
		width: spec.width,
		height: b.height,
		x: b.x + b.width + DOCK_GAP,
		y: b.y,
		parent: mainWindow,
		show: false,
		frame: false,
		resizable: false,
		minimizable: false,
		maximizable: false,
		fullscreenable: false,
		skipTaskbar: true,
		backgroundColor: "#14161b",
		webPreferences: {
			preload: (0, path.join)(__dirname, "../preload/index.js"),
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true,
			webSecurity: true
		}
	});
	win.setAlwaysOnTop(mainWindow.isAlwaysOnTop(), "floating");
	lockDownNavigation(win);
	if (process.env["ELECTRON_RENDERER_URL"]) win.loadURL(`${process.env["ELECTRON_RENDERER_URL"]}#${spec.hash}`);
	else win.loadFile((0, path.join)(__dirname, "../renderer/index.html"), { hash: spec.hash });
	win.on("ready-to-show", () => {
		positionDocks(key);
		win.showInactive();
	});
	win.on("closed", () => {
		dockWindows[key] = null;
		safeSend(mainWindow, `${key}:closed`);
		positionDocks();
	});
	return win;
}
/** Show / hide a docked panel. Returns the resulting open state so the
*  renderer's toolbar toggle reflects the single source of truth in main. */
function toggleDock(key) {
	if (!mainWindow) return false;
	const existing = dockWindows[key];
	if (existing && !existing.isDestroyed()) {
		if (existing.isVisible()) {
			existing.hide();
			positionDocks();
			return false;
		}
		positionDocks(key);
		existing.showInactive();
		return true;
	}
	dockWindows[key] = createDockWindow(key);
	return true;
}
function createWindow() {
	const { workAreaSize } = electron.screen.getPrimaryDisplay();
	const width = Math.min(760, workAreaSize.width);
	const height = Math.min(1340, workAreaSize.height);
	const win = new electron.BrowserWindow({
		width,
		height,
		minWidth: 380,
		minHeight: 460,
		title: "Agentic Command Center",
		show: false,
		backgroundColor: "#14161b",
		titleBarStyle: "hidden",
		trafficLightPosition: {
			x: 12,
			y: 16
		},
		webPreferences: {
			preload: (0, path.join)(__dirname, "../preload/index.js"),
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true,
			webSecurity: true
		}
	});
	mainWindow = win;
	win.setAlwaysOnTop(true, "floating");
	win.on("ready-to-show", () => win.show());
	const redock = () => positionDocks();
	win.on("move", redock);
	win.on("moved", redock);
	win.on("resize", redock);
	win.on("closed", () => {
		mainWindow = null;
	});
	lockDownNavigation(win);
	if (process.env["ELECTRON_RENDERER_URL"]) win.loadURL(process.env["ELECTRON_RENDERER_URL"]);
	else win.loadFile((0, path.join)(__dirname, "../renderer/index.html"));
}
electron.app.whenReady().then(() => {
	registerIpc();
	electron.ipcMain.handle("feed:toggle", () => toggleDock("feed"));
	electron.ipcMain.handle("terminals:toggle", () => toggleDock("terminals"));
	initAgentEvents((0, path.join)(electron.app.getPath("userData"), "agent-events"), () => {
		invalidateTerminalsCache();
		for (const w of electron.BrowserWindow.getAllWindows()) safeSend(w, "sessions:update");
	}).catch(() => {});
	initUsageCredentialWatch(() => {
		invalidateRoutinesCache();
		for (const w of electron.BrowserWindow.getAllWindows()) safeSend(w, "usage:update");
	});
	initAwake().catch(() => {});
	createWindow();
	electron.app.on("activate", () => {
		if (electron.BrowserWindow.getAllWindows().length === 0) createWindow();
	});
});
electron.app.on("window-all-closed", () => {
	if (process.platform !== "darwin") electron.app.quit();
});
//#endregion
