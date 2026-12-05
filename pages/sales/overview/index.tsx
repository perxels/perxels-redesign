import {
  ArrowRightIcon,
  BanknoteIcon,
  ClockAlertIcon,
  GraduationCapIcon,
  InboxIcon,
  MegaphoneIcon,
  Settings2Icon,
  TrendingDownIcon,
  UndoDotIcon,
  UserRoundMinusIcon,
  UserRoundXIcon,
  type LucideIcon,
} from 'lucide-react'
import Link from 'next/link'
import { useMemo, useState } from 'react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { AppShell, signedIn } from '@/features/sales/Shell'
import { LeadDialog } from '@/features/sales/dialogs'
import {
  money,
  num,
  pct,
  thisMonth,
  todayOn,
} from '@/features/sales/format'
import {
  EmptyState,
  FigureRow,
  FunnelLedger,
  Meter,
  MonthColumns,
  ScopeBar,
  Section,
  useNames,
  useScope,
} from '@/features/sales/parts'
import { rangeLong, rangeShort, stepBack, usePeriod } from '@/features/sales/period'
import { useQueryState } from '@/features/sales/use-query-state'
import { can, canSee } from '@/lib/sales/access'
import {
  campaignPerformance,
  funnel,
  headline,
  monthOf,
  monthRange,
  monthlyTrend,
  potentialVsActual,
  previousMonth,
  reached,
  ratio,
  report,
  scopedLeads,
  visibleFollowUps,
  type DayRange,
  type Headline,
  type Index,
  type Scope,
} from '@/lib/sales/selectors'
import { useSales, useViewer } from '@/lib/sales/store'
import type { Staff } from '@/lib/sales/types'

interface Note {
  text: string
  href?: string
  action?: string
  icon: LucideIcon
  tone: 'destructive' | 'warning' | 'muted'
}

const NOTE_TONE: Record<Note['tone'], string> = {
  destructive: 'bg-destructive-soft text-destructive',
  warning: 'bg-warning-soft text-warning',
  muted: 'bg-muted text-muted-foreground',
}

/** What a manager should look at today, from records only; no fixed thresholds. */
function attention(ix: Index, viewer: Staff, scope: Scope): Note[] {
  const notes: Note[] = []
  const today = todayOn()
  const overdue = visibleFollowUps(ix, viewer).filter(
    (f) => !f.doneAt && f.dueOn < today,
  ).length
  if (overdue > 0)
    notes.push({
      text: `${num(overdue)} follow-up${
        overdue === 1 ? ' is' : 's are'
      } overdue.`,
      href: '/sales/telemarketing/follow-ups?view=overdue',
      action: 'Open them',
      icon: ClockAlertIcon,
      tone: 'destructive',
    })

  // A period still in progress has not had time to convert, so it is never compared:
  // all-time views compare the last two complete months.
  const current = scope.period ?? monthRange(previousMonth(thisMonth()))
  const prev = stepBack(current)
  const rate = (r: DayRange) => {
    const leads = scopedLeads(ix, viewer, { ...scope, period: r })
    return {
      n: leads.length,
      r: ratio(reached(ix, leads, 'slot_fee').length, leads.length),
    }
  }
  const now = rate(current)
  const before = rate(prev)
  if (
    current.to < today &&
    now.n > 0 &&
    before.n > 0 &&
    now.r !== null &&
    before.r !== null &&
    now.r < before.r
  )
    notes.push({
      text: `Slot-fee conversion is ${pct(now.r)} for ${rangeLong(
        current,
      )}, down from ${pct(before.r)} in ${rangeLong(prev)}.`,
      icon: TrendingDownIcon,
      tone: 'destructive',
    })

  if (canSee(viewer.role, 'campaigns')) {
    const idle = campaignPerformance(ix)
      .filter((c) => c.spend > 0 && c.leads > 0 && c.paying === 0)
      .sort((a, b) => b.spend - a.spend)
      .slice(0, 2)
    for (const c of idle) {
      const name =
        ix.data.campaigns.find((x) => x.id === c.key)?.name ?? 'A campaign'
      notes.push({
        text: `${name}: ${money(c.spend)} spent and ${num(
          c.leads,
        )} leads, none paying yet.`,
        href: '/sales/overview/marketing',
        action: 'See campaigns',
        icon: MegaphoneIcon,
        tone: 'warning',
      })
    }
  }
  if (can(viewer.role, 'assign_leads')) {
    const unassigned = ix.data.leads.filter(
      (l) => !l.assignedTo && !l.loss,
    ).length
    if (unassigned > 0)
      notes.push({
        text: `${num(unassigned)} active lead${
          unassigned === 1 ? ' has' : 's have'
        } no telemarketer.`,
        href: '/sales/leads?owner=none&status=active',
        action: 'Assign them',
        icon: UserRoundXIcon,
        tone: 'warning',
      })
  }
  if (can(viewer.role, 'manage_settings')) {
    const unpriced = ix.data.courses
      .filter((c) => c.schoolFee === null)
      .map((c) => c.name)
    if (unpriced.length > 0)
      notes.push({
        text: `Set the school fee for ${unpriced.join(
          ', ',
        )} so enrolments and balances can be worked out.`,
        href: '/sales/settings',
        action: 'Set fees',
        icon: Settings2Icon,
        tone: 'muted',
      })
  }
  return notes
}

function FirstRun() {
  const viewer = useViewer()
  const [adding, setAdding] = useState(false)
  return (
    <>
      <EmptyState
        title="No leads yet"
        description="Bring in the leads sheet to start. Every figure on this page is worked out from the leads, calls and payments you record."
        action={
          <div className="flex flex-wrap justify-center gap-2">
            {can(viewer.role, 'import_leads') && (
              <Button asChild>
                <Link href="/sales/leads/import">Import a spreadsheet</Link>
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() => setAdding(true)}
            >
              Add one lead
            </Button>
          </div>
        }
      />
      {adding && <LeadDialog open={adding} onOpenChange={setAdding} />}
    </>
  )
}

function Overview() {
  const { ix } = useSales()
  const viewer = useViewer()
  const scope = useScope()
  const names = useNames()
  const [compare, setCompare] = useQueryState('compare', 'branch')

  const view = useMemo(() => {
    const leads = scopedLeads(ix, viewer, scope)
    // Six periods ending at the chosen one, each the same length (calendar months for a month);
    // with nothing chosen, six months ending at the last complete one, so the series never
    // ends on a month still filling up.
    const last = scope.period ?? monthRange(previousMonth(thisMonth()))
    const periods = [last]
    while (periods.length < 6) periods.unshift(stepBack(periods[0]))
    const monthly = periods.map((r) =>
      headline(ix, viewer, { ...scope, period: r }),
    )
    // Same rule as the attention notes: a period still in progress is never compared.
    const compared = !scope.period || scope.period.to < todayOn()
    return {
      leads,
      head: headline(ix, viewer, scope),
      monthly,
      deltaLabel: !compared
        ? null
        : scope.period
        ? `vs ${rangeShort(periods[4])}`
        : `${rangeShort(periods[5])} vs ${rangeShort(periods[4])}`,
      steps: funnel(ix, leads),
      trend: monthlyTrend(ix, viewer, scope, scope.period ? monthOf(scope.period.to) : thisMonth()),
      slot: {
        ...potentialVsActual(ix, reached(ix, leads, 'whatsapp'), 'slot'),
        count: reached(ix, leads, 'whatsapp').length,
      },
      school: {
        ...potentialVsActual(ix, reached(ix, leads, 'slot_fee'), 'school'),
        count: reached(ix, leads, 'slot_fee').length,
      },
      notes: attention(ix, viewer, scope),
      rows: report(
        ix,
        viewer,
        scope,
        compare === 'course' ? 'course' : 'branch',
      ).filter((r) => r.enquiries > 0),
    }
  }, [ix, viewer, scope, compare])

  const change = (
    pick: (h: Headline) => number,
    goodWhen: 'up' | 'down' = 'up',
  ) => {
    if (!view.deltaLabel) return undefined
    const [before, now] = view.monthly.slice(-2).map(pick)
    return {
      change: before > 0 ? (now - before) / before : null,
      label: view.deltaLabel,
      goodWhen,
    }
  }
  const trend = (pick: (h: Headline) => number) => view.monthly.map(pick)
  const trendEnquiries = view.trend.reduce((n, p) => n + p.enquiries, 0)
  const trendPaid = view.trend.reduce((n, p) => n + p.slotFees, 0)

  const hasAny = ix.data.leads.some(
    (l) => viewer.role !== 'sales' || l.assignedTo === viewer.id,
  )
  const { label: period } = usePeriod('period')
  const query = (extra: Record<string, string>) =>
    `/sales/leads?${new URLSearchParams({
      ...(scope.branchId ? { branch: scope.branchId } : {}),
      ...(scope.courseId ? { course: scope.courseId } : {}),
      ...extra,
    })}`

  return (
    <AppShell
      section="overview"
      title="Overview"
      description={
        viewer.role === 'sales'
          ? 'Your leads, from first contact to enrolment.'
          : 'Monitor enquiries, follow-ups, payments and student enrolments across all Perxels branches.'
      }
      toolbar={hasAny ? <ScopeBar /> : undefined}
    >
      {!hasAny ? (
        <FirstRun />
      ) : (
        <>
          <FigureRow
            figures={[
              {
                label: `Leads, ${period}`,
                value: num(view.head.enquiries),
                icon: InboxIcon,
                tone: 'brand',
                delta: change((h) => h.enquiries),
                trend: trend((h) => h.enquiries),
              },
              {
                label: 'Enrolled',
                value: num(view.head.enrolled),
                note: `Paid the full course fee; ${pct(
                  ratio(view.head.enrolled, view.head.enquiries),
                )} of leads`,
                icon: GraduationCapIcon,
                tone: 'success',
                delta: change((h) => h.enrolled),
                trend: trend((h) => h.enrolled),
              },
              {
                label: 'Money received',
                value: money(view.head.revenue),
                note: 'Verified slot and school fees paid in the period',
                icon: BanknoteIcon,
                tone: 'success',
                delta: change((h) => h.revenue),
                trend: trend((h) => h.revenue),
              },
              {
                label: 'Still lost',
                value: num(view.head.lost),
                note: (
                  <Link
                    className="underline decoration-border underline-offset-4 hover:decoration-foreground"
                    href="/sales/loss-analysis"
                  >
                    Why they left
                  </Link>
                ),
                icon: UserRoundMinusIcon,
                tone: 'destructive',
                delta: change((h) => h.lost, 'down'),
                trend: trend((h) => h.lost),
              },
              {
                label: 'Recovered',
                value: num(view.head.recovered),
                note: `${num(view.head.recovered)} of ${num(
                  view.head.lost + view.head.recovered,
                )} ever lost, won back`,
                icon: UndoDotIcon,
                tone: 'success',
                delta: change((h) => h.recovered),
                trend: trend((h) => h.recovered),
              },
            ]}
          />

          <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <Section
              title="The admissions journey"
              description="How far this period's leads have come. Stopped here opens those leads."
            >
              <FunnelLedger
                steps={view.steps}
                hrefFor={(stage) => query({ stage, status: 'active' })}
              />
            </Section>
            <Section title="Needs attention">
              {view.notes.length === 0 ? (
                <p className="text-muted-foreground">
                  Nothing is overdue or waiting on you.
                </p>
              ) : (
                <ul className="flex flex-col divide-y">
                  {view.notes.map((n, i) => (
                    <li
                      key={n.text}
                      className="sales-rise flex items-start gap-3 py-3.5 first:pt-0 last:pb-0"
                      style={{ '--i': i + 2 }}
                    >
                      <span
                        className={cn(
                          'grid size-9 shrink-0 place-items-center rounded-lg',
                          NOTE_TONE[n.tone],
                        )}
                        aria-hidden="true"
                      >
                        <n.icon className="size-4" />
                      </span>
                      <div className="flex min-w-0 flex-col items-start gap-2">
                        <p className="text-sm text-pretty">{n.text}</p>
                        {n.href && (
                          <Link
                            href={n.href}
                            className="group/act inline-flex items-center gap-1 rounded-md border bg-card px-2.5 py-1 text-xs font-medium transition-[color,background-color,border-color,transform] duration-(--dur-short) hover:border-brand hover:bg-brand hover:text-brand-foreground active:scale-95"
                          >
                            {n.action}
                            <ArrowRightIcon
                              className="size-3 transition-transform duration-(--dur-short) group-hover/act:translate-x-0.5"
                              aria-hidden="true"
                            />
                          </Link>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <Section
              title="Six months of leads"
              description="Leads by the month they enquired, beside the month they paid the slot fee."
            >
              <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="text-2xl font-semibold tracking-tight tabular-nums">
                  {num(trendEnquiries)}
                </span>
                <span className="text-sm text-muted-foreground">
                  leads, {num(trendPaid)} paid the slot fee
                </span>
              </p>
              <MonthColumns points={view.trend} />
            </Section>
            <Section
              title="Potential against paid"
              description="What the leads at each step would bring if they all paid, against verified money. Lost leads stay in, so the gap shows what was missed."
            >
              <dl className="grid gap-8">
                {(
                  [
                    [
                      'Slot fees',
                      `Slot fee × ${num(
                        view.slot.count,
                      )} leads who joined the WhatsApp group (the slot fee is asked for there)`,
                      view.slot,
                    ],
                    [
                      'School fees',
                      `What is left of the school fee after the slot fee × ${num(
                        view.school.count,
                      )} leads who paid the slot fee`,
                      view.school,
                    ],
                  ] as const
                ).map(([label, basis, v], i) => (
                  <div key={label} className="flex flex-col gap-3">
                    <dt className="flex flex-col gap-0.5">
                      <span className="flex items-baseline justify-between gap-4">
                        <span className="font-medium">{label}</span>
                        <span className="text-sm text-muted-foreground tabular-nums">
                          {pct(ratio(v.actual, v.potential), 0)} collected
                        </span>
                      </span>
                      <span className="text-sm text-muted-foreground">
                        {basis}
                      </span>
                    </dt>
                    <dd>
                      <Meter
                        share={ratio(v.actual, v.potential)}
                        tone="success"
                        i={i}
                        className="h-2.5"
                      />
                    </dd>
                    <dd className="grid grid-cols-3 gap-4 tabular-nums">
                      <span className="flex flex-col">
                        <span className="text-sm text-muted-foreground">
                          Potential
                        </span>
                        <span className="font-semibold">
                          {money(v.potential)}
                        </span>
                      </span>
                      <span className="flex flex-col">
                        <span className="text-sm text-muted-foreground">
                          Paid
                        </span>
                        <span className="font-semibold">{money(v.actual)}</span>
                      </span>
                      <span className="flex flex-col">
                        <span className="text-sm text-muted-foreground">
                          Still open
                        </span>
                        <span className="font-semibold">
                          {money(Math.max(v.potential - v.actual, 0))}
                        </span>
                      </span>
                    </dd>
                    {v.unpriced > 0 && (
                      <dd className="text-sm text-muted-foreground">
                        {num(v.unpriced)} leads have no course fee set and are
                        left out.
                      </dd>
                    )}
                  </div>
                ))}
              </dl>
            </Section>
          </div>

          <Section
            title={
              compare === 'course'
                ? 'Courses side by side'
                : 'Branches side by side'
            }
            action={
              <ToggleGroup
                type="single"
                variant="outline"
                value={compare}
                onValueChange={(v) => v && setCompare(v)}
                aria-label="Compare by"
              >
                <ToggleGroupItem value="branch">Branches</ToggleGroupItem>
                <ToggleGroupItem value="course">Courses</ToggleGroupItem>
              </ToggleGroup>
            }
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>
                    {compare === 'course' ? 'Course' : 'Branch'}
                  </TableHead>
                  <TableHead className="text-right">Leads</TableHead>
                  <TableHead className="text-right">Slot fee</TableHead>
                  <TableHead className="text-right">School fee</TableHead>
                  <TableHead className="text-right">Conversion</TableHead>
                  <TableHead className="text-right">Revenue</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {view.rows.map((r, i) => (
                  <TableRow key={r.key}>
                    <TableCell className="font-medium">
                      {compare === 'course'
                        ? names.course(r.key || null)
                        : names.branch(r.key || null)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {num(r.enquiries)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {num(r.slotFees)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {num(r.schoolFees)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <span className="inline-flex items-center justify-end gap-3">
                        <Meter
                          share={ratio(r.slotFees, r.enquiries)}
                          i={i}
                          className="w-16 md:w-20"
                        />
                        <span className="w-12">
                          {pct(ratio(r.slotFees, r.enquiries))}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">
                      {money(r.revenue)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Section>
        </>
      )}
    </AppShell>
  )
}

export default signedIn(Overview)
