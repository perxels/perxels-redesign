import { EllipsisIcon } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ContactLink } from '@/features/sales/ContactLink'
import { ListTable } from '@/features/sales/ListTable'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { cn } from '@/lib/utils'
import { AppShell, signedIn } from '@/features/sales/Shell'
import { FollowUpDialog, LeadDialog, LogCallDialog, LostDialog, PaymentDialog } from '@/features/sales/dialogs'
import { dayShort, dueLabel, num, outcomeText, todayOn } from '@/features/sales/format'
import { ClearFilters, EmptyState, FilterSelect, FirstCallBadge, Initials, JourneyRail, TemperatureBadge, useNames } from '@/features/sales/parts'
import { PeriodFilter, usePeriod } from '@/features/sales/period'
import { useNow } from '@/features/sales/use-now'
import { WorkQueue } from '@/features/sales/WorkQueue'
import { useQueryState } from '@/features/sales/use-query-state'
import { can } from '@/lib/sales/access'
import { recoverLead } from '@/lib/sales/actions'
import { report } from '@/features/sales/feedback'
import { canSeeLead, inRange, isUntouched, lastCall, localDay, nextFollowUp } from '@/lib/sales/selectors'
import { useSales, useViewer } from '@/lib/sales/store'
import { LABELS, SOURCES, STAGES, type Lead } from '@/lib/sales/types'

const PAGE = 25
/** Brand purple while a page is there to go to; disabled buttons fall back to the grey outline. */
const pagerClass = 'border-brand-tint text-brand hover:border-brand hover:bg-brand-soft hover:text-brand disabled:border-border disabled:text-muted-foreground'

type Open = { kind: 'call' | 'follow' | 'pay' | 'lost'; lead: Lead } | null

function LeadsPage() {
  const router = useRouter()
  const { ix, data, run } = useSales()
  const viewer = useViewer()
  const names = useNames()
  // Typed into the shared search in the top bar.
  const [q] = useQueryState('q', '')
  const [stage] = useQueryState('stage', 'all')
  const [temp] = useQueryState('temp', 'all')
  const [owner] = useQueryState('owner', 'all')
  const [source] = useQueryState('source', 'all')
  const [branch] = useQueryState('branch', 'all')
  const [course] = useQueryState('course', 'all')
  const [campaign] = useQueryState('campaign', 'all')
  const added = usePeriod('added')
  // Strings, so the list below recomputes only when the dates change, not on every render.
  const addedFrom = added.range?.from ?? null
  const addedTo = added.range?.to ?? null
  const [status, setStatus] = useQueryState('status', 'all')
  const [pageParam, setPage] = useQueryState('page', '1')
  const [adding, setAdding] = useState(false)
  const [open, setOpen] = useState<Open>(null)
  const today = todayOn()
  const nowMs = useNow()

  const visible = useMemo(() => data.leads.filter((l) => canSeeLead(viewer, l)), [data.leads, viewer])
  const uncalled = useMemo(() => visible.filter((l) => isUntouched(ix, l)).length, [visible, ix])
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const digits = needle.replace(/\D/g, '')
    const out = visible
      .filter((l) => {
        if (status === 'active' && l.loss) return false
        if (status === 'lost' && !l.loss) return false
        if (status === 'new' && !isUntouched(ix, l)) return false
        if (addedFrom && addedTo && !inRange(localDay(l.createdAt), { from: addedFrom, to: addedTo })) return false
        if (stage !== 'all' && ix.stageOf(l) !== stage) return false
        if (temp !== 'all' && l.temperature !== temp) return false
        if (owner === 'none' && l.assignedTo) return false
        if (owner !== 'all' && owner !== 'none' && l.assignedTo !== owner) return false
        if (source !== 'all' && l.source !== source) return false
        if (branch !== 'all' && l.branchId !== branch) return false
        if (course !== 'all' && l.courseId !== course) return false
        if (campaign === 'none' && l.campaignId) return false
        if (campaign !== 'all' && campaign !== 'none' && l.campaignId !== campaign) return false
        if (!needle) return true
        return (
          l.name.toLowerCase().includes(needle) ||
          (l.email ?? '').includes(needle) ||
          (digits.length >= 3 && l.phone.replace(/\D/g, '').includes(digits))
        )
      })
    // Waiting for a first call: longest wait on top, since that is the order to call them in.
    if (status === 'new') return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    if (addedFrom) return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    return out.sort((a, b) => b.enquiredAt.localeCompare(a.enquiredAt))
  }, [visible, q, status, stage, temp, owner, source, branch, course, campaign, addedFrom, addedTo, ix])

  const pages = Math.max(1, Math.ceil(rows.length / PAGE))
  const page = Math.min(Math.max(1, Number(pageParam) || 1), pages)
  const shown = rows.slice((page - 1) * PAGE, page * PAGE)
  const filtered = q || [stage, temp, owner, source, branch, course, campaign, added.key].some((v) => v !== 'all') || status !== 'all'
  const sellers = data.staff.filter((s) => s.role === 'sales')

  const clearFilters = () => {
    void router.replace({ pathname: router.pathname }, undefined, { shallow: true })
  }

  return (
    <AppShell
      section="leads"
      title="Leads"
      description="Everyone from marketing who has enquired. One profile per person: a phone number or email already on file opens that profile."
      actions={
        <>
          {can(viewer.role, 'import_leads') && (
            <Button asChild variant="outline">
              <Link href="/sales/leads/import">Import a spreadsheet</Link>
            </Button>
          )}
          <Button type="button" onClick={() => setAdding(true)}>
            Add a lead
          </Button>
        </>
      }
    >
      {visible.length > 0 && <WorkQueue />}
      <div className="flex flex-col gap-4">
        {visible.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <ToggleGroup type="single" variant="outline" value={status} onValueChange={(v) => v && setStatus(v)} aria-label="Status">
              <ToggleGroupItem value="all">All</ToggleGroupItem>
              <ToggleGroupItem value="new" className={cn('tabular-nums', uncalled > 0 && status !== 'new' && 'text-warning')}>
                {`Not called yet ${uncalled}`}
              </ToggleGroupItem>
              <ToggleGroupItem value="active">Active</ToggleGroupItem>
              <ToggleGroupItem value="lost">Lost</ToggleGroupItem>
            </ToggleGroup>
            <PeriodFilter param="added" label="Added" allLabel="Added any time" />
            {viewer.role !== 'sales' && (
              <FilterSelect label="Telemarketer" param="owner" allLabel="Anyone" options={[{ value: 'none', label: 'Unassigned' }, ...sellers.map((s) => ({ value: s.id, label: s.name }))]} />
            )}
            <FilterSelect label="Stage" param="stage" allLabel="Any stage" options={STAGES.map((s) => ({ value: s, label: LABELS.stage[s] }))} />
            <FilterSelect label="Temperature" param="temp" allLabel="Any temperature" options={(['hot', 'warm', 'cold'] as const).map((t) => ({ value: t, label: LABELS.temperature[t] }))} />
            <FilterSelect label="Course" param="course" allLabel="All courses" options={data.courses.map((c) => ({ value: c.id, label: c.name }))} />
            {viewer.role !== 'branch_manager' && (
              <FilterSelect label="Branch" param="branch" allLabel="All branches" options={data.branches.map((b) => ({ value: b.id, label: b.name }))} />
            )}
            <FilterSelect label="Source" param="source" allLabel="Any source" options={SOURCES.map((s) => ({ value: s, label: LABELS.source[s] }))} />
            {data.campaigns.length > 0 && (
              <FilterSelect label="Campaign" param="campaign" allLabel="Any campaign" options={[{ value: 'none', label: 'No campaign' }, ...data.campaigns.map((c) => ({ value: c.id, label: c.name }))]} />
            )}
            {filtered && <ClearFilters onClick={clearFilters} />}
          </div>
        )}
        {visible.length === 0 ? (
          <EmptyState
            title={viewer.role === 'sales' ? 'No leads are assigned to you yet' : 'No leads yet'}
            description={viewer.role === 'sales' ? 'An admin shares leads out after each import. Leads you add yourself are yours.' : 'Import the leads sheet, or add someone who called in.'}
            action={
              can(viewer.role, 'import_leads') ? (
                <Button asChild>
                  <Link href="/sales/leads/import">Import a spreadsheet</Link>
                </Button>
              ) : undefined
            }
          />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No leads match these filters"
            description="Loosen a filter, or search by another part of the name or number."
            action={<ClearFilters onClick={clearFilters} />}
          />
        ) : (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-muted-foreground" role="status">
              {num(rows.length)} {rows.length === 1 ? 'lead' : 'leads'}
              {status === 'new' && '. Nobody has called these yet; the longest waiting are at the top. Log a call to clear one.'}
            </p>
            <ListTable
              label="Leads"
              rows={shown}
              rowKey={(l) => l.id}
              columns={[
                {
                  header: 'Name',
                  card: 'title',
                  className: 'sticky left-0 z-1 bg-background',
                  cell: (l) => (
                    <span className="flex items-center gap-3">
                      <Initials name={l.name} className="hidden md:grid" />
                      <span className="min-w-0">
                        <Link href={`/sales/leads/${l.id}`} className="inline-block py-0.5 font-medium underline-offset-4 hover:text-brand hover:underline">
                          {l.name}
                        </Link>
                        <ContactLink channel="call" phone={l.phone} contact={{ leadId: l.id }} className="block w-fit py-0.5 text-sm text-muted-foreground tabular-nums hover:text-foreground">
                          {l.phone}
                        </ContactLink>
                      </span>
                    </span>
                  ),
                },
                { header: 'Course', cell: (l) => names.course(l.courseId) },
                { header: 'Branch', cell: (l) => names.branch(l.branchId) },
                { header: 'Journey', cell: (l) => <JourneyRail stage={ix.stageOf(l)} lost={!!l.loss} /> },
                { header: 'Temperature', cell: (l) => <TemperatureBadge t={l.temperature} /> },
                ...(viewer.role !== 'sales'
                  ? [{ header: 'Telemarketer', cell: (l: Lead) => (l.assignedTo ? names.staff(l.assignedTo) : <span className="text-muted-foreground">{names.staff(null)}</span>) }]
                  : []),
                {
                  header: 'Next follow-up',
                  cell: (l) => {
                    const next = nextFollowUp(ix, l.id)
                    if (!next) return <span className="text-muted-foreground">None</span>
                    return <span className={next.dueOn < today ? 'text-destructive' : undefined}>{dueLabel(next.dueOn, today)}</span>
                  },
                },
                {
                  header: 'Last call',
                  cell: (l) => {
                    const call = lastCall(ix, l.id)
                    if (call) return <span className="text-muted-foreground">{`${dayShort(call.at)}, ${outcomeText(call).toLowerCase()}`}</span>
                    return isUntouched(ix, l) ? <FirstCallBadge createdAt={l.createdAt} nowMs={nowMs} /> : <span className="text-muted-foreground">Not called</span>
                  },
                },
                {
                  header: 'Actions',
                  hideHeader: true,
                  card: 'corner',
                  className: 'text-right',
                  cell: (l) => (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button type="button" variant="ghost" size="icon" aria-label={`Actions for ${l.name}`}>
                          <EllipsisIcon />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-56">
                        <DropdownMenuGroup>
                          {!l.loss && <DropdownMenuItem onSelect={() => setOpen({ kind: 'call', lead: l })}>Log a call</DropdownMenuItem>}
                          {!l.loss && <DropdownMenuItem onSelect={() => setOpen({ kind: 'follow', lead: l })}>Schedule a follow-up</DropdownMenuItem>}
                          {can(viewer.role, 'record_payment') && <DropdownMenuItem onSelect={() => setOpen({ kind: 'pay', lead: l })}>Record a payment</DropdownMenuItem>}
                          <DropdownMenuItem asChild>
                            <Link href={`/sales/leads/${l.id}`}>Open the profile</Link>
                          </DropdownMenuItem>
                        </DropdownMenuGroup>
                        <DropdownMenuSeparator />
                        <DropdownMenuGroup>
                          {l.loss ? (
                            <DropdownMenuItem onSelect={() => report(run((d, ctx) => recoverLead(d, ctx, l.id)), `${l.name} reactivated`)}>Reactivate</DropdownMenuItem>
                          ) : (
                            <DropdownMenuItem variant="destructive" onSelect={() => setOpen({ kind: 'lost', lead: l })}>
                              Mark as lost
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuGroup>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ),
                },
              ]}
            />
            {pages > 1 && (
              <nav aria-label="Pages" className="flex items-center justify-between gap-4">
                <p className="text-sm text-muted-foreground tabular-nums">
                  {num((page - 1) * PAGE + 1)} to {num(Math.min(page * PAGE, rows.length))} of {num(rows.length)}
                </p>
                <div className="flex gap-2">
                  <Button type="button" variant="outline" className={pagerClass} disabled={page <= 1} onClick={() => setPage(String(page - 1))}>
                    Previous
                  </Button>
                  <Button type="button" variant="outline" className={pagerClass} disabled={page >= pages} onClick={() => setPage(String(page + 1))}>
                    Next
                  </Button>
                </div>
              </nav>
            )}
          </div>
        )}
      </div>
      {adding && <LeadDialog open onOpenChange={setAdding} onCreated={(l) => void router.push(`/sales/leads/${l.id}`)} />}
      {open?.kind === 'call' && <LogCallDialog key={open.lead.id} lead={open.lead} open onOpenChange={() => setOpen(null)} />}
      {open?.kind === 'follow' && <FollowUpDialog key={open.lead.id} lead={open.lead} open onOpenChange={() => setOpen(null)} />}
      {open?.kind === 'pay' && <PaymentDialog key={open.lead.id} lead={open.lead} open onOpenChange={() => setOpen(null)} />}
      {open?.kind === 'lost' && <LostDialog key={open.lead.id} lead={open.lead} open onOpenChange={() => setOpen(null)} />}
    </AppShell>
  )
}

export default signedIn(LeadsPage)
