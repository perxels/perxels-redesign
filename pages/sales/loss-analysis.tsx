import Link from 'next/link'
import { useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { AppShell, signedIn } from '@/features/sales/Shell'
import { day, money, num, pct } from '@/features/sales/format'
import { BarList, EmptyState, FigureRow, ScopeBar, Section, useNames, useScope } from '@/features/sales/parts'
import { useQueryState } from '@/features/sales/use-query-state'
import { recoverLead } from '@/lib/sales/actions'
import { report } from '@/features/sales/feedback'
import { lossBy, ratio, recoveryHistory, recoveryOpportunities, scopedLeads, type LossDimension } from '@/lib/sales/selectors'
import { useSales, useViewer } from '@/lib/sales/store'
import { LABELS, type LossReason, type Source, type Stage } from '@/lib/sales/types'

const DIMS: { value: LossDimension; label: string }[] = [
  { value: 'source', label: 'Source' },
  { value: 'campaign', label: 'Campaign' },
  { value: 'branch', label: 'Branch' },
  { value: 'course', label: 'Course' },
]

function Loss() {
  const { ix, run } = useSales()
  const viewer = useViewer()
  const scope = useScope()
  const names = useNames()
  const [tab, setTab] = useQueryState('tab', 'analysis')
  const [dim, setDim] = useQueryState('by', 'source')

  const v = useMemo(() => {
    const leads = scopedLeads(ix, viewer, scope)
    const lost = leads.filter((l) => l.loss)
    return {
      leads,
      lost,
      reasons: lossBy(ix, leads, 'reason'),
      stages: lossBy(ix, leads, 'stage'),
      table: lossBy(ix, leads, dim as LossDimension),
      opportunities: recoveryOpportunities(leads),
      recovered: recoveryHistory(ix, leads),
    }
  }, [ix, viewer, scope, dim])

  const nameOf = (d: LossDimension, key: string) => {
    if (d === 'source') return LABELS.source[key as Source] ?? key
    if (d === 'campaign') return key ? names.campaign(key) : 'No campaign'
    if (d === 'branch') return names.branch(key || null)
    return names.course(key || null)
  }

  return (
    <AppShell
      section="loss"
      title="Loss analysis"
      description="Why leads do not become students, who was won back, and who is worth calling again."
      toolbar={
        <div className="flex flex-col gap-3">
          <ScopeBar />
          <ToggleGroup type="single" variant="outline" value={tab} onValueChange={(x) => x && setTab(x)} aria-label="View" className="flex-wrap">
            <ToggleGroupItem value="analysis">Why they left</ToggleGroupItem>
            <ToggleGroupItem value="opportunities" className="tabular-nums">{`Worth another call ${v.opportunities.length}`}</ToggleGroupItem>
            <ToggleGroupItem value="recovered" className="tabular-nums">{`Won back ${v.recovered.length}`}</ToggleGroupItem>
          </ToggleGroup>
        </div>
      }
    >
      {tab === 'analysis' &&
        (v.lost.length === 0 && v.recovered.length === 0 ? (
          <EmptyState title="No lost leads in this view" description="When a lead is marked lost, the reason and the step they reached land here." />
        ) : (
          <>
            <FigureRow
              figures={[
                // "Ever lost" counts the won-back too, so recovery reads as "30 of 50".
                { label: 'Ever lost', value: num(v.lost.length + v.recovered.length), note: `${pct(ratio(v.lost.length + v.recovered.length, v.leads.length))} of leads`, tone: 'destructive' },
                {
                  label: 'Won back',
                  value: `${num(v.recovered.length)} of ${num(v.lost.length + v.recovered.length)}`,
                  note: `${pct(ratio(v.recovered.length, v.lost.length + v.recovered.length), 0)} recovered; see the Won back tab`,
                  tone: 'success',
                },
                { label: 'Still lost', value: num(v.lost.length), note: `${pct(ratio(v.lost.length, v.leads.length))} of leads` },
                { label: 'Worth another call', value: num(v.opportunities.length), note: 'Still lost, for a reason that can change' },
              ]}
            />
            <div className="grid gap-10 lg:grid-cols-2">
              <Section title="Reasons given">
                <BarList tone="destructive" total={v.lost.length} rows={v.reasons.map((r) => ({ label: LABELS.loss[r.key as LossReason], value: r.lost }))} />
              </Section>
              <Section title="Step reached before leaving">
                <BarList tone="destructive" total={v.lost.length} rows={v.stages.map((r) => ({ label: LABELS.stage[r.key as Stage], value: r.lost }))} />
              </Section>
            </div>
            <Section
              title="Loss rate side by side"
              action={
                <ToggleGroup type="single" variant="outline" value={dim} onValueChange={(x) => x && setDim(x)} aria-label="Compare by">
                  {DIMS.map((d) => (
                    <ToggleGroupItem key={d.value} value={d.value}>
                      {d.label}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              }
            >
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{DIMS.find((d) => d.value === dim)?.label}</TableHead>
                    <TableHead className="text-right">Leads</TableHead>
                    <TableHead className="text-right">Lost</TableHead>
                    <TableHead className="text-right">Loss rate</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {v.table.map((r) => (
                    <TableRow key={r.key}>
                      <TableCell className="font-medium">{nameOf(dim as LossDimension, r.key)}</TableCell>
                      <TableCell className="text-right tabular-nums">{num(r.enquiries)}</TableCell>
                      <TableCell className="text-right tabular-nums">{num(r.lost)}</TableCell>
                      <TableCell className="text-right tabular-nums">{pct(ratio(r.lost, r.enquiries))}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Section>
          </>
        ))}

      {tab === 'opportunities' &&
        (v.opportunities.length === 0 ? (
          <EmptyState title="Nobody to call back" description="Leads lost to cost, timing or missed calls show here. Choosing another school or losing interest does not." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="sticky left-0 z-1 bg-background">Lead</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead>Reached</TableHead>
                <TableHead>Lost on</TableHead>
                <TableHead>Telemarketer</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {v.opportunities.map((l) => (
                <TableRow key={l.id}>
                  <TableCell className="sticky left-0 z-1 bg-background">
                    <Link className="font-medium underline-offset-4 hover:underline" href={`/sales/leads/${l.id}`}>
                      {l.name}
                    </Link>
                    <span className="block text-sm text-muted-foreground tabular-nums">{l.phone}</span>
                  </TableCell>
                  <TableCell>{l.loss && LABELS.loss[l.loss.reason]}</TableCell>
                  <TableCell>{l.loss && LABELS.stage[l.loss.stage]}</TableCell>
                  <TableCell className="tabular-nums">{l.loss && day(l.loss.at)}</TableCell>
                  <TableCell>{names.staff(l.assignedTo)}</TableCell>
                  <TableCell className="text-right">
                    <Button type="button" size="sm" variant="outline" onClick={() => report(run((d, ctx) => recoverLead(d, ctx, l.id)), `${l.name} reactivated`)}>
                      Reactivate
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ))}

      {tab === 'recovered' &&
        (v.recovered.length === 0 ? (
          <EmptyState title="Nobody won back yet" description="Reactivated leads show here with the reason they first left and what they paid since." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="sticky left-0 z-1 bg-background">Lead</TableHead>
                <TableHead>First left because</TableHead>
                <TableHead>Lost on</TableHead>
                <TableHead>Won back on</TableHead>
                <TableHead className="text-right">Paid since</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {v.recovered.map((r) => (
                <TableRow key={r.lead.id}>
                  <TableCell className="sticky left-0 z-1 bg-background">
                    <Link className="font-medium underline-offset-4 hover:underline" href={`/sales/leads/${r.lead.id}`}>
                      {r.lead.name}
                    </Link>
                  </TableCell>
                  <TableCell>{LABELS.loss[r.original.reason]}</TableCell>
                  <TableCell className="tabular-nums">{day(r.original.at)}</TableCell>
                  <TableCell className="tabular-nums">{day(r.original.recoveredAt)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(r.paidSince)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ))}
    </AppShell>
  )
}

export default signedIn(Loss)
