import Link from 'next/link'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { AppShell, signedIn } from '@/features/sales/Shell'
import { CancelPaymentDialog } from '@/features/sales/dialogs'
import { day, money, num } from '@/features/sales/format'
import { ListTable } from '@/features/sales/ListTable'
import { EmptyState, FigureRow, PaymentStatusBadge, ScopeBar, Section, useNames, useScope } from '@/features/sales/parts'
import { usePeriod } from '@/features/sales/period'
import { useQueryState } from '@/features/sales/use-query-state'
import { canSeeLead, inRange, outstandingBalances, scopedRevenue, sum } from '@/lib/sales/selectors'
import { can } from '@/lib/sales/access'
import { useSales, useViewer } from '@/lib/sales/store'
import { LABELS, type Payment } from '@/lib/sales/types'

function Payments() {
  const { ix, data } = useSales()
  const viewer = useViewer()
  const scope = useScope()
  const names = useNames()
  const [cancelling, setCancelling] = useState<Payment | null>(null)
  const canCancel = can(viewer.role, 'cancel_payment')
  const { label: periodLabel } = usePeriod('period')
  // Old links may still say tab=verify, from before payments counted on recording; they open on all.
  const [tabParam, setTab] = useQueryState('tab', 'all')
  const tab = tabParam === 'balances' || tabParam === 'split' ? tabParam : 'all'
  const [splitParam, setSplit] = useQueryState('split', 'course')
  // Old shared links may still say split=cohort, which is gone; they open on course.
  const split = splitParam === 'branch' ? 'branch' : 'course'

  const v = useMemo(() => {
    const inScope = data.payments.filter((p) => {
      const lead = ix.leadById.get(p.leadId)
      if (!lead || !canSeeLead(viewer, lead)) return false
      if (scope.branchId && lead.branchId !== scope.branchId) return false
      if (scope.courseId && lead.courseId !== scope.courseId) return false
      return !scope.period || inRange(p.paidOn, scope.period)
    })
    const verified = scopedRevenue(ix, viewer, scope)
    const leads = data.leads.filter((l) => canSeeLead(viewer, l) && (!scope.branchId || l.branchId === scope.branchId) && (!scope.courseId || l.courseId === scope.courseId))
    const groups = new Map<string, number>()
    for (const p of verified) {
      const lead = ix.leadById.get(p.leadId)
      const key = split === 'branch' ? names.branch(lead?.branchId ?? null) : names.course(lead?.courseId ?? null)
      groups.set(key, (groups.get(key) ?? 0) + p.amount)
    }
    return {
      all: inScope.sort((a, b) => b.paidOn.localeCompare(a.paidOn)),
      revenue: sum(verified.map((p) => p.amount)),
      balances: outstandingBalances(ix, leads),
      split: Array.from(groups, ([key, amount]) => ({ key, amount })).sort((a, b) => b.amount - a.amount),
    }
  }, [ix, data, viewer, scope, split, names])

  const list = v.all

  return (
    <AppShell
      section="payments"
      title="Payments"
      description={`Slot fees, school fees and instalments. A payment counts as revenue as soon as it is recorded.${canCancel ? ' One recorded by mistake is cancelled here, then recorded again correctly.' : ''}`}
      toolbar={
        <div className="flex flex-col gap-3">
          <ScopeBar />
          <ToggleGroup type="single" variant="outline" value={tab} onValueChange={(x) => x && setTab(x)} aria-label="View" className="flex-wrap">
            <ToggleGroupItem value="all">All payments</ToggleGroupItem>
            <ToggleGroupItem value="balances" className="tabular-nums">{`Balances owed ${v.balances.length}`}</ToggleGroupItem>
            <ToggleGroupItem value="split">Revenue split</ToggleGroupItem>
          </ToggleGroup>
        </div>
      }
    >
      <FigureRow
        figures={[
          { label: 'Revenue', value: money(v.revenue), note: scope.period ? `Received ${periodLabel}` : 'All time' },
          { label: 'Payments', value: num(v.all.length), note: scope.period ? `Recorded for ${periodLabel}` : 'All time' },
          { label: 'Balances owed', value: money(sum(v.balances.map((b) => b.balance))), note: `${num(v.balances.length)} students part paid` },
        ]}
      />

      {tab === 'all' &&
        (list.length === 0 ? (
          <EmptyState
            title="No payments in this view"
            description="Payments are recorded from a lead's profile or a WhatsApp group."
            action={
              <Button asChild variant="outline">
                <Link href="/sales/leads">Go to leads</Link>
              </Button>
            }
          />
        ) : (
          <ListTable
            label="Payments"
            rows={list.slice(0, 200)}
            rowKey={(p) => p.id}
            columns={[
              {
                header: 'Student',
                card: 'title',
                className: 'sticky left-0 z-1 bg-background',
                cell: (p) => {
                  const lead = ix.leadById.get(p.leadId)
                  return (
                    <>
                      <Link className="font-medium underline-offset-4 hover:underline" href={`/sales/leads/${p.leadId}`}>
                        {lead?.name}
                      </Link>
                      <span className="block text-sm text-muted-foreground">{names.course(lead?.courseId ?? null)}</span>
                    </>
                  )
                },
              },
              { header: 'For', cell: (p) => LABELS.payment[p.kind] },
              { header: 'Amount', className: 'text-right font-medium tabular-nums', cell: (p) => <span className="font-medium tabular-nums">{money(p.amount)}</span> },
              { header: 'Paid on', className: 'tabular-nums', cell: (p) => day(p.paidOn) },
              { header: 'Reference', className: 'text-sm tabular-nums', cell: (p) => <span className="tabular-nums">{p.reference}</span> },
              { header: 'Recorded by', cell: (p) => names.staff(p.recordedBy) },
              {
                header: 'Status',
                card: 'wide',
                cell: (p) => (
                  <>
                    <PaymentStatusBadge status={p.status} />
                    {p.rejectReason && <span className="block max-w-56 text-sm whitespace-normal text-muted-foreground">{p.rejectReason}</span>}
                  </>
                ),
              },
              // Wrong lead or wrong amount: cancel it, then record it again correctly.
              ...(canCancel
                ? [
                    {
                      header: 'Actions',
                      hideHeader: true,
                      card: 'footer' as const,
                      className: 'text-right',
                      cell: (p: Payment) =>
                        p.status !== 'rejected' && (
                          <Button type="button" size="sm" variant="outline" onClick={() => setCancelling(p)}>
                            Cancel payment
                          </Button>
                        ),
                    },
                  ]
                : []),
            ]}
          />
        ))}

      {tab === 'balances' &&
        (v.balances.length === 0 ? (
          <EmptyState title="Nobody owes a balance" description="Students who have paid part of a priced course show here until they have paid it all." />
        ) : (
          <ListTable
            label="Balances owed"
            rows={v.balances}
            rowKey={(b) => b.lead.id}
            columns={[
              {
                header: 'Student',
                card: 'title',
                className: 'sticky left-0 z-1 bg-background',
                cell: (b) => (
                  <Link className="font-medium underline-offset-4 hover:underline" href={`/sales/leads/${b.lead.id}`}>
                    {b.lead.name}
                  </Link>
                ),
              },
              { header: 'Course', cell: (b) => names.course(b.lead.courseId) },
              { header: 'Course fee', className: 'text-right tabular-nums', cell: (b) => <span className="tabular-nums">{money(b.fee)}</span> },
              { header: 'Paid', className: 'text-right tabular-nums', cell: (b) => <span className="tabular-nums">{money(b.paid)}</span> },
              { header: 'Balance', className: 'text-right font-semibold tabular-nums', cell: (b) => <span className="font-semibold tabular-nums">{money(b.balance)}</span> },
            ]}
          />
        ))}

      {tab === 'split' && (
        <Section
          title="Revenue by group"
          action={
            <ToggleGroup type="single" variant="outline" value={split} onValueChange={(x) => x && setSplit(x)} aria-label="Split by">
              <ToggleGroupItem value="course">Course</ToggleGroupItem>
              <ToggleGroupItem value="branch">Branch</ToggleGroupItem>
            </ToggleGroup>
          }
        >
          {v.split.length === 0 ? (
            <EmptyState title="No revenue in this view" description="Payments are grouped here as soon as they are recorded." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{split === 'branch' ? 'Branch' : 'Course'}</TableHead>
                  <TableHead className="text-right">Revenue</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {v.split.map((r) => (
                  <TableRow key={r.key}>
                    <TableCell className="font-medium">{r.key}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(r.amount)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>
      )}
      {cancelling && <CancelPaymentDialog payment={cancelling} onClose={() => setCancelling(null)} />}
    </AppShell>
  )
}

export default signedIn(Payments)
