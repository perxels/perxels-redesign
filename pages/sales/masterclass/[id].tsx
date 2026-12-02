import { ArrowLeftIcon } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useState, type FormEvent } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { ListTable } from '@/features/sales/ListTable'
import { AppShell, signedIn } from '@/features/sales/Shell'
import { day, money, num } from '@/features/sales/format'
import { EmptyState, FigureRow, JourneyRail } from '@/features/sales/parts'
import { can } from '@/lib/sales/access'
import { ERROR_TEXT, registerForEvent, setRegistration } from '@/lib/sales/actions'
import { eventStats } from '@/lib/sales/selectors'
import { useSales, useViewer } from '@/lib/sales/store'

function EventPage() {
  const router = useRouter()
  const { ix, data, run } = useSales()
  const viewer = useViewer()
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const id = typeof router.query.id === 'string' ? router.query.id : ''
  const event = data.events.find((e) => e.id === id)

  if (!event) {
    return (
      <AppShell section="events" title="Event not found">
        <EmptyState title="This event does not exist" description="It may have been created in another browser." action={<Button asChild variant="outline"><Link href="/sales/masterclass">All events</Link></Button>} />
      </AppShell>
    )
  }

  const s = eventStats(ix, event)
  const regs = data.registrations.filter((r) => r.eventId === event.id)
  const leadByPhone = new Map(data.leads.map((l) => [l.phone, l]))

  const register = (e: FormEvent) => {
    e.preventDefault()
    const r = run((d, ctx) => registerForEvent(d, ctx, event.id, { name, phone, email: null }))
    setMessage(r.ok ? { ok: true, text: `${r.value.name} is registered.` } : { ok: false, text: ERROR_TEXT[r.code] })
    if (r.ok) {
      setName('')
      setPhone('')
    }
  }

  return (
    <AppShell
      section="events"
      title={event.title}
      description={`${event.kind === 'webinar' ? 'Webinar' : 'Masterclass'} on ${day(event.date)}, ${event.mode === 'online' ? 'online' : 'in person'}.`}
      actions={
        can(viewer.role, 'import_leads') && (
          <Button asChild variant="outline">
            <Link href={`/sales/leads/import?event=${event.id}`}>Import the sign-up sheet</Link>
          </Button>
        )
      }
      toolbar={
        <Link href="/sales/masterclass" className="order-first -my-1 inline-flex w-fit items-center gap-1.5 py-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeftIcon className="size-4" aria-hidden="true" />
          All events
        </Link>
      }
    >
      <FigureRow
        figures={[
          { label: 'Registered', value: num(s.registered) },
          { label: 'Called', value: num(s.called) },
          { label: 'Attended', value: num(s.attended) },
          { label: 'Also leads', value: num(s.alsoLeads), note: 'Same phone as a lead' },
          { label: 'Paid a slot fee after', value: num(s.slotAfter), note: `Attendees who are also leads; ${num(s.schoolAfter)} paid school fees` },
          { label: 'Revenue after', value: money(s.revenueAfter) },
        ]}
      />
      <form onSubmit={register} className="flex max-w-2xl flex-col gap-2">
        <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end">
          <Field>
            <FieldLabel htmlFor="reg-name">Name</FieldLabel>
            <Input id="reg-name" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor="reg-phone">Phone</FieldLabel>
            <Input id="reg-phone" type="tel" inputMode="tel" placeholder="0803 123 4567" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </Field>
          <Button type="submit" variant="outline">
            Register
          </Button>
        </div>
        <FieldDescription>
          For one or two people. For the full list, import the registration sheet and pick this event. Attendees stay out of Leads and the overview.
        </FieldDescription>
        {message && (
          <Alert variant={message.ok ? 'default' : 'destructive'} role="status">
            <AlertDescription>{message.text}</AlertDescription>
          </Alert>
        )}
      </form>
      {regs.length === 0 ? (
        <EmptyState title="Nobody is registered yet" description="Import the registration sheet, or register people one at a time above." />
      ) : (
        <ListTable
          label="Registered"
          rows={regs.map((r) => ({ r, lead: leadByPhone.get(r.phone) ?? null }))}
          rowKey={({ r }) => r.id}
          columns={[
            {
              header: 'Attendee',
              card: 'title',
              className: 'sticky left-0 z-1 bg-background',
              cell: ({ r }) => (
                <>
                  <span className="inline-block py-0.5 font-medium">{r.name}</span>
                  <a href={`tel:${r.phone}`} className="block w-fit py-0.5 text-sm text-muted-foreground tabular-nums hover:text-foreground">
                    {r.phone}
                  </a>
                </>
              ),
            },
            {
              header: 'Also a lead',
              cell: ({ lead }) =>
                lead ? (
                  <span className="flex flex-col gap-1">
                    <Link className="w-fit underline-offset-4 hover:underline" href={`/sales/leads/${lead.id}`}>
                      Open their lead profile
                    </Link>
                    <JourneyRail stage={ix.stageOf(lead)} lost={!!lead.loss} />
                  </span>
                ) : (
                  <span className="text-muted-foreground">No</span>
                ),
            },
            {
              header: 'Called',
              // The label widens the 16px box into a thumb-sized target without changing how it looks.
              cell: ({ r }) => (
                <label className="-m-2 inline-flex p-2.5">
                  <Checkbox checked={r.called} aria-label={`Called ${r.name}`} onCheckedChange={(v) => run((d, ctx) => setRegistration(d, ctx, r.id, { called: v === true }))} />
                </label>
              ),
            },
            {
              header: 'Attended',
              cell: ({ r }) => (
                <label className="-m-2 inline-flex p-2.5">
                  <Checkbox checked={r.attended} aria-label={`${r.name} attended`} onCheckedChange={(v) => run((d, ctx) => setRegistration(d, ctx, r.id, { attended: v === true }))} />
                </label>
              ),
            },
            {
              header: 'Other events',
              className: 'tabular-nums',
              cell: ({ r }) => {
                const others = data.registrations.filter((x) => x.phone === r.phone && x.eventId !== event.id).length
                return others > 0 ? num(others) : <span className="text-muted-foreground">First event</span>
              },
            },
          ]}
        />
      )}
    </AppShell>
  )
}

export default signedIn(EventPage)
