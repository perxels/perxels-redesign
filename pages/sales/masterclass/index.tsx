import Link from 'next/link'
import { useMemo, useState, type FormEvent } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ListTable } from '@/features/sales/ListTable'
import { AppShell, signedIn } from '@/features/sales/Shell'
import { day, money, num, pct } from '@/features/sales/format'
import { EmptyState, FigureRow } from '@/features/sales/parts'
import { can } from '@/lib/sales/access'
import { ERROR_TEXT, addEvent, type Result } from '@/lib/sales/actions'
import { eventStats, ratio, sum } from '@/lib/sales/selectors'
import { useSales, useViewer } from '@/lib/sales/store'
import type { CrmEvent } from '@/lib/sales/types'

function EventDialog({ onClose }: { onClose: () => void }) {
  const { data, run } = useSales()
  const [title, setTitle] = useState('')
  const [date, setDate] = useState('')
  const [kind, setKind] = useState<CrmEvent['kind']>('masterclass')
  const [mode, setMode] = useState<CrmEvent['mode']>('online')
  const [courseId, setCourseId] = useState('none')
  const [result, setResult] = useState<Result<unknown> | null>(null)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const r = run((d, ctx) => addEvent(d, ctx, { title, date, kind, mode, branchId: null, courseId: courseId === 'none' ? null : courseId }))
    setResult(r)
    if (r.ok) onClose()
  }
  const select = (id: string, label: string, value: string, set: (v: string) => void, options: [string, string][]) => (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select value={value} onValueChange={set}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {options.map(([v, l]) => (
              <SelectItem key={v} value={v}>
                {l}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  )
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent>
        <form onSubmit={submit} noValidate className="flex flex-col gap-6">
          <DialogHeader>
            <DialogTitle>Create an event</DialogTitle>
            <DialogDescription>Attendees are free sign-ups, kept apart from leads. Repeat attendance is matched by phone.</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="ev-title">Title</FieldLabel>
              <Input id="ev-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="UI/UX career masterclass" />
            </Field>
            <div className="grid gap-4 md:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="ev-date">Date</FieldLabel>
                <Input id="ev-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </Field>
              {select('ev-kind', 'Kind', kind, (v) => setKind(v as CrmEvent['kind']), [['masterclass', 'Masterclass'], ['webinar', 'Webinar']])}
              {select('ev-mode', 'Where', mode, (v) => setMode(v as CrmEvent['mode']), [['online', 'Online'], ['physical', 'In person']])}
              {select('ev-course', 'Course', courseId, setCourseId, [['none', 'All courses'], ...data.courses.map((c): [string, string] => [c.id, c.name])])}
            </div>
            {result && !result.ok && (
              <Alert variant="destructive" role="alert">
                <AlertDescription>{ERROR_TEXT[result.code]}</AlertDescription>
              </Alert>
            )}
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Create the event</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Events() {
  const { ix, data } = useSales()
  const viewer = useViewer()
  const [creating, setCreating] = useState(false)
  const stats = useMemo(() => [...data.events].sort((a, b) => b.date.localeCompare(a.date)).map((e) => eventStats(ix, e)), [ix, data.events])
  const t = {
    registered: sum(stats.map((s) => s.registered)),
    attended: sum(stats.map((s) => s.attended)),
    paid: sum(stats.map((s) => s.schoolAfter)),
    revenue: sum(stats.map((s) => s.revenueAfter)),
  }

  return (
    <AppShell
      section="events"
      title="Masterclasses and webinars"
      description="Registrations, calls and attendance, and who paid after the event."
      actions={
        can(viewer.role, 'manage_events') && (
          <Button type="button" onClick={() => setCreating(true)}>
            Create an event
          </Button>
        )
      }
    >
      {stats.length === 0 ? (
        <EmptyState
          title="No events yet"
          description="Create the masterclass, then import its sign-up sheet. Attendees stay out of Leads and the overview."
          action={can(viewer.role, 'manage_events') ? <Button type="button" onClick={() => setCreating(true)}>Create an event</Button> : undefined}
        />
      ) : (
        <>
          <FigureRow
            figures={[
              { label: 'Registered', value: num(t.registered) },
              { label: 'Attended', value: num(t.attended), note: `${pct(ratio(t.attended, t.registered), 0)} of registrations` },
              { label: 'Paid school fees after', value: num(t.paid) },
              { label: 'Verified revenue after', value: money(t.revenue) },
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
                    <span className="block text-sm text-muted-foreground">{`${s.event.kind === 'webinar' ? 'Webinar' : 'Masterclass'}, ${s.event.mode === 'online' ? 'online' : 'in person'}`}</span>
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
      {creating && <EventDialog onClose={() => setCreating(false)} />}
    </AppShell>
  )
}

export default signedIn(Events)
