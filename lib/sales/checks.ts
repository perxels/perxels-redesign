import type { Call, ContactTap, EventCall } from './types'

// Checks on logged calls, shown to admins. They catch lazy faking: a call logged with no tap
// on the CRM's Call or WhatsApp link for that person, or calls logged faster than anyone can
// dial. They do not catch a determined liar: a tap proves the link was opened, not that
// anyone answered.

/** A tap backs a call logged up to this long after it... */
export const TAP_BEFORE_MS = 2 * 60 * 60_000
/** ...or this long before it, for people who fill in the log while the phone rings. Both times come from the database's clock (supabase/migrations/20261205400000_sales_call_time.sql). */
export const TAP_AFTER_MS = 10 * 60_000
/** Two calls logged by one person closer together than this cannot both be real calls. */
export const TOO_FAST_MS = 30_000

export type CallFlag = 'no_tap' | 'too_fast'

export interface CallChecks {
  /** The first tap anyone recorded: calls logged earlier predate tracking and are not checked. Null until the first tap. */
  since: string | null
  /** Flags by call id, lead calls and attendee calls alike; calls that passed are absent. */
  flags: Map<string, CallFlag[]>
}

const targetOf = (t: Pick<ContactTap, 'leadId' | 'registrationId'>) => (t.leadId ? `l:${t.leadId}` : t.registrationId ? `r:${t.registrationId}` : null)

export function checkCalls(calls: readonly Call[], eventCalls: readonly EventCall[], taps: readonly ContactTap[]): CallChecks {
  const tapsAt = new Map<string, number[]>()
  let start = Infinity
  let since: string | null = null
  for (const t of taps) {
    const target = targetOf(t)
    if (!target) continue
    const ms = Date.parse(t.at)
    if (ms < start) {
      start = ms
      since = t.at
    }
    const key = `${t.by}|${target}`
    tapsAt.set(key, [...(tapsAt.get(key) ?? []), ms])
  }
  const flags = new Map<string, CallFlag[]>()
  if (!since) return { since, flags }

  const logged = [
    ...calls.map((c) => ({ id: c.id, by: c.by, at: Date.parse(c.at), target: `l:${c.leadId}` })),
    ...eventCalls.map((c) => ({ id: c.id, by: c.by, at: Date.parse(c.at), target: `r:${c.registrationId}` })),
  ].sort((a, b) => a.by.localeCompare(b.by) || a.at - b.at)

  let prev: (typeof logged)[number] | null = null
  for (const c of logged) {
    if (c.at >= start) {
      const out: CallFlag[] = []
      const backed = (tapsAt.get(`${c.by}|${c.target}`) ?? []).some((t) => t >= c.at - TAP_BEFORE_MS && t <= c.at + TAP_AFTER_MS)
      if (!backed) out.push('no_tap')
      if (prev && prev.by === c.by && c.at - prev.at < TOO_FAST_MS) out.push('too_fast')
      if (out.length > 0) flags.set(c.id, out)
    }
    prev = c
  }
  return { since, flags }
}

export interface StaffCallCheck {
  /** Calls logged since tracking began, inside the period. */
  checked: number
  noTap: number
  tooFast: number
}

/** Per person, for the calls (lead and attendee) that `inPeriod` keeps. */
export function callChecksByStaff(
  checks: CallChecks,
  calls: readonly Pick<Call, 'id' | 'by' | 'at'>[],
  inPeriod: (at: string) => boolean,
): Map<string, StaffCallCheck> {
  const out = new Map<string, StaffCallCheck>()
  if (!checks.since) return out
  const since = checks.since
  for (const c of calls) {
    if (c.at < since || !inPeriod(c.at)) continue
    const row = out.get(c.by) ?? { checked: 0, noTap: 0, tooFast: 0 }
    row.checked++
    const f = checks.flags.get(c.id) ?? []
    if (f.includes('no_tap')) row.noTap++
    if (f.includes('too_fast')) row.tooFast++
    out.set(c.by, row)
  }
  return out
}

export const FLAG_TEXT: Record<CallFlag, string> = {
  no_tap: 'No Call or WhatsApp tap',
  too_fast: 'Logged seconds after the last',
}
