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
import { money, num, pct, thisMonth, todayOn } from '@/features/sales/format'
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
import {
  rangeLong,
  rangeShort,
  stepBack,
  usePeriod,
} from '@/features/sales/period'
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
      text: `${pct(now.r)} of leads from ${rangeLong(
        current,
      )} paid the slot fee, down from ${pct(
        before.r,
      )} of leads from ${rangeLong(prev)}.`,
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
    // Only a finished period is compared, with the one just before it: a period still in
    // progress has not had time to fill, and All time has nothing before it. Comparing the
    // last two months under All time read as the page picking months on its own.
    const prev =
      scope.period && scope.period.to < todayOn()
        ? stepBack(scope.period)
        : null
    // A chosen period charts the six months ending with it. All time charts every month since
    // the first lead, so none of them is cut off: at least six bars, and at most the last 12
    // so the month labels still fit.
    const end = scope.period ? monthOf(scope.period.to) : thisMonth()
    let months = 6
    if (!scope.period && leads.length > 0) {
      const first = leads.reduce(
        (m, l) => (monthOf(l.enquiredAt) < m ? monthOf(l.enquiredAt) : m),
        end,
      )
      const [fy, fm] = first.split('-').map(Number)
      const [ey, em] = end.split('-').map(Number)
      months = Math.min(Math.max((ey - fy) * 12 + (em - fm) + 1, 6), 12)
    }
    return {
      leads,
      head: headline(ix, viewer, scope),
      before: prev ? headline(ix, viewer, { ...scope, period: prev }) : null,
      prevName: prev ? rangeShort(prev) : null,
      steps: funnel(ix, leads),
      trend: monthlyTrend(ix, viewer, scope, end, months),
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

  // Worded in counts ("3 fewer than Oct (12)"), not a bare percentage: the colour says good or
  // bad news, and the words say which way it went, so a green pill on Lost explains itself.
  const change = (
    pick: (h: Headline) => number,
    {
      show = num,
      goodWhen = 'up',
      less = 'fewer',
    }: {
      show?: (n: number) => string
      goodWhen?: 'up' | 'down'
      less?: string
    } = {},
  ) => {
    if (!view.before || !view.prevName) return undefined
    const now = pick(view.head)
    const before = pick(view.before)
    const diff = now - before
    return {
      change: diff,
      text:
        diff === 0
          ? 'Same'
          : `${show(Math.abs(diff))} ${diff > 0 ? 'more' : less}`,
      label: `${diff === 0 ? 'as' : 'than'} ${view.prevName} (${show(before)})`,
      goodWhen,
    }
  }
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
          : 'Monitor leads, follow-ups, payments and enrolments across all Perxels branches.'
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
                delta: change((h) => h.enquiries),
              },
              {
                label: 'Enrolled',
                value: num(view.head.enrolled),
                note: `Paid the full course fee; ${pct(
                  ratio(view.head.enrolled, view.head.enquiries),
                )} of leads`,
                icon: GraduationCapIcon,
                delta: change((h) => h.enrolled),
              },
              {
                label: 'Money received',
                value: money(view.head.revenue),
                note: 'Slot and school fees confirmed as paid',
                icon: BanknoteIcon,
                delta: change((h) => h.revenue, { show: money, less: 'less' }),
              },
              {
                label: 'Lost',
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
                delta: change((h) => h.lost, { goodWhen: 'down' }),
              },
              {
                label: 'Recovered',
                value: num(view.head.recovered),
                note:
                  view.head.lost + view.head.recovered === 0
                    ? 'No leads lost'
                    : `${num(view.head.recovered)} of the ${num(
                        view.head.lost + view.head.recovered,
                      )} leads we lost came back`,
                icon: UndoDotIcon,
                delta: change((h) => h.recovered),
              },
            ]}
          />

          <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <Section
              title="Enrolment journey"
              description="From new lead to enrolled student"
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
              title="Leads by month"
              description="New leads each month, and how many people paid the slot fee that month."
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
              title="Expected vs received"
              description="What the leads would bring if they all paid, against money received. Includes leads who later dropped out."
            >
              <dl className="grid gap-8">
                {(
                  [
                    [
                      'Slot fees',
                      `${num(view.slot.count)} leads in a WhatsApp group`,
                      view.slot,
                    ],
                    [
                      'School fees',
                      `School fee still owed by the ${num(
                        view.school.count,
                      )} people who paid the slot fee`,
                      view.school,
                    ],
                  ] as const
                ).map(([label, basis, v], i) => (
                  <div key={label} className="flex flex-col gap-3">
                    <dt className="flex flex-col gap-0.5">
                      <span className="flex items-baseline justify-between gap-4">
                        <span className="font-medium">{label}</span>
                        <span className="tabular-nums">
                          <span className="text-xl font-semibold tracking-tight text-success">
                            {pct(ratio(v.actual, v.potential), 0)}
                          </span>
                          <span className="ml-1.5 text-sm text-muted-foreground">
                            collected
                          </span>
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
                          If everyone pays
                        </span>
                        <span className="font-medium">
                          {money(v.potential)}
                        </span>
                      </span>
                      <span className="flex flex-col">
                        <span className="text-sm text-muted-foreground">
                          Paid
                        </span>
                        <span className="font-medium">{money(v.actual)}</span>
                      </span>
                      <span className="flex flex-col">
                        <span className="text-sm text-muted-foreground">
                          Still to collect
                        </span>
                        <span className="text-lg font-semibold tracking-tight">
                          {money(Math.max(v.potential - v.actual, 0))}
                        </span>
                      </span>
                    </dd>
                    {v.unpriced > 0 && (
                      <dd className="text-sm text-muted-foreground">
                        {num(v.unpriced)} leads have no course fee set, so they
                        aren&apos;t counted.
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
                  <TableHead className="text-right">Paid slot fee</TableHead>
                  <TableHead className="text-right">Paid school fee</TableHead>
                  <TableHead className="text-right">Paid slot fee %</TableHead>
                  <TableHead className="text-right">Money received</TableHead>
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
