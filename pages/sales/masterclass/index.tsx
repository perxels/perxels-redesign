import Link from 'next/link'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ListTable } from '@/features/sales/ListTable'
import { AppShell, signedIn } from '@/features/sales/Shell'
import { EventDialog, eventLine } from '@/features/sales/events'
import { day, money, num, pct } from '@/features/sales/format'
import { EmptyState, FigureRow } from '@/features/sales/parts'
import { can } from '@/lib/sales/access'
import { eventResults, ratio, sum } from '@/lib/sales/selectors'
import { useSales, useViewer } from '@/lib/sales/store'

function Events() {
  const { ix } = useSales()
  const viewer = useViewer()
  const [creating, setCreating] = useState(false)
  const stats = useMemo(() => Array.from(eventResults(ix).values()).sort((a, b) => b.event.date.localeCompare(a.event.date)), [ix])
  // Each payment is credited to one event only, so these totals do not double count.
  const t = {
    registered: sum(stats.map((s) => s.registered)),
    attended: sum(stats.map((s) => s.attended)),
    paid: sum(stats.map((s) => s.schoolAfter)),
    revenue: sum(stats.map((s) => s.revenueAfter)),
    newRevenue: sum(stats.map((s) => s.newRevenue)),
  }
  const create = can(viewer.role, 'manage_events') && (
    <Button type="button" onClick={() => setCreating(true)}>
      Create an event
    </Button>
  )

  return (
    <AppShell
      section="events"
      title="Masterclasses and webinars"
      description="Registrations, calls and attendance, and who paid after attending."
      actions={
        <>
          {can(viewer.role, 'send_event_emails') && (
            <Button asChild variant="outline">
              <Link href="/sales/masterclass/templates">Email templates</Link>
            </Button>
          )}
          {create}
        </>
      }
    >
      {stats.length === 0 ? (
        <EmptyState
          title="No events yet"
          description="Create the masterclass, then import its sign-up sheet. Attendees stay out of Leads and the overview."
          action={create || undefined}
        />
      ) : (
        <>
          <FigureRow
            figures={[
              { label: 'Registered', value: num(t.registered) },
              { label: 'Attended', value: num(t.attended), note: `${pct(ratio(t.attended, t.registered), 0)} of registrations` },
              { label: 'Paid school fees after', value: num(t.paid) },
              { label: 'Revenue after', value: money(t.revenue), note: `${money(t.newRevenue)} from leads the events brought in` },
            ]}
          />
          <ListTable
            label="Events"
            rows={stats}
            rowKey={(s) => s.event.id}
            columns={[
              {
                header: 'Event',
                card: 'title',
                className: 'sticky left-0 z-1 bg-background',
                cell: (s) => (
                  <>
                    <Link className="font-medium underline-offset-4 hover:underline" href={`/sales/masterclass/${s.event.id}`}>
                      {s.event.title}
                    </Link>
                    <span className="block text-sm text-muted-foreground">{eventLine(s.event)}</span>
                  </>
                ),
              },
              { header: 'Date', className: 'tabular-nums', cell: (s) => day(s.event.date) },
              { header: 'Registered', className: 'text-right tabular-nums', cell: (s) => num(s.registered) },
              { header: 'Called', className: 'text-right tabular-nums', cell: (s) => num(s.called) },
              { header: 'Attended', className: 'text-right tabular-nums', cell: (s) => num(s.attended) },
              { header: 'Slot fee after', className: 'text-right tabular-nums', cell: (s) => num(s.slotAfter) },
              { header: 'School fee after', className: 'text-right tabular-nums', cell: (s) => num(s.schoolAfter) },
              { header: 'Revenue after', className: 'text-right tabular-nums', cell: (s) => money(s.revenueAfter) },
            ]}
          />
        </>
      )}
      {creating && <EventDialog open onOpenChange={setCreating} />}
    </AppShell>
  )
}

export default signedIn(Events)
