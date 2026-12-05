import { differenceInCalendarDays, format, parseISO } from 'date-fns'
import { LABELS, type Call, type FollowUp } from '@/lib/sales/types'

const naira = new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 })
const count = new Intl.NumberFormat('en-NG')

export const money = (n: number) => naira.format(n)
export const num = (n: number) => count.format(n)

/**
 * A typed amount with its thousands grouped: "10000" → "10,000". Anything that is not a plain
 * whole amount ("10000.50", letters) comes back as typed, so the form's own check flags it
 * instead of the digits silently running together. Works on the string, so no size limit.
 */
export function groupDigits(raw: string) {
  if (!/^[\d,\s₦]*$/.test(raw)) return raw
  const digits = raw.replace(/\D/g, '').replace(/^0+(?=\d)/, '')
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/** Short money for chart labels: ₦1.2m, ₦640k. */
export function moneyShort(n: number) {
  if (n >= 1_000_000) return `₦${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}m`
  if (n >= 1_000) return `₦${Math.round(n / 1_000)}k`
  return `₦${n}`
}

export function pct(r: number | null, digits = 1) {
  return r === null ? 'n/a' : `${(r * 100).toFixed(digits)}%`
}

/** A call's outcome as the caller would say it: their own words when none of the set outcomes fit. */
export const outcomeText = (c: Pick<Call, 'outcome' | 'outcomeDetail'>) =>
  c.outcome === 'other' && c.outcomeDetail ? c.outcomeDetail : LABELS.outcome[c.outcome]

/** "3h", "2d": how long something has been waiting. */
export const ageShort = (hours: number) => (hours < 1 ? 'under 1h' : hours < 48 ? `${Math.floor(hours)}h` : `${Math.floor(hours / 24)}d`)

export const todayOn = () => format(new Date(), 'yyyy-MM-dd')
export const thisMonth = () => format(new Date(), 'yyyy-MM')

export const day = (iso: string) => format(parseISO(iso), 'd MMM yyyy')
export const dayShort = (iso: string) => format(parseISO(iso), 'd MMM')
export const dayTime = (iso: string) => format(parseISO(iso), 'd MMM, HH:mm')
export const monthLabel = (ym: string) => format(parseISO(`${ym}-01`), 'MMMM yyyy')
export const monthShort = (ym: string) => format(parseISO(`${ym}-01`), 'MMM')

/** dueLabel plus the time when one was set: "Today, 14:30". */
export const dueText = (f: Pick<FollowUp, 'dueOn' | 'dueTime'>, today: string) => (f.dueTime ? `${dueLabel(f.dueOn, today)}, ${f.dueTime}` : dueLabel(f.dueOn, today))

/** "Today", "Tomorrow", "3 days late", "in 5 days" for follow-up due dates. */
export function dueLabel(dueOn: string, today: string) {
  const diff = differenceInCalendarDays(parseISO(dueOn), parseISO(today))
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Tomorrow'
  if (diff === -1) return '1 day late'
  if (diff < 0) return `${-diff} days late`
  return `In ${diff} days`
}

export function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('')
}
