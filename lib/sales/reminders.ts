import type { FollowUp } from './types'

// Follow-up reminders. They run in the open CRM tab only (features/sales/reminders.tsx): no
// server job and no push service, as agreed with Perxels, so nothing reminds anyone while the
// CRM is closed. Untimed follow-ups get no reminder; the follow-up list covers them.

/** The "coming up" reminder fires this long before a follow-up's time. */
export const REMIND_BEFORE_MS = 15 * 60_000

export interface Reminder {
  /** Stable per follow-up, kind and due time, so each reminder shows once per device. */
  key: string
  followUp: FollowUp
  kind: 'soon' | 'due'
  dueMs: number
}

/** When a timed follow-up is due, read in this device's local time (todayOn uses the same clock). */
export function dueAtMs(f: Pick<FollowUp, 'dueOn' | 'dueTime'>): number | null {
  return f.dueTime ? new Date(`${f.dueOn}T${f.dueTime}:00`).getTime() : null
}

/**
 * Reminders the person who owns the follow-ups should see now: "soon" inside the lead-up
 * window, "due" from the time itself until the day ends (opening the CRM at 11:00 still says a
 * 09:00 follow-up was due). Earliest first. Already-shown ones are filtered by the caller.
 */
export function dueReminders(followUps: readonly FollowUp[], staffId: string, nowMs: number, today: string): Reminder[] {
  const out: Reminder[] = []
  for (const f of followUps) {
    if (f.doneAt || f.assignedTo !== staffId || f.dueOn !== today) continue
    const due = dueAtMs(f)
    if (due === null) continue
    const kind = nowMs >= due ? 'due' : nowMs >= due - REMIND_BEFORE_MS ? 'soon' : null
    if (kind) out.push({ key: `${f.id}:${kind}:${f.dueOn}T${f.dueTime}`, followUp: f, kind, dueMs: due })
  }
  return out.sort((a, b) => a.dueMs - b.dueMs)
}

/** Earliest first by date, then time; on one day, untimed follow-ups come after the timed ones. */
export function byDue(a: Pick<FollowUp, 'dueOn' | 'dueTime'>, b: Pick<FollowUp, 'dueOn' | 'dueTime'>): number {
  return a.dueOn.localeCompare(b.dueOn) || (a.dueTime ?? '99:99').localeCompare(b.dueTime ?? '99:99')
}

/** A time of day as HH:MM, 24-hour: follow-up times and event start times alike. */
export const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
