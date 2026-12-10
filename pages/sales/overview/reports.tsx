import { DownloadIcon } from 'lucide-react'
import Link from 'next/link'
import { useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { AppShell, signedIn } from '@/features/sales/Shell'
import { money, monthLabel, num, pct, thisMonth } from '@/features/sales/format'
import { BarList, EmptyState, MonthColumns, ScopeBar, Section, useNames, useScope } from '@/features/sales/parts'
import { useQueryState } from '@/features/sales/use-query-state'
import { canSee } from '@/lib/sales/access'
import {
  answerBreakdown,
  monthOf,
  monthlyTrend,
  notJoinedYet,
  ratio,
  report,
  scopedLeads,
  sum,
  type AnswerBreakdown,
  type ReportDimension,
  type ReportRow,
} from '@/lib/sales/selectors'
import { useSales, useViewer } from '@/lib/sales/store'
import { LABELS, type Source } from '@/lib/sales/types'

const DIMS: { value: ReportDimension; label: string }[] = [
  { value: 'month', label: 'Month' },
  { value: 'cohort', label: 'Cohort' },
  { value: 'branch', label: 'Branch' },
  { value: 'course', label: 'Course' },
  { value: 'source', label: 'Source' },
  { value: 'campaign', label: 'Campaign' },
]

/** The answers that are not bars ("No objection", no answer yet), so the chart's total is still accounted for. */
function besideBars(b: AnswerBreakdown, unansweredLabel: string | null) {
  const parts = b.others.map((o) => `${num(o.leads)} ${o.option.label}`)
  if (unansweredLabel && b.unanswered > 0) parts.push(`${num(b.unanswered)} ${unansweredLabel}`)
  return parts.length ? ` Not in the bars: ${parts.join(', ')}.` : ''
}

function AnswerChart({ title, description, breakdown }: { title: string; description: string; breakdown: AnswerBreakdown }) {
  return (
    <Section title={title} description={description}>
      {breakdown.reasons.length === 0 ? (
        <p className="text-sm text-muted-foreground">No reasons given yet in this view.</p>
      ) : (
        <BarList total={sum(breakdown.reasons.map((r) => r.leads))} rows={breakdown.reasons.map((r) => ({ label: r.option.label, value: r.leads }))} />
      )}
    </Section>
  )
}

/** Spreadsheet apps run cells starting with = + - @ as formulas; imported names must not. */
function csvCell(v: string | number) {
  let s = String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function Reports() {
  const { ix } = useSales()
  const viewer = useViewer()
  const scope = useScope()
  const names = useNames()
  const [dimParam, setDim] = useQueryState('by', 'month')
  const dim = (DIMS.find((d) => d.value === dimParam)?.value ?? 'month') as ReportDimension

  const rows = useMemo(() => report(ix, viewer, scope, dim), [ix, viewer, scope, dim])
  const answers = useMemo(() => {
    const leads = scopedLeads(ix, viewer, scope)
    const optionsFor = (q: 'objection' | 'join_reason') => ix.data.answerOptions.filter((o) => o.question === q)
    const waiting = leads.filter((l) => notJoinedYet(ix, l))
    const asked = leads.filter((l) => l.joinReasonId !== null)
    return {
      waiting: waiting.length,
      asked: asked.length,
      objection: answerBreakdown(waiting, optionsFor('objection'), (l) => l.objectionId),
      joinReason: answerBreakdown(asked, optionsFor('join_reason'), (l) => l.joinReasonId),
    }
  }, [ix, viewer, scope])
  const trend = useMemo(() => monthlyTrend(ix, viewer, scope, scope.period ? monthOf(scope.period.to) : thisMonth(), 12), [ix, viewer, scope])

  const label = (r: ReportRow) => {
    switch (dim) {
      case 'month':
        return monthLabel(r.key)
      case 'cohort':
        return r.key || 'No cohort yet'
      case 'branch':
        return names.branch(r.key || null)
      case 'course':
        return names.course(r.key || null)
      case 'source':
        return LABELS.source[r.key as Source] ?? r.key
      case 'campaign':
        return r.key ? names.campaign(r.key) : 'No campaign'
    }
  }
  // A campaign row opens the people behind it. Branch and course carry over; the period does
  // not, since Leads filters on the day a lead was added and Reports on the day they enquired.
  const rowName = (r: ReportRow) => {
    if (dim !== 'campaign' || !canSee(viewer.role, 'leads')) return label(r)
    const query = { campaign: r.key || 'none', ...(scope.branchId ? { branch: scope.branchId } : {}), ...(scope.courseId ? { course: scope.courseId } : {}) }
    return (
      <Link className="underline-offset-4 hover:underline" href={{ pathname: '/sales/leads', query }}>
        {label(r)}
      </Link>
    )
  }
  const paying = (r: ReportRow) => r.slotFees
  const perPaying = (r: ReportRow) => (r.spend === null || paying(r) === 0 ? 'n/a' : money(Math.round(r.spend / paying(r))))
  const total: ReportRow = {
    key: 'total',
    enquiries: sum(rows.map((r) => r.enquiries)),
    slotFees: sum(rows.map((r) => r.slotFees)),
    schoolFees: sum(rows.map((r) => r.schoolFees)),
    revenue: sum(rows.map((r) => r.revenue)),
    spend: dim === 'cohort' ? null : sum(rows.map((r) => r.spend ?? 0)),
  }

  const exportCsv = () => {
    const head = [DIMS.find((d) => d.value === dim)?.label ?? 'Group', 'Leads', 'Paid slot fee', 'Conversion', 'Paid school fee', 'Verified revenue', 'Ad spend', 'Spend per paying student']
    const body = rows.map((r) => [
      label(r),
      r.enquiries,
      r.slotFees,
      pct(ratio(r.slotFees, r.enquiries)),
      r.schoolFees,
      r.revenue,
      r.spend ?? '',
      r.spend === null || r.slotFees === 0 ? '' : Math.round(r.spend / r.slotFees),
    ])
    const csv = [head, ...body].map((line) => line.map(csvCell).join(',')).join('\r\n')
    const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `perxels-sales-by-${dim}${scope.period ? `-${scope.period.from}-to-${scope.period.to}` : ''}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <AppShell
      section="reports"
      title="Reports"
      description="Leads, conversion, money received and ad spend, compared the way you choose."
      actions={
        rows.length > 0 && (
          <Button type="button" variant="outline" onClick={exportCsv}>
            <DownloadIcon data-icon="inline-start" />
            Export CSV
          </Button>
        )
      }
      toolbar={
        <div className="flex flex-col gap-3">
          <ScopeBar />
          <ToggleGroup type="single" variant="outline" value={dim} onValueChange={(x) => x && setDim(x)} aria-label="Compare by" className="flex-wrap">
            {DIMS.map((d) => (
              <ToggleGroupItem key={d.value} value={d.value}>
                {d.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      }
    >
      {rows.length === 0 ? (
        <EmptyState title="Nothing to report in this view" description="Widen the period or clear a filter. Reports fill in as leads, payments and spend are recorded." />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="sticky left-0 z-1 bg-background">{DIMS.find((d) => d.value === dim)?.label}</TableHead>
                <TableHead className="text-right">Leads</TableHead>
                <TableHead className="text-right">Paid slot fee</TableHead>
                <TableHead className="text-right">Conversion</TableHead>
                <TableHead className="text-right">Paid school fee</TableHead>
                <TableHead className="text-right">Verified revenue</TableHead>
                <TableHead className="text-right">Ad spend</TableHead>
                <TableHead className="text-right">Per paying student</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.key || 'none'}>
                  <TableCell className="sticky left-0 z-1 bg-background font-medium">
                    {rowName(r)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{num(r.enquiries)}</TableCell>
                  <TableCell className="text-right tabular-nums">{num(r.slotFees)}</TableCell>
                  <TableCell className="text-right tabular-nums">{pct(ratio(r.slotFees, r.enquiries))}</TableCell>
                  <TableCell className="text-right tabular-nums">{num(r.schoolFees)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(r.revenue)}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.spend === null ? 'n/a' : money(r.spend)}</TableCell>
                  <TableCell className="text-right tabular-nums">{perPaying(r)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell className="sticky left-0 z-1 bg-muted font-semibold">All</TableCell>
                <TableCell className="text-right tabular-nums">{num(total.enquiries)}</TableCell>
                <TableCell className="text-right tabular-nums">{num(total.slotFees)}</TableCell>
                <TableCell className="text-right tabular-nums">{pct(ratio(total.slotFees, total.enquiries))}</TableCell>
                <TableCell className="text-right tabular-nums">{num(total.schoolFees)}</TableCell>
                <TableCell className="text-right tabular-nums">{money(total.revenue)}</TableCell>
                <TableCell className="text-right tabular-nums">{total.spend === null ? 'n/a' : money(total.spend)}</TableCell>
                <TableCell className="text-right tabular-nums">{perPaying(total)}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
          <p className="text-sm text-muted-foreground">
            Revenue is verified money from the leads in each row. Spend follows the campaign’s course and branch; cohorts carry no spend.
          </p>
          <Section title="Twelve months of enquiries">
            <MonthColumns points={trend} />
          </Section>
          <div className="grid gap-10 lg:grid-cols-2">
            <AnswerChart
              title="Why leads haven't joined yet"
              description={`The latest answer from each of the ${num(answers.waiting)} leads in this view who are not lost and have not paid the slot fee. Answers are given when a call is logged.${besideBars(answers.objection, 'not yet established')}`}
              breakdown={answers.objection}
            />
            <AnswerChart
              title="Why students chose Perxels"
              description={`From the ${num(answers.asked)} leads in this view asked when they joined a WhatsApp group.${besideBars(answers.joinReason, null)}`}
              breakdown={answers.joinReason}
            />
          </div>
        </>
      )}
    </AppShell>
  )
}

export default signedIn(Reports)
