import { format, parseISO, startOfWeek } from 'date-fns'
import { ActivityIcon, BanknoteIcon, GraduationCapIcon, PhoneCallIcon, PhoneIcon, SirenIcon } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useMemo } from 'react'
import { Badge } from '@/components/ui/badge'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { ListTable } from './ListTable'
import { AppShell } from './Shell'
import { useNow } from './use-now'
import { dayShort, dayTime, monthLabel, num, outcomeText, pct, todayOn } from '@/features/sales/format'
import { EmptyState, FigureRow, FilterSelect, Meter, Section, useNames, type Figure } from '@/features/sales/parts'
import { useQueryState } from '@/features/sales/use-query-state'
import { FIRST_CALL_HOURS, HEALTH_WINDOW_DAYS, teamHealth, type HealthLevel, type TelemarketerHealth } from '@/lib/sales/attention'
import {
  addDays,
  canSeeLead,
  dailyActivity,
  daysBetween,
  inRange,
  isConnected,
  localDay,
  monthRange,
  previousRange,
  ratio,
  staffPerformance,
  sum,
  type DayRange,
  type StaffPerformance,
} from '@/lib/sales/selectors'
import { useSales, useViewer } from '@/lib/sales/store'
import { CALL_OUTCOMES, LABELS, type Call } from '@/lib/sales/types'

function months(n: number) {
  const now = new Date()
  return Array.from({ length: n }, (_, i) => new Date(now.getFullYear(), now.getMonth() - i, 15).toISOString().slice(0, 7))
}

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

/** The `range` param as dates; month values are "m:yyyy-mm". Unreadable input falls back to all time. */
function resolveRange(key: string, on: string, from: string, to: string, today: string): { range: DayRange | null; label: string } {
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
    default:
      if (key.startsWith('m:') && /^\d{4}-\d{2}$/.test(key.slice(2))) return { range: monthRange(key.slice(2)), label: monthLabel(key.slice(2)) }
      return { range: null, label: 'all time' }
  }
}

const HEALTH_STYLE: Record<HealthLevel, { label: string; badge: string; row: string }> = {
  critical: { label: 'Needs help now', badge: 'bg-destructive-soft text-destructive', row: 'bg-destructive-soft/50 hover:bg-destructive-soft/70' },
  warning: { label: 'Slipping', badge: 'bg-warning-soft text-warning', row: '' },
  good: { label: 'On track', badge: 'bg-success-soft text-success', row: '' },
}

function HealthBadge({ level }: { level: HealthLevel }) {
  return (
    <Badge variant="outline" className={cn('rounded-md border-transparent px-2 font-medium', HEALTH_STYLE[level].badge)}>
      {HEALTH_STYLE[level].label}
    </Badge>
  )
}

function totals(rows: StaffPerformance[]) {
  return {
    calls: sum(rows.map((r) => r.calls)),
    connected: sum(rows.map((r) => r.connected)),
    slot: sum(rows.map((r) => r.slotFees)),
    school: sum(rows.map((r) => r.schoolFees)),
  }
}

/** Change against the previous period of the same length; null when there was nothing to compare. */
const change = (now: number, before: number) => (before === 0 ? null : (now - before) / before)

/** Performance and the call log share filters and data; each is its own route. */
export function Telemarketing({ view }: { view: 'team' | 'log' }) {
  const { ix, data } = useSales()
  const viewer = useViewer()
  const names = useNames()
  const nowMs = useNow()
  const today = todayOn()
  const [rangeKey] = useQueryState('range', view === 'team' ? '7d' : 'all')
  const [on, setOn] = useQueryState('on', '')
  const [from, setFrom] = useQueryState('from', '')
  const [to, setTo] = useQueryState('to', '')
  const [whoParam] = useQueryState('who', 'all')
  const [by] = useQueryState('by', 'all')
  const [outcome] = useQueryState('outcome', 'all')
  const { range, label } = resolveRange(rangeKey, on, from, to, today)
  const seller = viewer.role === 'sales'
  // A telemarketer only ever sees their own figures.
  const who = seller ? viewer.id : whoParam

  const v = useMemo(() => {
    const visible = (r: StaffPerformance) => !seller || r.staff.id === viewer.id
    const team = staffPerformance(ix, range, today).filter(visible)
    const before = range ? staffPerformance(ix, previousRange(range), today).filter(visible) : null
    const health = seller ? [] : teamHealth(ix, viewer, today, nowMs)
    const healthOf = new Map(health.map((h) => [h.row.staff.id, h]))
    const person = who === 'all' ? null : team.find((r) => r.staff.id === who) ?? null
    // Day by day needs an end; all time shows the last 30 days.
    const daysRange = range && daysBetween(range.from, range.to) <= 61 ? range : { from: addDays(today, -29), to: today }
    return {
      team,
      before,
      health,
      healthOf,
      person,
      daily: person ? dailyActivity(ix, person.staff.id, daysRange) : [],
      daysRange,
    }
  }, [ix, range, today, seller, viewer, nowMs, who])

  const calls = useMemo(
    () =>
      view !== 'log'
        ? []
        : data.calls
            .filter((c) => {
              const lead = ix.leadById.get(c.leadId)
              if (!lead || !canSeeLead(viewer, lead)) return false
              if (seller && c.by !== viewer.id) return false
              if (!inRange(localDay(c.at), range)) return false
              if (by !== 'all' && c.by !== by) return false
              return outcome === 'all' || c.outcome === outcome
            })
            .sort((a, b) => b.at.localeCompare(a.at)),
    [view, data.calls, ix, viewer, seller, range, by, outcome],
  )

  const scoped = v.person ? [v.person] : v.team
  const scopedBefore = v.before ? (v.person ? v.before.filter((r) => r.staff.id === v.person?.staff.id) : v.before) : null
  const t = totals(scoped)
  const b = scopedBefore ? totals(scopedBefore) : null
  const vs = range ? `vs the ${daysBetween(range.from, range.to) + 1 === 1 ? 'day' : `${daysBetween(range.from, range.to) + 1} days`} before` : ''
  const critical = v.health.filter((h) => h.level === 'critical')
  const personHealth = v.person ? v.healthOf.get(v.person.staff.id) : undefined

  const figures: Figure[] = [
    { label: 'Calls', value: num(t.calls), icon: PhoneIcon, note: label, delta: b ? { change: change(t.calls, b.calls), label: vs } : undefined },
    {
      label: 'Reached',
      value: pct(ratio(t.connected, t.calls), 0),
      icon: PhoneCallIcon,
      note: `${num(t.connected)} of ${num(t.calls)} calls answered`,
      delta: b && b.calls > 0 && t.calls > 0 ? { change: change(t.connected / t.calls, b.connected / b.calls), label: vs } : undefined,
    },
    { label: 'Slot fees', value: num(t.slot), icon: BanknoteIcon, note: 'First verified slot fee', delta: b ? { change: change(t.slot, b.slot), label: vs } : undefined },
    { label: 'School fees', value: num(t.school), icon: GraduationCapIcon, note: 'First verified school fee', delta: b ? { change: change(t.school, b.school), label: vs } : undefined },
  ]
  if (!seller && !v.person)
    figures.push({
      label: 'Need help now',
      value: num(critical.length),
      icon: SirenIcon,
      note: critical.length ? critical.map((h) => h.row.staff.name).join(', ') : `Everyone on track over the last ${HEALTH_WINDOW_DAYS} days`,
      alarm: critical.length ? 'critical' : null,
    })
  if (v.person)
    figures.push({
      label: 'Days with calls',
      value: range ? `${v.person.callDays} of ${daysBetween(range.from, range.to) + 1}` : num(v.person.callDays),
      icon: ActivityIcon,
      note: v.person.lastCallAt ? `Last call ${dayTime(v.person.lastCallAt)}` : 'No calls logged yet',
      alarm: personHealth?.level === 'critical' ? 'critical' : null,
    })

  const title = view === 'team' ? (seller ? 'My performance' : v.person ? `${v.person.staff.name}'s performance` : 'Telemarketer performance') : 'Call log'

  return (
    <AppShell
      section="calls"
      title={title}
      description={view === 'team' ? `Calls, connections and the fees they turn into, for ${label}.` : 'Every call logged, newest first.'}
      toolbar={
        <div className="flex flex-wrap items-end gap-3">
          <FilterSelect
            label="Period"
            param="range"
            fallback={view === 'team' ? '7d' : 'all'}
            allLabel="All time"
            options={[...PRESETS, ...months(6).map((m) => ({ value: `m:${m}`, label: monthLabel(m) }))]}
          />
          {rangeKey === 'day' && (
            <Field className="w-auto">
              <FieldLabel htmlFor="range-on" className="sr-only">
                Day
              </FieldLabel>
              <Input id="range-on" type="date" max={today} value={isDay(on) ? on : today} onChange={(e) => setOn(e.target.value)} className="bg-card" />
            </Field>
          )}
          {rangeKey === 'custom' && (
            <>
              <Field className="w-auto">
                <FieldLabel htmlFor="range-from" className="sr-only">
                  From
                </FieldLabel>
                <Input id="range-from" type="date" max={today} value={isDay(from) ? from : addDays(today, -6)} onChange={(e) => setFrom(e.target.value)} className="bg-card" />
              </Field>
              <span className="pb-2 text-sm text-muted-foreground">to</span>
              <Field className="w-auto">
                <FieldLabel htmlFor="range-to" className="sr-only">
                  To
                </FieldLabel>
                <Input id="range-to" type="date" max={today} value={isDay(to) ? to : today} onChange={(e) => setTo(e.target.value)} className="bg-card" />
              </Field>
            </>
          )}
          {view === 'team' && !seller && (
            <FilterSelect
              label="Telemarketer"
              param="who"
              allLabel="Whole team"
              options={v.team.map((r) => ({ value: r.staff.id, label: r.staff.name }))}
            />
          )}
          {view === 'log' && !seller && (
            <FilterSelect label="Caller" param="by" allLabel="Everyone" options={data.staff.map((s) => ({ value: s.id, label: s.name }))} />
          )}
          {view === 'log' && (
            <FilterSelect label="Outcome" param="outcome" allLabel="Any outcome" options={CALL_OUTCOMES.map((o) => ({ value: o, label: LABELS.outcome[o] }))} />
          )}
        </div>
      }
    >
      {view === 'team' ? (
        v.team.length === 0 ? (
          <EmptyState title="No telemarketers yet" description="Add telemarketers in Team and access, then share leads with them when you import." />
        ) : (
          <>
            <FigureRow figures={figures} />
            {v.person ? (
              <PersonDetail health={personHealth} daily={v.daily} daysRange={v.daysRange} />
            ) : (
              <TeamTable team={v.team} healthOf={v.healthOf} seller={seller} />
            )}
          </>
        )
      ) : calls.length === 0 ? (
        <EmptyState title="No calls match" description="Calls appear here once they are logged from a lead or a follow-up." />
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground tabular-nums" role="status">
            {`${num(calls.length)} calls (${label}), ${pct(ratio(calls.filter(isConnected).length, calls.length), 0)} reached`}
            {calls.length > 100 && '. The latest 100 are shown.'}
          </p>
          <ListTable
            label="Calls"
            rows={calls.slice(0, 100)}
            rowKey={(c) => c.id}
            columns={[
              { header: 'When', card: 'corner', cell: (c) => <span className="text-sm text-muted-foreground tabular-nums">{dayTime(c.at)}</span> },
              {
                header: 'Lead',
                card: 'title',
                className: 'sticky left-0 z-1 bg-background',
                cell: (c) => (
                  <Link className="font-medium underline-offset-4 hover:underline" href={`/sales/leads/${c.leadId}`}>
                    {ix.leadById.get(c.leadId)?.name}
                  </Link>
                ),
              },
              { header: 'Outcome', cell: (c) => outcomeText(c) },
              ...(!seller ? [{ header: 'Caller', cell: (c: Call) => names.staff(c.by) }] : []),
              { header: 'Note', card: 'wide', className: 'max-w-96 whitespace-normal text-muted-foreground', cell: (c) => c.note || <span className="text-muted-foreground">No note</span> },
            ]}
          />
        </div>
      )}
    </AppShell>
  )
}

function TeamTable({ team, healthOf, seller }: { team: StaffPerformance[]; healthOf: Map<string, TelemarketerHealth>; seller: boolean }) {
  const router = useRouter()
  const t = totals(team)
  const rank = (r: StaffPerformance) => ({ critical: 0, warning: 1, good: 2 })[healthOf.get(r.staff.id)?.level ?? 'good']
  // Struggling people first, so nobody has to scan for them.
  const rows = seller ? team : [...team].sort((a, b) => rank(a) - rank(b) || b.slotFees - a.slotFees || b.calls - a.calls)
  return (
    <Section
      title={seller ? 'Your figures' : 'The team'}
      description={
        seller
          ? 'A slot fee counts once, on the day the first one was verified.'
          : `Health looks at the last ${HEALTH_WINDOW_DAYS} days whatever the period: new leads left uncalled past ${FIRST_CALL_HOURS} hours, calls against the team's middle figure, unpaid group members past the deadline, school fees due before a class starts, and overdue follow-ups. Select a name for their day-by-day view.`
      }
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="sticky left-0 z-1 bg-card">Telemarketer</TableHead>
            {!seller && <TableHead>Health</TableHead>}
            <TableHead className="text-right">Leads held</TableHead>
            <TableHead className="text-right">Calls</TableHead>
            <TableHead className="text-right">Reached</TableHead>
            <TableHead className="text-right">Slot fees</TableHead>
            <TableHead className="text-right">School fees</TableHead>
            <TableHead className="text-right">Follow-ups on time</TableHead>
            <TableHead>Last call</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            const h = healthOf.get(r.staff.id)
            return (
              <TableRow key={r.staff.id} className={cn(h && HEALTH_STYLE[h.level].row)}>
                <TableCell className="sticky left-0 z-1 bg-inherit font-medium">
                  {seller ? (
                    r.staff.name
                  ) : (
                    <Link href={{ pathname: router.pathname, query: { ...router.query, who: r.staff.id } }} className="underline-offset-4 hover:underline" shallow scroll={false}>
                      {r.staff.name}
                    </Link>
                  )}
                </TableCell>
                {!seller && (
                  <TableCell className="max-w-72 whitespace-normal">
                    {h ? (
                      <>
                        <HealthBadge level={h.level} />
                        {h.reasons.length > 0 && (
                          <ul className="mt-1 flex flex-col gap-0.5 text-xs text-muted-foreground">
                            {h.reasons.map((x) => (
                              <li key={x.text} className={x.level === 'critical' ? 'text-destructive' : undefined}>
                                {x.text}
                              </li>
                            ))}
                          </ul>
                        )}
                      </>
                    ) : (
                      <span className="text-sm text-muted-foreground">Not a telemarketer</span>
                    )}
                  </TableCell>
                )}
                <TableCell className="text-right tabular-nums">{num(r.assigned)}</TableCell>
                <TableCell className="text-right tabular-nums">{num(r.calls)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {num(r.connected)} <span className="text-muted-foreground">{pct(ratio(r.connected, r.calls), 0)}</span>
                </TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{num(r.slotFees)}</TableCell>
                <TableCell className="text-right tabular-nums">{num(r.schoolFees)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {r.followUpsDue === 0 ? (
                    <span className="text-muted-foreground">None due</span>
                  ) : (
                    <>
                      {pct(ratio(r.followUpsOnTime, r.followUpsDue), 0)} <span className="text-muted-foreground">{`${r.followUpsOnTime} of ${r.followUpsDue}`}</span>
                    </>
                  )}
                </TableCell>
                <TableCell className="text-sm text-muted-foreground tabular-nums">{r.lastCallAt ? dayTime(r.lastCallAt) : 'Never'}</TableCell>
              </TableRow>
            )
          })}
          {rows.length > 1 && (
            <TableRow className="font-semibold">
              <TableCell className="sticky left-0 z-1 bg-card">All</TableCell>
              {!seller && <TableCell />}
              <TableCell />
              <TableCell className="text-right tabular-nums">{num(t.calls)}</TableCell>
              <TableCell className="text-right tabular-nums">{pct(ratio(t.connected, t.calls), 0)}</TableCell>
              <TableCell className="text-right tabular-nums">{num(t.slot)}</TableCell>
              <TableCell className="text-right tabular-nums">{num(t.school)}</TableCell>
              <TableCell />
              <TableCell />
            </TableRow>
          )}
        </TableBody>
      </Table>
    </Section>
  )
}

function PersonDetail({ health, daily, daysRange }: { health: TelemarketerHealth | undefined; daily: ReturnType<typeof dailyActivity>; daysRange: DayRange }) {
  const most = Math.max(1, ...daily.map((d) => d.calls))
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <Section title="Day by day" description={`${dayShort(daysRange.from)} to ${dayShort(daysRange.to)}. A day with no calls is a day to ask about.`}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Day</TableHead>
              <TableHead className="w-1/3">Calls</TableHead>
              <TableHead className="text-right">Reached</TableHead>
              <TableHead className="text-right">Slot fees</TableHead>
              <TableHead className="text-right">School fees</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {[...daily].reverse().map((d, i) => (
              <TableRow key={d.day} className={cn(d.calls === 0 && 'text-muted-foreground')}>
                <TableCell className="tabular-nums">{format(parseISO(d.day), 'EEE d MMM')}</TableCell>
                <TableCell>
                  <div className="flex items-center gap-3">
                    <span className={cn('w-8 text-right tabular-nums', d.calls === 0 && 'text-destructive')}>{d.calls}</span>
                    <Meter share={d.calls / most} tone={d.calls === 0 ? 'destructive' : 'brand'} i={i} className="flex-1" />
                  </div>
                </TableCell>
                <TableCell className="text-right tabular-nums">{d.calls ? pct(ratio(d.connected, d.calls), 0) : '—'}</TableCell>
                <TableCell className="text-right tabular-nums">{d.slotFees || '—'}</TableCell>
                <TableCell className="text-right tabular-nums">{d.schoolFees || '—'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Section>
      {health && (
        <Section title="Health" description={`The last ${HEALTH_WINDOW_DAYS} days.`}>
          <HealthBadge level={health.level} />
          {health.reasons.length === 0 ? (
            <p className="text-sm text-muted-foreground">Calling at the team&apos;s pace, nobody waiting past a deadline.</p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {health.reasons.map((x) => (
                <li key={x.text} className={x.level === 'critical' ? 'text-destructive' : undefined}>
                  {x.text}
                </li>
              ))}
            </ul>
          )}
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted-foreground">Active leads</dt>
            <dd className="tabular-nums">{num(health.activeLeads)}</dd>
            <dt className="text-muted-foreground">{`New leads uncalled after ${FIRST_CALL_HOURS}h`}</dt>
            <dd className={cn('tabular-nums', health.uncalledLate > 0 && 'text-destructive')}>{num(health.uncalledLate)}</dd>
            <dt className="text-muted-foreground">Slot fees overdue</dt>
            <dd className={cn('tabular-nums', health.slotOverdue > 0 && 'text-destructive')}>{num(health.slotOverdue)}</dd>
            <dt className="text-muted-foreground">School fees urgent</dt>
            <dd className={cn('tabular-nums', health.schoolUrgent > 0 && 'text-destructive')}>{num(health.schoolUrgent)}</dd>
            <dt className="text-muted-foreground">Follow-ups overdue</dt>
            <dd className={cn('tabular-nums', health.followUpsOverdue > 0 && 'text-warning')}>{num(health.followUpsOverdue)}</dd>
          </dl>
        </Section>
      )}
    </div>
  )
}
