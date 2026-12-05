import { MailIcon, TriangleAlertIcon } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useMemo, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { ContactLink } from '@/features/sales/ContactLink'
import { ListTable } from '@/features/sales/ListTable'
import { AppShell, signedIn } from '@/features/sales/Shell'
import { EmailDialog, lastEmailLine } from '@/features/sales/emails'
import { AttendeeCallDialog, AttendeeDialog, EventDialog, eventLine } from '@/features/sales/events'
import { day, dayShort, money, num, outcomeText } from '@/features/sales/format'
import { ClearFilters, EmptyState, FigureRow, FilterSelect, JourneyRail, useNames } from '@/features/sales/parts'
import { useQueryState } from '@/features/sales/use-query-state'
import { can } from '@/lib/sales/access'
import { ERROR_TEXT, makeLeadFromAttendee, registerForEvent, setAttended } from '@/lib/sales/actions'
import { report, saved } from '@/features/sales/feedback'
import { attendeeRows, eventResults, type AttendeeLink, type AttendeeRow } from '@/lib/sales/selectors'
import { useSales, useViewer } from '@/lib/sales/store'
import { LABELS, type Registration } from '@/lib/sales/types'

type Filter = {
  param: string
  /** Read by screen readers; the closed select shows the chosen option instead. */
  label: string
  allLabel: string
  options: { value: string; label: string; test: (row: AttendeeRow) => boolean }[]
}

const ATTENDANCE: Filter = {
  param: 'attended',
  label: 'Attendance',
  allLabel: 'Any attendance',
  options: [
    { value: 'yes', label: 'Attended', test: ({ r }) => r.attended },
    { value: 'no', label: 'Did not attend', test: ({ r }) => !r.attended },
  ],
}

const CALLS: Filter = {
  param: 'called',
  label: 'Calls',
  allLabel: 'Called or not',
  options: [
    { value: 'no', label: 'Not called yet', test: ({ r, call }) => !call && !r.called },
    { value: 'yes', label: 'Called', test: ({ r, call }) => !!call || r.called },
  ],
}

const LEADS: Filter = {
  param: 'lead',
  label: 'Lead match',
  allLabel: 'Leads and non-leads',
  options: [
    { value: 'yes', label: 'Already a lead', test: ({ link }) => !!link },
    { value: 'no', label: 'Not a lead yet', test: ({ link }) => !link },
  ],
}

const EMAILS: Filter = {
  param: 'emailed',
  label: 'Emails',
  allLabel: 'Emailed or not',
  options: [
    { value: 'no', label: 'Not emailed yet', test: ({ r, emails }) => !!r.email && emails.length === 0 },
    { value: 'yes', label: 'Emailed', test: ({ emails }) => emails.length > 0 },
    { value: 'none', label: 'No email address', test: ({ r }) => !r.email },
  ],
}

const isLink = (venue: string) => /^https?:\/\//i.test(venue)

function LeadCell({ link, onMake }: { link: AttendeeLink | null; onMake: (() => void) | null }) {
  const names = useNames()
  if (!link) {
    return (
      <span className="flex flex-col items-start gap-1">
        <span className="text-muted-foreground">Not a lead</span>
        {onMake && (
          <Button type="button" size="sm" variant="outline" onClick={onMake}>
            Make a lead
          </Button>
        )}
      </span>
    )
  }
  const { lead } = link
  return (
    <span className="flex flex-col gap-1">
      {/* Leads the viewer can open are linked from the attendee's name; this says whose the others are. */}
      {!lead.lead && <span>{`Lead of ${lead.assignedTo ? names.staff(lead.assignedTo) : 'nobody yet'}`}</span>}
      <JourneyRail stage={lead.stage} lost={lead.lost} showName={false} />
      <span className="text-xs text-muted-foreground">{`${LABELS.stage[lead.stage]}${lead.lost ? ', lost' : ''} · matched by ${link.by}`}</span>
      {link.conflict && (
        <span className="inline-flex items-center gap-1 text-xs text-warning">
          <TriangleAlertIcon className="size-3.5" aria-hidden="true" />
          Phone and email match different leads
        </span>
      )}
    </span>
  )
}

function EventPage() {
  const router = useRouter()
  const { ix, data, run } = useSales()
  const viewer = useViewer()
  const names = useNames()
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [registerError, setRegisterError] = useState('')
  const [editingEvent, setEditingEvent] = useState(false)
  const [editing, setEditing] = useState<Registration | null>(null)
  const [calling, setCalling] = useState<Registration | null>(null)
  const [emailing, setEmailing] = useState<Registration | 'many' | null>(null)
  // One hook per filter: hooks cannot run in a loop.
  const values: Record<string, string> = {
    [ATTENDANCE.param]: useQueryState(ATTENDANCE.param, 'all')[0],
    [CALLS.param]: useQueryState(CALLS.param, 'all')[0],
    [LEADS.param]: useQueryState(LEADS.param, 'all')[0],
    [EMAILS.param]: useQueryState(EMAILS.param, 'all')[0],
  }
  const id = typeof router.query.id === 'string' ? router.query.id : ''
  const event = data.events.find((e) => e.id === id)
  const s = useMemo(() => eventResults(ix).get(id), [ix, id])
  // Rebuilt only when the data changes, not on every keystroke in the register form.
  const allRows = useMemo(() => attendeeRows(ix, id), [ix, id])

  if (!event || !s) {
    return (
      <AppShell section="events" title="Event not found">
        <EmptyState title="This event does not exist" description="It may have been deleted, or created in another browser." action={<Button asChild variant="outline"><Link href="/sales/masterclass">All events</Link></Button>} />
      </AppShell>
    )
  }

  const works = can(viewer.role, 'manage_attendees')
  const emails = can(viewer.role, 'send_event_emails')
  // The email filter goes with the Emails column: only for those who can send.
  const filters = emails ? [ATTENDANCE, CALLS, LEADS, EMAILS] : [ATTENDANCE, CALLS, LEADS]
  const tests = filters.flatMap((f) => f.options.find((o) => o.value === values[f.param])?.test ?? [])
  const rows = allRows.filter((row) => tests.every((test) => test(row)))
  // Any value but "all" counts, so a mistyped one in the address can still be cleared.
  const filtered = filters.some((f) => values[f.param] !== 'all')
  // Keeps the event id, which lives in the same query as the filters.
  const clearFilters = () => void router.replace({ pathname: router.pathname, query: { id: event.id } }, undefined, { shallow: true, scroll: false })
  const who = (staffId: string) => data.staff.find((x) => x.id === staffId)?.name ?? 'Someone'

  const register = (e: FormEvent) => {
    e.preventDefault()
    const r = run((d, ctx) => registerForEvent(d, ctx, event.id, { name, phone, email: email || null }))
    setRegisterError(r.ok ? '' : ERROR_TEXT[r.code])
    if (r.ok) {
      saved(`${r.value.name} is registered`)
      setName('')
      setPhone('')
      setEmail('')
    }
  }

  const makeLead = (reg: Registration) => {
    const r = run((d, ctx) => makeLeadFromAttendee(d, ctx, reg.id))
    if (!r.ok) {
      report(r)
      return
    }
    const href = `/sales/leads/${r.value.id}`
    saved(`${reg.name} is now a lead${viewer.role === 'sales' ? ' assigned to you' : ', not yet assigned'}`, {
      description: 'Their first call is due within 24 hours.',
      action: { label: 'Open the lead', onClick: () => void router.push(href) },
    })
  }

  const where = [event.mode === 'physical' && event.branchId ? names.branch(event.branchId) : null, event.venue && !isLink(event.venue) ? event.venue : null].filter(Boolean).join(', ')

  return (
    <AppShell
      section="events"
      title={event.title}
      description={`${eventLine(event)}, ${day(event.date)}.${where ? ` ${where}.` : ''}`}
      actions={
        <>
          {can(viewer.role, 'manage_events') && (
            <Button type="button" variant="outline" onClick={() => setEditingEvent(true)}>
              Edit the event
            </Button>
          )}
          {emails && allRows.some(({ r }) => r.email) && (
            <Button type="button" variant="outline" onClick={() => setEmailing('many')}>
              <MailIcon data-icon="inline-start" />
              Email attendees
            </Button>
          )}
          {works && (
            <>
              <Button asChild variant="outline">
                <Link href={`/sales/leads/import?event=${event.id}`}>Import the sign-up sheet</Link>
              </Button>
              <Button asChild>
                <Link href={`/sales/masterclass/${event.id}/attendance`}>Import attendance</Link>
              </Button>
            </>
          )}
        </>
      }
    >
      {event.venue && isLink(event.venue) && (
        <p className="text-sm">
          <a href={event.venue} target="_blank" rel="noreferrer" className="break-all underline underline-offset-4">
            {event.venue}
          </a>
        </p>
      )}
      <FigureRow
        figures={[
          { label: 'Registered', value: num(s.registered) },
          { label: 'Called', value: num(s.called) },
          { label: 'Attended', value: num(s.attended) },
          { label: 'Also leads', value: num(s.alsoLeads), note: 'Same phone or email as a lead' },
          { label: 'Paid a slot fee after', value: num(s.slotAfter), note: `${num(s.schoolAfter)} paid school fees` },
          { label: 'Revenue after', value: money(s.revenueAfter), note: `${money(s.newRevenue)} from ${num(s.newPayers)} new leads` },
          ...(s.noShowPayers > 0 ? [{ label: 'Did not come, then paid', value: num(s.noShowPayers), note: 'Not credited to the event' }] : []),
        ]}
      />
      {works && (
        <form onSubmit={register} className="flex max-w-3xl flex-col gap-2">
          <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end">
            <Field>
              <FieldLabel htmlFor="reg-name">Name</FieldLabel>
              <Input id="reg-name" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="reg-phone">Phone</FieldLabel>
              <Input id="reg-phone" type="tel" inputMode="tel" placeholder="0803 123 4567" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="reg-email">Email (optional)</FieldLabel>
              <Input id="reg-email" type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Button type="submit" variant="outline">
              Register
            </Button>
          </div>
          <FieldDescription>For one or two people. For the full list, import the sign-up sheet. Attendees stay out of Leads and the overview.</FieldDescription>
          {registerError && <p className="text-sm text-destructive" role="alert">{registerError}</p>}
        </form>
      )}
      {allRows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {filters.map((f) => (
            <FilterSelect
              key={f.param}
              label={f.label}
              param={f.param}
              allLabel={f.allLabel}
              // Counts over everyone registered, so each choice says how many it would show on its own.
              options={f.options.map(({ value, label, test }) => ({ value, label: `${label} (${num(allRows.filter(test).length)})` }))}
            />
          ))}
          {filtered && <ClearFilters onClick={clearFilters} />}
          <p className="text-sm text-muted-foreground tabular-nums md:ml-auto" role="status">
            {filtered ? `${num(rows.length)} of ${num(allRows.length)} shown` : `${num(allRows.length)} registered`}
          </p>
        </div>
      )}
      {allRows.length === 0 ? (
        <EmptyState title="Nobody is registered yet" description="Import the sign-up sheet, or register people one at a time above." />
      ) : rows.length === 0 ? (
        <EmptyState title="Nobody matches these filters" description="Loosen a filter to see more of the attendees." action={<ClearFilters onClick={clearFilters} />} />
      ) : (
        <ListTable
          label="Registered"
          rows={rows}
          rowKey={({ r }) => r.id}
          columns={[
            {
              header: 'Attendee',
              card: 'title',
              className: 'sticky left-0 z-1 bg-background',
              cell: ({ r, link }) => (
                <>
                  {link?.lead.lead ? (
                    <Link href={`/sales/leads/${link.lead.id}`} className="inline-block py-0.5 font-medium underline-offset-4 hover:underline">
                      {r.name}
                    </Link>
                  ) : (
                    <span className="inline-block py-0.5 font-medium">{r.name}</span>
                  )}
                  <ContactLink channel="call" phone={r.phone} contact={{ registrationId: r.id }} className="block w-fit py-0.5 text-sm text-muted-foreground tabular-nums hover:text-foreground">
                    {r.phone}
                  </ContactLink>
                  {r.email && <span className="block text-sm break-all text-muted-foreground">{r.email}</span>}
                  {Object.keys(r.answers).length > 0 && (
                    <details className="mt-1 text-sm">
                      <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">Form answers</summary>
                      <dl className="mt-1 flex max-w-80 flex-col gap-1 whitespace-normal">
                        {Object.entries(r.answers).map(([q, a]) => (
                          <div key={q}>
                            <dt className="text-muted-foreground">{q}</dt>
                            <dd>{a}</dd>
                          </div>
                        ))}
                      </dl>
                    </details>
                  )}
                </>
              ),
            },
            { header: 'Lead', cell: ({ r, link }) => <LeadCell link={link} onMake={works ? () => makeLead(r) : null} /> },
            {
              header: 'Calls',
              cell: ({ r, call }) => (
                <span className="flex flex-col items-start gap-1">
                  {call ? (
                    <span className="text-sm">
                      {outcomeText(call)}
                      <span className="block text-muted-foreground">{`${who(call.by)}, ${dayShort(call.at)}`}</span>
                    </span>
                  ) : (
                    <span className="text-sm text-muted-foreground">{r.called ? 'Ticked as called, no details' : 'Not called yet'}</span>
                  )}
                  {works && (
                    <Button type="button" size="sm" variant="outline" onClick={() => setCalling(r)}>
                      Log a call
                    </Button>
                  )}
                </span>
              ),
            },
            ...(emails
              ? [
                  {
                    header: 'Emails',
                    cell: ({ r, emails: sent }: AttendeeRow) => {
                      const line = lastEmailLine(sent)
                      return (
                        <span className="flex flex-col items-start gap-1">
                          <span className="max-w-56 text-sm whitespace-normal text-muted-foreground">{r.email ? line ?? 'None sent' : 'No email address'}</span>
                          {r.email && (
                            <Button type="button" size="sm" variant="outline" onClick={() => setEmailing(r)}>
                              Email
                            </Button>
                          )}
                        </span>
                      )
                    },
                  },
                ]
              : []),
            {
              header: 'Attended',
              // The label widens the 16px box into a thumb-sized target without changing how it looks.
              cell: ({ r }) => (
                <label className="-m-2 inline-flex p-2.5">
                  <Checkbox
                    checked={r.attended}
                    disabled={!works}
                    aria-label={`${r.name} attended`}
                    onCheckedChange={(v) => report(run((d, ctx) => setAttended(d, ctx, r.id, v === true)))}
                  />
                </label>
              ),
            },
            {
              header: 'Other events',
              className: 'tabular-nums',
              cell: ({ otherEvents }) => (otherEvents > 0 ? num(otherEvents) : <span className="text-muted-foreground">First event</span>),
            },
            ...(works
              ? [
                  {
                    header: 'Edit or remove',
                    hideHeader: true,
                    card: 'footer' as const,
                    cell: ({ r }: { r: Registration }) => (
                      <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(r)} aria-label={`Edit or remove ${r.name}`}>
                        Edit
                      </Button>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}
      {editingEvent && <EventDialog event={event} open onOpenChange={setEditingEvent} onDeleted={() => void router.push('/sales/masterclass')} />}
      {editing && <AttendeeDialog key={editing.id} registration={editing} open onOpenChange={(o) => !o && setEditing(null)} />}
      {calling && <AttendeeCallDialog key={calling.id} registration={calling} open onOpenChange={(o) => !o && setCalling(null)} />}
      {emailing && (
        <EmailDialog key={emailing === 'many' ? 'many' : emailing.id} event={event} only={emailing === 'many' ? null : emailing} open onOpenChange={(o) => !o && setEmailing(null)} />
      )}
    </AppShell>
  )
}

export default signedIn(EventPage)
