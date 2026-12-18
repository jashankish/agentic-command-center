import { execFile } from 'child_process'
import { readFile } from 'fs/promises'
import { homedir } from 'os'
import { join } from 'path'
import { promisify } from 'util'
import { redactError } from './redact'

const execFileAsync = promisify(execFile)

/** The Keychain generic-password item Claude Code writes its credentials to. */
const KEYCHAIN_SERVICE = 'Claude Code-credentials'

/** File-based fallback store, used on some platforms/versions. */
export const CREDENTIALS_FILE = join(homedir(), '.claude', '.credentials.json')

/** Beta header every OAuth-authenticated Anthropic endpoint still expects. */
export const OAUTH_BETA = 'oauth-2025-04-20'

export interface OauthCreds {
  accessToken: string
  expiresAt?: number
}

/**
 * Read and parse Claude Code's OAuth credentials. Tries the macOS Keychain
 * first, then falls back to the file-based store `~/.claude/.credentials.json`
 * (used on some platforms/versions, and a safety net if an update moves the
 * credential out of the Keychain). The error surfaced names which path failed.
 *
 * Shared by every feature that speaks to Claude's own API on the signed-in
 * user's behalf — the quota bars and the scheduled-task list.
 */
export async function readCredentials(): Promise<OauthCreds> {
  let parsed: Record<string, unknown> | undefined
  let keychainError: unknown
  try {
    const { stdout } = await execFileAsync('/usr/bin/security', [
      'find-generic-password',
      '-s',
      KEYCHAIN_SERVICE,
      '-w'
    ])
    parsed = JSON.parse(stdout.trim())
  } catch (err) {
    keychainError = err
    try {
      parsed = JSON.parse(await readFile(CREDENTIALS_FILE, 'utf8'))
    } catch {
      // Neither store worked — report the original Keychain failure, which is
      // the more informative one on macOS.
      throw new Error(`Keychain read failed: ${redactError(keychainError)}`)
    }
  }

  if (!parsed) throw new Error('No Claude credentials found')
  const oauth = (parsed.claudeAiOauth ?? parsed) as Record<string, unknown>
  if (!oauth || typeof oauth.accessToken !== 'string') {
    throw new Error('No Claude OAuth token found in credentials')
  }
  return {
    accessToken: oauth.accessToken,
    expiresAt: typeof oauth.expiresAt === 'number' ? oauth.expiresAt : undefined
  }
}

/** True when Claude Code's stored token has passed its expiry. */
export function isExpired(creds: OauthCreds): boolean {
  return typeof creds.expiresAt === 'number' && Date.now() > creds.expiresAt
}

/** Cheap fingerprint of the active OAuth token — used to detect /login and
 *  periodic refreshes without storing the token itself. */
export async function credentialFingerprint(): Promise<string | null> {
  try {
    const { accessToken, expiresAt } = await readCredentials()
    return `${expiresAt ?? 0}:${accessToken.length}:${accessToken.slice(-8)}`
  } catch {
    return null
  }
}
