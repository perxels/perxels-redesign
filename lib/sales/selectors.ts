import {
  RECOVERABLE,
  STAGES,
  type AnswerOption,
  type Call,
  type CrmData,
  type CrmEvent,
  type Course,
  type EventCall,
  type EventEmail,
  type FollowUp,
  type Lead,
  type LossReason,
  type Payment,
  type Registration,
  type Role,
  type Source,
  type Stage,
  type Staff,
  type StaffDay,
} from './types'
import { checkCalls, type CallChecks } from './checks'
import { byDue } from './reminders'

// Every figure the screens show is derived here from records. Nothing is stored
// pre-aggregated, so a rejected payment or a recovered lead changes every report at once.

export interface Paid {
  slot: number
  school: number
  firstSlotOn: string | null
  firstSchoolOn: string | null
}

export interface Index {
  data: CrmData
  paid: Map<string, Paid>
  courseById: Map<string, Course>
  leadById: Map<string, Lead>
  staffById: Map<string, Staff>
  /** Each lead's most recent call, if it has ever been called. */
  lastCallByLead: Map<string, Call>
  stageOf: (lead: Lead) => Stage
  /** The lead an attendee is, by phone or email, including leads the viewer cannot open. */
  linkOf: (contact: Pick<Registration, 'phone' | 'email'>) => AttendeeLink | null
  /** Each attendee's most recent logged call. */
  lastEventCall: Map<string, EventCall>
  /** Logged calls against Call / WhatsApp taps; meaningful to admins, who load everyone's taps. */
  callChecks: CallChecks
}

/** A lead as an attendee row needs it, whether or not the viewer can open the lead. */
export interface LinkedLead {
  id: string
  /** The full lead when the viewer can open it; null for a colleague's lead. */
  lead: Lead | null
  assignedTo: string | null
  stage: Stage
  lost: boolean
  source: Source
  createdAt: string
}

export interface AttendeeLink {
  lead: LinkedLead
  by: 'phone' | 'email'
  /** The phone matched this lead but the email matched a different one; someone should check. */
  conflict: boolean
}

const emailKey = (email: string | null) => email?.trim().toLowerCase() || null

/** Only verified payments count; pending and rejected ones never reach a total. */
export function verifiedTotals(payments: readonly Pick<Payment, 'status' | 'leadId' | 'kind' | 'amount' | 'paidOn'>[]): Map<string, Paid> {
  const out = new Map<string, Paid>()
  for (const p of payments) {
    if (p.status !== 'verified') continue
    const row = out.get(p.leadId) ?? { slot: 0, school: 0, firstSlotOn: null, firstSchoolOn: null }
    if (p.kind === 'slot_fee') {
      row.slot += p.amount
      if (!row.firstSlotOn || p.paidOn < row.firstSlotOn) row.firstSlotOn = p.paidOn
    } else {
      row.school += p.amount
      if (!row.firstSchoolOn || p.paidOn < row.firstSchoolOn) row.firstSchoolOn = p.paidOn
    }
    out.set(p.leadId, row)
  }
  return out
}

/**
 * The slot fee is a deposit out of the full school fee, so both count toward
 * enrolment. "Enrolled" needs the course fee to be known; without it a paying
 * lead stays at "school fee" rather than being guessed complete.
 */
export function deriveStage(lead: Pick<Lead, 'manualStage'>, paid: Paid | undefined, course: Course | undefined): Stage {
  if (paid && paid.school > 0) {
    const fee = course?.schoolFee
    if (fee != null && paid.slot + paid.school >= fee) return 'enrolled'
    return 'school_fee'
  }
  if (paid && paid.slot > 0) return 'slot_fee'
  return lead.manualStage
}

export function buildIndex(data: CrmData): Index {
  const paid = verifiedTotals(data.payments)
  const courseById = new Map(data.courses.map((c) => [c.id, c]))
  const leadById = new Map(data.leads.map((l) => [l.id, l]))
  const staffById = new Map(data.staff.map((s) => [s.id, s]))
  const lastCallByLead = new Map<string, Call>()
  for (const c of data.calls) {
    const seen = lastCallByLead.get(c.leadId)
    if (!seen || c.at > seen.at) lastCallByLead.set(c.leadId, c)
  }
  const lastEventCall = new Map<string, EventCall>()
  for (const c of data.eventCalls) {
    const seen = lastEventCall.get(c.registrationId)
    if (!seen || c.at > seen.at) lastEventCall.set(c.registrationId, c)
  }
  const stageOf = (lead: Pick<Lead, 'id' | 'manualStage' | 'courseId'>, totals: Map<string, Paid>) =>
    deriveStage(lead, totals.get(lead.id), lead.courseId ? courseById.get(lead.courseId) : undefined)

  // Leads the viewer can open come first and win; the database's outlines fill in the rest.
  const outlinePaid = verifiedTotals(data.attendeePayments.map((p) => ({ ...p, status: 'verified' as const })))
  const linked: [LinkedLead, string, string | null][] = [
    ...data.leads.map((l): [LinkedLead, string, string | null] => [
      { id: l.id, lead: l, assignedTo: l.assignedTo, stage: stageOf(l, paid), lost: !!l.loss, source: l.source, createdAt: l.createdAt },
      l.phone,
      l.email,
    ]),
    ...data.attendeeLeads
      .filter((a) => !leadById.has(a.id))
      .map((a): [LinkedLead, string, string | null] => [
        { id: a.id, lead: null, assignedTo: a.assignedTo, stage: stageOf(a, outlinePaid), lost: a.lost, source: a.source, createdAt: a.createdAt },
        a.phone,
        a.email,
      ]),
  ]
  const byPhone = new Map<string, LinkedLead>()
  const byEmail = new Map<string, LinkedLead>()
  for (const [l, phone, rawEmail] of linked) {
    const email = emailKey(rawEmail)
    if (!byPhone.has(phone)) byPhone.set(phone, l)
    // Emails are not unique across leads; the first one found keeps it.
    if (email && !byEmail.has(email)) byEmail.set(email, l)
  }
  const linkOf = (contact: Pick<Registration, 'phone' | 'email'>): AttendeeLink | null => {
    const phone = byPhone.get(contact.phone)
    const email = byEmail.get(emailKey(contact.email) ?? '')
    if (phone) return { lead: phone, by: 'phone', conflict: !!email && email.id !== phone.id }
    return email ? { lead: email, by: 'email', conflict: false } : null
  }

  return {
    data,
    paid,
    courseById,
    leadById,
    staffById,
    lastCallByLead,
    stageOf: (lead) => stageOf(lead, paid),
    linkOf,
    lastEventCall,
    callChecks: checkCalls(data.calls, data.eventCalls, data.contactTaps),
  }
}

export const stageIndex = (s: Stage) => STAGES.indexOf(s)
export const monthOf = (iso: string) => iso.slice(0, 7)

const pad = (n: number) => String(n).padStart(2, '0')

/** The calendar day a timestamp falls on where the CRM is open (Lagos for Perxels), as yyyy-mm-dd. */
export function localDay(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Whole days from `from` to `to`, both yyyy-mm-dd; negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
}

/** Inclusive yyyy-mm-dd bounds. */
export interface DayRange {
  from: string
  to: string
}

export function monthRange(month: string): DayRange {
  const [y, m] = month.split('-').map(Number)
  return { from: `${month}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }
}

/** The range of the same length that ends the day before this one starts. */
export function previousRange(r: DayRange): DayRange {
  const len = daysBetween(r.from, r.to) + 1
  return { from: addDays(r.from, -len), to: addDays(r.from, -1) }
}

export const inRange = (day: string | null, r: DayRange | null) => !!day && (!r || (day >= r.from && day <= r.to))

/** Telemarketers see their own leads, branch managers their branch, everyone else all. */
export function canSeeLead(viewer: Staff, lead: Lead): boolean {
  if (viewer.role === 'sales') return lead.assignedTo === viewer.id
  if (viewer.role === 'branch_manager') return lead.branchId === viewer.branchId
  return true
}

/** Whether canSeeLead lets this role see every lead, so the local data holds all of them. */
export const seesEveryLead = (role: Role) => role !== 'sales' && role !== 'branch_manager'

export interface Scope {
  /** Inclusive days, or null for all time. */
  period: DayRange | null
  branchId: string | null
  courseId: string | null
}

export const ALL_TIME: Scope = { period: null, branchId: null, courseId: null }

function matchesDims(lead: Lead, scope: Scope) {
  if (scope.branchId && lead.branchId !== scope.branchId) return false
  if (scope.courseId && lead.courseId !== scope.courseId) return false
  return true
}

/** Leads whose enquiry falls in the period: the cohort every lead figure describes. */
export function scopedLeads(ix: Index, viewer: Staff, scope: Scope): Lead[] {
  return ix.data.leads.filter(
    (l) =>
      canSeeLead(viewer, l) &&
      matchesDims(l, scope) &&
      (!scope.period || inRange(l.enquiredAt.slice(0, 10), scope.period)),
  )
}

/** Verified payments received in the period, for leads the viewer can see. */
export function scopedRevenue(ix: Index, viewer: Staff, scope: Scope): Payment[] {
  return ix.data.payments.filter((p) => {
    if (p.status !== 'verified') return false
    if (scope.period && !inRange(p.paidOn, scope.period)) return false
    const lead = ix.leadById.get(p.leadId)
    return !!lead && canSeeLead(viewer, lead) && matchesDims(lead, scope)
  })
}

export const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
export const ratio = (n: number, d: number) => (d === 0 ? null : n / d)

export interface FunnelStep {
  stage: Stage
  reached: number
  /** Share of all enquiries that reached this step. */
  ofTotal: number | null
  /** Share of the previous step that made it here. */
  fromPrevious: number | null
  /**
   * Active leads standing at this step now. Lost leads are left out: the count opens the
   * active leads at the step, and a lost lead is not still anywhere.
   */
  stillHere: number
}

export function funnel(ix: Index, leads: Lead[]): FunnelStep[] {
  const counts = STAGES.map(() => 0)
  const still = STAGES.map(() => 0)
  for (const lead of leads) {
    const at = stageIndex(ix.stageOf(lead))
    for (let i = 0; i <= at; i++) counts[i]++
    if (!lead.loss) still[at]++
  }
  return STAGES.map((stage, i) => ({
    stage,
    reached: counts[i],
    ofTotal: ratio(counts[i], counts[0]),
    fromPrevious: i === 0 ? null : ratio(counts[i], counts[i - 1]),
    stillHere: still[i],
  }))
}

export function reached(ix: Index, leads: Lead[], stage: Stage) {
  const min = stageIndex(stage)
  return leads.filter((l) => stageIndex(ix.stageOf(l)) >= min)
}

export interface Headline {
  enquiries: number
  enrolled: number
  revenue: number
  lost: number
  recovered: number
}

export function headline(ix: Index, viewer: Staff, scope: Scope): Headline {
  const leads = scopedLeads(ix, viewer, scope)
  return {
    enquiries: leads.length,
    enrolled: leads.filter((l) => ix.stageOf(l) === 'enrolled').length,
    revenue: sum(scopedRevenue(ix, viewer, scope).map((p) => p.amount)),
    lost: leads.filter((l) => l.loss).length,
    recovered: leads.filter((l) => !l.loss && l.lossHistory.length > 0).length,
  }
}

/**
 * Potential = fee × leads at the step; actual = verified money for those leads. The slot fee
 * is a deposit out of the course's school fee, so the school-fee potential is what is left
 * after it; otherwise a student who paid everything would never show as fully collected.
 */
export function potentialVsActual(ix: Index, leads: Lead[], kind: 'slot' | 'school') {
  let potential = 0
  let actual = 0
  let unpriced = 0
  for (const l of leads) {
    const course = l.courseId ? ix.courseById.get(l.courseId) : undefined
    const fee =
      kind === 'slot' ? course?.slotFee : course?.schoolFee == null ? null : Math.max(course.schoolFee - (course.slotFee ?? 0), 0)
    if (fee == null) unpriced++
    else potential += fee
    const p = ix.paid.get(l.id)
    actual += p ? (kind === 'slot' ? p.slot : p.school) : 0
  }
  return { potential, actual, unpriced }
}

export interface MonthPoint {
  month: string
  enquiries: number
  slotFees: number
  revenue: number
}

export function monthlyTrend(ix: Index, viewer: Staff, scope: Scope, endMonth: string, months = 6): MonthPoint[] {
  const keys: string[] = []
  const [y, m] = endMonth.split('-').map(Number)
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1))
    keys.push(d.toISOString().slice(0, 7))
  }
  const dims = { ...scope, period: null }
  const leads = scopedLeads(ix, viewer, dims)
  const pays = scopedRevenue(ix, viewer, dims)
  return keys.map((month) => ({
    month,
    enquiries: leads.filter((l) => monthOf(l.enquiredAt) === month).length,
    slotFees: leads.filter((l) => {
      const p = ix.paid.get(l.id)
      return p?.firstSlotOn != null && monthOf(p.firstSlotOn) === month
    }).length,
    revenue: sum(pays.filter((p) => monthOf(p.paidOn) === month).map((p) => p.amount)),
  }))
}

export function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7)
}

// Follow-ups ---------------------------------------------------------------

export type FollowUpView = 'today' | 'overdue' | 'upcoming' | 'completed'

export function followUpView(f: FollowUp, today: string): FollowUpView {
  if (f.doneAt) return 'completed'
  if (f.dueOn < today) return 'overdue'
  if (f.dueOn === today) return 'today'
  return 'upcoming'
}

export function visibleFollowUps(ix: Index, viewer: Staff): FollowUp[] {
  return ix.data.followUps.filter((f) => {
    const lead = ix.leadById.get(f.leadId)
    if (!lead || !canSeeLead(viewer, lead)) return false
    return viewer.role !== 'sales' || f.assignedTo === viewer.id || lead.assignedTo === viewer.id
  })
}

/**
 * Whom the follow-ups can be narrowed to: every telemarketer, plus anyone else (an admin
 * working leads themselves) who owns a follow-up the viewer can see. Without the second group,
 * their follow-ups are listed under "Everyone" but can never be picked out.
 */
export function followUpOwners(ix: Index, viewer: Staff): Staff[] {
  const owners = new Set(visibleFollowUps(ix, viewer).map((f) => f.assignedTo))
  return ix.data.staff.filter((s) => s.role === 'sales' || owners.has(s.id))
}

/** The open follow-up a lead is waiting on, earliest first. */
export function nextFollowUp(ix: Index, leadId: string): FollowUp | null {
  let best: FollowUp | null = null
  for (const f of ix.data.followUps) {
    if (f.leadId !== leadId || f.doneAt) continue
    if (!best || byDue(f, best) < 0) best = f
  }
  return best
}

export function lastCall(ix: Index, leadId: string): Call | null {
  return ix.lastCallByLead.get(leadId) ?? null
}

/**
 * Nobody has worked this lead yet: no call logged (any outcome counts as an attempt), still
 * at the first stage, not lost. These are the people to call first.
 */
export const isUntouched = (ix: Index, lead: Lead) => !lead.loss && !ix.lastCallByLead.has(lead.id) && ix.stageOf(lead) === 'enquiry'

/** Leads the viewer can see that nobody has called yet, longest waiting first. */
export function untouchedLeads(ix: Index, viewer: Staff): Lead[] {
  return ix.data.leads
    .filter((l) => canSeeLead(viewer, l) && isUntouched(ix, l))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

// Telemarketing ------------------------------------------------------------

export const isConnected = (c: Call) => c.outcome === 'answered' || c.outcome === 'callback_requested'

export interface StaffPerformance {
  staff: Staff
  assigned: number
  calls: number
  connected: number
  /** Calls to masterclass and webinar attendees, counted apart from lead calls. */
  eventCalls: number
  /** Days in the range with at least one call. */
  callDays: number
  lastCallAt: string | null
  slotFees: number
  schoolFees: number
  followUpsDue: number
  followUpsOnTime: number
}

/**
 * Conversions credit the lead's assigned telemarketer on the day the first
 * verified payment of that kind landed, so a payment is never counted twice.
 * A null range means all time.
 */
export function staffPerformance(ix: Index, range: DayRange | null, today: string): StaffPerformance[] {
  const attendees = new Set(ix.data.registrations.map((r) => r.id))
  return ix.data.staff
    .filter((s) => s.role === 'sales' || ix.data.leads.some((l) => l.assignedTo === s.id))
    .map((staff) => {
      const mine = ix.data.leads.filter((l) => l.assignedTo === staff.id)
      const allCalls = ix.data.calls.filter((c) => c.by === staff.id)
      const calls = allCalls.filter((c) => inRange(localDay(c.at), range))
      // A removed attendee's calls go with them once the page reloads; skip them until then.
      const eventCalls = ix.data.eventCalls.filter((c) => c.by === staff.id && attendees.has(c.registrationId) && inRange(localDay(c.at), range))
      const due = ix.data.followUps.filter(
        (f) => f.assignedTo === staff.id && f.dueOn <= today && inRange(f.dueOn, range),
      )
      return {
        staff,
        assigned: mine.length,
        calls: calls.length,
        connected: calls.filter(isConnected).length,
        eventCalls: eventCalls.length,
        callDays: new Set(calls.map((c) => localDay(c.at))).size,
        lastCallAt: allCalls.reduce<string | null>((m, c) => (!m || c.at > m ? c.at : m), null),
        slotFees: mine.filter((l) => inRange(ix.paid.get(l.id)?.firstSlotOn ?? null, range)).length,
        schoolFees: mine.filter((l) => inRange(ix.paid.get(l.id)?.firstSchoolOn ?? null, range)).length,
        followUpsDue: due.length,
        followUpsOnTime: due.filter((f) => f.doneAt && localDay(f.doneAt) <= f.dueOn).length,
      }
    })
    .sort((a, b) => b.slotFees - a.slotFees || b.schoolFees - a.schoolFees || b.calls - a.calls)
}

export interface DayActivity {
  day: string
  calls: number
  connected: number
  slotFees: number
  schoolFees: number
}

/** One telemarketer's work day by day across the range, oldest first; days with nothing still appear. */
export function dailyActivity(ix: Index, staffId: string, range: DayRange): DayActivity[] {
  const days: DayActivity[] = []
  for (let d = range.from; d <= range.to; d = addDays(d, 1))
    days.push({ day: d, calls: 0, connected: 0, slotFees: 0, schoolFees: 0 })
  const at = new Map(days.map((r) => [r.day, r]))
  for (const c of ix.data.calls) {
    if (c.by !== staffId) continue
    const r = at.get(localDay(c.at))
    if (!r) continue
    r.calls++
    if (isConnected(c)) r.connected++
  }
  for (const l of ix.data.leads) {
    if (l.assignedTo !== staffId) continue
    const p = ix.paid.get(l.id)
    const slot = p?.firstSlotOn ? at.get(p.firstSlotOn) : undefined
    const school = p?.firstSchoolOn ? at.get(p.firstSchoolOn) : undefined
    if (slot) slot.slotFees++
    if (school) school.schoolFees++
  }
  return days
}

export function median(xs: number[]): number {
  if (xs.length === 0) return 0
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

// Team activity --------------------------------------------------------------

export type Presence = 'online' | 'away' | 'offline'

/** The browser reports once a minute while someone works, so two missed beats means they stopped. */
export function presenceOf(lastSeenAt: string | null, nowMs: number): Presence {
  if (!lastSeenAt) return 'offline'
  const gap = nowMs - Date.parse(lastSeenAt)
  if (gap <= 150_000) return 'online'
  if (gap <= 15 * 60_000) return 'away'
  return 'offline'
}

export interface StaffActivity {
  staff: Staff
  presence: Presence
  /** Latest heartbeat on record, any day. */
  lastSeenAt: string | null
  /** The most recent day with a sign-in, and that day's row. */
  lastSignInDay: string | null
  day: StaffDay | null
  calls: number
  /** Notes, stage changes, payments and other recorded changes on the day. */
  actions: number
  lastActionAt: string | null
}

/**
 * What each active person did on one day: time in the CRM from the heartbeat, plus the
 * work they recorded. Time online without recorded work is the signal worth asking about.
 */
export function teamActivity(ix: Index, day: string, nowMs: number): StaffActivity[] {
  const daysOf = new Map<string, StaffDay[]>()
  for (const r of ix.data.staffDays) daysOf.set(r.staffId, [...(daysOf.get(r.staffId) ?? []), r])
  return ix.data.staff
    .filter((s) => s.active)
    .map((staff) => {
      const rows = daysOf.get(staff.id) ?? []
      const lastSeenAt = rows.reduce<string | null>((m, r) => (!m || r.lastSeenAt > m ? r.lastSeenAt : m), null)
      const lastSignInDay = rows.filter((r) => r.signIns > 0).reduce<string | null>((m, r) => (!m || r.day > m ? r.day : m), null)
      const stamps: string[] = []
      for (const a of ix.data.activities) if (a.by === staff.id && localDay(a.at) === day) stamps.push(a.at)
      for (const p of ix.data.payments) if (p.recordedBy === staff.id && localDay(p.recordedAt) === day) stamps.push(p.recordedAt)
      const calls = ix.data.calls.filter((c) => c.by === staff.id && localDay(c.at) === day)
      const all = [...stamps, ...calls.map((c) => c.at)]
      return {
        staff,
        presence: presenceOf(lastSeenAt, nowMs),
        lastSeenAt,
        lastSignInDay,
        day: rows.find((r) => r.day === day) ?? null,
        calls: calls.length,
        actions: stamps.length,
        lastActionAt: all.reduce<string | null>((m, t) => (!m || t > m ? t : m), null),
      }
    })
    .sort((a, b) => (b.lastSeenAt ?? '').localeCompare(a.lastSeenAt ?? ''))
}

// Marketing ---------------------------------------------------------------

export interface SpendRow {
  key: string
  spend: number
  leads: number
  paying: number
  revenue: number
  assisted: number
}

function payingAndRevenue(ix: Index, leads: Lead[]) {
  let paying = 0
  let revenue = 0
  for (const l of leads) {
    const p = ix.paid.get(l.id)
    if (p && p.slot + p.school > 0) {
      paying++
      revenue += p.slot + p.school
    }
  }
  return { paying, revenue }
}

/** Leads keep their original campaign; later touchpoints count as "assisted", never as a second lead. */
export function campaignPerformance(ix: Index): SpendRow[] {
  return ix.data.campaigns.map((c) => {
    const leads = ix.data.leads.filter((l) => l.campaignId === c.id)
    return {
      key: c.id,
      spend: sum(ix.data.expenses.filter((e) => e.campaignId === c.id).map((e) => e.amount)),
      leads: leads.length,
      ...payingAndRevenue(ix, leads),
      assisted: ix.data.leads.filter(
        (l) => l.campaignId !== c.id && l.touchpoints.some((t) => t.campaignId === c.id),
      ).length,
    }
  })
}

export function spendBy(ix: Index, dim: 'platform' | 'branch'): SpendRow[] {
  const keys = new Set<string>()
  const keyOfExpense = (e: CrmData['expenses'][number]) => (dim === 'platform' ? e.platform : e.branchId ?? '')
  const keyOfLead = (l: Lead) => (dim === 'platform' ? l.source : l.branchId ?? '')
  ix.data.expenses.forEach((e) => keys.add(keyOfExpense(e)))
  ix.data.leads.forEach((l) => keys.add(keyOfLead(l)))
  return Array.from(keys)
    .map((key) => {
      const leads = ix.data.leads.filter((l) => keyOfLead(l) === key)
      return {
        key,
        spend: sum(ix.data.expenses.filter((e) => keyOfExpense(e) === key).map((e) => e.amount)),
        leads: leads.length,
        ...payingAndRevenue(ix, leads),
        assisted: 0,
      }
    })
    .sort((a, b) => b.spend - a.spend || b.leads - a.leads)
}

// Loss and recovery --------------------------------------------------------

export interface LossRow {
  key: string
  enquiries: number
  lost: number
}

// Answers ------------------------------------------------------------------------

export interface AnswerCount {
  option: AnswerOption
  leads: number
}

export interface AnswerBreakdown {
  /** Answers that are reasons, most given first. Hidden ones still count for the leads that gave them. */
  reasons: AnswerCount[]
  /** Answers that are not reasons ("No objection", "Didn't say"), kept apart from the bars. */
  others: AnswerCount[]
  /** Leads with no answer yet. */
  unanswered: number
}

/** How `leads` answered one question, counting each lead's latest answer once. */
export function answerBreakdown(leads: readonly Lead[], options: readonly AnswerOption[], answerOf: (l: Lead) => string | null): AnswerBreakdown {
  const counts = new Map<string, number>()
  let unanswered = 0
  for (const l of leads) {
    const a = answerOf(l)
    if (a === null) unanswered++
    else counts.set(a, (counts.get(a) ?? 0) + 1)
  }
  const reasons: AnswerCount[] = []
  const others: AnswerCount[] = []
  for (const option of options) {
    const n = counts.get(option.id)
    if (n) (option.isReason ? reasons : others).push({ option, leads: n })
  }
  reasons.sort((a, b) => b.leads - a.leads || a.option.position - b.option.position)
  return { reasons, others, unanswered }
}

/** Not lost and no slot fee yet: the leads "Why hasn't this lead joined yet?" is about. */
export const notJoinedYet = (ix: Index, l: Lead) => !l.loss && STAGES.indexOf(ix.stageOf(l)) < STAGES.indexOf('slot_fee')

export type LossDimension = 'reason' | 'stage' | 'source' | 'campaign' | 'branch' | 'course'

/** The lead's current loss, or the latest one it was won back from; null if never lost. */
export const latestLoss = (l: Lead): Lead['loss'] => l.loss ?? l.lossHistory[l.lossHistory.length - 1] ?? null

/**
 * Losses grouped by `dim`. Reason and stage describe why people left, so they count every lead
 * ever lost (its latest loss), won back or not: reactivating someone does not erase why they
 * left. The other dimensions compare loss rates, so there `lost` counts only those still lost.
 */
export function lossBy(ix: Index, leads: Lead[], dim: LossDimension): LossRow[] {
  const keyOf = (l: Lead): string => {
    switch (dim) {
      case 'reason':
        return latestLoss(l)?.reason ?? ''
      case 'stage':
        return latestLoss(l)?.stage ?? ''
      case 'source':
        return l.source
      case 'campaign':
        return l.campaignId ?? ''
      case 'branch':
        return l.branchId ?? ''
      case 'course':
        return l.courseId ?? ''
    }
  }
  const rows = new Map<string, LossRow>()
  for (const l of leads) {
    // Reason and stage only exist on lost leads; the others compare against all enquiries.
    const history = dim === 'reason' || dim === 'stage'
    if (history && !latestLoss(l)) continue
    const key = keyOf(l)
    const row = rows.get(key) ?? { key, enquiries: 0, lost: 0 }
    row.enquiries++
    if (history || l.loss) row.lost++
    rows.set(key, row)
  }
  return Array.from(rows.values()).sort((a, b) => b.lost - a.lost)
}

export const isRecoverable = (reason: LossReason) => RECOVERABLE.includes(reason)

export function recoveryOpportunities(leads: Lead[]): Lead[] {
  return leads
    .filter((l) => l.loss && isRecoverable(l.loss.reason))
    .sort((a, b) => (b.loss?.at ?? '').localeCompare(a.loss?.at ?? ''))
}

export interface Recovery {
  lead: Lead
  original: Lead['lossHistory'][number]
  paidSince: number
}

export function recoveryHistory(ix: Index, leads: Lead[]): Recovery[] {
  return leads
    .filter((l) => !l.loss && l.lossHistory.length > 0)
    .map((lead) => {
      const original = lead.lossHistory[lead.lossHistory.length - 1]
      const paidSince = sum(
        ix.data.payments
          .filter(
            (p) =>
              p.leadId === lead.id &&
              p.status === 'verified' &&
              p.paidOn >= original.recoveredAt.slice(0, 10),
          )
          .map((p) => p.amount),
      )
      return { lead, original, paidSince }
    })
    .sort((a, b) => b.original.recoveredAt.localeCompare(a.original.recoveredAt))
}

// Events -------------------------------------------------------------------

export interface EventStats {
  event: CrmEvent
  registered: number
  called: number
  attended: number
  /** Attendees who are also leads (same phone or email). */
  alsoLeads: number
  /** Payers and money credited to this event; see eventResults for the rule. */
  slotAfter: number
  schoolAfter: number
  revenueAfter: number
  /** The part of the above from leads the event brought in rather than ones already on file. */
  newPayers: number
  newRevenue: number
  /** Registered, did not attend, and paid on or after the event day. Never credited. */
  noShowPayers: number
}

/**
 * Every event's figures at once. A verified payment is credited to one event only: the most
 * recent one its lead attended on or before the day it was paid, with no time limit, so the
 * events' totals add up. Leads the viewer cannot open still count (crm_attendee_payments), so
 * a telemarketer sees the same figures as an admin. A lead is "new from the event" when it
 * was created on or after the event day, or made from an attendee (source "event").
 */
/** One registration as the event page lists it. */
export interface AttendeeRow {
  r: Registration
  link: AttendeeLink | null
  /** The latest logged call, if any. */
  call: EventCall | null
  /** Emails sent to them about this event, oldest first. */
  emails: EventEmail[]
  /** Registrations for other events by the same person: same phone or same email (case ignored). */
  otherEvents: number
}

/**
 * The event page's rows, worked out in one pass over the CRM's registrations and emails,
 * rather than a scan of every registration for each attendee.
 */
export function attendeeRows(ix: Index, eventId: string): AttendeeRow[] {
  const { registrations, eventEmails } = ix.data
  const add = <T,>(map: Map<string, T[]>, key: string, value: T) => {
    const list = map.get(key)
    if (list) list.push(value)
    else map.set(key, [value])
  }
  const byPhone = new Map<string, string[]>()
  const byEmail = new Map<string, string[]>()
  for (const x of registrations) {
    if (x.eventId === eventId) continue
    add(byPhone, x.phone, x.id)
    const key = emailKey(x.email)
    if (key) add(byEmail, key, x.id)
  }
  const sent = new Map<string, EventEmail[]>()
  for (const e of eventEmails) if (e.eventId === eventId && e.registrationId) add(sent, e.registrationId, e)
  return registrations
    .filter((r) => r.eventId === eventId)
    .map((r) => {
      // A set, so someone matching another registration by both phone and email counts once.
      const others = new Set([...(byPhone.get(r.phone) ?? []), ...(byEmail.get(emailKey(r.email) ?? '') ?? [])])
      return { r, link: ix.linkOf(r), call: ix.lastEventCall.get(r.id) ?? null, emails: sent.get(r.id) ?? [], otherEvents: others.size }
    })
}

export function eventResults(ix: Index): Map<string, EventStats> {
  const { events, registrations } = ix.data
  const out = new Map<string, EventStats>(
    events.map((event) => [
      event.id,
      { event, registered: 0, called: 0, attended: 0, alsoLeads: 0, slotAfter: 0, schoolAfter: 0, revenueAfter: 0, newPayers: 0, newRevenue: 0, noShowPayers: 0 },
    ]),
  )
  const eventById = new Map(events.map((e) => [e.id, e]))
  const leadsAt = new Map<string, Set<string>>()
  const attendedBy = new Map<string, CrmEvent[]>()
  const noShows: { event: CrmEvent; leadId: string }[] = []
  const linkedById = new Map<string, LinkedLead>()
  for (const r of registrations) {
    const s = out.get(r.eventId)
    const event = eventById.get(r.eventId)
    if (!s || !event) continue
    s.registered++
    if (r.called || ix.lastEventCall.has(r.id)) s.called++
    if (r.attended) s.attended++
    const link = ix.linkOf(r)
    if (!link) continue
    linkedById.set(link.lead.id, link.lead)
    const at = leadsAt.get(r.eventId) ?? new Set<string>()
    leadsAt.set(r.eventId, at.add(link.lead.id))
    if (r.attended) attendedBy.set(link.lead.id, [...(attendedBy.get(link.lead.id) ?? []), event])
    else noShows.push({ event, leadId: link.lead.id })
  }
  for (const [eventId, leadIds] of Array.from(leadsAt)) {
    const s = out.get(eventId)
    if (s) s.alsoLeads = leadIds.size
  }

  // The viewer's own payments are current; the database's copies fill in everyone else's.
  const seen = new Set<string>()
  const payments: Pick<Payment, 'id' | 'leadId' | 'kind' | 'amount' | 'paidOn'>[] = []
  for (const p of [...ix.data.payments.filter((x) => x.status === 'verified'), ...ix.data.attendeePayments]) {
    if (seen.has(p.id) || !linkedById.has(p.leadId)) continue
    seen.add(p.id)
    payments.push(p)
  }

  const payers = new Map<string, { slot: Set<string>; school: Set<string>; fresh: Set<string> }>()
  for (const p of payments) {
    const credited = (attendedBy.get(p.leadId) ?? [])
      .filter((e) => e.date <= p.paidOn)
      .reduce<CrmEvent | null>((best, e) => (!best || e.date > best.date ? e : best), null)
    const s = credited ? out.get(credited.id) : undefined
    const lead = linkedById.get(p.leadId)
    if (!credited || !s || !lead) continue
    const who = payers.get(credited.id) ?? { slot: new Set<string>(), school: new Set<string>(), fresh: new Set<string>() }
    payers.set(credited.id, who)
    if (p.kind === 'slot_fee') who.slot.add(p.leadId)
    else who.school.add(p.leadId)
    s.revenueAfter += p.amount
    if (lead.source === 'event' || localDay(lead.createdAt) >= credited.date) {
      who.fresh.add(p.leadId)
      s.newRevenue += p.amount
    }
  }
  for (const [eventId, who] of Array.from(payers)) {
    const s = out.get(eventId)
    if (!s) continue
    s.slotAfter = who.slot.size
    s.schoolAfter = who.school.size
    s.newPayers = who.fresh.size
  }

  const noShowPaid = new Map<string, Set<string>>()
  for (const { event, leadId } of noShows) {
    if (!payments.some((p) => p.leadId === leadId && p.paidOn >= event.date)) continue
    noShowPaid.set(event.id, (noShowPaid.get(event.id) ?? new Set<string>()).add(leadId))
  }
  for (const [eventId, leadIds] of Array.from(noShowPaid)) {
    const s = out.get(eventId)
    if (s) s.noShowPayers = leadIds.size
  }
  return out
}

// Payments -----------------------------------------------------------------

export interface Balance {
  lead: Lead
  fee: number
  paid: number
  balance: number
}

/** Leads who have started paying toward a priced course and still owe part of it. */
export function outstandingBalances(ix: Index, leads: Lead[]): Balance[] {
  const out: Balance[] = []
  for (const lead of leads) {
    const p = ix.paid.get(lead.id)
    if (!p || p.slot + p.school === 0) continue
    const fee = lead.courseId ? ix.courseById.get(lead.courseId)?.schoolFee : null
    if (fee == null) continue
    const paid = p.slot + p.school
    if (paid < fee) out.push({ lead, fee, paid, balance: fee - paid })
  }
  return out.sort((a, b) => b.balance - a.balance)
}

export type DuplicatePayment = { kind: 'reference' | 'same_payment'; existing: Payment }

/**
 * A payment is a duplicate when its bank reference is already on a live payment,
 * or when the same lead already has a live payment of the same kind, amount and date.
 */
export function findDuplicatePayment(
  payments: Payment[],
  candidate: Pick<Payment, 'leadId' | 'kind' | 'amount' | 'paidOn' | 'reference'>,
): DuplicatePayment | null {
  const ref = candidate.reference.trim().toLowerCase()
  for (const p of payments) {
    if (p.status === 'rejected') continue
    if (ref && p.reference.trim().toLowerCase() === ref) return { kind: 'reference', existing: p }
    if (
      p.leadId === candidate.leadId &&
      p.kind === candidate.kind &&
      p.amount === candidate.amount &&
      p.paidOn === candidate.paidOn
    )
      return { kind: 'same_payment', existing: p }
  }
  return null
}

// Reports ------------------------------------------------------------------

export type ReportDimension = 'month' | 'cohort' | 'branch' | 'course' | 'source' | 'campaign'

export interface ReportRow {
  key: string
  enquiries: number
  slotFees: number
  schoolFees: number
  revenue: number
  /** null where spend cannot be attributed along this dimension (cohorts). */
  spend: number | null
}

export function report(ix: Index, viewer: Staff, scope: Scope, dim: ReportDimension): ReportRow[] {
  const leads = scopedLeads(ix, viewer, scope)
  const keyOfLead = (l: Lead): string => {
    switch (dim) {
      case 'month':
        return monthOf(l.enquiredAt)
      case 'cohort':
        return l.cohort ?? ''
      case 'branch':
        return l.branchId ?? ''
      case 'course':
        return l.courseId ?? ''
      case 'source':
        return l.source
      case 'campaign':
        return l.campaignId ?? ''
    }
  }
  const expenses = ix.data.expenses.filter((e) => {
    if (scope.period && !inRange(e.spentOn, scope.period)) return false
    if (scope.branchId && e.branchId !== scope.branchId) return false
    if (scope.courseId && e.courseId !== scope.courseId) return false
    return true
  })
  const keyOfExpense = (e: CrmData['expenses'][number]): string | null => {
    switch (dim) {
      case 'month':
        return monthOf(e.spentOn)
      case 'cohort':
        return null
      case 'branch':
        return e.branchId ?? ''
      case 'course':
        return e.courseId ?? ''
      case 'source':
        return e.platform
      case 'campaign':
        return e.campaignId ?? ''
    }
  }
  const rows = new Map<string, ReportRow>()
  const row = (key: string) => {
    const r = rows.get(key) ?? {
      key,
      enquiries: 0,
      slotFees: 0,
      schoolFees: 0,
      revenue: 0,
      spend: dim === 'cohort' ? null : 0,
    }
    rows.set(key, r)
    return r
  }
  for (const l of leads) {
    const r = row(keyOfLead(l))
    r.enquiries++
    const p = ix.paid.get(l.id)
    if (p?.firstSlotOn) r.slotFees++
    if (p?.firstSchoolOn) r.schoolFees++
    r.revenue += p ? p.slot + p.school : 0
  }
  for (const e of expenses) {
    const key = keyOfExpense(e)
    if (key === null) continue
    const r = row(key)
    r.spend = (r.spend ?? 0) + e.amount
  }
  const out = Array.from(rows.values())
  return dim === 'month' ? out.sort((a, b) => b.key.localeCompare(a.key)) : out.sort((a, b) => b.enquiries - a.enquiries)
}

export function sourceMix(leads: Lead[]): { source: Source; count: number }[] {
  const counts = new Map<Source, number>()
  leads.forEach((l) => counts.set(l.source, (counts.get(l.source) ?? 0) + 1))
  return Array.from(counts, ([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count)
}
