import {
  RECOVERABLE,
  STAGES,
  type Call,
  type CrmData,
  type CrmEvent,
  type Course,
  type FollowUp,
  type Lead,
  type LossReason,
  type Payment,
  type Source,
  type Stage,
  type Staff,
  type StaffDay,
} from './types'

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
}

/** Only verified payments count; pending and rejected ones never reach a total. */
export function verifiedTotals(payments: Payment[]): Map<string, Paid> {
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
export function deriveStage(lead: Lead, paid: Paid | undefined, course: Course | undefined): Stage {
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
  return {
    data,
    paid,
    courseById,
    leadById,
    staffById,
    lastCallByLead,
    stageOf: (lead) =>
      deriveStage(lead, paid.get(lead.id), lead.courseId ? courseById.get(lead.courseId) : undefined),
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

export interface Scope {
  /** yyyy-mm, or null for all time. */
  period: string | null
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
      (!scope.period || monthOf(l.enquiredAt) === scope.period),
  )
}

/** Verified payments received in the period, for leads the viewer can see. */
export function scopedRevenue(ix: Index, viewer: Staff, scope: Scope): Payment[] {
  return ix.data.payments.filter((p) => {
    if (p.status !== 'verified') return false
    if (scope.period && monthOf(p.paidOn) !== scope.period) return false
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
  /** Leads that reached this step and went no further. */
  stoppedHere: number
}

export function funnel(ix: Index, leads: Lead[]): FunnelStep[] {
  const counts = STAGES.map(() => 0)
  for (const lead of leads) {
    const at = stageIndex(ix.stageOf(lead))
    for (let i = 0; i <= at; i++) counts[i]++
  }
  return STAGES.map((stage, i) => ({
    stage,
    reached: counts[i],
    ofTotal: ratio(counts[i], counts[0]),
    fromPrevious: i === 0 ? null : ratio(counts[i], counts[i - 1]),
    stoppedHere: counts[i] - (counts[i + 1] ?? 0),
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

/** The open follow-up a lead is waiting on, earliest first. */
export function nextFollowUp(ix: Index, leadId: string): FollowUp | null {
  let best: FollowUp | null = null
  for (const f of ix.data.followUps) {
    if (f.leadId !== leadId || f.doneAt) continue
    if (!best || f.dueOn < best.dueOn) best = f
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
  return ix.data.staff
    .filter((s) => s.role === 'sales' || ix.data.leads.some((l) => l.assignedTo === s.id))
    .map((staff) => {
      const mine = ix.data.leads.filter((l) => l.assignedTo === staff.id)
      const allCalls = ix.data.calls.filter((c) => c.by === staff.id)
      const calls = allCalls.filter((c) => inRange(localDay(c.at), range))
      const due = ix.data.followUps.filter(
        (f) => f.assignedTo === staff.id && f.dueOn <= today && inRange(f.dueOn, range),
      )
      return {
        staff,
        assigned: mine.length,
        calls: calls.length,
        connected: calls.filter(isConnected).length,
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

export type LossDimension = 'reason' | 'stage' | 'source' | 'campaign' | 'branch' | 'course'

export function lossBy(ix: Index, leads: Lead[], dim: LossDimension): LossRow[] {
  const keyOf = (l: Lead): string => {
    switch (dim) {
      case 'reason':
        return l.loss?.reason ?? ''
      case 'stage':
        return l.loss?.stage ?? ''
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
    if ((dim === 'reason' || dim === 'stage') && !l.loss) continue
    const key = keyOf(l)
    const row = rows.get(key) ?? { key, enquiries: 0, lost: 0 }
    row.enquiries++
    if (l.loss) row.lost++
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
  /** Attendees whose phone is also on a lead. */
  alsoLeads: number
  slotAfter: number
  schoolAfter: number
  revenueAfter: number
}

/** The lead with this attendee's phone, if they are one; attendees are only ever linked by phone. */
export function leadForPhone(ix: Index, phone: string): Lead | null {
  return ix.data.leads.find((l) => l.phone === phone) ?? null
}

/**
 * A conversion counts for an event only when the attendee is also a lead (same phone) and
 * the payment is dated on or after the event.
 */
export function eventStats(ix: Index, event: CrmEvent): EventStats {
  const regs = ix.data.registrations.filter((r) => r.eventId === event.id)
  const byPhone = new Map(ix.data.leads.map((l) => [l.phone, l.id]))
  const leadIds = new Set(regs.flatMap((r) => byPhone.get(r.phone) ?? []))
  const after = ix.data.payments.filter(
    (p) => p.status === 'verified' && leadIds.has(p.leadId) && p.paidOn >= event.date,
  )
  const payers = (kind: Payment['kind']) => new Set(after.filter((p) => p.kind === kind).map((p) => p.leadId)).size
  return {
    event,
    registered: regs.length,
    called: regs.filter((r) => r.called).length,
    attended: regs.filter((r) => r.attended).length,
    alsoLeads: leadIds.size,
    slotAfter: payers('slot_fee'),
    schoolAfter: payers('school_fee'),
    revenueAfter: sum(after.map((p) => p.amount)),
  }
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
    if (scope.period && monthOf(e.spentOn) !== scope.period) return false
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
