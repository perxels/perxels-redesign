import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { PostgrestError } from '@supabase/supabase-js'
import { markLost, parseNewStaff, type Ctx } from '../actions'
import { codeFor, diff, fromRow, toRow } from '../remote'
import type { CrmData, Lead, Staff } from '../types'

const admin: Staff = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Ada',
  email: 'ada@perxels.com',
  role: 'admin',
  branchId: null,
  active: true,
  createdAt: '2026-11-01T09:00:00.000Z',
  avatar: null,
}
const ctx: Ctx = { actor: admin, now: '2026-11-20T10:00:00.000Z' }

const lead: Lead = {
  id: 'lead-1',
  name: 'Tolu',
  phone: '08012345678',
  email: null,
  courseId: null,
  branchId: null,
  classId: null,
  source: 'instagram',
  campaignId: null,
  touchpoints: [],
  assignedTo: null,
  manualStage: 'enquiry',
  status: null,
  objectionId: null,
  joinReasonId: null,
  temperature: null,
  readiness: null,
  affordability: null,
  paymentPlan: null,
  occupation: null,
  cohort: null,
  enquiredAt: '2026-11-10T09:00:00.000Z',
  createdAt: '2026-11-10T09:00:00.000Z',
  loss: null,
  lossHistory: [],
  notes: '',
}

function data(): CrmData {
  return {
    branches: [],
    classes: [],
    answerOptions: [],
    courses: [],
    staff: [admin],
    leads: [structuredClone(lead)],
    calls: [],
    followUps: [
      { id: 'f-open', leadId: 'lead-1', assignedTo: null, dueOn: '2026-11-21', dueTime: null, note: '', doneAt: null, createdBy: admin.id, createdAt: ctx.now },
      { id: 'f-done', leadId: 'lead-1', assignedTo: null, dueOn: '2026-11-19', dueTime: null, note: '', doneAt: ctx.now, createdBy: admin.id, createdAt: ctx.now },
    ],
    payments: [],
    campaigns: [],
    expenses: [],
    events: [],
    registrations: [],
    eventCalls: [],
    activities: [],
    audit: [],
    groups: [],
    groupMembers: [],
    staffDays: [],
    attendeeLeads: [],
    attendeePayments: [],
    emailTemplates: [],
    eventEmails: [],
    contactTaps: [],
  }
}

describe('saving to Supabase', () => {
  it('finds nothing to write when nothing changed', () => {
    const before = data()
    assert.deepEqual(diff(before, structuredClone(before)), [])
  })

  it('sends only the changed fields of an edited row, so other people’s edits to other fields survive', () => {
    const before = data()
    const after = structuredClone(before)
    after.leads[0].notes = 'Prefers evenings'
    assert.deepEqual(diff(before, after), [{ kind: 'update', collection: 'leads', id: 'lead-1', fields: { notes: 'Prefers evenings' } }])
  })

  it('inserts parents before children and deletes after every other write', () => {
    const before = data()
    const after = structuredClone(before)
    const r = markLost(after, ctx, 'lead-1', 'not_ready', '')
    assert.equal(r.ok, true)
    const ops = diff(before, after)
    assert.deepEqual(
      ops.map((o) => `${o.kind}:${o.collection}`),
      ['insert:activities', 'insert:audit', 'update:leads', 'delete:followUps'],
    )
    const del = ops[3]
    assert.equal(del.kind === 'delete' && del.ids.join(), 'f-open')
  })

  it('maps fields to columns and back, normalising Postgres timestamps to the app’s form', () => {
    assert.deepEqual(toRow({ leadId: 'x', paymentPlan: 'two', touchpoints: [{ campaignId: null }] }), {
      lead_id: 'x',
      payment_plan: 'two',
      touchpoints: [{ campaignId: null }],
    })
    assert.deepEqual(fromRow({ enquired_at: '2026-11-10T09:00:00+00:00', due_on: '2026-11-21', loss_history: [] }), {
      enquiredAt: '2026-11-10T09:00:00.000Z',
      dueOn: '2026-11-21',
      lossHistory: [],
    })
  })

  it('explains database refusals with the codes the screens already show', () => {
    const err = (code: string, message: string) => new PostgrestError({ code, message, details: '', hint: '' })
    assert.equal(codeFor(err('23505', 'duplicate key value violates unique constraint "leads_phone_key"')), 'duplicate_lead')
    assert.equal(codeFor(err('23505', 'duplicate key value violates unique constraint "payments_reference_uidx"')), 'duplicate_reference')
    assert.equal(codeFor(err('42501', 'new row violates row-level security policy')), 'forbidden')
    assert.equal(codeFor(err('23514', 'check constraint')), 'invalid')
    assert.equal(codeFor(err('PGRST301', 'JWT expired')), 'save_failed')
  })
})

describe('new team accounts', () => {
  it('accepts a complete request and tidies it', () => {
    const r = parseNewStaff({ name: ' Bola ', email: 'Bola@Perxels.com ', role: 'sales', branchId: 'yaba', password: 'longenough' })
    assert.deepEqual(r, { ok: true, value: { name: 'Bola', email: 'bola@perxels.com', role: 'sales', branchId: null, password: 'longenough' } })
  })

  it('refuses short passwords, unknown roles, branch managers without a branch and non-objects', () => {
    const base = { name: 'Bola', email: 'bola@perxels.com', role: 'sales', branchId: null, password: 'longenough' }
    assert.deepEqual(parseNewStaff({ ...base, password: 'short' }), { ok: false, code: 'weak_password', ref: undefined })
    assert.equal(parseNewStaff({ ...base, role: 'owner' }).ok, false)
    assert.equal(parseNewStaff({ ...base, role: 'branch_manager' }).ok, false)
    assert.equal(parseNewStaff('not an object').ok, false)
  })
})
