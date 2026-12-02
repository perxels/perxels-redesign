import type { NextApiRequest, NextApiResponse } from 'next'
import { MIN_PASSWORD, parseNewStaff } from '@/lib/sales/actions'
import { fromRow } from '@/lib/sales/remote'
import { adminClient, reply, requireAdmin } from '@/lib/sales/server'
import { LABELS } from '@/lib/sales/types'

// Team accounts need a Supabase Auth user beside the staff row, which takes the
// secret key, so admins create accounts and reset passwords through here.
//   POST  { name, email, role, branchId, password }  -> the new staff row
//   PATCH { id, password }                           -> sets that person's password

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST' && req.method !== 'PATCH') return res.status(405).json({ ok: false, code: 'invalid' })
  const caller = await requireAdmin(req)
  if (!caller.ok) return reply(res, caller)
  return req.method === 'POST' ? create(req, res, caller.value) : setPassword(req, res, caller.value)
}

async function audit(by: string, entityId: string, action: string, detail: string) {
  const { error } = await adminClient()
    .from('audit')
    .insert({ id: crypto.randomUUID(), at: new Date().toISOString(), by, entity: 'staff', entity_id: entityId, action, detail })
  // The account change already happened; a missing history line is logged rather than undoing it.
  if (error) console.error('sales staff: writing the audit line failed', entityId, error.code, error.message)
}

async function create(req: NextApiRequest, res: NextApiResponse, by: string) {
  const input = parseNewStaff(req.body)
  if (!input.ok) return reply(res, input)
  const { name, email, role, branchId, password } = input.value
  const db = adminClient()

  const created = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name } })
  if (created.error || !created.data.user) {
    if (created.error?.code !== 'email_exists') console.error('sales staff: creating the auth user failed', created.error?.code, created.error?.message)
    return reply(res, { ok: false, code: created.error?.code === 'email_exists' ? 'duplicate_email' : 'save_failed' })
  }
  const id = created.data.user.id

  const { data: row, error } = await db.from('staff').insert({ id, name, email, role, branch_id: branchId }).select().single()
  if (error || !row) {
    const { error: undoError } = await db.auth.admin.deleteUser(id)
    if (undoError) console.error('sales staff: removing the unused auth user failed', id, undoError.message)
    console.error('sales staff: creating the staff row failed', error?.code, error?.message)
    return reply(res, { ok: false, code: error?.code === '23503' ? 'not_found' : 'save_failed' })
  }
  await audit(by, id, 'created', `${name}, ${LABELS.role[role]}`)
  return reply(res, { ok: true, value: fromRow(row) })
}

async function setPassword(req: NextApiRequest, res: NextApiResponse, by: string) {
  const body: unknown = req.body
  const id = typeof body === 'object' && body !== null && 'id' in body && typeof body.id === 'string' ? body.id : null
  const password = typeof body === 'object' && body !== null && 'password' in body && typeof body.password === 'string' ? body.password : ''
  if (!id) return reply(res, { ok: false, code: 'invalid' })
  if (password.length < MIN_PASSWORD) return reply(res, { ok: false, code: 'weak_password' })

  const db = adminClient()
  // Only CRM accounts: this route must not reach other users in the same Supabase project.
  const { data: staff, error: findError } = await db.from('staff').select('id').eq('id', id).maybeSingle()
  if (findError) {
    console.error('sales staff: looking up the account failed', findError.code, findError.message)
    return reply(res, { ok: false, code: 'save_failed' })
  }
  if (!staff) return reply(res, { ok: false, code: 'not_found' })

  const { error } = await db.auth.admin.updateUserById(id, { password })
  if (error) {
    console.error('sales staff: setting the password failed', id, error.code, error.message)
    return reply(res, { ok: false, code: error.code === 'weak_password' ? 'weak_password' : 'save_failed' })
  }
  await audit(by, id, 'password set', '')
  return reply(res, { ok: true, value: undefined })
}
