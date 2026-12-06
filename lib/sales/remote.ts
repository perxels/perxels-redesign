import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js'
import type { ErrorCode, Result } from './actions'
import type { CrmData } from './types'

// Moves CrmData between the browser and Supabase. Actions keep running on a
// local draft (lib/sales/actions.ts); `diff` turns "before" and "after" into
// row writes, and `push` sends them. Table columns are the snake_case of the
// TypeScript fields (supabase/migrations/*_sales_crm.sql), nested values are jsonb.

/** Loaded through database functions, never written: see crm_attendee_leads in the migrations. */
type FromFunctions = 'attendeeLeads' | 'attendeePayments'
/**
 * Tables loaded here but never saved by `diff`: sent emails are written by the send API with
 * the secret key, and taps go straight to the database (SalesStore.recordContact).
 */
type WrittenElsewhere = 'eventEmails' | 'contactTaps'

export type Collection = Exclude<keyof CrmData, FromFunctions | WrittenElsewhere>

interface TableSpec {
  table: string
  /** Load order; the screens rely on it (activity oldest first, audit newest first). */
  order: string
  ascending: boolean
}

const READ_ONLY_TABLES: Record<WrittenElsewhere, TableSpec> = {
  eventEmails: { table: 'event_emails', order: 'sent_at', ascending: true },
  contactTaps: { table: 'contact_taps', order: 'at', ascending: true },
}

const TABLES: Record<Collection, TableSpec> = {
  branches: { table: 'branches', order: 'name', ascending: true },
  classes: { table: 'branch_classes', order: 'name', ascending: true },
  answerOptions: { table: 'answer_options', order: 'position', ascending: true },
  courses: { table: 'courses', order: 'name', ascending: true },
  staff: { table: 'staff', order: 'created_at', ascending: true },
  campaigns: { table: 'campaigns', order: 'starts_on', ascending: true },
  events: { table: 'events', order: 'date', ascending: true },
  leads: { table: 'leads', order: 'created_at', ascending: true },
  calls: { table: 'calls', order: 'at', ascending: true },
  followUps: { table: 'follow_ups', order: 'created_at', ascending: true },
  payments: { table: 'payments', order: 'recorded_at', ascending: true },
  expenses: { table: 'expenses', order: 'recorded_at', ascending: true },
  registrations: { table: 'registrations', order: 'registered_at', ascending: true },
  eventCalls: { table: 'event_calls', order: 'at', ascending: true },
  activities: { table: 'activities', order: 'at', ascending: true },
  audit: { table: 'audit', order: 'at', ascending: false },
  groups: { table: 'whatsapp_groups', order: 'created_at', ascending: true },
  groupMembers: { table: 'group_members', order: 'joined_at', ascending: true },
  staffDays: { table: 'staff_days', order: 'day', ascending: true },
  emailTemplates: { table: 'email_templates', order: 'created_at', ascending: true },
}

/** Parents before children, so foreign keys hold while inserting; deletes run in reverse. */
const WRITE_ORDER: readonly Collection[] = [
  'branches',
  'classes',
  'answerOptions',
  'courses',
  'staff',
  'campaigns',
  'events',
  'leads',
  'calls',
  'followUps',
  'payments',
  'expenses',
  'registrations',
  'eventCalls',
  'groups',
  'groupMembers',
  'activities',
  'audit',
  'staffDays',
  'emailTemplates',
]

// PostgREST's default row cap per response; larger tables are read in pages.
const PAGE = 1000
const INSERT_CHUNK = 500

type Fields = Record<string, unknown>

// Every CRM row is a plain JSON object (no classes, no methods), so reading it
// as a string-keyed record is exact.
const fieldsOf = (row: object): Fields => row as Fields

const toSnake = (key: string) => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)
const toCamel = (key: string) => key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())

export function toRow(fields: Fields): Fields {
  const out: Fields = {}
  for (const [k, v] of Object.entries(fields)) out[toSnake(k)] = v
  return out
}

// Postgres returns timestamps as "…+00:00"; the app writes and compares
// JavaScript's "…Z" form, so mixed formats would sort wrongly as strings.
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/

export function fromRow(row: Fields): Fields {
  const out: Fields = {}
  for (const [k, v] of Object.entries(row)) {
    out[toCamel(k)] = typeof v === 'string' && TIMESTAMP.test(v) ? new Date(v).toISOString() : v
  }
  return out
}

// Loading ----------------------------------------------------------------------------

async function fetchTable(client: SupabaseClient, spec: TableSpec): Promise<Fields[] | PostgrestError> {
  return fetchPages((from, to) =>
    client.from(spec.table).select('*').order(spec.order, { ascending: spec.ascending }).order('id').range(from, to),
  )
}

/** A set-returning database function, read in pages like a table (PostgREST caps it the same way). */
async function fetchFunction(client: SupabaseClient, fn: string): Promise<Fields[] | PostgrestError> {
  return fetchPages((from, to) => client.rpc(fn).select('*').order('id').range(from, to))
}

async function fetchPages(
  request: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: PostgrestError | null }>,
): Promise<Fields[] | PostgrestError> {
  const rows: Fields[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await request(from, from + PAGE - 1)
    if (error) return error
    const page: unknown[] = data ?? []
    for (const r of page) if (typeof r === 'object' && r !== null) rows.push(fromRow(fieldsOf(r)))
    if (page.length < PAGE) return rows
  }
}

/** Everything the signed-in user may see. Row-level security does the filtering. */
export async function fetchAll(client: SupabaseClient): Promise<Result<CrmData>> {
  const entries = await Promise.all([
    ...WRITE_ORDER.map(async (c) => [c, await fetchTable(client, TABLES[c])] as const),
    (async () => ['eventEmails', await fetchTable(client, READ_ONLY_TABLES.eventEmails)] as const)(),
    (async () => ['contactTaps', await fetchTable(client, READ_ONLY_TABLES.contactTaps)] as const)(),
    (async () => ['attendeeLeads', await fetchFunction(client, 'crm_attendee_leads')] as const)(),
    (async () => ['attendeePayments', await fetchFunction(client, 'crm_attendee_payments')] as const)(),
  ])
  const data: Fields = {}
  for (const [c, rows] of entries) {
    if (!Array.isArray(rows)) return { ok: false, code: 'load_failed' }
    data[c] = rows
  }
  // The migration's columns, types and check constraints mirror CrmData field
  // for field (the two functions' result columns too), so rows the database
  // accepted already have these shapes.
  return { ok: true, value: data as unknown as CrmData }
}

// Saving -----------------------------------------------------------------------------

export type Op =
  | { kind: 'insert'; collection: Collection; rows: Fields[] }
  | { kind: 'update'; collection: Collection; id: string; fields: Fields }
  | { kind: 'delete'; collection: Collection; ids: string[] }

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** The row writes that turn `prev` into `next`. Updates carry only the changed fields, so two people editing different fields of one lead do not overwrite each other. */
export function diff(prev: CrmData, next: CrmData): Op[] {
  const inserts: Op[] = []
  const updates: Op[] = []
  const deletes: Op[] = []
  for (const collection of WRITE_ORDER) {
    const before = new Map<string, Fields>()
    for (const row of prev[collection]) before.set(row.id, fieldsOf(row))
    const added: Fields[] = []
    const kept = new Set<string>()
    for (const row of next[collection]) {
      const after = fieldsOf(row)
      const old = before.get(row.id)
      kept.add(row.id)
      if (!old) {
        added.push(after)
        continue
      }
      if (same(old, after)) continue
      const fields: Fields = {}
      for (const key of Array.from(new Set([...Object.keys(old), ...Object.keys(after)]))) {
        if (!same(old[key], after[key])) fields[key] = after[key] ?? null
      }
      updates.push({ kind: 'update', collection, id: row.id, fields })
    }
    if (added.length) inserts.push({ kind: 'insert', collection, rows: added })
    const removed = Array.from(before.keys()).filter((id) => !kept.has(id))
    if (removed.length) deletes.unshift({ kind: 'delete', collection, ids: removed })
  }
  return [...inserts, ...updates, ...deletes]
}

/** Database refusals as the codes screens already explain. Constraint names come from the migration. */
export function codeFor(error: PostgrestError): ErrorCode {
  const text = `${error.message} ${error.details ?? ''}`
  if (error.code === 'P0001' && text.includes('email_templates_limit')) return 'template_limit'
  if (error.code === '23505') {
    if (text.includes('leads_phone_key')) return 'duplicate_lead'
    if (text.includes('payments_reference_uidx')) return 'duplicate_reference'
    if (text.includes('registrations_event_id_phone_key')) return 'already_registered'
    if (text.includes('staff_email_key')) return 'duplicate_email'
    if (text.includes('group_members_group_id_lead_id_key')) return 'already_in_group'
    return 'invalid'
  }
  if (error.code === '42501') return 'forbidden'
  if (error.code === '23503') return text.includes('registrations_event_id_fkey') ? 'event_has_attendees' : 'not_found'
  if (error.code.startsWith('22') || error.code.startsWith('23')) return 'invalid'
  return 'save_failed'
}

/** Sends the writes in order and stops at the first refusal. */
export async function push(client: SupabaseClient, ops: Op[]): Promise<Result> {
  for (const op of ops) {
    const table = TABLES[op.collection].table
    if (op.kind === 'insert') {
      for (let i = 0; i < op.rows.length; i += INSERT_CHUNK) {
        const { error } = await client.from(table).insert(op.rows.slice(i, i + INSERT_CHUNK).map(toRow))
        if (error) return { ok: false, code: codeFor(error) }
      }
    } else if (op.kind === 'update') {
      const { data, error } = await client.from(table).update(toRow(op.fields)).eq('id', op.id).select('id')
      if (error) return { ok: false, code: codeFor(error) }
      // Row-level security skips rows it hides instead of erroring: no row back
      // means someone else changed or reassigned it since this page loaded.
      if (!data || data.length === 0) return { ok: false, code: 'stale' }
    } else {
      const { error } = await client.from(table).delete().in('id', op.ids)
      if (error) return { ok: false, code: codeFor(error) }
    }
  }
  return { ok: true, value: undefined }
}
