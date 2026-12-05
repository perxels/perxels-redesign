import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { NextApiRequest, NextApiResponse } from 'next'
import type { ErrorCode, Result } from './actions'
import type { Role } from './types'

// Server-only. The secret key bypasses row-level security, so it is used only
// in API routes, and only after the caller has been checked.

let admin: SupabaseClient | null = null

export function adminClient(): SupabaseClient {
  if (admin) return admin
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SECRET_KEY
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY must be set on the server')
  admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  return admin
}

const STATUS: Partial<Record<ErrorCode, number>> = {
  forbidden: 403,
  not_found: 404,
  duplicate_email: 409,
  invalid: 400,
  weak_password: 400,
  unknown_placeholder: 400,
  daily_limit: 429,
  save_failed: 500,
  email_not_configured: 503,
  email_failed: 502,
}

/** API replies are always a Result, so the browser branches on `code` and never sees raw errors. */
export function reply<T>(res: NextApiResponse, result: Result<T>) {
  res.status(result.ok ? 200 : STATUS[result.code] ?? 400).json(result)
}

/** The caller's staff id and role when their bearer token belongs to an active account with one of `roles`. */
export async function requireRole(req: NextApiRequest, roles: readonly Role[]): Promise<Result<{ id: string; role: Role }>> {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1]
  if (!token) return { ok: false, code: 'forbidden' }
  const db = adminClient()
  const { data: user, error } = await db.auth.getUser(token)
  if (error || !user.user) return { ok: false, code: 'forbidden' }
  const { data: staff, error: staffError } = await db.from('staff').select('role, active').eq('id', user.user.id).maybeSingle()
  if (staffError) {
    console.error('sales: reading the caller’s staff row failed', staffError.code, staffError.message)
    return { ok: false, code: 'save_failed' }
  }
  const role = staff ? roles.find((r) => r === staff.role) : undefined
  if (!staff || !role || staff.active !== true) return { ok: false, code: 'forbidden' }
  return { ok: true, value: { id: user.user.id, role } }
}

/** The caller's staff id when their bearer token belongs to an active admin. */
export async function requireAdmin(req: NextApiRequest): Promise<Result<string>> {
  const r = await requireRole(req, ['admin'])
  return r.ok ? { ok: true, value: r.value.id } : r
}
