import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { PostgrestError } from '@supabase/supabase-js'
import { addFollowUp, addLead, deleteEmailTemplate, logCall, saveEmailTemplate, type Ctx } from '../actions'
import { TOO_FAST_MS, callChecksByStaff, checkCalls } from '../checks'
import { DAILY_EMAIL_LIMIT, MAX_RECIPIENTS, bodyToHtml, fillPlaceholders, parseSendRequest, placeholderValues, sentInLastDay, unknownPlaceholders } from '../email'
import { byDue, dueReminders } from '../reminders'
import { codeFor, diff } from '../remote'
import type { Call, ContactTap, CrmData, EventCall, FollowUp, Staff } from '../types'

const admin: Staff = { id: 'a', name: 'Admin', email: 'a@example.com', role: 'admin', branchId: null, active: true, createdAt: '2026-01-01T00:00:00Z', avatar: null }
const seller: Staff = { ...admin, id: 's', name: 'Seller', email: 's@example.com', role: 'sales' }
const ctx: Ctx = { actor: admin, now: '2026-12-05T10:00:00.000Z' }

function data(): CrmData {
  return {
    branches: [],
    classes: [],
    answerOptions: [],
    courses: [],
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
    emailTemplates: [],
    attendeeLeads: [],
    attendeePayments: [],
    eventEmails: [],
    contactTaps: [],
  }
}

const at = (hhmm: string) => `2026-12-05T${hhmm}:00.000Z`
const call = (id: string, by: string, leadId: string, when: string): Call => ({ id, leadId, by, at: at(when), outcome: 'answered', outcomeDetail: '', note: '' })
const tap = (by: string, when: string, target: { leadId: string } | { registrationId: string }): ContactTap => ({
  id: `t-${by}-${when}`,
  by,
  at: at(when),
  channel: 'call',
  leadId: 'leadId' in target ? target.leadId : null,
  registrationId: 'registrationId' in target ? target.registrationId : null,
})

describe('call checks', () => {
  it('checks nothing until the first tap is recorded', () => {
    const r = checkCalls([call('c1', 's', 'l1', '09:00')], [], [])
    assert.equal(r.since, null)
    assert.equal(r.flags.size, 0)
  })

  it('backs a call with a tap on the same person by the same caller shortly before', () => {
    const r = checkCalls([call('c1', 's', 'l1', '10:05')], [], [tap('s', '10:00', { leadId: 'l1' })])
    assert.equal(r.flags.get('c1'), undefined)
  })

  it('flags a call when the only tap was on someone else, or by someone else', () => {
    // The seller tapped Ada (l1); the admin tapped Bayo (l2).
    const taps = [tap('s', '09:30', { leadId: 'l1' }), tap('a', '09:30', { leadId: 'l2' })]
    const r = checkCalls([call('other-lead', 's', 'l3', '10:00'), call('other-caller', 's', 'l2', '10:05')], [], taps)
    assert.deepEqual(r.flags.get('other-lead'), ['no_tap'])
    assert.deepEqual(r.flags.get('other-caller'), ['no_tap'])
  })

  it('does not accept a tap from hours earlier', () => {
    const r = checkCalls([call('c1', 's', 'l1', '13:30')], [], [tap('s', '10:00', { leadId: 'l1' })])
    assert.deepEqual(r.flags.get('c1'), ['no_tap'])
  })

  it('leaves calls logged before tracking began unchecked', () => {
    const r = checkCalls([call('old', 's', 'l1', '08:00')], [], [tap('s', '09:00', { leadId: 'l9' })])
    assert.equal(r.flags.get('old'), undefined)
    const summary = callChecksByStaff(r, [call('old', 's', 'l1', '08:00')], () => true)
    assert.equal(summary.get('s'), undefined)
  })

  it('flags calls logged too close together by one person, across lead and attendee calls', () => {
    const taps = [tap('s', '09:59', { leadId: 'l1' }), tap('s', '09:59', { registrationId: 'r1' })]
    const ev: EventCall = { id: 'e1', registrationId: 'r1', by: 's', at: new Date(Date.parse(at('10:00')) + TOO_FAST_MS / 2).toISOString(), outcome: 'busy', outcomeDetail: '', note: '' }
    const r = checkCalls([call('c1', 's', 'l1', '10:00')], [ev], taps)
    assert.equal(r.flags.get('c1'), undefined)
    assert.deepEqual(r.flags.get('e1'), ['too_fast'])
  })

  it('counts per person inside the period', () => {
    const calls = [call('c1', 's', 'l1', '10:00'), call('c2', 's', 'l2', '11:00'), call('c3', 'a', 'l3', '11:00')]
    const r = checkCalls(calls, [], [tap('s', '09:59', { leadId: 'l1' })])
    const summary = callChecksByStaff(r, calls, (when) => when < at('10:30'))
    assert.deepEqual(summary.get('s'), { checked: 1, noTap: 0, tooFast: 0 })
    assert.equal(summary.get('a'), undefined)
  })
})

describe('follow-up reminders', () => {
  const ms = (hhmm: string) => new Date(`2026-12-05T${hhmm}:00`).getTime()
  const f = (over: Partial<FollowUp>): FollowUp => ({
    id: 'f',
    leadId: 'l1',
    assignedTo: 's',
    dueOn: '2026-12-05',
    dueTime: '14:30',
    note: '',
    doneAt: null,
    createdBy: 'a',
    createdAt: ctx.now,
    ...over,
  })

  it('says nothing early, "soon" in the last 15 minutes, then "due" for the rest of the day', () => {
    const list = [f({})]
    assert.deepEqual(dueReminders(list, 's', ms('14:00'), '2026-12-05'), [])
    assert.equal(dueReminders(list, 's', ms('14:20'), '2026-12-05')[0]?.kind, 'soon')
    assert.equal(dueReminders(list, 's', ms('14:30'), '2026-12-05')[0]?.kind, 'due')
    assert.equal(dueReminders(list, 's', ms('18:00'), '2026-12-05')[0]?.kind, 'due')
  })

  it('gives "soon" and "due" different keys, so each shows once', () => {
    const soon = dueReminders([f({})], 's', ms('14:20'), '2026-12-05')[0]
    const due = dueReminders([f({})], 's', ms('14:31'), '2026-12-05')[0]
    assert.notEqual(soon?.key, due?.key)
  })

  it('only reminds the owner, and skips done, untimed and other-day follow-ups', () => {
    const list = [f({ id: 'other', assignedTo: 'a' }), f({ id: 'done', doneAt: ctx.now }), f({ id: 'untimed', dueTime: null }), f({ id: 'tomorrow', dueOn: '2026-12-06' })]
    assert.deepEqual(dueReminders(list, 's', ms('15:00'), '2026-12-05'), [])
  })

  it('sorts by date, then time, with untimed last on the day', () => {
    const list = [f({ id: 'untimed', dueTime: null }), f({ id: 'late', dueTime: '16:00' }), f({ id: 'early', dueTime: '09:00' }), f({ id: 'yesterday', dueOn: '2026-12-04', dueTime: null })]
    assert.deepEqual([...list].sort(byDue).map((x) => x.id), ['yesterday', 'early', 'late', 'untimed'])
  })
})

describe('follow-up times', () => {
  it('stores the time, refuses a missing or malformed one, and logCall carries it', () => {
    const d = data()
    const lead = addLead(d, ctx, {
      name: 'Ada',
      phone: '08031234567',
      email: null,
      courseId: null,
      branchId: null,
      source: 'instagram',
      campaignId: null,
      assignedTo: 's',
      cohort: null,
      enquiredAt: ctx.now,
      notes: '',
      readiness: null,
      affordability: null,
      paymentPlan: null,
      occupation: null,
    })
    assert.ok(lead.ok)
    if (!lead.ok) return
    assert.equal(addFollowUp(d, ctx, lead.value.id, '2026-12-06', '25:00', '').ok, false)
    assert.equal(addFollowUp(d, ctx, lead.value.id, '2026-12-06', '', '').ok, false, 'every new follow-up needs a time for its reminder')
    assert.equal(
      logCall(d, ctx, { leadId: lead.value.id, outcome: 'answered', outcomeDetail: '', note: '', objectionId: null, temperature: null, followUpOn: '2026-12-07', followUpTime: null, completesFollowUpId: null, lost: null }).ok,
      false,
    )
    assert.equal(d.calls.length, 0, 'a refused call saves nothing')
    assert.ok(addFollowUp(d, ctx, lead.value.id, '2026-12-06', '10:00', '').ok)
    assert.ok(
      logCall(d, ctx, { leadId: lead.value.id, outcome: 'answered', outcomeDetail: '', note: 'Wants the plan', objectionId: null, temperature: null, followUpOn: '2026-12-07', followUpTime: '09:15', completesFollowUpId: null, lost: null }).ok,
    )
    assert.deepEqual(
      d.followUps.map((x) => [x.dueOn, x.dueTime, x.assignedTo]),
      [
        ['2026-12-06', '10:00', 's'],
        ['2026-12-07', '09:15', 's'],
      ],
    )
  })
})

describe('email templates', () => {
  const input = { name: 'Reminder', subject: 'See you at {{event}}', body: 'Hi {{first_name}}' }

  it('allows three, then refuses a fourth until one is deleted', () => {
    const d = data()
    for (let i = 0; i < 3; i++) assert.ok(saveEmailTemplate(d, ctx, null, { ...input, name: `T${i}` }).ok)
    const fourth = saveEmailTemplate(d, ctx, null, input)
    assert.equal(fourth.ok ? null : fourth.code, 'template_limit')
    assert.ok(deleteEmailTemplate(d, ctx, d.emailTemplates[0].id).ok)
    assert.ok(saveEmailTemplate(d, ctx, null, input).ok)
  })

  it('is admin-only, and refuses placeholders nothing fills', () => {
    const d = data()
    const asSeller = saveEmailTemplate(d, { ...ctx, actor: seller }, null, input)
    assert.equal(asSeller.ok ? null : asSeller.code, 'forbidden')
    const typo = saveEmailTemplate(d, ctx, null, { ...input, body: 'Hi {{firstname}}' })
    assert.equal(typo.ok ? null : typo.code, 'unknown_placeholder')
  })

  it('maps the database limit to its own code', () => {
    const err = new PostgrestError({ code: 'P0001', message: 'email_templates_limit', details: '', hint: '' })
    assert.equal(codeFor(err), 'template_limit')
  })
})

describe('event emails', () => {
  const event = { title: 'UI/UX masterclass', date: '2026-12-12', startTime: '18:30', venue: 'https://zoom.us/j/1' }

  it('fills placeholders per person and leaves unknown ones alone', () => {
    const v = placeholderValues(event, { name: '  Ada  Obi ' })
    assert.equal(fillPlaceholders('Hi {{first_name}}, {{ event }} is on {{date}} at {{time}}: {{link}} {{nope}}', v), 'Hi Ada, UI/UX masterclass is on Saturday 12 December 2026 at 6:30 PM: https://zoom.us/j/1 {{nope}}')
    assert.equal(placeholderValues({ ...event, startTime: null }, { name: 'Ada' }).time, '')
    assert.deepEqual(unknownPlaceholders('{{name}} {{Nope}} {{nope}}'), ['{{Nope}}', '{{nope}}'])
  })

  it('escapes sign-up text in the HTML and links web addresses', () => {
    const html = bodyToHtml('Hi <b>Ada</b> & co\nline two\n\nJoin https://zoom.us/j/1?a=1&b=2')
    assert.ok(html.includes('Hi &lt;b&gt;Ada&lt;/b&gt; &amp; co<br>line two'))
    assert.ok(html.includes('<a href="https://zoom.us/j/1?a=1&amp;b=2">'))
    assert.equal((html.match(/<p /g) ?? []).length, 2)
  })

  it('validates send requests at the API boundary', () => {
    const ok = { eventId: 'e', registrationIds: ['r1'], subject: 'Hi\n{{name}}', body: 'Body', templateId: null }
    const parsed = parseSendRequest(ok)
    assert.equal(parsed.ok && parsed.value.subject, 'Hi {{name}}')
    const many = Array.from({ length: MAX_RECIPIENTS + 1 }, (_, i) => `r${i}`)
    assert.equal(parseSendRequest({ ...ok, registrationIds: many }).ok, false)
    assert.equal(parseSendRequest({ ...ok, registrationIds: [] }).ok, false)
    assert.equal(parseSendRequest({ ...ok, registrationIds: ['r1', 'r1'] }).ok, false)
    assert.equal(parseSendRequest({ ...ok, registrationIds: ['r1', 7] }).ok, false)
    assert.equal(parseSendRequest({ ...ok, subject: '  ' }).ok, false)
    const typo = parseSendRequest({ ...ok, body: '{{frist_name}}' })
    assert.equal(typo.ok ? null : typo.code, 'unknown_placeholder')
    assert.equal(parseSendRequest('nope').ok, false)
  })

  it('counts sends in a rolling 24 hours', () => {
    const now = Date.parse('2026-12-05T12:00:00Z')
    const sent = [{ sentAt: '2026-12-04T11:59:00Z' }, { sentAt: '2026-12-04T12:01:00Z' }, { sentAt: '2026-12-05T11:00:00Z' }]
    assert.equal(sentInLastDay(sent, now), 2)
    assert.ok(DAILY_EMAIL_LIMIT > MAX_RECIPIENTS)
  })
})

describe('saving', () => {
  it('never writes sent emails or taps from the browser', () => {
    const before = data()
    const after = data()
    after.eventEmails.push({ id: 'm', eventId: 'e', registrationId: 'r', toName: 'Ada', toEmail: 'a@x.com', subject: 'Hi', templateId: null, sentBy: 'a', sentAt: ctx.now, providerId: null })
    after.contactTaps.push(tap('a', '10:00', { leadId: 'l1' }))
    assert.deepEqual(diff(before, after), [])
  })

  it('writes templates like other tables', () => {
    const before = data()
    const after = data()
    assert.ok(saveEmailTemplate(after, ctx, null, { name: 'T', subject: 'S', body: 'B' }).ok)
    const ops = diff(before, after)
    assert.equal(ops.length, 1)
    assert.equal(ops[0].kind === 'insert' && ops[0].collection, 'emailTemplates')
  })
})
