import type {
  CloudRoutine,
  RoutineRun,
  RoutineRunOutcome,
  RoutineTriggerKind,
  RoutinesSnapshot
} from '../shared/types'
import { OAUTH_BETA, isExpired, readCredentials } from './claudeauth'
import { redactError } from './redact'

// Cloud scheduled tasks ("routines") are listed by the same undocumented
// endpoint claude.ai/code/routines and the Claude Code CLI use. A scheduled task
// is a *trigger session*; each run is an ordinary cloud session that points back
// at its trigger. Authenticated with the OAuth token Claude Code already stores
// (see claudeauth.ts) — unofficial, so every failure degrades to an empty panel.
//
// The path is served by two hosts, and the difference matters: claude.ai sits
// behind a Cloudflare bot challenge that answers *any* non-browser client with
// 403 `cf-mitigated: challenge`, signed in or not, so it is unreachable from
// here. api.anthropic.com serves the same path token-authenticated with no
// challenge (401 when the token is missing), which is what this app needs.
// Hosts are tried in order and the one that answers is reused for the run;
// the browser host stays last so a route move can still be followed, and we
// never try to talk our way past the challenge.
const SESSIONS_HOSTS = [
  'https://api.anthropic.com/v1/code/sessions',
  'https://claude.ai/v1/code/sessions'
]
let sessionsUrl: string | null = null

/** Web page for a task and for a single run, so rows can be opened in Claude. */
const taskUrl = (id: string): string => `https://claude.ai/code/routines/${encodeURIComponent(id)}`
const runUrl = (id: string): string => `https://claude.ai/code/session/${encodeURIComponent(id)}`

// Scheduled tasks change on human timescales (a run starts at most hourly), so
// a 60s cache is plenty and keeps us far below any rate limit. Errors are cached
// briefly too, and a 429 parks the next request for the Retry-After window.
const CACHE_MS = 60_000
const ERROR_CACHE_MS = 15_000
const BACKOFF_MS = 300_000
/** Recent runs pulled per refresh — enough to cover every task's last few. */
const RUN_PAGE = 50
/** Runs kept per task in the snapshot; the panel shows the newest. */
const RUNS_PER_ROUTINE = 5

let cache: { at: number; value: RoutinesSnapshot } | null = null
let lastGood: RoutinesSnapshot | null = null
let backoffUntil = 0
let inflight: Promise<RoutinesSnapshot> | null = null
/** Log the listing's field names once per run, so a server-side rename is
 *  diagnosable from the app's own log without printing any task content. */
let shapeLogged = false

const EMPTY: RoutinesSnapshot = { routines: [], available: false, fetchedAt: null }

/** Drop cached tasks so the next fetch re-reads credentials and refetches. */
export function invalidateRoutinesCache(): void {
  cache = null
  lastGood = null
  backoffUntil = 0
}

type Raw = Record<string, unknown>

const isObj = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v)

/** First non-empty string among `keys`, searched one level into nested objects
 *  named in `nests` — the listing nests a trigger's settings under its own key
 *  and the exact nesting has changed before. */
function pickString(src: Raw, keys: string[], nests: string[] = []): string | null {
  for (const k of keys) {
    const v = src[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  for (const n of nests) {
    const nested = src[n]
    if (isObj(nested)) {
      const hit = pickString(nested, keys)
      if (hit) return hit
    }
    if (Array.isArray(nested)) {
      for (const item of nested) {
        if (isObj(item)) {
          const hit = pickString(item, keys)
          if (hit) return hit
        }
      }
    }
  }
  return null
}

/** First boolean among `keys`, or null when the listing names none of them. */
function pickBool(src: Raw, keys: string[], nests: string[] = []): boolean | null {
  for (const k of keys) {
    const v = src[k]
    if (typeof v === 'boolean') return v
  }
  for (const n of nests) {
    const nested = src[n]
    if (isObj(nested)) {
      const hit = pickBool(nested, keys)
      if (hit !== null) return hit
    }
  }
  return null
}

/** Normalize an ISO-ish timestamp; anything unparseable becomes null. */
function iso(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Seconds or milliseconds since the epoch, both of which the API has used.
    const ms = value > 1e12 ? value : value * 1000
    const d = new Date(ms)
    return Number.isNaN(d.getTime()) ? null : d.toISOString()
  }
  if (typeof value !== 'string' || !value.trim()) return null
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

const firstLine = (text: string | null): string | null => {
  if (!text) return null
  const line = text.split('\n').find((l) => l.trim()) ?? ''
  return line.trim() ? line.trim() : null
}

// ---------- cron ----------

const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** True for a plausible 5-field cron expression. */
function isCron(expr: string | null): expr is string {
  return !!expr && expr.trim().split(/\s+/).length === 5
}

/** Expand one cron field to the minutes/hours/… it matches, within [min,max]. */
function cronField(field: string | undefined, min: number, max: number): number[] {
  const out = new Set<number>()
  if (!field) return []
  for (const part of field.split(',')) {
    const [range, stepRaw] = part.split('/')
    const step = stepRaw ? Number(stepRaw) : 1
    if (!Number.isFinite(step) || step <= 0) continue
    let lo = min
    let hi = max
    if (range !== '*' && range !== '?') {
      const [a, b] = range.split('-')
      lo = Number(a)
      hi = b === undefined ? (stepRaw ? max : Number(a)) : Number(b)
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) continue
    for (let v = Math.max(lo, min); v <= Math.min(hi, max); v += step) out.add(v)
  }
  return [...out].sort((a, b) => a - b)
}

const clock = (h: number, m: number): string => {
  const suffix = h < 12 ? 'AM' : 'PM'
  const hour = h % 12 === 0 ? 12 : h % 12
  return `${hour}:${String(m).padStart(2, '0')} ${suffix}`
}

/**
 * Render a cron expression the way the routines page reads it — "Every day at
 * 9:17 AM", "Every 2 hours", "Every Friday at 6:00 PM". Anything this doesn't
 * recognize falls back to the raw expression, which is still informative.
 */
export function describeCron(expr: string): string {
  if (!isCron(expr)) return expr
  const [min, hour, dom, mon, dow] = expr.trim().split(/\s+/)
  const everyMinute = min === '*'
  const mins = cronField(min, 0, 59)
  const hours = cronField(hour, 0, 23)

  // Interval forms: */15 * * * *  and  17 */2 * * *
  if (everyMinute && hour === '*') return 'Every minute'
  const minStep = /^\*\/(\d+)$/.exec(min)
  if (minStep && hour === '*') return `Every ${minStep[1]} minutes`
  const hourStep = /^\*\/(\d+)$/.exec(hour)
  if (hourStep && mins.length === 1) {
    const every = `Every ${hourStep[1]} hours`
    return mins[0] === 0 ? every : `${every} at :${String(mins[0]).padStart(2, '0')}`
  }
  if (hour === '*' && mins.length === 1) {
    return `Hourly at :${String(mins[0]).padStart(2, '0')}`
  }
  if (mins.length !== 1 || hours.length === 0 || hours.length > 4) return expr

  const times = hours.map((h) => clock(h, mins[0])).join(' and ')
  const at = hours.length > 1 ? `At ${times}` : `at ${times}`

  if (dow !== '*' && dow !== '?') {
    const days = cronField(dow, 0, 6).map((d) => DOW[d % 7])
    if (days.length === 5 && days.includes('Monday') && days.includes('Friday')) {
      return hours.length > 1 ? `${at}, every weekday` : `Every weekday ${at}`
    }
    const label = days.length === 1 ? `Every ${days[0]}` : `Every ${days.join(', ')}`
    return hours.length > 1 ? `${at}, ${label.toLowerCase()}` : `${label} ${at}`
  }
  if (dom !== '*' && dom !== '?') {
    const on = `on day ${cronField(dom, 1, 31).join(', ')} of the month`
    return hours.length > 1 ? `${at}, ${on}` : `${on.charAt(0).toUpperCase()}${on.slice(1)} ${at}`
  }
  if (mon !== '*' && mon !== '?') return expr
  return hours.length > 1 ? `${at}, every day` : `Every day ${at}`
}

/**
 * Next local time a cron expression fires, as an ISO string. Walks forward a
 * minute at a time (capped at 90 days) — simple, and only ever run for the
 * handful of tasks on screen. Returns null when nothing matches in range.
 */
export function nextCronRun(expr: string, from = new Date()): string | null {
  if (!isCron(expr)) return null
  const [min, hour, dom, mon, dow] = expr.trim().split(/\s+/)
  const mins = new Set(cronField(min, 0, 59))
  const hours = new Set(cronField(hour, 0, 23))
  const doms = dom === '*' || dom === '?' ? null : new Set(cronField(dom, 1, 31))
  const mons = mon === '*' || mon === '?' ? null : new Set(cronField(mon, 1, 12))
  const dows = dow === '*' || dow === '?' ? null : new Set(cronField(dow, 0, 6).map((d) => d % 7))
  if (mins.size === 0 || hours.size === 0) return null

  const t = new Date(from.getTime() + 60_000)
  t.setSeconds(0, 0)
  const limit = 90 * 24 * 60
  for (let i = 0; i < limit; i++) {
    const dayOk =
      doms && dows
        ? // cron's quirk: with both set, either matching is a fire.
          doms.has(t.getDate()) || dows.has(t.getDay())
        : (!doms || doms.has(t.getDate())) && (!dows || dows.has(t.getDay()))
    if (
      mins.has(t.getMinutes()) &&
      hours.has(t.getHours()) &&
      dayOk &&
      (!mons || mons.has(t.getMonth() + 1))
    ) {
      return t.toISOString()
    }
    t.setMinutes(t.getMinutes() + 1)
  }
  return null
}

// ---------- normalizing the listing ----------

/** Map a session's status to the run vocabulary the History list uses. */
function toOutcome(status: string | null, extra: Raw): RoutineRunOutcome {
  const s = (status ?? '').toLowerCase()
  if (s.includes('fail') || s === 'error' || s === 'errored') return 'failed'
  if (s.includes('cancel') || s === 'archived' || s === 'stopped') return 'cancelled'
  if (s.includes('succe') || s === 'complete' || s === 'completed' || s === 'done') {
    return 'succeeded'
  }
  if (s === 'active' || s === 'running' || s === 'in_progress' || s === 'working') return 'running'
  // Some payloads carry the verdict beside the status instead of inside it.
  const alt = pickString(extra, ['result', 'outcome', 'conclusion', 'exit_status'])
  if (alt) return toOutcome(alt, {})
  return 'unknown'
}

/** Which trigger kinds a task carries, from however the listing spells them. */
function toTriggers(src: Raw, cron: string | null): RoutineTriggerKind[] {
  const found = new Set<RoutineTriggerKind>()
  const text = JSON.stringify(
    [src.trigger, src.triggers, src.trigger_type, src.trigger_types, src.type].filter(Boolean)
  ).toLowerCase()
  if (cron || text.includes('schedul') || text.includes('cron')) found.add('schedule')
  if (text.includes('github') || text.includes('repo_event')) found.add('github')
  // Quotes in the serialized trigger act as the word boundary, so a repo named
  // "rapid-something" can't be mistaken for an API trigger.
  if (/\bapi\b/.test(text) || text.includes('webhook')) found.add('api')
  if (found.size === 0) found.add(cron ? 'schedule' : 'other')
  return [...found]
}

/** Shape one entry of the trigger-session listing into a CloudRoutine. */
function toRoutine(src: Raw): CloudRoutine | null {
  const id = pickString(src, [
    'trigger_id',
    'triggerId',
    'id',
    'uuid',
    'session_id',
    'sessionId'
  ])
  if (!id) return null

  const cron = pickString(
    src,
    ['cron', 'cron_expression', 'cronExpression', 'schedule_expression', 'expression'],
    ['trigger', 'triggers', 'schedule', 'settings', 'config', 'metadata']
  )
  const prompt = pickString(
    src,
    ['prompt', 'initial_prompt', 'initialPrompt', 'task', 'instructions', 'body'],
    ['trigger', 'settings', 'config']
  )
  const name =
    pickString(src, ['name', 'title', 'display_name', 'summary'], ['trigger', 'settings']) ??
    firstLine(prompt) ??
    'Scheduled task'

  // "Enabled" is spelled several ways; a paused flag means the inverse.
  const paused = pickBool(src, ['is_paused', 'paused', 'disabled'], ['trigger', 'settings'])
  const on = pickBool(
    src,
    ['enabled', 'is_enabled', 'is_active', 'active'],
    ['trigger', 'settings']
  )
  const enabled = paused !== null ? !paused : (on ?? true)

  const apiNext = iso(
    src.next_run_at ??
      src.nextRunAt ??
      src.next_fire_at ??
      src.next_run ??
      src.scheduled_for ??
      (isObj(src.trigger) ? (src.trigger.next_run_at ?? src.trigger.next_run) : undefined)
  )
  const described = pickString(
    src,
    ['schedule_description', 'human_schedule', 'schedule_summary', 'frequency', 'recurrence'],
    ['trigger', 'schedule', 'settings']
  )

  return {
    id,
    name,
    enabled,
    triggers: toTriggers(src, cron),
    cron: isCron(cron) ? cron : null,
    schedule: described ?? (isCron(cron) ? describeCron(cron) : cron),
    timezone: pickString(src, ['timezone', 'time_zone', 'tz'], ['trigger', 'schedule', 'settings']),
    nextRunAt: apiNext ?? (enabled && isCron(cron) ? nextCronRun(cron) : null),
    prompt: firstLine(prompt),
    repo: pickString(
      src,
      ['repo', 'repository', 'repo_full_name', 'full_name', 'repo_name', 'slug'],
      ['repository', 'repositories', 'source', 'git', 'settings']
    ),
    url: taskUrl(id),
    runs: [],
    running: false
  }
}

/** Shape one entry of the recent-sessions listing into a run, when it belongs
 *  to a trigger (a hand-started session carries no trigger id). */
function toRun(src: Raw): { triggerId: string; run: RoutineRun } | null {
  const triggerId = pickString(src, ['trigger_id', 'triggerId'], ['trigger', 'metadata'])
  const sessionId = pickString(src, ['session_id', 'sessionId', 'id', 'uuid'])
  if (!triggerId || !sessionId) return null
  const status = pickString(src, ['status', 'state', 'session_status', 'run_status'])
  const startedAt = iso(src.created_at ?? src.createdAt ?? src.started_at ?? src.startedAt)
  return {
    triggerId,
    run: {
      sessionId,
      outcome: toOutcome(status, src),
      startedAt,
      updatedAt: iso(src.updated_at ?? src.updatedAt ?? src.last_activity_at) ?? startedAt,
      url: runUrl(sessionId)
    }
  }
}

/** Pull an array of sessions out of whichever envelope the API wraps it in. */
function toArray(payload: unknown): Raw[] {
  if (Array.isArray(payload)) return payload.filter(isObj)
  if (!isObj(payload)) return []
  for (const key of ['sessions', 'data', 'items', 'results', 'triggers', 'records']) {
    const v = payload[key]
    if (Array.isArray(v)) return v.filter(isObj)
  }
  return []
}

// ---------- fetching ----------

/** Query forms the listing has accepted, tried in order until one answers with
 *  trigger sessions. The endpoint is undocumented and has changed its filter
 *  parameter before, so the working form is discovered rather than assumed, and
 *  then reused for the rest of the run. */
const LIST_QUERIES = [
  'only_trigger_sessions=true&limit=100&exclude_tags=-',
  'only_trigger_sessions=true&limit=100',
  'include_trigger_sessions=true&limit=100&exclude_tags=-',
  'limit=100&exclude_tags=-'
]
let listQuery: string | null = null

/** Why a request didn't produce a listing — each one wants a different answer
 *  from the panel, so they are never collapsed into one "refused" message. */
type Failure =
  /** 401: the token was rejected. Signing in again is the fix. */
  | 'signed-out'
  /** 403 + `cf-mitigated`: a bot challenge, which no token can satisfy. */
  | 'challenged'
  /** 429: throttled; the backoff window is already set. */
  | 'throttled'
  /** Any other non-OK status, or a transport error. */
  | 'error'

interface Attempt {
  failure: Failure | null
  status: number
  payload?: unknown
  message?: string
}

async function getJson(token: string, base: string, query: string): Promise<Attempt> {
  let res: Response
  try {
    res = await fetch(`${base}?${query}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'anthropic-beta': OAUTH_BETA,
        Accept: 'application/json'
      }
    })
  } catch (err) {
    return { failure: 'error', status: 0, message: redactError(err) }
  }

  if (res.status === 429) {
    const retry = Number(res.headers.get('retry-after'))
    backoffUntil = Date.now() + (Number.isFinite(retry) && retry > 0 ? retry * 1000 : BACKOFF_MS)
    return { failure: 'throttled', status: 429, message: 'Rate limited by Claude (429)' }
  }
  if (res.status === 401) {
    return {
      failure: 'signed-out',
      status: 401,
      message: 'Claude Code is not signed in (401)'
    }
  }
  if (res.status === 403) {
    // A browser-only host answers every non-browser client this way, token or
    // no token. It is not an auth failure and no sign-in will clear it, so say
    // so plainly and let the caller move to the next host.
    const challenged = res.headers.has('cf-mitigated') || res.headers.get('server') === 'cloudflare'
    return {
      failure: challenged ? 'challenged' : 'error',
      status: 403,
      message: challenged
        ? 'Blocked by a browser check on this host (403) — not a sign-in problem'
        : 'Request refused (403)'
    }
  }
  if (!res.ok) {
    return { failure: 'error', status: res.status, message: `Request failed (${res.status})` }
  }
  try {
    return { failure: null, status: res.status, payload: await res.json() }
  } catch (err) {
    return { failure: 'error', status: res.status, message: redactError(err) }
  }
}

/** True for a listing entry that is a scheduled task rather than one of its
 *  runs: a task is its own trigger, and carries the schedule. */
function isTriggerSession(src: Raw): boolean {
  const id = pickString(src, ['session_id', 'sessionId', 'id', 'uuid'])
  const triggerId = pickString(src, ['trigger_id', 'triggerId'], ['trigger', 'metadata'])
  if (triggerId && id && triggerId === id) return true
  if (!triggerId && !isObj(src.trigger) && !Array.isArray(src.triggers)) {
    return !!pickString(src, ['cron', 'cron_expression', 'schedule_expression'])
  }
  return !!(
    pickString(src, ['cron', 'cron_expression', 'schedule_expression'], ['trigger', 'schedule']) ||
    pickBool(src, ['is_paused', 'paused'], ['trigger'])
  )
}

/** Raised when no host/query combination produced a listing; carries the most
 *  informative failure so the panel can say the right thing. */
class ListingError extends Error {
  constructor(
    readonly failure: Failure,
    message: string
  ) {
    super(message)
  }
}

/** Fetch the trigger-session listing, probing hosts and query forms until one
 *  yields scheduled tasks. The winning pair is remembered for the run. */
async function fetchListing(token: string): Promise<Raw[]> {
  const hosts = sessionsUrl
    ? [sessionsUrl, ...SESSIONS_HOSTS.filter((h) => h !== sessionsUrl)]
    : SESSIONS_HOSTS
  const queries = listQuery
    ? [listQuery, ...LIST_QUERIES.filter((q) => q !== listQuery)]
    : LIST_QUERIES
  let worst: Attempt | null = null
  let emptyOk = false

  for (const base of hosts) {
    for (const query of queries) {
      const attempt = await getJson(token, base, query)
      if (attempt.failure === 'throttled') {
        throw new ListingError('throttled', attempt.message!)
      }
      if (attempt.failure === 'challenged' || attempt.failure === 'signed-out') {
        // Both verdicts are about the host or the token, not the query shape —
        // stop probing queries here and try the next host.
        worst = worst?.failure === 'signed-out' ? worst : attempt
        break
      }
      if (attempt.failure) {
        worst = worst ?? attempt
        continue
      }
      const all = toArray(attempt.payload)
      const entries = all.filter(isTriggerSession)
      if (entries.length > 0) {
        if (sessionsUrl !== base) console.log('[routines] listing host:', base)
        if (listQuery !== query) console.log('[routines] listing query:', query)
        sessionsUrl = base
        listQuery = query
        return entries
      }
      // A clean answer with nothing in it is a real "no scheduled tasks", but
      // try the other forms first in case this one filters everything out.
      if (all.length === 0) {
        emptyOk = true
        sessionsUrl = base
      }
    }
  }

  if (emptyOk) return []
  if (worst) throw new ListingError(worst.failure ?? 'error', worst.message ?? 'Request failed')
  return []
}

async function fetchRoutines(): Promise<RoutinesSnapshot> {
  try {
    const creds = await readCredentials()
    if (isExpired(creds)) return { ...EMPTY, error: 'stale' }

    const listing = await fetchListing(creds.accessToken)
    if (!shapeLogged) {
      shapeLogged = true
      // Field names only — never a task's name, prompt or repository.
      console.log(
        `[routines] listing: ${listing.length} entries; fields:`,
        [...new Set(listing.flatMap((r) => Object.keys(r)))].sort().join(',') || '(none)'
      )
    }

    const routines = listing
      .map(toRoutine)
      .filter((r): r is CloudRoutine => r !== null)
      // Switched-on first, then the soonest next run, then by name.
      .sort((a, b) => {
        if (a.enabled !== b.enabled) return a.enabled ? -1 : 1
        const an = a.nextRunAt ? Date.parse(a.nextRunAt) : Number.MAX_SAFE_INTEGER
        const bn = b.nextRunAt ? Date.parse(b.nextRunAt) : Number.MAX_SAFE_INTEGER
        return an === bn ? a.name.localeCompare(b.name) : an - bn
      })

    // Runs live in the ordinary session listing, keyed back to their trigger.
    // A failure here only costs the history column, so it never fails the panel.
    if (routines.length > 0 && sessionsUrl) {
      const attempt = await getJson(
        creds.accessToken,
        sessionsUrl,
        `include_trigger_sessions=true&limit=${RUN_PAGE}&exclude_tags=-`
      )
      if (attempt.failure) {
        console.error('[routines] run history unavailable:', attempt.message)
      } else {
        const recent = toArray(attempt.payload)
        const byTrigger = new Map<string, RoutineRun[]>()
        for (const raw of recent) {
          const hit = toRun(raw)
          if (!hit || hit.triggerId === hit.run.sessionId) continue
          const list = byTrigger.get(hit.triggerId) ?? []
          list.push(hit.run)
          byTrigger.set(hit.triggerId, list)
        }
        for (const routine of routines) {
          const at = (r: RoutineRun): number =>
            r.startedAt ? (Date.parse(r.startedAt) || 0) : 0
          const runs = (byTrigger.get(routine.id) ?? []).sort((a, b) => at(b) - at(a))
          routine.runs = runs.slice(0, RUNS_PER_ROUTINE)
          routine.running = runs.some((r) => r.outcome === 'running')
        }
      }
    }

    return { routines, available: true, fetchedAt: new Date().toISOString() }
  } catch (err) {
    // 'stale' and 'signed-out' are the two the panel words as a sign-in
    // problem; everything else is reported as what it actually was, so a
    // browser check is never mistaken for a logged-out account again.
    const error = err instanceof ListingError && err.failure === 'signed-out'
      ? 'signed-out'
      : redactError(err)
    console.error('[routines] unavailable:', redactError(err))
    return { ...EMPTY, error }
  }
}

/**
 * The signed-in account's cloud scheduled tasks. Cached, coalesced and
 * backed off exactly like the quota bars: the panel polls this freely and a
 * transient failure keeps showing the last good list rather than blanking.
 */
export async function getRoutines(): Promise<RoutinesSnapshot> {
  const now = Date.now()
  if (cache && now - cache.at < (cache.value.error ? ERROR_CACHE_MS : CACHE_MS)) return cache.value
  if (now < backoffUntil && lastGood) return { ...lastGood }
  if (inflight) return inflight

  inflight = (async () => {
    const result = await fetchRoutines()
    if (!result.error) {
      lastGood = result
      cache = { at: Date.now(), value: result }
      return result
    }
    if (lastGood) {
      // Keep the last good list on screen, but mark why it isn't refreshing.
      const stale = { ...lastGood, error: result.error }
      cache = { at: Date.now(), value: stale }
      return stale
    }
    cache = { at: Date.now(), value: result }
    return result
  })().finally(() => {
    inflight = null
  })

  return inflight
}
