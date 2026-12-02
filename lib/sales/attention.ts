import { canSee, type Section } from './access'
import {
  addDays,
  canSeeLead,
  daysBetween,
  median,
  previousRange,
  ratio,
  staffPerformance,
  sum,
  untouchedLeads,
  type DayRange,
  type Index,
  type StaffPerformance,
} from './selectors'
import type { GroupMember, Lead, Payment, Staff, WhatsappGroup } from './types'

// What needs attention before it costs Perxels money: leads sitting in a WhatsApp
// group past the slot-fee window, slot-fee payers without a school fee as their course
// start nears, and telemarketers whose work has dropped off. These numbers are
// Perxels' sales rules; change them here and every screen follows.

/** A new lead should get a first call within this long of being added to the CRM. */
export const FIRST_CALL_HOURS = 24
/** Past this share of the window an uncalled lead is flagged as running out of time. */
const FIRST_CALL_SOON = 0.5

/** A lead who joins a group has this long to pay the slot fee. */
export const SLOT_FEE_WINDOW_HOURS = 24
/** Days after the slot fee before a missing school fee is chased. */
export const SCHOOL_FEE_CHASE_DAYS = 8
/** An unpaid school fee becomes urgent once the course starts within this many days. */
export const START_SOON_DAYS = 7
/** Health and the alert strip look at today and the days before it, this many in all. */
export const HEALTH_WINDOW_DAYS = 7

const HOUR = 3_600_000
const naira = new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 })
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// Fees ------------------------------------------------------------------------
// Pending payments count as paid here: someone has the receipt, and chasing the student
// again would be wrong. They still need verifying, which the payments page tracks.

type FeeState = 'verified' | 'pending' | null

export interface Fees {
  /** A school-fee payment also holds the place, so it settles the slot fee too. */
  slot: FeeState
  school: FeeState
  slotPaidOn: string | null
  slotAmount: number
  /** From the latest payment that names one. */
  courseStartsOn: string | null
}

const better = (a: FeeState, b: FeeState): FeeState => (a === 'verified' || b === 'verified' ? 'verified' : a ?? b)

export function feesByLead(payments: Payment[]): Map<string, Fees> {
  const out = new Map<string, Fees>()
  const startRecordedAt = new Map<string, string>()
  for (const p of payments) {
    if (p.status === 'rejected') continue
    const f = out.get(p.leadId) ?? { slot: null, school: null, slotPaidOn: null, slotAmount: 0, courseStartsOn: null }
    const state: FeeState = p.status === 'verified' ? 'verified' : 'pending'
    if (p.kind === 'slot_fee') {
      f.slotAmount += p.amount
      if (!f.slotPaidOn || p.paidOn < f.slotPaidOn) f.slotPaidOn = p.paidOn
    } else f.school = better(f.school, state)
    f.slot = better(f.slot, state)
    if (p.courseStartsOn && p.recordedAt >= (startRecordedAt.get(p.leadId) ?? '')) {
      f.courseStartsOn = p.courseStartsOn
      startRecordedAt.set(p.leadId, p.recordedAt)
    }
    out.set(p.leadId, f)
  }
  return out
}

// The first call ---------------------------------------------------------------------
// The clock starts when the lead is added to the CRM, not at the form's timestamp: an
// imported sheet can hold week-old enquiries that nobody here could have called sooner.

export type FirstCall = 'fresh' | 'soon' | 'late'

export interface FirstCallStatus {
  level: FirstCall
  /** Hours since the lead was added. */
  hours: number
}

export function firstCallStatus(createdAt: string, nowMs: number): FirstCallStatus {
  const hours = Math.max(0, (nowMs - Date.parse(createdAt)) / HOUR)
  const level: FirstCall = hours > FIRST_CALL_HOURS ? 'late' : hours > FIRST_CALL_HOURS * FIRST_CALL_SOON ? 'soon' : 'fresh'
  return { level, hours }
}

// The slot-fee window -------------------------------------------------------------

export type SlotStatus =
  | { kind: 'paid'; verified: boolean }
  | { kind: 'waiting'; dueAt: string; msLeft: number }
  | { kind: 'overdue'; dueAt: string; msLate: number }

export function slotStatus(joinedAt: string, fees: Fees | undefined, nowMs: number): SlotStatus {
  if (fees?.slot) return { kind: 'paid', verified: fees.slot === 'verified' }
  const due = Date.parse(joinedAt) + SLOT_FEE_WINDOW_HOURS * HOUR
  const dueAt = new Date(due).toISOString()
  return nowMs <= due ? { kind: 'waiting', dueAt, msLeft: due - nowMs } : { kind: 'overdue', dueAt, msLate: nowMs - due }
}

export interface MemberRow {
  member: GroupMember
  lead: Lead
  group: WhatsappGroup
  slot: SlotStatus
  fees: Fees | undefined
}

/** Current members of live groups, on leads the viewer can see. Pass a group id for one group. */
export function memberRows(ix: Index, viewer: Staff, nowMs: number, groupId: string | null = null): MemberRow[] {
  const fees = feesByLead(ix.data.payments)
  const groups = new Map(ix.data.groups.map((g) => [g.id, g]))
  const out: MemberRow[] = []
  for (const member of ix.data.groupMembers) {
    if (member.leftAt || (groupId && member.groupId !== groupId)) continue
    const group = groups.get(member.groupId)
    const lead = ix.leadById.get(member.leadId)
    if (!group || !lead || !canSeeLead(viewer, lead)) continue
    if (!groupId && group.archived) continue
    out.push({ member, lead, group, slot: slotStatus(member.joinedAt, fees.get(lead.id), nowMs), fees: fees.get(lead.id) })
  }
  return out
}

/**
 * Unpaid group members, one row per lead (their earliest join), lost leads left out:
 * overdue first, longest late at the top, then those still inside the window.
 */
export function slotFeeWatch(rows: MemberRow[]): MemberRow[] {
  const byLead = new Map<string, MemberRow>()
  for (const r of rows) {
    if (r.slot.kind === 'paid' || r.lead.loss) continue
    const seen = byLead.get(r.lead.id)
    if (!seen || r.member.joinedAt < seen.member.joinedAt) byLead.set(r.lead.id, r)
  }
  const late = (r: MemberRow) => (r.slot.kind === 'overdue' ? r.slot.msLate : r.slot.kind === 'waiting' ? -r.slot.msLeft : 0)
  return Array.from(byLead.values()).sort((a, b) => late(b) - late(a))
}

/** Overdue by more than a whole extra window: the place should be reclaimed or the lead chased today. */
export const isLongOverdue = (s: SlotStatus) => s.kind === 'overdue' && s.msLate > SLOT_FEE_WINDOW_HOURS * HOUR

// The school-fee chase ---------------------------------------------------------------

export type SchoolLevel = 'urgent' | 'chase' | 'waiting'

export interface SchoolRow {
  lead: Lead
  slotPaidOn: string
  daysSinceSlot: number
  startsOn: string | null
  /** Negative once the course has started. */
  daysToStart: number | null
  level: SchoolLevel
  /** School fee still to come: the course fee less the slot fee; null when the course has no fee set. */
  atStake: number | null
}

const SCHOOL_ORDER: Record<SchoolLevel, number> = { urgent: 0, chase: 1, waiting: 2 }

/** Slot-fee payers with no school-fee payment yet, most urgent first. Lost leads are left out. */
export function schoolFeeWatch(ix: Index, viewer: Staff, today: string): SchoolRow[] {
  const out: SchoolRow[] = []
  for (const [leadId, f] of Array.from(feesByLead(ix.data.payments))) {
    if (!f.slotPaidOn || f.school) continue
    const lead = ix.leadById.get(leadId)
    if (!lead || lead.loss || !canSeeLead(viewer, lead)) continue
    const daysSinceSlot = daysBetween(f.slotPaidOn, today)
    const daysToStart = f.courseStartsOn ? daysBetween(today, f.courseStartsOn) : null
    const level: SchoolLevel =
      daysToStart !== null && daysToStart <= START_SOON_DAYS ? 'urgent' : daysSinceSlot >= SCHOOL_FEE_CHASE_DAYS ? 'chase' : 'waiting'
    const fee = lead.courseId ? ix.courseById.get(lead.courseId)?.schoolFee ?? null : null
    out.push({
      lead,
      slotPaidOn: f.slotPaidOn,
      daysSinceSlot,
      startsOn: f.courseStartsOn,
      daysToStart,
      level,
      atStake: fee === null ? null : Math.max(fee - f.slotAmount, 0),
    })
  }
  return out.sort(
    (a, b) =>
      SCHOOL_ORDER[a.level] - SCHOOL_ORDER[b.level] ||
      (a.daysToStart ?? Infinity) - (b.daysToStart ?? Infinity) ||
      b.daysSinceSlot - a.daysSinceSlot,
  )
}

// Telemarketer health ------------------------------------------------------------------

export type Level = 'critical' | 'warning'
export type HealthLevel = Level | 'good'

export interface TelemarketerHealth {
  row: StaffPerformance
  level: HealthLevel
  reasons: { level: Level; text: string }[]
  activeLeads: number
  /** Their leads still uncalled after the first-call window. */
  uncalledLate: number
  slotOverdue: number
  schoolUrgent: number
  followUpsOverdue: number
}

export const healthWindow = (today: string): DayRange => ({ from: addDays(today, -(HEALTH_WINDOW_DAYS - 1)), to: today })

/**
 * Each active telemarketer over the health window, judged against the rest of the team
 * rather than a fixed quota: calls well under the team's middle figure, money left
 * waiting in groups, and follow-ups gone past their date.
 */
export function teamHealth(ix: Index, viewer: Staff, today: string, nowMs: number): TelemarketerHealth[] {
  const rows = staffPerformance(ix, healthWindow(today), today).filter((r) => r.staff.active && r.staff.role === 'sales')
  const slot = slotFeeWatch(memberRows(ix, viewer, nowMs)).filter((r) => r.slot.kind === 'overdue')
  const school = schoolFeeWatch(ix, viewer, today).filter((r) => r.level === 'urgent')
  const overdue = ix.data.followUps.filter((f) => !f.doneAt && f.dueOn < today)
  const uncalled = untouchedLeads(ix, viewer).filter((l) => firstCallStatus(l.createdAt, nowMs).level === 'late')
  const activeOf = (id: string) => ix.data.leads.filter((l) => l.assignedTo === id && !l.loss).length
  const working = rows.filter((r) => activeOf(r.staff.id) > 0)
  // With one telemarketer there is no team to compare against.
  const typicalCalls = working.length >= 2 ? median(working.map((r) => r.calls)) : 0
  const teamConnect = ratio(sum(working.map((r) => r.connected)), sum(working.map((r) => r.calls)))
  return rows
    .map((row) => {
      const id = row.staff.id
      const activeLeads = activeOf(id)
      const mineSlot = slot.filter((r) => r.lead.assignedTo === id)
      const slotOverdue = mineSlot.length
      const slotLong = mineSlot.filter((r) => isLongOverdue(r.slot)).length
      const schoolUrgent = school.filter((r) => r.lead.assignedTo === id).length
      const followUpsOverdue = overdue.filter((f) => f.assignedTo === id).length
      const uncalledLate = uncalled.filter((l) => l.assignedTo === id).length
      const reasons: TelemarketerHealth['reasons'] = []
      if (uncalledLate > 0)
        reasons.push({ level: 'critical', text: `${plural(uncalledLate, 'new lead', 'new leads')} not called within ${FIRST_CALL_HOURS} hours of being added` })
      if (activeLeads > 0 && row.calls === 0) reasons.push({ level: 'critical', text: `No calls logged in the last ${HEALTH_WINDOW_DAYS} days` })
      else if (activeLeads > 0 && typicalCalls > 0 && row.calls < typicalCalls * 0.5)
        reasons.push({ level: 'critical', text: `${row.calls} calls in ${HEALTH_WINDOW_DAYS} days, under half the team's typical ${Math.round(typicalCalls)}` })
      else if (activeLeads > 0 && typicalCalls > 0 && row.calls < typicalCalls * 0.8)
        reasons.push({ level: 'warning', text: `${row.calls} calls in ${HEALTH_WINDOW_DAYS} days, below the team's typical ${Math.round(typicalCalls)}` })
      const connect = ratio(row.connected, row.calls)
      if (row.calls >= 10 && connect !== null && teamConnect !== null && connect < teamConnect / 2)
        reasons.push({ level: 'warning', text: `Reaches ${Math.round(connect * 100)}% of the people they call; the team reaches ${Math.round(teamConnect * 100)}%` })
      if (slotLong > 0) reasons.push({ level: 'critical', text: `${plural(slotLong, 'group member', 'group members')} unpaid a day past the slot-fee deadline` })
      else if (slotOverdue > 0) reasons.push({ level: 'warning', text: `${plural(slotOverdue, 'group member', 'group members')} past the slot-fee deadline` })
      if (schoolUrgent > 0) reasons.push({ level: 'critical', text: `${plural(schoolUrgent, 'student starts', 'students start')} within ${START_SOON_DAYS} days without a school fee` })
      if (followUpsOverdue > 0) reasons.push({ level: 'warning', text: `${plural(followUpsOverdue, 'follow-up', 'follow-ups')} overdue` })
      const level: HealthLevel = reasons.some((r) => r.level === 'critical') ? 'critical' : reasons.length ? 'warning' : 'good'
      return { row, level, reasons, activeLeads, uncalledLate, slotOverdue, schoolUrgent, followUpsOverdue }
    })
    .sort((a, b) => HEALTH_ORDER[a.level] - HEALTH_ORDER[b.level] || a.row.calls - b.row.calls)
}

const HEALTH_ORDER: Record<HealthLevel, number> = { critical: 0, warning: 1, good: 2 }

// The alert strip ------------------------------------------------------------------------

export interface AttentionItem {
  /** Stable per kind of problem, so a dismissal can tell when the problems have changed. */
  key: string
  level: Level
  text: string
  href: string
  action: string
  section: Section
}

const names = (xs: string[]) => (xs.length <= 2 ? xs.join(' and ') : `${xs.slice(0, 2).join(', ')} and ${xs.length - 2} more`)

/**
 * What the viewer should act on now, worst first. A telemarketer sees their own leads and
 * their own pace; managers also see who on the team is falling behind and where the team is
 * slipping. Each item links to the list that fixes it.
 */
export function attentionFor(ix: Index, viewer: Staff, today: string, nowMs: number): AttentionItem[] {
  const items: AttentionItem[] = []
  const mine = viewer.role === 'sales'

  // New leads go cold fast, so an uncalled one is the first thing anyone should see.
  const uncalled = untouchedLeads(ix, viewer).filter((l) => !mine || l.assignedTo === viewer.id)
  if (uncalled.length > 0) {
    const late = uncalled.filter((l) => firstCallStatus(l.createdAt, nowMs).level === 'late').length
    items.push({
      key: `uncalled:${uncalled.length}:${late}`,
      level: late > 0 ? 'critical' : 'warning',
      text:
        late > 0
          ? `${plural(uncalled.length, 'new lead has', 'new leads have')} not been called yet, ${late} of them for over ${FIRST_CALL_HOURS} hours.`
          : `${plural(uncalled.length, 'new lead is', 'new leads are')} waiting for a first call.`,
      href: '/sales/leads?status=new',
      action: 'Call them',
      section: 'leads',
    })
  }

  const slot = slotFeeWatch(memberRows(ix, viewer, nowMs)).filter((r) => r.slot.kind === 'overdue')
  if (slot.length > 0)
    items.push({
      key: `slot:${slot.length}`,
      level: slot.some((r) => isLongOverdue(r.slot)) ? 'critical' : 'warning',
      text: `${plural(slot.length, 'lead has', 'leads have')} been in a WhatsApp group over ${SLOT_FEE_WINDOW_HOURS} hours without paying the slot fee.`,
      href: '/sales/leads/groups?tab=slot',
      action: 'Chase them',
      section: 'whatsapp',
    })

  const school = schoolFeeWatch(ix, viewer, today)
  const urgent = school.filter((r) => r.level === 'urgent')
  if (urgent.length > 0) {
    const stake = sum(urgent.map((r) => r.atStake ?? 0))
    items.push({
      key: `school-urgent:${urgent.length}`,
      level: 'critical',
      text: `${plural(urgent.length, 'slot-fee payer starts', 'slot-fee payers start')} within ${START_SOON_DAYS} days without a school fee${stake > 0 ? ` (${naira.format(stake)} at stake)` : ''}.`,
      href: '/sales/leads/groups?tab=school',
      action: 'See who',
      section: 'whatsapp',
    })
  }
  const chase = school.filter((r) => r.level === 'chase')
  if (chase.length > 0)
    items.push({
      key: `school-chase:${chase.length}`,
      level: 'warning',
      text: `${plural(chase.length, 'person', 'people')} paid a slot fee ${SCHOOL_FEE_CHASE_DAYS}+ days ago and no school fee yet.`,
      href: '/sales/leads/groups?tab=school',
      action: 'See who',
      section: 'whatsapp',
    })

  const late = ix.data.followUps.filter((f) => {
    if (f.doneAt || f.dueOn >= today) return false
    const lead = ix.leadById.get(f.leadId)
    return !!lead && canSeeLead(viewer, lead) && (!mine || f.assignedTo === viewer.id)
  }).length
  if (late > 0)
    items.push({
      key: `follow-ups:${late}`,
      level: 'warning',
      text: `${plural(late, 'follow-up is', 'follow-ups are')} overdue.`,
      href: '/sales/telemarketing/follow-ups?view=overdue',
      action: 'Open them',
      section: 'follow-ups',
    })

  // A telemarketer's data holds only their own calls, so they are measured against their own last week.
  if (mine) {
    const window = healthWindow(today)
    const [now] = staffPerformance(ix, window, today).filter((r) => r.staff.id === viewer.id)
    const [before] = staffPerformance(ix, previousRange(window), today).filter((r) => r.staff.id === viewer.id)
    const active = ix.data.leads.some((l) => l.assignedTo === viewer.id && !l.loss)
    if (now && active && now.calls === 0)
      items.push({ key: 'pace:none', level: 'critical', text: `You have logged no calls in the last ${HEALTH_WINDOW_DAYS} days.`, href: '/sales/leads', action: 'Your leads', section: 'leads' })
    else if (now && before && before.calls > 0 && now.calls < before.calls * 0.6)
      items.push({
        key: `pace:${now.calls}`,
        level: 'warning',
        text: `${plural(now.calls, 'call', 'calls')} in the last ${HEALTH_WINDOW_DAYS} days, down from ${before.calls} the ${HEALTH_WINDOW_DAYS} days before.`,
        href: '/sales/telemarketing',
        action: 'Your performance',
        section: 'calls',
      })
  } else if (canSee(viewer.role, 'calls')) {
    const health = teamHealth(ix, viewer, today, nowMs)
    const critical = health.filter((h) => h.level === 'critical').map((h) => h.row.staff.name)
    if (critical.length > 0)
      items.push({
        key: `team:${critical.join(',')}`,
        level: 'critical',
        text: `Performance alert: ${names(critical)} ${critical.length === 1 ? 'is' : 'are'} well behind or leaving money waiting.`,
        href: '/sales/telemarketing',
        action: 'See why',
        section: 'calls',
      })
    const window = healthWindow(today)
    const sales = (r: StaffPerformance) => r.staff.role === 'sales'
    const now = staffPerformance(ix, window, today).filter(sales)
    const before = staffPerformance(ix, previousRange(window), today).filter(sales)
    const calls = [sum(now.map((r) => r.calls)), sum(before.map((r) => r.calls))]
    if (calls[1] > 0 && calls[0] < calls[1] * 0.75)
      items.push({
        key: `team-calls:${calls[0]}`,
        level: 'warning',
        text: `The team logged ${calls[0]} calls in the last ${HEALTH_WINDOW_DAYS} days, down ${Math.round((1 - calls[0] / calls[1]) * 100)}% on the ${HEALTH_WINDOW_DAYS} days before.`,
        href: '/sales/telemarketing',
        action: 'See the team',
        section: 'calls',
      })
  }

  return items.filter((i) => canSee(viewer.role, i.section)).sort((a, b) => (a.level === b.level ? 0 : a.level === 'critical' ? -1 : 1))
}
