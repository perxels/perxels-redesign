import Link from 'next/link'
import { useMemo, useState, type FormEvent } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { AppShell, signedIn } from '@/features/sales/Shell'
import { day, money, num } from '@/features/sales/format'
import { ListTable } from '@/features/sales/ListTable'
import { EmptyState, FigureRow, PaymentStatusBadge, ScopeBar, Section, useNames, useScope } from '@/features/sales/parts'
import { useQueryState } from '@/features/sales/use-query-state'
import { can } from '@/lib/sales/access'
import { ERROR_TEXT, reviewPayment } from '@/lib/sales/actions'
import { canSeeLead, monthOf, outstandingBalances, scopedRevenue, sum } from '@/lib/sales/selectors'
import { useSales, useViewer } from '@/lib/sales/store'
import { LABELS, type Payment } from '@/lib/sales/types'

function RejectDialog({ payment, onClose }: { payment: Payment; onClose: () => void }) {
  const { run } = useSales()
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!reason.trim()) {
      setError('Say why, so whoever recorded it can follow up with the student.')
      return
    }
    const r = run((d, ctx) => reviewPayment(d, ctx, payment.id, 'rejected', reason))
    if (r.ok) onClose()
    else setError(ERROR_TEXT[r.code])
  }
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent>
        <form onSubmit={submit} noValidate className="flex flex-col gap-6">
          <DialogHeader>
            <DialogTitle>{`Reject ${money(payment.amount)}, reference ${payment.reference}`}</DialogTitle>
            <DialogDescription>It stays on record as rejected and never counts as revenue.</DialogDescription>
          </DialogHeader>
          <Field data-invalid={!!error}>
            <FieldLabel htmlFor="reject-reason">Reason</FieldLabel>
            <Textarea id="reject-reason" rows={3} placeholder="Transfer not found on the statement" value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={!!error} />
          </Field>
          {error && (
            <Alert variant="destructive" role="alert">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive">
              Reject the payment
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Payments() {
  const { ix, data, run } = useSales()
  const viewer = useViewer()
  const scope = useScope()
  const names = useNames()
  const [tab, setTab] = useQueryState('tab', 'verify')
  const [splitParam, setSplit] = useQueryState('split', 'course')
  // Old shared links may still say split=cohort, which is gone; they open on course.
  const split = splitParam === 'branch' ? 'branch' : 'course'
  const [rejecting, setRejecting] = useState<Payment | null>(null)
  const verifier = can(viewer.role, 'verify_payment')

  const v = useMemo(() => {
    const inScope = data.payments.filter((p) => {
      const lead = ix.leadById.get(p.leadId)
      if (!lead || !canSeeLead(viewer, lead)) return false
      if (scope.branchId && lead.branchId !== scope.branchId) return false
      if (scope.courseId && lead.courseId !== scope.courseId) return false
      return !scope.period || monthOf(p.paidOn) === scope.period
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
      pending: inScope.filter((p) => p.status === 'pending').sort((a, b) => a.recordedAt.localeCompare(b.recordedAt)),
      revenue: sum(verified.map((p) => p.amount)),
      balances: outstandingBalances(ix, leads),
      split: Array.from(groups, ([key, amount]) => ({ key, amount })).sort((a, b) => b.amount - a.amount),
    }
  }, [ix, data, viewer, scope, split, names])

  const list = tab === 'verify' ? v.pending : v.all

  return (
    <AppShell
      section="payments"
      title="Payments"
      description="Slot fees, school fees and instalments. Only verified payments count as revenue."
      toolbar={
        <div className="flex flex-col gap-3">
          <ScopeBar />
          <ToggleGroup type="single" variant="outline" value={tab} onValueChange={(x) => x && setTab(x)} aria-label="View" className="flex-wrap">
            <ToggleGroupItem value="verify" className="tabular-nums">{`To verify ${v.pending.length}`}</ToggleGroupItem>
            <ToggleGroupItem value="all">All payments</ToggleGroupItem>
            <ToggleGroupItem value="balances" className="tabular-nums">{`Balances owed ${v.balances.length}`}</ToggleGroupItem>
            <ToggleGroupItem value="split">Revenue split</ToggleGroupItem>
          </ToggleGroup>
        </div>
      }
    >
      <FigureRow
        figures={[
          { label: 'Verified revenue', value: money(v.revenue), note: scope.period ? 'Received this month' : 'All time' },
          { label: 'Waiting for verification', value: money(sum(v.pending.map((p) => p.amount))), note: `${num(v.pending.length)} payments` },
          { label: 'Balances owed', value: money(sum(v.balances.map((b) => b.balance))), note: `${num(v.balances.length)} students part paid` },
        ]}
      />

      {(tab === 'verify' || tab === 'all') &&
        (list.length === 0 ? (
          <EmptyState
            title={tab === 'verify' ? 'Nothing waits for verification' : 'No payments in this view'}
            description="Payments are recorded from a lead's profile, then checked here against the bank statement."
            action={
              <Button asChild variant="outline">
                <Link href="/sales/leads">Go to leads</Link>
              </Button>
            }
          />
        ) : (
          <ListTable
            label={tab === 'verify' ? 'Payments to verify' : 'Payments'}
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
              ...(tab === 'verify' && verifier
                ? [
                    {
                      header: 'Actions',
                      hideHeader: true,
                      card: 'footer' as const,
                      cell: (p: Payment) => (
                        <>
                          <Button type="button" size="sm" variant="ghost" onClick={() => setRejecting(p)}>
                            Reject
                          </Button>
                          <Button type="button" size="sm" variant="outline" onClick={() => run((d, ctx) => reviewPayment(d, ctx, p.id, 'verified', ''))}>
                            Verify
                          </Button>
                        </>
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
          title="Verified revenue by group"
          action={
            <ToggleGroup type="single" variant="outline" value={split} onValueChange={(x) => x && setSplit(x)} aria-label="Split by">
              <ToggleGroupItem value="course">Course</ToggleGroupItem>
              <ToggleGroupItem value="branch">Branch</ToggleGroupItem>
            </ToggleGroup>
          }
        >
          {v.split.length === 0 ? (
            <EmptyState title="No verified revenue in this view" description="Verified payments are grouped here once finance checks them." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{split === 'branch' ? 'Branch' : 'Course'}</TableHead>
                  <TableHead className="text-right">Verified revenue</TableHead>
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
      {rejecting && <RejectDialog payment={rejecting} onClose={() => setRejecting(null)} />}
    </AppShell>
  )
}

export default signedIn(Payments)
