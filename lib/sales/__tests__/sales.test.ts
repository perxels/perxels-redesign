import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  addEvent,
  addGroupMember,
  addLead,
  cancelPayment,
  deleteEvent,
  logAttendeeCall,
  logCall,
  makeLeadFromAttendee,
  markLost,
  recordPayment,
  recoverLead,
  registerForEvent,
  removeAttendee,
  removeGroupMember,
  saveAttendance,
  saveClass,
  saveGroup,
  setAnswer,
  setLeadCampaign,
  updateAttendee,
  updateLead,
  updateStaff,
  type Ctx,
} from '../actions'
import { isAttendanceHeader, matchAttendance } from '../attendance'
import { attentionFor, firstCallStatus, memberRows, schoolFeeWatch, slotFeeWatch, teamHealth } from '../attention'
import { UNLABELLED_COLUMNS, commitImport, guessMapping, markLeadsOnFile, parseDate, prepareRows, type Mapping } from '../import'
import { normalizePhone } from '../phone'
import {
  attendeeRows,
  answerBreakdown,
  buildIndex,
  deriveStage,
  lossBy,
  eventResults,
  followUpOwners,
  funnel,
  isConnected,
  isUntouched,
  monthRange,
  potentialVsActual,
  presenceOf,
  recoveryHistory,
  staffPerformance,
  verifiedTotals,
} from '../selectors'
import type { AttendeeLead, CrmData, CrmEvent, Lead, Payment, Registration, Staff } from '../types'

const admin: Staff = { id: 'a', name: 'Admin', email: 'a@example.com', role: 'admin', branchId: null, active: true, createdAt: '2026-01-01T00:00:00Z', avatar: null }
const seller: Staff = { ...admin, id: 's', name: 'Seller', email: 's@example.com', role: 'sales' }
const ctx: Ctx = { actor: admin, now: '2026-11-20T10:00:00.000Z' }

function data(): CrmData {
  return {
    branches: [{ id: 'yaba', name: 'Yaba' }],
    classes: [{ id: 'yaba-weekend', branchId: 'yaba', name: 'Weekend' }],
    answerOptions: [
      { id: 'objection-financial', question: 'objection', label: 'Financial constraints', isReason: true, hidden: false, position: 1 },
      { id: 'objection-comparing', question: 'objection', label: 'Still comparing other schools', isReason: true, hidden: false, position: 2 },
      { id: 'objection-none', question: 'objection', label: 'No objection', isReason: false, hidden: false, position: 3 },
      { id: 'join-quality', question: 'join_reason', label: 'Quality training', isReason: true, hidden: false, position: 1 },
    ],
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
    const input = { leadId: l.id, kind: 'school_fee' as const, amount: 10000, paidOn: '2026-11-05', reference: 'TRF-1', courseStartsOn: '2027-01-12' }
    const first = recordPayment(d, ctx, input)
    assert.ok(first.ok)
    assert.equal(recordPayment(d, ctx, { ...input, reference: ' trf-1 ', paidOn: '2026-11-06' }).ok, false)
    assert.equal(recordPayment(d, ctx, { ...input, reference: 'TRF-2' }).ok, false, 'same lead, kind, amount and day')
    // Rejections came from the old verification step; the records stay, and still free their reference.
    first.value.status = 'rejected'
    assert.ok(recordPayment(d, ctx, input).ok)
  })
  it('counts every payment at once, signed by whoever recorded it', () => {
    const d = data()
    const l = lead(d)
    const sctx = { ...ctx, actor: seller }
    const slot = recordPayment(d, sctx, { leadId: l.id, kind: 'slot_fee', amount: 10000, paidOn: '2026-11-05', reference: 'S', courseStartsOn: '2027-01-12' })
    const school = recordPayment(d, sctx, { leadId: l.id, kind: 'school_fee', amount: 90000, paidOn: '2026-11-05', reference: 'T', courseStartsOn: null })
    for (const r of [slot, school]) {
      assert.ok(r.ok)
      assert.equal(r.value.status, 'verified')
      assert.equal(r.value.reviewedBy, seller.id)
      assert.equal(r.value.reviewedAt, ctx.now)
    }
  })
  it("takes a slot fee only at the course's slot fee", () => {
    const d = data()
    const l = lead(d)
    const input = { leadId: l.id, kind: 'slot_fee' as const, paidOn: '2026-11-05', reference: 'S', courseStartsOn: '2027-01-12' }
    assert.equal(recordPayment(d, ctx, { ...input, amount: 5000 }).ok, false)
    assert.ok(recordPayment(d, ctx, { ...input, amount: 10000 }).ok)
  })
})

describe('loss and recovery', () => {
  it('keeps the original loss when a lead is recovered', () => {
    const d = data()
    const l = lead(d)
    d.followUps.push({ id: 'f', leadId: l.id, assignedTo: 's', dueOn: '2026-11-10', dueTime: null, note: '', doneAt: null, createdBy: 'a', createdAt: '' })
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
  it('counts only active leads as still at a step', () => {
    const d = data()
    lead(d, '08030000001')
    const b = lead(d, '08030000002')
    assert.ok(markLost(d, ctx, b.id, 'affordability', '').ok)
    const steps = funnel(buildIndex(d), d.leads)
    assert.equal(steps[0].reached, 2, 'a lost lead still counts as having reached the step')
    assert.equal(steps[0].stillHere, 1, 'but is not still there')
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

  it("keeps a telemarketer's imported leads as their own and skips leads they cannot see", () => {
    const d = data()
    d.staff.push({ ...seller, id: 's2', email: 's2@example.com' })
    lead(d, '08035550000') // assigned to the seller
    const rows = prepareRows(
      [
        { Name: 'Mine again', Phone: '08035550000', Course: '', Source: '', Date: '' },
        { Name: "A colleague's", Phone: '08035550001', Course: '', Source: '', Date: '' },
        { Name: 'New', Phone: '08035550002', Course: '', Source: '', Date: '' },
      ],
      mapping,
      d,
      defaults,
      ctx.now,
    )
    // What crm_leads_on_file answers: every number on file, the seller's own lead included.
    const checked = markLeadsOnFile(rows, new Set([normalizePhone('08035550000') ?? '', normalizePhone('08035550001') ?? '']))
    assert.equal(checked[0].errors.length, 0, 'a visible lead stays a repeat enquiry')
    assert.equal(checked[1].errors.length, 1)
    assert.equal(checked[2].errors.length, 0)

    const sellerCtx: Ctx = { actor: seller, now: ctx.now }
    const result = commitImport(d, sellerCtx, checked, { kind: 'even' }, null)
    assert.ok(result.ok)
    assert.deepEqual(result.value, { created: 1, repeats: 1, skipped: 1, registered: 0 })
    assert.equal(d.leads.find((l) => l.phone === normalizePhone('08035550002'))?.assignedTo, seller.id)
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
    assert.ok(logCall(d, ctx, { leadId: l.id, outcome: 'no_answer', outcomeDetail: '', note: '', objectionId: null, temperature: null, followUpOn: null, followUpTime: null, completesFollowUpId: null, lost: null }).ok)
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
  const base = { outcomeDetail: '', note: '', objectionId: null, temperature: null, followUpOn: null, followUpTime: null, completesFollowUpId: null, lost: null }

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

  it('moves a new lead to contacted only when a conversation was held', () => {
    const d = data()
    const l = lead(d)
    assert.ok(logCall(d, ctx, { ...base, leadId: l.id, outcome: 'unable_to_talk' }).ok)
    assert.equal(l.manualStage, 'enquiry')
    assert.equal(isConnected(d.calls[0]), false, 'picked up but could not talk is not a connection')
    assert.ok(logCall(d, ctx, { ...base, leadId: l.id, outcome: 'answered' }).ok)
    assert.equal(l.manualStage, 'contacted')
    assert.equal(isConnected(d.calls[1]), true)
  })

  it('keeps why they have not joined from a conversation on the lead and in its history', () => {
    const d = data()
    const l = lead(d)
    assert.ok(logCall(d, ctx, { ...base, leadId: l.id, outcome: 'answered', objectionId: 'objection-financial' }).ok)
    assert.equal(l.objectionId, 'objection-financial')
    assert.ok(d.activities.some((a) => a.leadId === l.id && a.kind === 'status' && a.text === 'Not joined yet because: Financial constraints'))
  })

  it('refuses an objection or temperature when there was no conversation', () => {
    const d = data()
    const l = lead(d)
    assert.equal(logCall(d, ctx, { ...base, leadId: l.id, outcome: 'unable_to_talk', objectionId: 'objection-financial' }).ok, false)
    assert.equal(logCall(d, ctx, { ...base, leadId: l.id, outcome: 'no_answer', temperature: 'hot' }).ok, false)
    assert.equal(l.objectionId, null)
    assert.equal(d.calls.length, 0)
  })

  it('refuses an answer from the other question, an unknown one, or a newly hidden one, saving nothing', () => {
    const d = data()
    const l = lead(d)
    assert.equal(logCall(d, ctx, { ...base, leadId: l.id, outcome: 'answered', objectionId: 'join-quality' }).ok, false)
    assert.equal(logCall(d, ctx, { ...base, leadId: l.id, outcome: 'answered', objectionId: 'made-up' }).ok, false)
    d.answerOptions[1].hidden = true
    assert.equal(logCall(d, ctx, { ...base, leadId: l.id, outcome: 'answered', objectionId: 'objection-comparing' }).ok, false)
    assert.equal(d.calls.length, 0)
    assert.equal(l.objectionId, null)
  })

  it('schedules every requested callback, keeping the note on the follow-up', () => {
    const d = data()
    const l = lead(d)
    assert.equal(logCall(d, ctx, { ...base, leadId: l.id, outcome: 'callback_requested' }).ok, false)
    assert.equal(
      logCall(d, ctx, { ...base, leadId: l.id, outcome: 'callback_requested', followUpOn: '2026-12-10', lost: { reason: 'unreachable', note: '' } }).ok,
      false,
    )
    assert.equal(d.calls.length, 0)
    assert.ok(logCall(d, ctx, { ...base, leadId: l.id, outcome: 'callback_requested', note: 'In a meeting', followUpOn: '2026-12-10', followUpTime: '14:00' }).ok)
    assert.equal(d.calls[0].note, 'In a meeting')
    assert.deepEqual(
      d.followUps.map((f) => [f.leadId, f.dueOn, f.dueTime, f.note]),
      [[l.id, '2026-12-10', '14:00', 'In a meeting']],
    )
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

  it('imports an event sheet as attendees only, keeping the form\'s other answers', () => {
    const d = withEvent()
    const rows = prepareRows(
      [{ Name: 'Kemi', Phone: '08031112222', Occupation: 'Banker', Notes: '' }, { Name: 'Femi', Phone: '08031113333' }, { Name: 'No phone', Phone: '' }],
      mapping,
      d,
      { source: 'other', campaignId: null, courseId: null, branchId: null },
      ctx.now,
    )
    const done = commitImport(d, ctx, rows, { kind: 'even' }, 'ev')
    assert.ok(done.ok)
    assert.deepEqual(done.value, { created: 0, repeats: 0, skipped: 1, registered: 2 })
    assert.equal(d.leads.length, 0)
    assert.deepEqual(d.registrations[0].answers, { Occupation: 'Banker' }, 'blank cells and the name and phone columns are left out')
  })

  it('credits what an attendee paid after the event they attended', () => {
    const d = withEvent()
    const l = lead(d)
    registerForEvent(d, ctx, 'ev', { name: 'Ada', phone: l.phone, email: null })
    registerForEvent(d, ctx, 'ev', { name: 'Not a lead', phone: '08031119999', email: null })
    d.registrations[0].attended = true
    d.payments.push(payment({ leadId: l.id, paidOn: '2026-11-12' }), payment({ leadId: l.id, paidOn: '2026-11-01', kind: 'school_fee' }))
    const s = eventResults(buildIndex(d)).get('ev')
    assert.ok(s)
    assert.equal(s.registered, 2)
    assert.equal(s.alsoLeads, 1)
    assert.equal(s.slotAfter, 1)
    assert.equal(s.schoolAfter, 0, 'paid before the event')
    assert.equal(s.revenueAfter, 10000)
  })
})

function withEvent(): CrmData {
  const d = data()
  d.events.push(event('ev', '2026-11-10'))
  return d
}

function event(id: string, date: string): CrmEvent {
  return { id, title: `Masterclass ${id}`, kind: 'masterclass', date, startTime: null, mode: 'online', venue: '', branchId: null, courseId: null }
}

function attendeeLead(over: Partial<AttendeeLead>): AttendeeLead {
  return {
    id: crypto.randomUUID(),
    phone: '08035550000',
    email: null,
    assignedTo: 'someone-else',
    manualStage: 'contacted',
    courseId: 'uiux',
    source: 'instagram',
    createdAt: '2026-10-01T09:00:00.000Z',
    lost: false,
    ...over,
  }
}

describe('event attendee rows', () => {
  const reg = (id: string, eventId: string, phone: string, email: string | null) => ({
    id, eventId, name: id, phone, email, answers: {}, registeredAt: '2026-11-01T09:00:00.000Z', called: false, attended: false,
  })

  it("counts each other registration once, matching phone or email whatever the email's case", () => {
    const d = withEvent()
    d.events.push(event('ev2', '2026-11-20'), event('ev3', '2026-11-30'))
    d.registrations.push(
      reg('here', 'ev', '08030000001', 'Ada@Example.com'),
      reg('same-both', 'ev2', '08030000001', 'ada@example.com'),
      reg('same-email', 'ev3', '08039999999', 'ADA@example.com'),
      reg('stranger', 'ev2', '08038888888', null),
    )
    const [row] = attendeeRows(buildIndex(d), 'ev')
    assert.equal(row.r.id, 'here')
    assert.equal(row.otherEvents, 2, 'phone-and-email match counts once; the stranger and this event do not count')
  })

  it("collects only this event's emails to each attendee", () => {
    const d = withEvent()
    d.events.push(event('ev2', '2026-11-20'))
    d.registrations.push(reg('a', 'ev', '08030000001', 'a@x.com'), reg('b', 'ev', '08030000002', 'b@x.com'))
    const mail = (id: string, eventId: string, registrationId: string | null) => ({
      id, eventId, registrationId, toName: 'A', toEmail: 'a@x.com', subject: 'Hi', templateId: null, sentBy: 'admin', sentAt: '2026-11-02T09:00:00.000Z', providerId: null,
    })
    d.eventEmails.push(mail('m1', 'ev', 'a'), mail('m2', 'ev', 'a'), mail('m3', 'ev2', 'b'), mail('m4', 'ev', null))
    const rows = attendeeRows(buildIndex(d), 'ev')
    assert.deepEqual(rows.map((x) => x.emails.map((e) => e.id)), [['m1', 'm2'], []])
  })
})

describe('linking attendees to leads', () => {
  it('links by phone first, then by email, and flags a phone and email that point at different leads', () => {
    const d = withEvent()
    const byPhone = lead(d, '08031110001')
    const byEmail = lead(d, '08031110002')
    byEmail.email = 'Ada@Example.com'
    const ix = buildIndex(d)
    assert.equal(ix.linkOf({ phone: '08031110001', email: null })?.by, 'phone')
    const email = ix.linkOf({ phone: '08039999999', email: 'ada@example.com' })
    assert.equal(email?.by, 'email')
    assert.equal(email?.lead.id, byEmail.id)
    const both = ix.linkOf({ phone: '08031110001', email: 'ada@example.com' })
    assert.equal(both?.lead.id, byPhone.id, 'the phone wins')
    assert.equal(both?.conflict, true)
    assert.equal(ix.linkOf({ phone: '08039999999', email: null }), null)
  })

  it("shows a telemarketer whose lead an attendee is, even when it is a colleague's", () => {
    const d = withEvent()
    const other = attendeeLead({ phone: '08031112222' })
    d.attendeeLeads.push(other)
    d.attendeePayments.push({ id: 'p1', leadId: other.id, kind: 'slot_fee', amount: 10000, paidOn: '2026-11-11' })
    const link = buildIndex(d).linkOf({ phone: '08031112222', email: null })
    assert.equal(link?.lead.lead, null, 'they cannot open it')
    assert.equal(link?.lead.assignedTo, 'someone-else')
    assert.equal(link?.lead.stage, 'slot_fee')
  })

  it("will not make a lead of an attendee who is already a colleague's lead", () => {
    const d = withEvent()
    d.attendeeLeads.push(attendeeLead({ email: 'kemi@example.com' }))
    const r = registerForEvent(d, { ...ctx, actor: seller }, 'ev', { name: 'Kemi', phone: '08031112222', email: 'KEMI@example.com' })
    assert.ok(r.ok)
    const made = makeLeadFromAttendee(d, { ...ctx, actor: seller }, r.value.id)
    assert.equal(made.ok, false)
    assert.equal(d.leads.length, 0)
  })

  it('makes a lead from an attendee on purpose, owned by the telemarketer who made it', () => {
    const d = withEvent()
    const r = registerForEvent(d, { ...ctx, actor: seller }, 'ev', { name: 'Kemi', phone: '08031112222', email: null })
    assert.ok(r.ok)
    const made = makeLeadFromAttendee(d, { ...ctx, actor: seller }, r.value.id)
    assert.ok(made.ok)
    assert.equal(made.value.source, 'event')
    assert.equal(made.value.assignedTo, seller.id)
  })
})

describe('event results credit each payment once', () => {
  function twoEvents() {
    const d = data()
    d.events.push(event('first', '2026-11-01'), event('second', '2026-11-15'))
    return d
  }
  const attend = (d: CrmData, eventId: string, phone: string, attended = true) => {
    const r = registerForEvent(d, ctx, eventId, { name: 'Someone', phone, email: null })
    assert.ok(r.ok)
    r.value.attended = attended
  }

  it('credits the latest event attended on or before the payment, so totals add up', () => {
    const d = twoEvents()
    const l = lead(d)
    attend(d, 'first', l.phone)
    attend(d, 'second', l.phone)
    d.payments.push(
      payment({ leadId: l.id, paidOn: '2026-11-05', amount: 10000 }),
      payment({ leadId: l.id, paidOn: '2026-11-20', kind: 'school_fee', amount: 190000 }),
    )
    const results = eventResults(buildIndex(d))
    assert.equal(results.get('first')?.revenueAfter, 10000)
    assert.equal(results.get('second')?.revenueAfter, 190000)
    assert.equal(results.get('first')?.schoolAfter, 0)
  })

  it('never credits a no-show, but counts them apart', () => {
    const d = twoEvents()
    const l = lead(d)
    attend(d, 'first', l.phone, false)
    d.payments.push(payment({ leadId: l.id, paidOn: '2026-11-05' }))
    const s = eventResults(buildIndex(d)).get('first')
    assert.equal(s?.revenueAfter, 0)
    assert.equal(s?.noShowPayers, 1)
  })

  it('splits leads the event brought in from leads already on file', () => {
    const d = twoEvents()
    const before = lead(d, '08031110001') // created 2026-11-20 by ctx, after both events
    before.createdAt = '2026-10-01T09:00:00.000Z'
    const after = lead(d, '08031110002')
    attend(d, 'first', before.phone)
    attend(d, 'first', after.phone)
    d.payments.push(payment({ leadId: before.id, paidOn: '2026-11-02' }), payment({ leadId: after.id, paidOn: '2026-11-21' }))
    const s = eventResults(buildIndex(d)).get('first')
    assert.equal(s?.revenueAfter, 20000)
    assert.equal(s?.newPayers, 1)
    assert.equal(s?.newRevenue, 10000)
  })

  it("counts a colleague's lead's payment, so a telemarketer sees the admin's figures", () => {
    const d = twoEvents()
    const other = attendeeLead({ phone: '08031112222' })
    d.attendeeLeads.push(other)
    d.attendeePayments.push({ id: 'p1', leadId: other.id, kind: 'slot_fee', amount: 10000, paidOn: '2026-11-03' })
    attend(d, 'first', other.phone)
    assert.equal(eventResults(buildIndex(d)).get('first')?.revenueAfter, 10000)
  })
})

describe('events and attendees', () => {
  it('keeps an event while anyone is registered for it', () => {
    const d = withEvent()
    registerForEvent(d, ctx, 'ev', { name: 'Kemi', phone: '08031112222', email: null })
    assert.equal(deleteEvent(d, ctx, 'ev').ok, false)
    removeAttendee(d, ctx, d.registrations[0].id)
    assert.ok(deleteEvent(d, ctx, 'ev').ok)
    assert.equal(d.events.length, 0)
  })

  it('asks for a branch when the event is in person', () => {
    const d = data()
    const input = { ...event('x', '2026-12-01'), mode: 'physical' as const }
    assert.equal(addEvent(d, ctx, input).ok, false)
    assert.ok(addEvent(d, ctx, { ...input, branchId: 'yaba', startTime: '18:30' }).ok)
    assert.equal(addEvent(d, ctx, { ...input, branchId: 'yaba', startTime: '25:00' }).ok, false)
  })

  it('will not fix an attendee onto a phone someone else registered with', () => {
    const d = withEvent()
    registerForEvent(d, ctx, 'ev', { name: 'Kemi', phone: '08031112222', email: null })
    registerForEvent(d, ctx, 'ev', { name: 'Femi', phone: '08031113333', email: null })
    const femi = d.registrations[1].id
    assert.equal(updateAttendee(d, ctx, femi, { name: 'Femi', phone: '0803 111 2222', email: null }).ok, false)
    assert.ok(updateAttendee(d, ctx, femi, { name: 'Femi O', phone: '08031114444', email: 'F@x.com' }).ok)
    assert.equal(d.registrations[1].email, 'f@x.com')
  })

  it('logs an attendee call apart from lead calls and counts it for the caller', () => {
    const d = withEvent()
    registerForEvent(d, ctx, 'ev', { name: 'Kemi', phone: '08031112222', email: null })
    const reg = d.registrations[0]
    assert.equal(logAttendeeCall(d, { ...ctx, actor: seller }, reg.id, { outcome: 'other', outcomeDetail: ' ', note: '' }).ok, false)
    assert.ok(logAttendeeCall(d, { ...ctx, actor: seller }, reg.id, { outcome: 'no_answer', outcomeDetail: '', note: '' }).ok)
    assert.equal(reg.called, true)
    assert.equal(d.calls.length, 0)
    const me = staffPerformance(buildIndex(d), null, '2026-11-20').find((p) => p.staff.id === seller.id)
    assert.equal(me?.eventCalls, 1)
    assert.equal(me?.calls, 0)
  })

  it('saves reviewed attendance and adds people who came without signing up', () => {
    const d = withEvent()
    registerForEvent(d, ctx, 'ev', { name: 'Kemi', phone: '08031112222', email: null })
    const done = saveAttendance(d, ctx, 'ev', {
      registrationIds: [d.registrations[0].id],
      add: [{ name: 'Walk In', phone: '08031115555', email: null }, { name: 'Kemi again', phone: '08031112222', email: null }],
    })
    assert.ok(done.ok)
    assert.deepEqual(done.value, { marked: 1, added: 1, skipped: 1 })
    assert.ok(d.registrations.every((r) => r.attended))
  })
})

describe('attendance sheets', () => {
  const regs = (): Registration[] => {
    const d = withEvent()
    registerForEvent(d, ctx, 'ev', { name: 'Oluwatobi Adeyemi', phone: '08031110001', email: 'tobi@example.com' })
    registerForEvent(d, ctx, 'ev', { name: 'Chioma Okafor', phone: '08031110002', email: null })
    registerForEvent(d, ctx, 'ev', { name: 'Ade Bello', phone: '08031110003', email: null })
    registerForEvent(d, ctx, 'ev', { name: 'Ade Johnson', phone: '08031110004', email: null })
    return d.registrations
  }
  const cols = { name: 'Name', phone: 'Phone', email: 'Email' }

  it('matches by phone or email for certain', () => {
    const rows = matchAttendance([{ Name: 'x', Phone: '+2348031110002' }, { Name: 'whoever', Email: 'TOBI@example.com' }], cols, regs())
    assert.equal(rows[0].match.by, 'phone')
    assert.equal(rows[1].match.by, 'email')
  })

  it('suggests a person whose name was shortened, reordered or titled, for someone to confirm', () => {
    const r = regs()
    const rows = matchAttendance([{ Name: 'Tobi A.' }, { Name: 'Engr. Okafor Chioma' }, { Name: 'iPhone' }], cols, r)
    assert.deepEqual(rows[0].match, { by: 'name', suggestions: [r[0].id], best: r[0].id })
    assert.equal(rows[1].match.by === 'name' && rows[1].match.best, r[1].id)
    assert.equal(rows[2].match.by, 'none')
  })

  it('offers a shared first name to choose from without picking one', () => {
    const r = regs()
    const [row] = matchAttendance([{ Name: 'Ade' }], cols, r)
    assert.ok(row.match.by === 'name')
    assert.equal(row.match.best, null)
    assert.deepEqual(new Set(row.match.suggestions.slice(0, 2)), new Set([r[2].id, r[3].id]), 'exact first names first')
    assert.deepEqual(row.match.suggestions.slice(2), [r[0].id], '"Ade" may be short for Adeyemi, so they are offered last')
  })

  it('lists someone who rejoined the call once', () => {
    const rows = matchAttendance([{ Name: 'Chioma', Phone: '08031110002' }, { Name: 'Chioma', Phone: '08031110002' }], cols, regs())
    assert.equal(rows[1].repeatOfLine, 2)
    assert.equal(rows[1].match.by, 'none')
  })

  it('does not suggest someone already found by phone', () => {
    const r = regs()
    const rows = matchAttendance([{ Name: 'Chi', Phone: '08031110002' }, { Name: 'Chioma O' }], cols, r)
    assert.equal(rows[1].match.by, 'none')
  })

  it('reads a person column as a header row', () => {
    assert.ok(isAttendanceHeader(['Name (Original Name)', 'User Email', 'Join Time']))
    assert.equal(isAttendanceHeader(['Meeting ID', 'Topic', 'Host Name']), false)
  })
})

describe('branch classes', () => {
  it("keeps a lead's class inside its branch, and drops it when the branch changes", () => {
    const d = data()
    d.branches.push({ id: 'ikeja', name: 'Ikeja' })
    const l = lead(d)
    assert.equal(l.classId, null, 'the form gives a branch only')
    assert.ok(updateLead(d, ctx, l.id, { classId: 'yaba-weekend' }).ok)
    assert.equal(l.classId, 'yaba-weekend')

    d.classes.push({ id: 'ikeja-weekday', branchId: 'ikeja', name: 'Weekday' })
    const wrong = updateLead(d, ctx, l.id, { classId: 'ikeja-weekday' })
    assert.ok(!wrong.ok && wrong.code === 'invalid', "another branch's class is refused")
    assert.equal(l.classId, 'yaba-weekend')

    assert.ok(updateLead(d, ctx, l.id, { branchId: 'ikeja' }).ok)
    assert.equal(l.classId, null, "moving branch clears the old branch's class")
    assert.ok(updateLead(d, ctx, l.id, { branchId: 'yaba', classId: 'yaba-weekend' }).ok, 'branch and class change together')
    assert.equal(l.classId, 'yaba-weekend')
  })

  it('refuses a new lead whose class belongs to another branch', () => {
    const d = data()
    const r = addLead(d, ctx, {
      name: 'Kemi',
      phone: '08030000001',
      email: null,
      courseId: null,
      branchId: null,
      classId: 'yaba-weekend',
      source: 'instagram',
      campaignId: null,
      assignedTo: null,
      cohort: null,
      enquiredAt: ctx.now,
      notes: '',
      readiness: null,
      affordability: null,
      paymentPlan: null,
      occupation: null,
    })
    assert.ok(!r.ok && r.code === 'invalid')
  })

  it('lets admins add classes with names unique within the branch', () => {
    const d = data()
    assert.ok(saveClass(d, ctx, { id: null, branchId: 'yaba', name: 'Weekday' }).ok)
    const twice = saveClass(d, ctx, { id: null, branchId: 'yaba', name: ' weekday ' })
    assert.ok(!twice.ok && twice.code === 'invalid')
    const seller = d.staff.find((s) => s.id === 's')
    assert.ok(seller)
    const refused = saveClass(d, { ...ctx, actor: seller }, { id: null, branchId: 'yaba', name: 'Evening' })
    assert.ok(!refused.ok && refused.code === 'forbidden')
  })

  it('imports the branch from the form, and the class too when the cell names one', () => {
    const d = data()
    const mapping: Mapping = {
      name: 'Name',
      phone: 'Phone',
      email: null,
      course: null,
      branch: 'Location',
      source: null,
      campaign: null,
      date: null,
      readiness: null,
      affordability: null,
      paymentPlan: null,
      occupation: null,
      notes: null,
    }
    const rows = prepareRows(
      [
        { Name: 'Bola', Phone: '08035550001', Location: 'Yaba' },
        { Name: 'Chi', Phone: '08035550002', Location: 'Yaba - Weekend' },
      ],
      mapping,
      d,
      { source: 'other', campaignId: null, courseId: null, branchId: null },
      ctx.now,
    )
    assert.deepEqual(rows.map((r) => [r.branchId, r.classId]), [['yaba', null], ['yaba', 'yaba-weekend']])
    assert.ok(commitImport(d, ctx, rows, { kind: 'none' }, null).ok)
    assert.equal(d.leads.find((l) => l.name === 'Chi')?.classId, 'yaba-weekend')
  })
})

describe('reactivated leads keep why they left', () => {
  it('still counts a won-back lead in the reasons and steps, but not as still lost', () => {
    const d = data()
    const l = lead(d)
    assert.ok(markLost(d, ctx, l.id, 'affordability', 'Salary late').ok)
    assert.ok(recoverLead(d, ctx, l.id).ok)
    const ix = buildIndex(d)
    assert.deepEqual(lossBy(ix, d.leads, 'reason'), [{ key: 'affordability', enquiries: 1, lost: 1 }])
    assert.deepEqual(lossBy(ix, d.leads, 'stage'), [{ key: 'enquiry', enquiries: 1, lost: 1 }])
    assert.deepEqual(lossBy(ix, d.leads, 'branch'), [{ key: 'yaba', enquiries: 1, lost: 0 }], 'loss rates count only those still lost')
  })
})

describe('payment references', () => {
  const input = (leadId: string, reference: string) => ({ leadId, kind: 'school_fee' as const, amount: 10000, paidOn: '2026-11-05', reference, courseStartsOn: null })

  it('refuses filler like "null" typed to get past the field', () => {
    const d = data()
    const l = lead(d)
    for (const ref of ['null', 'NULL', 'n/a', 'N.A', '-', '000', 'none']) {
      const r = recordPayment(d, ctx, input(l.id, ref))
      assert.ok(!r.ok && r.code === 'placeholder_reference', ref)
    }
    assert.ok(recordPayment(d, ctx, input(l.id, 'FT2611050001')).ok)
  })

  it('names a reused reference as such and points at the lead who already has it', () => {
    const d = data()
    const first = lead(d)
    const second = lead(d, '08030000002')
    assert.ok(recordPayment(d, ctx, input(first.id, 'FT1')).ok)
    const r = recordPayment(d, ctx, { ...input(second.id, ' ft1 '), paidOn: '2026-11-06' })
    assert.ok(!r.ok && r.code === 'duplicate_reference')
    assert.equal(r.ref, first.id)
  })
})

describe('cancelling a payment recorded by mistake', () => {
  const input = (leadId: string, amount: number) => ({ leadId, kind: 'school_fee' as const, amount, paidOn: '2026-11-05', reference: 'FT2611050009', courseStartsOn: null })

  it('stops it counting, keeps it on record, and lets the reference be recorded again on the right lead', () => {
    const d = data()
    const wrong = lead(d)
    const right = lead(d, '08030000002')
    const first = recordPayment(d, ctx, input(wrong.id, 100000))
    assert.ok(first.ok)
    assert.equal(buildIndex(d).stageOf(wrong), 'school_fee')
    // The reference is taken until the mistake is cancelled.
    assert.equal(recordPayment(d, ctx, input(right.id, 80000)).ok, false)

    assert.ok(cancelPayment(d, ctx, first.value.id, ' Recorded on the wrong lead ').ok)
    assert.equal(first.value.status, 'rejected')
    assert.equal(first.value.rejectReason, 'Recorded on the wrong lead')
    assert.equal(first.value.reviewedBy, admin.id)
    assert.equal(verifiedTotals(d.payments).get(wrong.id), undefined, 'a cancelled payment pays nothing')
    assert.notEqual(buildIndex(d).stageOf(wrong), 'school_fee')
    assert.ok(d.audit.some((a) => a.entityId === first.value.id && a.action === 'cancelled'))

    const again = recordPayment(d, ctx, input(right.id, 80000))
    assert.ok(again.ok)
    assert.equal(verifiedTotals(d.payments).get(right.id)?.school, 80000)
  })

  it('needs a reason, cancels once, and is kept to admins and finance', () => {
    const d = data()
    const l = lead(d)
    const p = recordPayment(d, ctx, input(l.id, 50000))
    assert.ok(p.ok)
    assert.equal(cancelPayment(d, ctx, p.value.id, '   ').ok, false)
    const asSeller = cancelPayment(d, { ...ctx, actor: seller }, p.value.id, 'Wrong amount')
    assert.ok(!asSeller.ok && asSeller.code === 'forbidden')
    const asFinance = cancelPayment(d, { ...ctx, actor: { ...admin, id: 'f', role: 'finance' } }, p.value.id, 'Wrong amount')
    assert.ok(asFinance.ok)
    const twice = cancelPayment(d, ctx, p.value.id, 'Wrong amount')
    assert.ok(!twice.ok && twice.code === 'already_cancelled')
  })
})

describe('answers to the two questions', () => {
  it('keeps a hidden answer on the leads that gave it, but offers it to nobody new', () => {
    const d = data()
    const a = lead(d)
    const b = lead(d, '08030000002')
    assert.ok(setAnswer(d, ctx, a.id, 'join_reason', 'join-quality').ok)
    d.answerOptions[3].hidden = true
    assert.ok(setAnswer(d, ctx, a.id, 'join_reason', 'join-quality').ok, 'saving the lead again keeps its answer')
    assert.equal(setAnswer(d, ctx, b.id, 'join_reason', 'join-quality').ok, false)
    assert.equal(setAnswer(d, ctx, b.id, 'join_reason', 'objection-financial').ok, false, 'an answer from the other question')
    assert.equal(a.joinReasonId, 'join-quality')
    assert.equal(d.activities.filter((x) => x.leadId === a.id && x.text === 'Chose Perxels for: Quality training').length, 1, 'no new history line when nothing changed')
  })

  it('counts each lead once, keeps non-reasons apart, and still counts hidden answers', () => {
    const d = data()
    const leads = ['08030000001', '08030000002', '08030000003', '08030000004', '08030000005'].map((p) => lead(d, p))
    const answers = ['objection-comparing', 'objection-financial', 'objection-comparing', 'objection-none', null]
    leads.forEach((l, i) => {
      l.objectionId = answers[i]
    })
    d.answerOptions[1].hidden = true
    const b = answerBreakdown(leads, d.answerOptions, (l) => l.objectionId)
    assert.deepEqual(
      b.reasons.map((r) => [r.option.id, r.leads]),
      [
        ['objection-comparing', 2],
        ['objection-financial', 1],
      ],
    )
    assert.deepEqual(
      b.others.map((r) => [r.option.id, r.leads]),
      [['objection-none', 1]],
    )
    assert.equal(b.unanswered, 1)
  })
})

describe('correcting the campaign a lead is credited to', () => {
  const campaigns = (d: CrmData) => {
    d.campaigns.push(
      { id: 'c-ig', name: 'Instagram December', platform: 'instagram', courseId: null, branchId: null, startsOn: '2026-12-01' },
      { id: 'c-fb', name: 'Facebook December', platform: 'facebook', courseId: null, branchId: null, startsOn: '2026-12-01' },
    )
  }

  it('lets an admin move a lead and leaves the change in its history and the audit log', () => {
    const d = data()
    campaigns(d)
    const l = lead(d)
    assert.ok(setLeadCampaign(d, ctx, l.id, 'c-ig').ok)
    assert.ok(setLeadCampaign(d, ctx, l.id, 'c-fb').ok)
    assert.equal(l.campaignId, 'c-fb')
    assert.deepEqual(
      d.activities.filter((a) => a.kind === 'campaign').map((a) => a.text),
      ['Campaign changed from no campaign to Instagram December', 'Campaign changed from Instagram December to Facebook December'],
    )
    assert.deepEqual(
      d.audit.filter((a) => a.action === 'campaign').map((a) => [a.entityId, a.by, a.detail]),
      [
        [l.id, 'a', 'Instagram December to Facebook December'],
        [l.id, 'a', 'no campaign to Instagram December'],
      ],
    )
  })

  it('refuses everyone but admins, since marketers are paid on these counts', () => {
    const d = data()
    campaigns(d)
    const l = lead(d)
    const marketer = { ...admin, id: 'm', role: 'marketing' as const }
    for (const actor of [marketer, seller, { ...admin, id: 'b', role: 'branch_manager' as const, branchId: 'yaba' }, { ...admin, id: 'f', role: 'finance' as const }]) {
      const r = setLeadCampaign(d, { ...ctx, actor }, l.id, 'c-ig')
      assert.ok(!r.ok && r.code === 'forbidden', actor.role)
    }
    assert.equal(l.campaignId, null)
    assert.equal(d.audit.length, 0)
  })

  it('refuses a campaign that does not exist and records nothing when nothing changes', () => {
    const d = data()
    campaigns(d)
    const l = lead(d)
    const r = setLeadCampaign(d, ctx, l.id, 'c-gone')
    assert.ok(!r.ok && r.code === 'not_found')
    assert.ok(setLeadCampaign(d, ctx, l.id, null).ok)
    assert.equal(d.activities.filter((a) => a.kind === 'campaign').length, 0)
    assert.equal(d.audit.length, 0)
  })
})

describe('who the follow-ups can be narrowed to', () => {
  it('lists an admin who owns follow-ups beside the telemarketers', () => {
    const d = data()
    d.staff.push({ ...admin, id: 'a2', name: 'Other admin', email: 'a2@example.com' })
    const l = lead(d)
    d.followUps.push({ id: 'f', leadId: l.id, assignedTo: 'a', dueOn: '2026-11-21', dueTime: '10:00', note: '', doneAt: null, createdBy: 'a', createdAt: '' })
    assert.deepEqual(
      followUpOwners(buildIndex(d), admin).map((s) => s.id),
      ['a', 's'],
      'the seller is listed with no follow-ups of their own; the admin without any is not',
    )
  })
})
