import { format, parseISO } from 'date-fns'
import { ActivityIcon, BanknoteIcon, GraduationCapIcon, PhoneCallIcon, PhoneIcon, SirenIcon } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useMemo } from 'react'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { ListTable } from './ListTable'
import { AppShell } from './Shell'
import { useNow } from './use-now'
import { dayShort, dayTime, num, outcomeText, pct, todayOn } from '@/features/sales/format'
import { EmptyState, FigureRow, FilterSelect, Meter, Section, useNames, type Figure } from '@/features/sales/parts'
import { useQueryState } from '@/features/sales/use-query-state'
import { PeriodFilter, usePeriod } from '@/features/sales/period'
import { FIRST_CALL_HOURS, HEALTH_WINDOW_DAYS, teamHealth, type HealthLevel, type TelemarketerHealth } from '@/lib/sales/attention'
import { FLAG_TEXT, TOO_FAST_MS, callChecksByStaff, type CallFlag, type StaffCallCheck } from '@/lib/sales/checks'
import {
  addDays,
  canSeeLead,
  dailyActivity,
  daysBetween,
  inRange,
  isConnected,
  localDay,
  previousRange,
  ratio,
  staffPerformance,
  sum,
  type DayRange,
  type StaffPerformance,
} from '@/lib/sales/selectors'
import { useSales, useViewer } from '@/lib/sales/store'
import { CALL_OUTCOMES, LABELS, type Call } from '@/lib/sales/types'
import { StaffAvatar } from './StaffPhoto'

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
    eventCalls: sum(rows.map((r) => r.eventCalls)),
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
  const { range, label } = usePeriod('range', view === 'team' ? '7d' : 'all')
  const [whoParam] = useQueryState('who', 'all')
  const [by] = useQueryState('by', 'all')
  const [outcome] = useQueryState('outcome', 'all')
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
      // Admins only: they load everyone's taps. Telemarketers are not shown checks on themselves.
      checks: seller ? null : callChecksByStaff(ix.callChecks, [...ix.data.calls, ...ix.data.eventCalls], (at) => inRange(localDay(at), range)),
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
        <div className="flex flex-wrap items-center gap-2">
          <PeriodFilter param="range" fallback={view === 'team' ? '7d' : 'all'} />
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
              <TeamTable team={v.team} healthOf={v.healthOf} seller={seller} checks={v.checks} since={ix.callChecks.since} />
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
              ...(!seller
                ? [
                    { header: 'Caller', cell: (c: Call) => names.staff(c.by) },
                    { header: 'Call check', cell: (c: Call) => <CallCheckCell call={c} since={ix.callChecks.since} flags={ix.callChecks.flags.get(c.id)} /> },
                  ]
                : []),
              { header: 'Note', card: 'wide', className: 'max-w-96 whitespace-normal text-muted-foreground', cell: (c) => c.note || <span className="text-muted-foreground">No note</span> },
            ]}
          />
        </div>
      )}
    </AppShell>
  )
}

/** What Health and Call checks look at, folded away under the team table so the heading stays short. */
function HowItWorks() {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted-foreground">How Health and Call checks work</summary>
      <dl className="mt-3 grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <dt className="font-medium">Health</dt>
          <dd className="text-muted-foreground">{`The last ${HEALTH_WINDOW_DAYS} days, whatever period is chosen. It flags:`}</dd>
          <dd>
            <ul className="list-disc pl-5 text-muted-foreground">
              <li>{`New leads not called within ${FIRST_CALL_HOURS} hours`}</li>
              <li>Fewer calls than the team&apos;s typical number</li>
              <li>Reaching far fewer people than the team does</li>
              <li>Group members past the slot-fee deadline</li>
              <li>Students starting soon without a school fee</li>
              <li>Overdue follow-ups</li>
            </ul>
          </dd>
        </div>
        <div className="flex flex-col gap-1.5">
          <dt className="font-medium">Call checks</dt>
          <dd className="text-muted-foreground">
            {`Whether each call was made from the CRM's Call or WhatsApp button, and calls logged under ${TOO_FAST_MS / 1000} seconds apart. A flag is something to ask about, not proof.`}
          </dd>
        </div>
      </dl>
    </details>
  )
}

function CallCheckCell({ call, since, flags }: { call: Call; since: string | null; flags: CallFlag[] | undefined }) {
  if (!since || call.at < since) return <span className="text-sm text-muted-foreground">Not checked</span>
  if (!flags) return <span className="text-sm text-muted-foreground">Called from CRM</span>
  return (
    <ul className="flex flex-col gap-0.5 text-sm text-warning">
      {flags.map((f) => (
        <li key={f}>{FLAG_TEXT[f]}</li>
      ))}
    </ul>
  )
}

function ChecksCell({ check, since }: { check: StaffCallCheck | undefined; since: string | null }) {
  if (!since) return <span className="text-sm text-muted-foreground">Not started yet</span>
  if (!check || check.checked === 0) return <span className="text-sm text-muted-foreground">No calls to check</span>
  if (check.noTap === 0 && check.tooFast === 0) return <span className="text-sm text-success">{`All ${num(check.checked)} called from CRM`}</span>
  return (
    <ul className="flex flex-col gap-0.5 text-sm text-warning">
      {check.noTap > 0 && <li>{`${num(check.noTap)} of ${num(check.checked)} not called from CRM`}</li>}
      {check.tooFast > 0 && <li>{`${num(check.tooFast)} logged too quickly`}</li>}
    </ul>
  )
}

function TeamTable({
  team,
  healthOf,
  seller,
  checks,
  since,
}: {
  team: StaffPerformance[]
  healthOf: Map<string, TelemarketerHealth>
  seller: boolean
  /** Null for telemarketers, who do not see checks. */
  checks: Map<string, StaffCallCheck> | null
  since: string | null
}) {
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
          : 'Select a name for their day-by-day view.'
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
            <TableHead className="text-right">Event calls</TableHead>
            <TableHead className="text-right">Slot fees</TableHead>
            <TableHead className="text-right">School fees</TableHead>
            <TableHead className="text-right">Follow-ups on time</TableHead>
            {checks && <TableHead>Call checks</TableHead>}
            <TableHead>Last call</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            const h = healthOf.get(r.staff.id)
            return (
              <TableRow key={r.staff.id} className={cn(h && HEALTH_STYLE[h.level].row)}>
                <TableCell className="sticky left-0 z-1 bg-inherit font-medium">
                  <span className="flex items-center gap-2.5">
                    <StaffAvatar person={r.staff} className="size-7 shrink-0 text-xs" />
                    {seller ? (
                      r.staff.name
                    ) : (
                      <Link href={{ pathname: router.pathname, query: { ...router.query, who: r.staff.id } }} className="underline-offset-4 hover:underline" shallow scroll={false}>
                        {r.staff.name}
                      </Link>
                    )}
                  </span>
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
                <TableCell className="text-right tabular-nums">{num(r.eventCalls)}</TableCell>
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
                {checks && (
                  <TableCell className="max-w-56 whitespace-normal">
                    <ChecksCell check={checks.get(r.staff.id)} since={since} />
                  </TableCell>
                )}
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
              <TableCell className="text-right tabular-nums">{num(t.eventCalls)}</TableCell>
              <TableCell className="text-right tabular-nums">{num(t.slot)}</TableCell>
              <TableCell className="text-right tabular-nums">{num(t.school)}</TableCell>
              <TableCell />
              {checks && <TableCell />}
              <TableCell />
            </TableRow>
          )}
        </TableBody>
      </Table>
      {!seller && <HowItWorks />}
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
