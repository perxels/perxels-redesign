import Link from 'next/link'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ListTable } from '@/features/sales/ListTable'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { AppShell, signedIn } from '@/features/sales/Shell'
import { ContactLink } from '@/features/sales/ContactLink'
import { LogCallDialog } from '@/features/sales/dialogs'
import { day, dueText, num, todayOn } from '@/features/sales/format'
import { EmptyState, FilterSelect, TemperatureBadge, useNames } from '@/features/sales/parts'
import { ReminderSwitch } from '@/features/sales/reminders'
import { useQueryState } from '@/features/sales/use-query-state'
import { byDue } from '@/lib/sales/reminders'
import { followUpOwners, followUpView, visibleFollowUps, type FollowUpView } from '@/lib/sales/selectors'
import { useSales, useViewer } from '@/lib/sales/store'
import type { FollowUp } from '@/lib/sales/types'

const VIEWS: { value: FollowUpView; label: string; empty: string }[] = [
  { value: 'today', label: 'Due today', empty: 'Nothing is due today. Upcoming follow-ups move here on their day.' },
  { value: 'overdue', label: 'Overdue', empty: 'Nothing is overdue. Every follow-up so far was done on time or later.' },
  { value: 'upcoming', label: 'Upcoming', empty: 'Nothing is scheduled. Choose "Follow up on a date" when you log a call.' },
  { value: 'completed', label: 'Completed', empty: 'Nothing is completed yet. Logging a call on a follow-up completes it.' },
]

function FollowUps() {
  const { ix } = useSales()
  const viewer = useViewer()
  const names = useNames()
  const [view, setView] = useQueryState('view', 'today')
  const [owner] = useQueryState('owner', 'all')
  const [calling, setCalling] = useState<FollowUp | null>(null)
  const today = todayOn()

  const all = useMemo(
    () => visibleFollowUps(ix, viewer).filter((f) => owner === 'all' || f.assignedTo === owner),
    [ix, viewer, owner],
  )
  const counts = useMemo(() => {
    const c: Record<FollowUpView, number> = { today: 0, overdue: 0, upcoming: 0, completed: 0 }
    all.forEach((f) => c[followUpView(f, today)]++)
    return c
  }, [all, today])
  const rows = all
    .filter((f) => followUpView(f, today) === view)
    .sort((a, b) => (view === 'completed' ? (b.doneAt ?? '').localeCompare(a.doneAt ?? '') : byDue(a, b)))
  const owners = useMemo(() => followUpOwners(ix, viewer), [ix, viewer])
  const current = VIEWS.find((v) => v.value === view) ?? VIEWS[0]
  const callingLead = calling ? ix.leadById.get(calling.leadId) : undefined

  return (
    <AppShell
      section="follow-ups"
      title="Follow-ups"
      description={viewer.role === 'sales' ? 'Who to call back, and when.' : 'Who the team should call back, and when.'}
      toolbar={
        <div className="flex flex-wrap items-center gap-3">
          <ToggleGroup type="single" variant="outline" value={view} onValueChange={(v) => v && setView(v)} aria-label="Which follow-ups">
            {VIEWS.map((v) => (
              <ToggleGroupItem key={v.value} value={v.value} className="tabular-nums">
                {`${v.label} ${counts[v.value]}`}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {viewer.role !== 'sales' && (
            <FilterSelect
              label="Telemarketer"
              param="owner"
              allLabel="Everyone"
              options={owners.map((s) => ({ value: s.id, label: s.name }))}
            />
          )}
          <ReminderSwitch />
        </div>
      }
    >
      {rows.length === 0 ? (
        <EmptyState title={`${current.label}: none`} description={current.empty} />
      ) : (
        <ListTable
          label={current.label}
          rows={rows.flatMap((f) => {
            const lead = ix.leadById.get(f.leadId)
            return lead ? [{ f, lead }] : []
          })}
          rowKey={({ f }) => f.id}
          columns={[
            {
              header: 'Lead',
              card: 'title',
              className: 'sticky left-0 z-1 bg-background',
              cell: ({ lead }) => (
                <>
                  <Link href={`/sales/leads/${lead.id}`} className="inline-block py-0.5 font-medium underline-offset-4 hover:underline">
                    {lead.name}
                  </Link>
                  <ContactLink channel="call" phone={lead.phone} contact={{ leadId: lead.id }} className="block w-fit py-0.5 text-sm text-muted-foreground tabular-nums hover:text-foreground">
                    {lead.phone}
                  </ContactLink>
                </>
              ),
            },
            {
              header: view === 'completed' ? 'Done' : 'Due',
              cell: ({ f }) => <span className={view === 'overdue' ? 'text-destructive' : undefined}>{f.doneAt ? day(f.doneAt) : dueText(f, today)}</span>,
            },
            {
              header: 'What to do',
              card: 'wide',
              className: 'max-w-80 whitespace-normal',
              cell: ({ f }) => f.note || <span className="text-muted-foreground">No note</span>,
            },
            { header: 'Temperature', cell: ({ lead }) => <TemperatureBadge t={lead.temperature} /> },
            ...(viewer.role !== 'sales' ? [{ header: 'Telemarketer', cell: ({ f }: { f: FollowUp }) => names.staff(f.assignedTo) }] : []),
            // Only a logged call completes a follow-up, so what happened is always on the lead's history.
            ...(view !== 'completed'
              ? [
                  {
                    header: 'Actions',
                    hideHeader: true,
                    card: 'footer' as const,
                    cell: ({ f }: { f: FollowUp }) => (
                      <Button type="button" size="sm" variant="outline" onClick={() => setCalling(f)}>
                        Log a call
                      </Button>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}
      {rows.length > 0 && <p className="text-sm text-muted-foreground tabular-nums">{`${num(rows.length)} shown`}</p>}
      {calling && callingLead && (
        <LogCallDialog key={calling.id} lead={callingLead} followUpId={calling.id} open onOpenChange={() => setCalling(null)} />
      )}
    </AppShell>
  )
}

export default signedIn(FollowUps)
