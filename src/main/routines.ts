import type {
  CloudRoutine,
  RoutineRun,
  RoutineRunOutcome,
  RoutineTriggerKind,
  RoutinesSnapshot
} from '../shared/types'
import { OAUTH_BETA, isExpired, readCredentials } from './claudeauth'
import { redactError } from './redact'

// Cloud scheduled tasks ("routines") are listed by the same endpoint the Claude
// Code CLI uses. Each task is a *trigger*, and the listing carries its schedule,
// whether it is switched on, when it next fires and how its last run ended.
// Authenticated with the OAuth token Claude Code already stores (see
// claudeauth.ts) — unofficial, so every failure degrades to an empty panel.
//
// Three things about this endpoint, each of which cost a release to learn:
//
// 1. The host must be api.anthropic.com. claude.ai sits behind a Cloudflare bot
//    challenge that answers every non-browser client with 403
//    `cf-mitigated: challenge`, signed in or not, so a desktop app can never
//    reach it, and this one does not try to talk its way past it.
// 2. `anthropic-version` is required. Without it the same request that works
//    returns 400, and on a neighbouring path 404 — which reads like a wrong URL
//    and sends you looking in the wrong place entirely.
// 3. This listing returns the *runs* of scheduled tasks, each tagged with the
//    `trigger_id` of the task that started it — not the tasks themselves. The
//    task records (cron expression, on/off, next fire) live at
//    /v1/code/triggers, which this host answers with 404 and the browser host
//    will not answer at all, so the panel is built from runs and says nothing
//    it cannot see. Runs are what "which loops are running" actually asks for.
const LISTING_URL =
  'https://api.anthropic.com/v1/code/sessions?only_trigger_sessions=true&limit=100&exclude_tags=-'
const API_VERSION = '2023-06-01'
/** Runs kept per task; the row shows the newest and pips the rest. */
const RUNS_PER_ROUTINE = 5
/** An `active` run older than this is treated as finished rather than live: the
 *  listing leaves a session active long after its work stops, and a row that
 *  claims to be running for hours is worse than one that says nothing. */
const ACTIVE_GRACE_MS = 15 * 60_000

/** Web page for a task and for a single run, so rows can be opened in Claude. */
const taskUrl = (id: string): string => `https://claude.ai/code/routines/${encodeURIComponent(id)}`
const runUrl = (id: string): string => `https://claude.ai/code/session/${encodeURIComponent(id)}`

// Scheduled tasks change on human timescales (a run starts at most hourly), so
// a 60s cache is plenty and keeps us far below any rate limit. Errors are cached
// briefly too, and a 429 parks the next request for the Retry-After window.
const CACHE_MS = 60_000
const ERROR_CACHE_MS = 15_000
const BACKOFF_MS = 300_000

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
 *
 * Nothing calls this today: the run listing the panel is built from carries no
 * cron, and the task record that does is on a path this host answers with 404.
 * It is kept, with its tests, for the day that record becomes reachable.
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
  // Statuses arrive as enum names like ROUTINE_RUN_STATUS_SUCCEEDED, so these
  // are substring tests rather than equality.
  if (s.includes('running') || s.includes('in_progress') || s === 'active' || s === 'working') {
    return 'running'
  }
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

/** Shape one entry of the trigger-session listing into a run. Every entry is a
 *  run; the `trigger_id` says which scheduled task started it. */
function toRun(src: Raw): { triggerId: string; title: string | null; run: RoutineRun } | null {
  const triggerId = pickString(src, ['trigger_id', 'triggerId'])
  const sessionId = pickString(src, ['id', 'session_id', 'sessionId'])
  if (!triggerId || !sessionId) return null

  const startedAt = iso(src.created_at ?? src.createdAt ?? src.started_at)
  const updatedAt =
    iso(src.last_event_at ?? src.lastEventAt ?? src.updated_at ?? src.updatedAt) ?? startedAt
  let outcome = toOutcome(pickString(src, ['status', 'status_bucket', 'state']), src)
  // A session stays `active` well past the end of its work, so a run only
  // counts as live while it is still being written to.
  if (outcome === 'running') {
    const last = updatedAt ? Date.parse(updatedAt) : NaN
    if (Number.isFinite(last) && Date.now() - last > ACTIVE_GRACE_MS) outcome = 'unknown'
  }

  return {
    triggerId,
    title: firstLine(pickString(src, ['title', 'status_line', 'name'])),
    run: { sessionId, outcome, startedAt, updatedAt, url: runUrl(sessionId) }
  }
}

/** Fold the run listing into one row per scheduled task, newest run first.
 *
 *  What a row can say is bounded by what the runs carry: the task's name is
 *  taken from its latest run's title, and its schedule, on/off state and next
 *  fire are simply absent — they live on the task record this host will not
 *  serve. The row renders without them rather than guessing at them. */
function groupRuns(listing: Raw[]): CloudRoutine[] {
  const at = (r: RoutineRun): number => (r.startedAt ? Date.parse(r.startedAt) || 0 : 0)
  const byTrigger = new Map<string, { title: string | null; runs: RoutineRun[] }>()

  for (const raw of listing) {
    const hit = toRun(raw)
    if (!hit) continue
    const entry = byTrigger.get(hit.triggerId) ?? { title: null, runs: [] }
    entry.runs.push(hit.run)
    // The newest run names the task, since that is the title the web page shows.
    if (!entry.title || at(hit.run) >= Math.max(...entry.runs.map(at))) {
      entry.title = hit.title ?? entry.title
    }
    byTrigger.set(hit.triggerId, entry)
  }

  const routines: CloudRoutine[] = []
  for (const [id, entry] of byTrigger) {
    const runs = entry.runs.sort((a, b) => at(b) - at(a))
    routines.push({
      id,
      name: entry.title ?? `Scheduled task ${id.slice(0, 12)}`,
      // Nothing in a run says whether its task is switched on, so a row never
      // claims it is off.
      enabled: true,
      triggers: ['schedule'],
      cron: null,
      schedule: null,
      timezone: null,
      nextRunAt: null,
      prompt: null,
      repo: null,
      url: taskUrl(id),
      runs: runs.slice(0, RUNS_PER_ROUTINE),
      running: runs.some((r) => r.outcome === 'running')
    })
  }
  // Live tasks first, then the most recently active.
  return routines.sort((a, b) => {
    if (a.running !== b.running) return a.running ? -1 : 1
    return at(b.runs[0] ?? ({} as RoutineRun)) - at(a.runs[0] ?? ({} as RoutineRun))
  })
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

/** Why a request didn't produce a listing — each wants a different answer from
 *  the panel, so they are never collapsed into one "refused" message. */
type Failure =
  /** 401: the token was rejected. Signing in again is the fix. */
  | 'signed-out'
  /** 403 + `cf-mitigated`: a bot challenge, which no token can satisfy. */
  | 'challenged'
  /** 429: throttled; the backoff window is already set. */
  | 'throttled'
  /** Any other non-OK status, or a transport error. */
  | 'error'

class ListingError extends Error {
  constructor(
    readonly failure: Failure,
    message: string
  ) {
    super(message)
  }
}

/** One GET against the trigger listing, with every failure named. */
async function fetchListing(token: string): Promise<Raw[]> {
  let res: Response
  try {
    res = await fetch(LISTING_URL, {
      headers: {
        Authorization: `Bearer ${token}`,
        'anthropic-beta': OAUTH_BETA,
        'anthropic-version': API_VERSION,
        Accept: 'application/json'
      }
    })
  } catch (err) {
    throw new ListingError('error', redactError(err))
  }

  if (res.status === 429) {
    const retry = Number(res.headers.get('retry-after'))
    backoffUntil = Date.now() + (Number.isFinite(retry) && retry > 0 ? retry * 1000 : BACKOFF_MS)
    throw new ListingError('throttled', 'Rate limited by Claude (429)')
  }
  if (res.status === 401) {
    throw new ListingError('signed-out', 'Claude Code is not signed in (401)')
  }
  if (res.status === 403) {
    // A browser-only host answers every non-browser client this way, token or
    // no token. It is not an auth failure and no sign-in clears it, so say so
    // rather than sending anyone hunting for a login screen.
    const challenged = res.headers.has('cf-mitigated')
    throw new ListingError(
      challenged ? 'challenged' : 'error',
      challenged
        ? 'Blocked by a browser check (403) — not a sign-in problem'
        : 'Request refused (403)'
    )
  }
  if (!res.ok) {
    // The API explains itself in the body; relay its message (only the
    // message, truncated) so a wrong path or a missing scope is diagnosable
    // from the app's own log instead of being guessed at.
    let detail = ''
    try {
      const body = (await res.text()).slice(0, 400)
      const parsed: unknown = JSON.parse(body)
      const err = isObj(parsed) && isObj(parsed.error) ? parsed.error : null
      detail = (err && pickString(err, ['message', 'type'])) || body.slice(0, 160)
    } catch {
      detail = ''
    }
    throw new ListingError(
      'error',
      `Request failed (${res.status})${detail ? `: ${detail}` : ''}`
    )
  }

  try {
    return toArray(await res.json())
  } catch (err) {
    throw new ListingError('error', redactError(err))
  }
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

    // One request per refresh: the runs come back in a single page and are
    // folded into a row per task here, with no per-task fan-out.
    const routines = groupRuns(listing)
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
