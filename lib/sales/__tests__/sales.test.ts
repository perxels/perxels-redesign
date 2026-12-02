import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  addGroupMember,
  addLead,
  logCall,
  markLost,
  recordPayment,
  recoverLead,
  registerForEvent,
  removeGroupMember,
  reviewPayment,
  saveGroup,
  updateStaff,
  type Ctx,
} from '../actions'
import { attentionFor, firstCallStatus, memberRows, schoolFeeWatch, slotFeeWatch, teamHealth } from '../attention'
import { UNLABELLED_COLUMNS, commitImport, guessMapping, parseDate, prepareRows, type Mapping } from '../import'
import { normalizePhone } from '../phone'
import {
  buildIndex,
  deriveStage,
  eventStats,
  funnel,
  isUntouched,
  monthRange,
  potentialVsActual,
  presenceOf,
  recoveryHistory,
  staffPerformance,
  verifiedTotals,
} from '../selectors'
import type { CrmData, Lead, Payment, Staff } from '../types'

const admin: Staff = { id: 'a', name: 'Admin', email: 'a@example.com', role: 'admin', branchId: null, active: true, createdAt: '2026-01-01T00:00:00Z' }
const seller: Staff = { ...admin, id: 's', name: 'Seller', email: 's@example.com', role: 'sales' }
const ctx: Ctx = { actor: admin, now: '2026-11-20T10:00:00.000Z' }

function data(): CrmData {
  return {
    branches: [{ id: 'yaba', name: 'Yaba' }],
    courses: [{ id: 'uiux', name: 'UI/UX Design', slotFee: 10000, schoolFee: 200000 }],
    // Copies, so a test that edits an account cannot change it for the tests after it.
    staff: [{ ...admin }, { ...seller }],
    leads: [],
    calls: [],
    followUps: [],
    payments: [],
    campaigns: [],
    expenses: [],
    events: [],
    registrations: [],
    activities: [],
    audit: [],
    groups: [],
    groupMembers: [],
    staffDays: [],
  }
}

function lead(d: CrmData, phone = '08031234567'): Lead {
  const r = addLead(d, ctx, {
    name: 'Ada Obi',
    phone,
    email: null,
    courseId: 'uiux',
    branchId: 'yaba',
    source: 'instagram',
    campaignId: null,
    assignedTo: 's',
    cohort: null,
    enquiredAt: '2026-11-01T09:00:00.000Z',
    notes: '',
    readiness: null,
    affordability: null,
    paymentPlan: null,
    occupation: null,
  })
  assert.ok(r.ok)
  return r.value
}

function payment(over: Partial<Payment>): Payment {
  return {
    id: crypto.randomUUID(),
    leadId: 'x',
    kind: 'slot_fee',
    amount: 10000,
    paidOn: '2026-11-05',
    reference: crypto.randomUUID(),
    cohort: null,
    courseStartsOn: null,
    status: 'verified',
    recordedBy: 'a',
    recordedAt: '',
    reviewedBy: null,
    reviewedAt: null,
    rejectReason: '',
    ...over,
  }
}

describe('phone numbers', () => {
  it('maps every Nigerian spelling of one number to one profile key', () => {
    for (const raw of ['08031234567', '8031234567', '2348031234567', '+234 803 123 4567', '0803-123-4567'])
      assert.equal(normalizePhone(raw), '08031234567')
  })
  it('refuses strings too short to be a number', () => {
    assert.equal(normalizePhone('12-34'), null)
  })
})

describe('revenue counts verified payments only', () => {
  it('ignores pending and rejected payments', () => {
    const totals = verifiedTotals([
      payment({ leadId: 'x', status: 'verified' }),
      payment({ leadId: 'x', status: 'pending' }),
      payment({ leadId: 'x', status: 'rejected' }),
    ])
    assert.equal(totals.get('x')?.slot, 10000)
  })
  it('enrols only once slot plus school fees cover the course fee', () => {
    const d = data()
    const l = lead(d)
    const course = d.courses[0]
    assert.equal(deriveStage(l, undefined, course), 'enquiry')
    assert.equal(deriveStage(l, { slot: 10000, school: 0, firstSlotOn: 'x', firstSchoolOn: null }, course), 'slot_fee')
    assert.equal(deriveStage(l, { slot: 10000, school: 90000, firstSlotOn: 'x', firstSchoolOn: 'x' }, course), 'school_fee')
    assert.equal(deriveStage(l, { slot: 10000, school: 190000, firstSlotOn: 'x', firstSchoolOn: 'x' }, course), 'enrolled')
    assert.equal(
      deriveStage(l, { slot: 10000, school: 190000, firstSlotOn: 'x', firstSchoolOn: 'x' }, { ...course, schoolFee: null }),
      'school_fee',
    )
  })
})

describe('duplicate prevention', () => {
  it('refuses a second lead with the same number in another format', () => {
    const d = data()
    const first = lead(d)
    const again = addLead(d, ctx, { ...first, phone: '+234 803 123 4567', notes: '' })
    assert.deepEqual(again, { ok: false, code: 'duplicate_lead', ref: first.id })
    assert.equal(d.leads.length, 1)
  })
  it('refuses a payment whose reference is already recorded, unless that one was rejected', () => {
    const d = data()
    const l = lead(d)
    const input = { leadId: l.id, kind: 'slot_fee' as const, amount: 10000, paidOn: '2026-11-05', reference: 'TRF-1', courseStartsOn: '2027-01-12' }
    const first = recordPayment(d, ctx, input)
    assert.ok(first.ok)
    assert.equal(recordPayment(d, ctx, { ...input, reference: ' trf-1 ', paidOn: '2026-11-06' }).ok, false)
    assert.equal(recordPayment(d, ctx, { ...input, reference: 'TRF-2' }).ok, false, 'same lead, kind, amount and day')
    assert.ok(reviewPayment(d, ctx, first.value.id, 'rejected', 'Not on statement').ok)
    assert.ok(recordPayment(d, ctx, input).ok)
  })
  it('reviews a payment once', () => {
    const d = data()
    const l = lead(d)
    const p = recordPayment(d, ctx, { leadId: l.id, kind: 'slot_fee', amount: 10000, paidOn: '2026-11-05', reference: 'R', courseStartsOn: '2027-01-12' })
    assert.ok(p.ok)
    assert.ok(reviewPayment(d, ctx, p.value.id, 'verified', '').ok)
    assert.deepEqual(reviewPayment(d, ctx, p.value.id, 'rejected', 'late'), { ok: false, code: 'not_pending', ref: undefined })
  })
  it('lets only verifiers verify', () => {
    const d = data()
    const l = lead(d)
    const p = recordPayment(d, ctx, { leadId: l.id, kind: 'slot_fee', amount: 10000, paidOn: '2026-11-05', reference: 'R', courseStartsOn: '2027-01-12' })
    assert.ok(p.ok)
    assert.equal(reviewPayment(d, { ...ctx, actor: seller }, p.value.id, 'verified', '').ok, false)
  })
})

describe('loss and recovery', () => {
  it('keeps the original loss when a lead is recovered', () => {
    const d = data()
    const l = lead(d)
    d.followUps.push({ id: 'f', leadId: l.id, assignedTo: 's', dueOn: '2026-11-10', note: '', doneAt: null, createdBy: 'a', createdAt: '' })
    assert.ok(markLost(d, ctx, l.id, 'affordability', 'Next batch').ok)
    assert.equal(d.followUps.length, 0, 'open follow-ups close with the loss')
    assert.ok(recoverLead(d, { ...ctx, now: '2026-11-25T10:00:00.000Z' }, l.id).ok)
    const stored = d.leads[0]
    assert.equal(stored.loss, null)
    assert.equal(stored.lossHistory.length, 1)
    assert.equal(stored.lossHistory[0].reason, 'affordability')
    assert.equal(stored.lossHistory[0].stage, 'enquiry')
    d.payments.push(payment({ leadId: l.id, paidOn: '2026-11-26' }), payment({ leadId: l.id, paidOn: '2026-11-01' }))
    const [rec] = recoveryHistory(buildIndex(d), d.leads)
    assert.equal(rec.paidSince, 10000, 'only money after recovery counts toward it')
  })
})

describe('funnel and staff credit', () => {
  it('counts each step cumulatively', () => {
    const d = data()
    const a = lead(d, '08030000001')
    lead(d, '08030000002')
    d.leads[1].manualStage = 'whatsapp'
    d.payments.push(payment({ leadId: a.id }))
    const steps = funnel(buildIndex(d), d.leads)
    assert.deepEqual(
      steps.map((s) => s.reached),
      [2, 2, 2, 1, 0, 0],
    )
    assert.equal(steps[3].fromPrevious, 0.5)
  })
  it('credits one slot-fee conversion per lead, however many slot payments it has', () => {
    const d = data()
    const a = lead(d)
    d.payments.push(payment({ leadId: a.id, paidOn: '2026-11-05' }), payment({ leadId: a.id, paidOn: '2026-11-07' }))
    const [row] = staffPerformance(buildIndex(d), monthRange('2026-11'), '2026-11-20')
    assert.equal(row.staff.id, 's')
    assert.equal(row.slotFees, 1)
  })
})

describe('accounts', () => {
  it('never removes the last active admin', () => {
    const d = data()
    assert.deepEqual(updateStaff(d, ctx, 'a', { active: false }), { ok: false, code: 'forbidden', ref: undefined })
    assert.deepEqual(updateStaff(d, ctx, 'a', { role: 'sales' }), { ok: false, code: 'forbidden', ref: undefined })
  })

  it('records role and status changes in words in the change history', () => {
    const d = data()
    assert.ok(updateStaff(d, ctx, 's', { role: 'admin', branchId: null }).ok)
    assert.ok(updateStaff(d, ctx, 's', { role: 'branch_manager', branchId: 'yaba' }).ok)
    assert.ok(updateStaff(d, ctx, 's', { active: false }).ok)
    assert.ok(updateStaff(d, ctx, 's', { active: false }).ok, 'no change, no history line')
    assert.deepEqual(
      d.audit.map((a) => a.detail).reverse(),
      ['Telemarketer to Admin', 'Admin to Branch manager (Yaba)', 'Deactivated'],
    )
  })
})

describe('spreadsheet import', () => {
  const mapping: Mapping = {
    name: 'Name',
    phone: 'Phone',
    email: null,
    course: 'Course',
    branch: null,
    source: 'Source',
    campaign: null,
    date: 'Date',
    readiness: null,
    affordability: null,
    paymentPlan: null,
    occupation: null,
    notes: null,
  }
  const defaults = { source: 'other' as const, campaignId: null, courseId: null, branchId: null }

  it('reads slash dates day-first, and US-style when the day cannot be first', () => {
    assert.equal(parseDate('05/11/2026')?.slice(0, 10), new Date(2026, 10, 5, 9).toISOString().slice(0, 10))
    assert.equal(parseDate('11/26/2026 10:00')?.slice(0, 10), new Date(2026, 10, 26, 10).toISOString().slice(0, 10))
    assert.equal(parseDate('not a date'), null)
  })

  it('turns repeats into touchpoints, skips bad rows and shares leads evenly', () => {
    const d = data()
    const existing = lead(d, '08035550000')
    d.staff.push({ ...seller, id: 's2', email: 's2@example.com' })
    const rows = prepareRows(
      [
        { Name: 'Bola', Phone: '0803 555 0001', Course: 'ui/ux', Source: 'IG', Date: '01/11/2026' },
        { Name: 'Bola again', Phone: '2348035550001', Course: '', Source: '', Date: '' },
        { Name: 'Ada', Phone: '8035550000', Course: 'Data', Source: 'Facebook ad', Date: '' },
        { Name: '', Phone: '0803', Course: '', Source: '', Date: '' },
        { Name: 'Chi', Phone: '08035550002', Course: '', Source: 'friend', Date: '' },
      ],
      mapping,
      d,
      defaults,
      ctx.now,
    )
    assert.equal(rows[0].courseId, 'uiux')
    assert.equal(rows[0].source, 'instagram')
    assert.equal(rows[1].repeatOfLine, 2)
    assert.equal(rows[2].existingLeadId, existing.id)
    assert.ok(rows[2].warnings.some((w) => w.includes('Course')))
    assert.equal(rows[3].errors.length, 2)
    assert.equal(rows[4].source, 'referral')

    const result = commitImport(d, ctx, rows, { kind: 'even' }, null)
    assert.ok(result.ok)
    assert.deepEqual(result.value, { created: 2, repeats: 1, skipped: 2, registered: 0 })
    const created = d.leads.filter((l) => l.id !== existing.id)
    assert.deepEqual(new Set(created.map((l) => l.assignedTo)), new Set(['s', 's2']))
    assert.equal(d.leads.find((l) => l.id === existing.id)?.touchpoints.length, 1)
    assert.equal(d.leads.find((l) => l.id === existing.id)?.source, 'instagram', 'original source is preserved')
  })
})

// The client's 2026 admission sheet: Google Form columns, call notes typed into cells after
// dashes, unlabelled note columns and month dividers between rows.
describe('the Perxels admission sheet', () => {
  const headers = [
    'Timestamp',
    'Form Name',
    'Full Name',
    'Email Address',
    'WhatsApp Number',
    'Preferred Location',
    'Investment Ability (Fits Goal)',
    'Installment Preference',
    'Readiness',
    'Occupation',
    UNLABELLED_COLUMNS,
  ]
  const defaults = { source: 'other' as const, campaignId: null, courseId: null, branchId: null }

  it('maps every form column, and never reads Readiness as a campaign', () => {
    assert.deepEqual(guessMapping(headers), {
      name: 'Full Name',
      phone: 'WhatsApp Number',
      email: 'Email Address',
      course: null,
      branch: 'Preferred Location',
      source: null,
      campaign: null,
      date: 'Timestamp',
      readiness: 'Readiness',
      affordability: 'Investment Ability (Fits Goal)',
      paymentPlan: 'Installment Preference',
      occupation: 'Occupation',
      notes: UNLABELLED_COLUMNS,
    })
  })

  it('reads the answers, moves typed-in remarks to notes and names divider rows', () => {
    const d = data()
    d.branches = [{ id: 'yaba', name: 'Yaba' }, { id: 'online', name: 'Online' }]
    // Each row is a different person, so each gets its own email: a shared one now marks a repeat.
    let n = 0
    const row = (over: Record<string, string | number | null>) => ({
      Timestamp: '06/10/2026',
      'Form Name': 'Physical',
      'Full Name': 'Test Person',
      'Email Address': `test${++n}@example.com`,
      'WhatsApp Number': 7000000001,
      'Preferred Location': 'yaba',
      'Investment Ability (Fits Goal)': 'yes',
      'Installment Preference': 'Pay in 3 installments',
      Readiness: '1month',
      Occupation: 'Student ',
      [UNLABELLED_COLUMNS]: null,
      ...over,
    })
    const rows = prepareRows(
      [
        row({ 'WhatsApp Number': '8028768544---180,000 is too much', 'Preferred Location': 'online--not picking', [UNLABELLED_COLUMNS]: 'call back by evening' }),
        row({ 'WhatsApp Number': '0+2348035614789', Readiness: 'Immediately', 'Investment Ability (Fits Goal)': 'no--not picking', 'Installment Preference': 'Pay once (full payment)' }),
        row({ Timestamp: 'AUGUST ADS', 'Full Name': '', 'Email Address': '', 'WhatsApp Number': null }),
        row({ 'WhatsApp Number': '706940313---WRONG NO', Readiness: '2weeks--slot this night', 'Installment Preference': 'Pay in 2 installments' }),
      ],
      guessMapping(headers),
      d,
      defaults,
      ctx.now,
    )
    // The remark's digits ("180,000") must not run into the number.
    assert.equal(rows[0].phone, '08028768544')
    assert.equal(rows[0].branchId, 'online')
    assert.equal(rows[0].notes, ['call back by evening', 'WhatsApp Number: 180,000 is too much', 'Preferred Location: not picking'].join('\n'))
    assert.deepEqual([rows[0].readiness, rows[0].affordability, rows[0].paymentPlan, rows[0].occupation], ['one_month', 'fits', 'three', 'Student'])
    assert.deepEqual(rows[0].warnings, [])

    assert.equal(rows[1].phone, '08035614789')
    assert.deepEqual([rows[1].readiness, rows[1].affordability, rows[1].paymentPlan], ['immediately', 'short', 'full'])

    assert.deepEqual(rows[2].errors, ['A heading or blank row, not a lead'])

    assert.equal(rows[3].readiness, 'two_weeks')
    assert.equal(rows[3].paymentPlan, 'two')
    assert.ok(rows[3].warnings.some((w) => w.includes('Nigerian mobile')))

    const done = commitImport(d, ctx, rows, { kind: 'none' }, null)
    assert.ok(done.ok)
    const imported = d.leads.find((l) => l.phone === '08035614789')
    // Ready to start now: the lead starts hot.
    assert.equal(imported?.temperature, 'hot')
    assert.equal(d.leads.find((l) => l.phone === '08028768544')?.temperature, 'cold')
  })
})

describe('course start dates on payments', () => {
  it('needs the start date for a slot fee, not for a school fee', () => {
    const d = data()
    const l = lead(d)
    const base = { leadId: l.id, amount: 10000, paidOn: '2026-11-05', courseStartsOn: null }
    assert.equal(recordPayment(d, ctx, { ...base, kind: 'slot_fee', reference: 'A' }).ok, false)
    assert.equal(recordPayment(d, ctx, { ...base, kind: 'slot_fee', reference: 'A', courseStartsOn: '12/01/2027' }).ok, false)
    assert.ok(recordPayment(d, ctx, { ...base, kind: 'school_fee', reference: 'B' }).ok)
  })
})

describe('WhatsApp groups', () => {
  function group(d: CrmData) {
    const g = saveGroup(d, ctx, null, { name: 'UI/UX January', courseId: 'uiux', branchId: null, inviteLink: null })
    assert.ok(g.ok)
    return g.value
  }

  it('moves a joining lead to the WhatsApp stage and refuses a second live membership', () => {
    const d = data()
    const l = lead(d)
    const g = group(d)
    assert.ok(addGroupMember(d, ctx, g.id, l.id, { joinedAt: ctx.now, leadComment: '', staffNote: '' }).ok)
    assert.equal(d.leads[0].manualStage, 'whatsapp')
    const again = addGroupMember(d, ctx, g.id, l.id, { joinedAt: ctx.now, leadComment: '', staffNote: '' })
    assert.equal(again.ok ? 'ok' : again.code, 'already_in_group')
  })

  it('refuses a join time in the future and invite links that are not web addresses', () => {
    const d = data()
    const l = lead(d)
    const g = group(d)
    assert.equal(addGroupMember(d, ctx, g.id, l.id, { joinedAt: '2026-11-21T10:00:00.000Z', leadComment: '', staffNote: '' }).ok, false)
    assert.equal(saveGroup(d, ctx, null, { name: 'X', courseId: null, branchId: null, inviteLink: 'javascript:alert(1)' }).ok, false)
    assert.ok(saveGroup(d, ctx, null, { name: 'X', courseId: null, branchId: null, inviteLink: 'https://chat.whatsapp.com/abc' }).ok)
  })

  it('opens a 24-hour slot-fee window from the join time', () => {
    const d = data()
    const l = lead(d)
    const g = group(d)
    assert.ok(addGroupMember(d, ctx, g.id, l.id, { joinedAt: '2026-11-19T08:00:00.000Z', leadComment: '', staffNote: '' }).ok)
    const now = Date.parse(ctx.now)
    const [late] = memberRows(buildIndex(d), admin, now)
    assert.equal(late.slot.kind, 'overdue', '26 hours after joining')
    const [inside] = memberRows(buildIndex(d), admin, Date.parse('2026-11-19T20:00:00.000Z'))
    assert.equal(inside.slot.kind, 'waiting')

    d.payments.push(payment({ leadId: l.id, status: 'rejected' }))
    assert.equal(memberRows(buildIndex(d), admin, now)[0].slot.kind, 'overdue', 'a rejected payment pays nothing')
    d.payments.push(payment({ leadId: l.id, status: 'pending' }))
    const [paid] = memberRows(buildIndex(d), admin, now)
    assert.deepEqual(paid.slot, { kind: 'paid', verified: false }, 'a recorded payment stops the chase before it is verified')
    assert.equal(slotFeeWatch([paid]).length, 0)
  })

  it('gives a lead who left and rejoined a fresh window', () => {
    const d = data()
    const l = lead(d)
    const g = group(d)
    const first = addGroupMember(d, ctx, g.id, l.id, { joinedAt: '2026-11-10T08:00:00.000Z', leadComment: '', staffNote: '' })
    assert.ok(first.ok)
    assert.ok(removeGroupMember(d, ctx, first.value.id).ok)
    assert.equal(memberRows(buildIndex(d), admin, Date.parse(ctx.now)).length, 0, 'leavers are not chased')
    assert.ok(addGroupMember(d, ctx, g.id, l.id, { joinedAt: '2026-11-20T09:00:00.000Z', leadComment: '', staffNote: '' }).ok)
    assert.equal(d.groupMembers.length, 1, 'the old row comes back')
    assert.equal(memberRows(buildIndex(d), admin, Date.parse(ctx.now))[0].slot.kind, 'waiting')
  })
})

describe('school-fee chase', () => {
  const level = (d: CrmData) => schoolFeeWatch(buildIndex(d), admin, '2026-11-20').map((r) => r.level)

  it('waits, then chases after 8 days, and is urgent once the course starts within a week', () => {
    const d = data()
    const l = lead(d)
    d.payments.push(payment({ leadId: l.id, paidOn: '2026-11-17', courseStartsOn: '2026-12-20' }))
    assert.deepEqual(level(d), ['waiting'])
    d.payments[0].paidOn = '2026-11-12'
    assert.deepEqual(level(d), ['chase'])
    d.payments[0].courseStartsOn = '2026-11-25'
    assert.deepEqual(level(d), ['urgent'])
    assert.equal(schoolFeeWatch(buildIndex(d), admin, '2026-11-20')[0].atStake, 190000, 'school fee less the slot fee')
  })

  it('stops once any school fee is recorded, and ignores lost leads', () => {
    const d = data()
    const a = lead(d, '08030000001')
    const b = lead(d, '08030000002')
    d.payments.push(payment({ leadId: a.id, paidOn: '2026-11-01' }), payment({ leadId: a.id, kind: 'school_fee', status: 'pending', paidOn: '2026-11-18' }))
    d.payments.push(payment({ leadId: b.id, paidOn: '2026-11-01' }))
    assert.ok(markLost(d, ctx, b.id, 'affordability', '').ok)
    assert.deepEqual(level(d), [])
  })
})

describe('telemarketer health', () => {
  it('flags a telemarketer with active leads and no calls, and one far below the team', () => {
    const d = data()
    const busy: Staff = { ...seller, id: 'b', name: 'Busy' }
    const steady: Staff = { ...seller, id: 'c', name: 'Steady' }
    const slow: Staff = { ...seller, id: 'w', name: 'Slow' }
    d.staff.push(busy, steady, slow)
    const owners = ['s', 'b', 'c', 'w']
    owners.forEach((owner, i) => {
      lead(d, `0803000001${i}`).assignedTo = owner
    })
    const call = (by: string, n: number) => {
      for (let i = 0; i < n; i++)
        d.calls.push({ id: crypto.randomUUID(), leadId: d.leads[0].id, by, at: '2026-11-18T10:00:00.000Z', outcome: 'answered', outcomeDetail: '', note: '' })
    }
    call('b', 20)
    call('c', 18)
    call('w', 4)
    const health = new Map(teamHealth(buildIndex(d), admin, '2026-11-20', Date.parse(ctx.now)).map((h) => [h.row.staff.id, h.level]))
    assert.equal(health.get('s'), 'critical', 'no calls at all')
    assert.equal(health.get('w'), 'critical', '4 calls against a team middle of 11')
    assert.equal(health.get('b'), 'good')
    assert.equal(health.get('c'), 'good')
  })

  it('counts calls by the day range, not the month', () => {
    const d = data()
    const l = lead(d)
    d.calls.push({ id: 'c1', leadId: l.id, by: 's', at: '2026-11-18T12:00:00.000Z', outcome: 'answered', outcomeDetail: '', note: '' })
    d.calls.push({ id: 'c2', leadId: l.id, by: 's', at: '2026-11-10T12:00:00.000Z', outcome: 'busy', outcomeDetail: '', note: '' })
    const [row] = staffPerformance(buildIndex(d), { from: '2026-11-14', to: '2026-11-20' }, '2026-11-20')
    assert.equal(row.calls, 1)
    assert.equal(row.callDays, 1)
    assert.equal(row.lastCallAt, '2026-11-18T12:00:00.000Z')
  })
})

describe('presence', () => {
  it('is online within two missed beats, away for a quarter hour, then offline', () => {
    const now = Date.parse('2026-11-20T10:00:00.000Z')
    assert.equal(presenceOf('2026-11-20T09:58:00.000Z', now), 'online')
    assert.equal(presenceOf('2026-11-20T09:50:00.000Z', now), 'away')
    assert.equal(presenceOf('2026-11-20T09:00:00.000Z', now), 'offline')
    assert.equal(presenceOf(null, now), 'offline')
  })
})

describe('first call on new leads', () => {
  const later = (hours: number) => Date.parse(ctx.now) + hours * 3_600_000

  it('stays untouched until any call is logged, answered or not', () => {
    const d = data()
    const l = lead(d)
    assert.equal(isUntouched(buildIndex(d), l), true)
    assert.ok(logCall(d, ctx, { leadId: l.id, outcome: 'no_answer', outcomeDetail: '', note: '', stage: null, temperature: null, followUpOn: null, completesFollowUpId: null, lost: null }).ok)
    assert.equal(isUntouched(buildIndex(d), l), false)
  })

  it('times the first-call window from when the lead was added, not the form date', () => {
    const d = data()
    const l = lead(d)
    assert.notEqual(l.enquiredAt, l.createdAt)
    assert.equal(firstCallStatus(l.createdAt, later(2)).level, 'fresh')
    assert.equal(firstCallStatus(l.createdAt, later(13)).level, 'soon')
    assert.equal(firstCallStatus(l.createdAt, later(25)).level, 'late')
  })

  it('raises an alert for the telemarketer, critical once a lead waits past the window', () => {
    const d = data()
    lead(d)
    const warn = attentionFor(buildIndex(d), seller, '2026-11-20', later(1)).find((i) => i.key.startsWith('uncalled'))
    assert.equal(warn?.level, 'warning')
    const late = attentionFor(buildIndex(d), seller, '2026-11-21', later(30)).find((i) => i.key.startsWith('uncalled'))
    assert.equal(late?.level, 'critical')
    assert.equal(late?.href, '/sales/leads?status=new')
  })

  it('marks the holder critical in team health when their new lead goes uncalled', () => {
    const d = data()
    lead(d)
    const [h] = teamHealth(buildIndex(d), admin, '2026-11-21', later(30)).filter((x) => x.row.staff.id === 's')
    assert.equal(h.uncalledLate, 1)
    assert.equal(h.level, 'critical')
  })
})

describe('one person, one lead', () => {
  const mapping: Mapping = {
    name: 'Name',
    phone: 'Phone',
    email: 'Email',
    course: null,
    branch: null,
    source: null,
    campaign: null,
    date: null,
    readiness: null,
    affordability: null,
    paymentPlan: null,
    occupation: null,
    notes: null,
  }

  it('refuses a new lead whose email is already on file under another number', () => {
    const d = data()
    const first = lead(d)
    first.email = 'ada@example.com'
    const again = addLead(d, ctx, { ...first, phone: '08099999999', email: ' ADA@example.com ', notes: '' })
    assert.deepEqual(again, { ok: false, code: 'duplicate_lead', ref: first.id })
  })

  it('treats an imported row with a new number but a known email as a repeat enquiry', () => {
    const d = data()
    const first = lead(d)
    first.email = 'ada@example.com'
    const rows = prepareRows(
      [
        { Name: 'Ada O', Phone: '08099999999', Email: 'Ada@Example.com' },
        { Name: 'Tolu', Phone: '08077777777', Email: 'tolu@example.com' },
        { Name: 'Tolu again', Phone: '08066666666', Email: 'tolu@example.com' },
      ],
      mapping,
      d,
      { source: 'other', campaignId: null, courseId: null, branchId: null },
      ctx.now,
    )
    assert.equal(rows[0].existingLeadId, first.id)
    assert.equal(rows[2].repeatOfLine, 3, 'same email as an earlier row')
  })
})

describe('call outcomes', () => {
  const base = { outcomeDetail: '', note: '', stage: null, temperature: null, followUpOn: null, completesFollowUpId: null, lost: null }

  it("needs the caller's own words when nothing else fits", () => {
    const d = data()
    const l = lead(d)
    assert.equal(logCall(d, ctx, { ...base, leadId: l.id, outcome: 'other', outcomeDetail: '  ' }).ok, false)
    assert.ok(logCall(d, ctx, { ...base, leadId: l.id, outcome: 'other', outcomeDetail: ' Sister picked up ' }).ok)
    assert.equal(d.calls[0].outcomeDetail, 'Sister picked up')
  })

  it('drops the free text when a set outcome is chosen', () => {
    const d = data()
    const l = lead(d)
    assert.ok(logCall(d, ctx, { ...base, leadId: l.id, outcome: 'busy', outcomeDetail: 'stale text' }).ok)
    assert.equal(d.calls[0].outcomeDetail, '')
  })
})

describe('potential fees', () => {
  it('counts the school fee net of the slot fee, so a fully paid student is fully collected', () => {
    const d = data()
    const l = lead(d)
    d.payments.push(payment({ leadId: l.id, kind: 'slot_fee', amount: 10000 }), payment({ leadId: l.id, kind: 'school_fee', amount: 190000 }))
    const school = potentialVsActual(buildIndex(d), [l], 'school')
    assert.equal(school.potential, 190000)
    assert.equal(school.actual, 190000)
    assert.equal(potentialVsActual(buildIndex(d), [l], 'slot').potential, 10000)
  })
})

describe('masterclass attendees stay out of leads', () => {
  const mapping: Mapping = {
    name: 'Name',
    phone: 'Phone',
    email: null,
    course: null,
    branch: null,
    source: null,
    campaign: null,
    date: null,
    readiness: null,
    affordability: null,
    paymentPlan: null,
    occupation: null,
    notes: null,
  }

  function withEvent() {
    const d = data()
    d.events.push({ id: 'ev', title: 'UX masterclass', kind: 'masterclass', date: '2026-11-10', mode: 'online', branchId: null, courseId: null })
    return d
  }

  it('registers an attendee without creating a lead, once per phone', () => {
    const d = withEvent()
    assert.ok(registerForEvent(d, ctx, 'ev', { name: 'Kemi', phone: '+234 803 111 2222', email: null }).ok)
    assert.equal(d.leads.length, 0)
    assert.equal(d.registrations[0].phone, '08031112222')
    assert.deepEqual(registerForEvent(d, ctx, 'ev', { name: 'Kemi A', phone: '08031112222', email: null }), {
      ok: false,
      code: 'already_registered',
      ref: undefined,
    })
  })

  it('imports an event sheet as attendees only', () => {
    const d = withEvent()
    const rows = prepareRows(
      [{ Name: 'Kemi', Phone: '08031112222' }, { Name: 'Femi', Phone: '08031113333' }, { Name: 'No phone', Phone: '' }],
      mapping,
      d,
      { source: 'other', campaignId: null, courseId: null, branchId: null },
      ctx.now,
    )
    const done = commitImport(d, ctx, rows, { kind: 'even' }, 'ev')
    assert.ok(done.ok)
    assert.deepEqual(done.value, { created: 0, repeats: 0, skipped: 1, registered: 2 })
    assert.equal(d.leads.length, 0)
  })

  it('links an attendee to a lead by phone only to count what they paid after the event', () => {
    const d = withEvent()
    const l = lead(d)
    registerForEvent(d, ctx, 'ev', { name: 'Ada', phone: l.phone, email: null })
    registerForEvent(d, ctx, 'ev', { name: 'Not a lead', phone: '08031119999', email: null })
    d.payments.push(payment({ leadId: l.id, paidOn: '2026-11-12' }), payment({ leadId: l.id, paidOn: '2026-11-01', kind: 'school_fee' }))
    const s = eventStats(buildIndex(d), d.events[0])
    assert.equal(s.registered, 2)
    assert.equal(s.alsoLeads, 1)
    assert.equal(s.slotAfter, 1)
    assert.equal(s.schoolAfter, 0, 'paid before the event')
  })
})
