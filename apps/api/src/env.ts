import type { D1Database, R2Bucket } from '@cloudflare/workers-types'
import type { Context } from 'hono'

export interface Env {
  DB: D1Database
  FILES: R2Bucket
  /** Signs session cookies. */
  SESSION_SECRET?: string
  GITHUB_CLIENT_ID?: string
  GITHUB_CLIENT_SECRET?: string
  /** Lets the ladder runner read code and upload results. */
  LADDER_TOKEN?: string
  /** "true" only in local development. Allows signing in as anyone. */
  DEV_LOGIN?: string
  /** Server secret for keyed HMAC-SHA256 of verified college emails. */
  COLLEGE_EMAIL_HMAC_SECRET?: string
}
export type App = { Bindings: Env }
export type Ctx = Context<App>

export const GAME = 'snake-royale'
export const DAY = 86_400_000

/** An error the person using the site should read. */
export class Problem extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 503
  constructor(status: Problem['status'], message: string) {
    super(message)
    this.status = status
  }
}
