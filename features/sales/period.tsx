import { format, parseISO, startOfWeek } from 'date-fns'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { addDays, monthRange, previousMonth, previousRange, type DayRange } from '@/lib/sales/selectors'
import { dayShort, monthLabel, monthShort, todayOn } from './format'
import { FilterSelect } from './parts'
import { useQueryState } from './use-query-state'

// One period picker for every screen that filters by date (Overview and its siblings, Leads'
// "Added", Calls). The choice lives in the URL: `<param>` holds the preset, and a particular day
// or two dates sit in the shared `on`, `from` and `to` params.

const PRESETS = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '7d', label: 'Last 7 days' },
  { value: 'week', label: 'This week' },
  { value: '30d', label: 'Last 30 days' },
  { value: 'month', label: 'This month' },
  { value: 'day', label: 'A particular day' },
  { value: 'custom', label: 'Between two dates' },
]

const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v)
const isMonth = (v: string) => /^\d{4}-\d{2}$/.test(v)

function recentMonths(n: number) {
  const now = new Date()
  return Array.from({ length: n }, (_, i) => format(new Date(now.getFullYear(), now.getMonth() - i, 15), 'yyyy-MM'))
}

export interface Period {
  /** Inclusive days, or null for all time. */
  range: DayRange | null
  /** For sentences: "today", "the last 7 days", "November 2026", "all time". */
  label: string
}

/**
 * A period key as dates. Months are "m:yyyy-mm"; a bare "yyyy-mm" is read too, because Overview
 * links from before the day and range options carried that form. Unreadable input is all time.
 */
export function resolvePeriod(key: string, on: string, from: string, to: string, today: string): Period {
  switch (key) {
    case 'today':
      return { range: { from: today, to: today }, label: 'today' }
    case 'yesterday': {
      const y = addDays(today, -1)
      return { range: { from: y, to: y }, label: 'yesterday' }
    }
    case '7d':
      return { range: { from: addDays(today, -6), to: today }, label: 'the last 7 days' }
    case '30d':
      return { range: { from: addDays(today, -29), to: today }, label: 'the last 30 days' }
    case 'week':
      return { range: { from: format(startOfWeek(parseISO(today), { weekStartsOn: 1 }), 'yyyy-MM-dd'), to: today }, label: 'this week' }
    case 'month':
      return { range: { from: `${today.slice(0, 7)}-01`, to: today }, label: 'this month' }
    case 'day':
      return isDay(on) ? { range: { from: on, to: on }, label: dayShort(on) } : { range: { from: today, to: today }, label: 'today' }
    case 'custom':
      if (isDay(from) && isDay(to) && from <= to) return { range: { from, to }, label: `${dayShort(from)} to ${dayShort(to)}` }
      return { range: { from: addDays(today, -6), to: today }, label: 'the last 7 days' }
    default: {
      const month = key.startsWith('m:') ? key.slice(2) : key
      if (isMonth(month)) return { range: monthRange(month), label: monthLabel(month) }
      return { range: null, label: 'all time' }
    }
  }
}

export function usePeriod(param: string, fallback = 'all'): Period & { key: string } {
  const [key] = useQueryState(param, fallback)
  const [on] = useQueryState('on', '')
  const [from] = useQueryState('from', '')
  const [to] = useQueryState('to', '')
  return { key, ...resolvePeriod(key, on, from, to, todayOn()) }
}

/** The calendar month a range covers exactly, if it does. */
function wholeMonth(r: DayRange): string | null {
  const m = r.from.slice(0, 7)
  const full = monthRange(m)
  return full.from === r.from && full.to === r.to ? m : null
}

/** The period before this one: the previous calendar month for a month, otherwise the same number of days just before. */
export function stepBack(r: DayRange): DayRange {
  const m = wholeMonth(r)
  return m ? monthRange(previousMonth(m)) : previousRange(r)
}

/** Short words for a range on a figure: "Oct", "5 Dec", "1 Dec–7 Dec". */
export function rangeShort(r: DayRange): string {
  const m = wholeMonth(r)
  if (m) return monthShort(m)
  return r.from === r.to ? dayShort(r.from) : `${dayShort(r.from)}–${dayShort(r.to)}`
}

/** Long words for a range in a sentence: "November 2026", "5 Dec", "1 Dec to 7 Dec". */
export function rangeLong(r: DayRange): string {
  const m = wholeMonth(r)
  if (m) return monthLabel(m)
  return r.from === r.to ? dayShort(r.from) : `${dayShort(r.from)} to ${dayShort(r.to)}`
}

export function PeriodFilter({
  param,
  fallback = 'all',
  label = 'Period',
  allLabel = 'All time',
  months = 6,
}: {
  param: string
  /** The preset when the param is absent. */
  fallback?: string
  label?: string
  allLabel?: string
  /** How many recent calendar months to offer after the presets. */
  months?: number
}) {
  const [key] = useQueryState(param, fallback)
  const [on, setOn] = useQueryState('on', '')
  const [from, setFrom] = useQueryState('from', '')
  const [to, setTo] = useQueryState('to', '')
  const today = todayOn()
  return (
    <>
      <FilterSelect
        label={label}
        param={param}
        fallback={fallback}
        allLabel={allLabel}
        options={[...PRESETS, ...recentMonths(months).map((m) => ({ value: `m:${m}`, label: monthLabel(m) }))]}
      />
      {key === 'day' && (
        <Field className="w-auto">
          <FieldLabel htmlFor={`${param}-on`} className="sr-only">
            Day
          </FieldLabel>
          <Input id={`${param}-on`} type="date" max={today} value={isDay(on) ? on : today} onChange={(e) => setOn(e.target.value)} className="w-auto bg-card" />
        </Field>
      )}
      {key === 'custom' && (
        <>
          <Field className="w-auto">
            <FieldLabel htmlFor={`${param}-from`} className="sr-only">
              From
            </FieldLabel>
            <Input id={`${param}-from`} type="date" max={today} value={isDay(from) ? from : addDays(today, -6)} onChange={(e) => setFrom(e.target.value)} className="w-auto bg-card" />
          </Field>
          <span className="text-sm text-muted-foreground">to</span>
          <Field className="w-auto">
            <FieldLabel htmlFor={`${param}-to`} className="sr-only">
              To
            </FieldLabel>
            <Input id={`${param}-to`} type="date" max={today} value={isDay(to) ? to : today} onChange={(e) => setTo(e.target.value)} className="w-auto bg-card" />
          </Field>
        </>
      )}
    </>
  )
}
