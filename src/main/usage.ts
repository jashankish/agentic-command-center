import { watch, type FSWatcher } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import type { ClaudeUsage, UsageWindow } from '../shared/types'
import {
  CREDENTIALS_FILE,
  OAUTH_BETA,
  credentialFingerprint,
  isExpired,
  readCredentials
} from './claudeauth'
import { redactError } from './redact'

// Claude Code's `/usage` data comes from this undocumented OAuth endpoint. It is
// authenticated with the same OAuth access token Claude Code stores in the macOS
// Keychain. This is unofficial and may change — every failure degrades gracefully.
const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'

const EMPTY: UsageWindow = { utilization: 0, resetsAt: null }

// The usage endpoint rate-limits (429) aggressive polling, so keep our request
// rate low: a 2-minute cache, concurrent-call coalescing, and a backoff after a
// 429. Usage windows (5h / 7d) move slowly, so this is plenty fresh.
const CACHE_MS = 120_000
let cache: { at: number; value: ClaudeUsage } | null = null
// Last successful result — shown instead of an error when a refresh is
// throttled, so a transient 429 doesn't blank the widget.
let lastGood: ClaudeUsage | null = null
// While rate-limited, don't hit the endpoint again until this time.
let backoffUntil = 0
// Coalesce concurrent callers (e.g. React StrictMode's double mount) onto one
// in-flight request instead of firing several at once.
let inflight: Promise<ClaudeUsage> | null = null
// Poll the credential store faster while the widget is showing an error — the
// user may be signing in to Claude Code right now.
let lastResultHadError = false

const CREDENTIAL_POLL_OK_MS = 60_000
const CREDENTIAL_POLL_ERR_MS = 15_000
const CREDENTIAL_DEBOUNCE_MS = 200

/** Drop cached usage so the next fetch re-reads credentials from Keychain/file. */
export function invalidateUsageCache(): void {
  cache = null
  lastGood = null
  backoffUntil = 0
}

/** Map a usage window object; returns null when the API omits it (e.g. null seven_day_opus). */
function toWindow(raw: unknown): UsageWindow | null {
  if (!raw || typeof raw !== 'object') return null
  const w = raw as { utilization?: number; resets_at?: string }
  return {
    utilization: Math.round(typeof w.utilization === 'number' ? w.utilization : 0),
    resetsAt: w.resets_at ?? null
  }
}

export async function getClaudeUsage(): Promise<ClaudeUsage> {
  const now = Date.now()
  if (cache && now - cache.at < CACHE_MS) return cache.value
  // While backing off from a 429, serve the last good data without refetching.
  if (now < backoffUntil && lastGood) return { ...lastGood }
  if (inflight) return inflight

  inflight = (async () => {
    const result = await fetchUsage()
    lastResultHadError = !!result.error
    if (!result.error) {
      lastGood = result
      cache = { at: Date.now(), value: result }
      return result
    }
    // On error, prefer the last good snapshot so the widget doesn't flicker to
    // "unavailable" on a transient throttle; cache it briefly to ease the rate.
    if (lastGood) {
      cache = { at: Date.now(), value: lastGood }
      return { ...lastGood }
    }
    cache = { at: Date.now(), value: result }
    return result
  })().finally(() => {
    inflight = null
  })

  return inflight
}

async function fetchUsage(): Promise<ClaudeUsage> {
  try {
    const creds = await readCredentials()
    const { accessToken } = creds

    // We don't implement token refresh — if Claude Code's token has expired, point
    // the user back to Claude Code (running it refreshes the Keychain token).
    if (isExpired(creds)) {
      return { session: EMPTY, weekly: EMPTY, weeklyOpus: EMPTY, error: 'stale' }
    }

    const res = await fetch(USAGE_URL, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'anthropic-beta': OAUTH_BETA,
        'Content-Type': 'application/json'
      }
    })
    if (res.status === 429) {
      // Honor Retry-After (seconds) when present; otherwise back off 5 minutes.
      const retry = Number(res.headers.get('retry-after'))
      backoffUntil = Date.now() + (Number.isFinite(retry) && retry > 0 ? retry * 1000 : 300_000)
      throw new Error('Usage request failed (429 — rate limited)')
    }
    if (!res.ok) throw new Error(`Usage request failed (${res.status})`)

    const data = (await res.json()) as Record<string, unknown>
    return {
      session: toWindow(data.five_hour) ?? EMPTY,
      weekly: toWindow(data.seven_day) ?? EMPTY,
      weeklyOpus: toWindow(data.seven_day_opus)
    }
  } catch (err) {
    const message = redactError(err)
    // Surfaced (redacted) so the real failure cause is diagnosable from logs and
    // the widget tooltip — never contains the token (redactError scrubs secrets).
    console.error('[usage] unavailable:', message)
    return { session: EMPTY, weekly: EMPTY, weeklyOpus: EMPTY, error: message }
  }
}

/**
 * Watch Claude Code's credential store and push when the OAuth token changes.
 * On macOS the token lives in Keychain (no fs events), so we poll; the file
 * fallback is fs.watch'ed when present. Returns a cleanup function.
 */
export function initUsageCredentialWatch(onChange: () => void): () => void {
  let lastFp: string | null | undefined
  let debounce: ReturnType<typeof setTimeout> | null = null
  let pollTimer: ReturnType<typeof setInterval> | null = null
  const watchers: FSWatcher[] = []

  const schedulePoll = (): void => {
    if (pollTimer) clearInterval(pollTimer)
    pollTimer = setInterval(
      () => void check(),
      lastResultHadError ? CREDENTIAL_POLL_ERR_MS : CREDENTIAL_POLL_OK_MS
    )
  }

  const notify = (): void => {
    invalidateUsageCache()
    onChange()
    schedulePoll()
  }

  const check = async (): Promise<void> => {
    const fp = await credentialFingerprint()
    if (lastFp === undefined) {
      lastFp = fp
      return
    }
    if (fp !== lastFp) {
      lastFp = fp
      notify()
    }
  }

  const onFsEvent = (): void => {
    if (debounce) clearTimeout(debounce)
    debounce = setTimeout(() => void check(), CREDENTIAL_DEBOUNCE_MS)
  }

  try {
    watchers.push(watch(CREDENTIALS_FILE, onFsEvent))
  } catch {
    // File may not exist yet (macOS Keychain-only installs).
  }
  try {
    watchers.push(
      watch(join(homedir(), '.claude'), (_type, name) => {
        if (name === '.credentials.json') onFsEvent()
      })
    )
  } catch {
    // ~/.claude may not exist before first Claude Code run.
  }

  void check()
  schedulePoll()

  return () => {
    if (debounce) clearTimeout(debounce)
    if (pollTimer) clearInterval(pollTimer)
    for (const w of watchers) w.close()
  }
}
