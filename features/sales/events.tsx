import { useState } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Textarea } from '@/components/ui/textarea'
import { can } from '@/lib/sales/access'
import {
  addEvent,
  deleteEvent,
  logAttendeeCall,
  removeAttendee,
  updateAttendee,
  updateEvent,
  type EventInput,
  type Result,
} from '@/lib/sales/actions'
import { useSales, useViewer } from '@/lib/sales/store'
import { saved } from './feedback'
import { CALL_OUTCOMES, LABELS, type CallOutcome, type CrmEvent, type Registration } from '@/lib/sales/types'
import { Choice, DialogForm, FormError } from './dialogs'
import { dayTime, outcomeText } from './format'

/** "Masterclass, online, 18:30" style summary of how and when an event runs. */
export function eventLine(e: CrmEvent) {
  return [e.kind === 'webinar' ? 'Webinar' : 'Masterclass', e.mode === 'online' ? 'online' : 'in person', e.startTime].filter(Boolean).join(', ')
}

/** A destructive action behind a confirmation, so one stray tap cannot remove a record. */
export function ConfirmButton({ label, title, description, onConfirm }: { label: string; title: string; description: string; onConfirm: () => void }) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="destructive">
          {label}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>
            {label}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

// Create or edit an event ---------------------------------------------------------

export function EventDialog({
  event,
  open,
  onOpenChange,
  onDeleted,
}: {
  /** Absent when creating. */
  event?: CrmEvent
  open: boolean
  onOpenChange: (o: boolean) => void
  onDeleted?: () => void
}) {
  const { data, run } = useSales()
  const viewer = useViewer()
  const [title, setTitle] = useState(event?.title ?? '')
  const [date, setDate] = useState(event?.date ?? '')
  const [startTime, setStartTime] = useState(event?.startTime ?? '')
  const [kind, setKind] = useState<CrmEvent['kind']>(event?.kind ?? 'masterclass')
  const [mode, setMode] = useState<CrmEvent['mode']>(event?.mode ?? 'online')
  const [venue, setVenue] = useState(event?.venue ?? '')
  const [branchId, setBranchId] = useState<string | null>(event?.branchId ?? null)
  const [courseId, setCourseId] = useState<string | null>(event?.courseId ?? null)
  const [result, setResult] = useState<Result<unknown> | null>(null)
  const [touched, setTouched] = useState(false)
  const attendees = event ? data.registrations.filter((r) => r.eventId === event.id).length : 0

  const needsBranch = mode === 'physical' && data.branches.length > 0 && !branchId
  const missing = !title.trim() || !date || needsBranch

  const save = () => {
    setTouched(true)
    if (missing) return
    const input: EventInput = { title, date, startTime: startTime || null, kind, mode, venue, branchId, courseId }
    const r = run((d, ctx) => (event ? updateEvent(d, ctx, event.id, input) : addEvent(d, ctx, input)))
    setResult(r)
    if (!r.ok) return
    onOpenChange(false)
    saved(event ? `Changes to ${title.trim()} saved` : `${title.trim()} created`)
  }

  const remove = () => {
    if (!event) return
    const r = run((d, ctx) => deleteEvent(d, ctx, event.id))
    setResult(r)
    if (r.ok) {
      onOpenChange(false)
      saved(`${event.title} deleted`)
      onDeleted?.()
    }
  }

  return (
    <DialogForm
      open={open}
      onOpenChange={onOpenChange}
      title={event ? 'Edit the event' : 'Create an event'}
      description="Attendees are free sign-ups, kept apart from leads. They are matched to leads by phone or email."
      onSubmit={save}
      submitLabel={event ? 'Save changes' : 'Create the event'}
      wide
    >
      <FieldGroup>
        <Field data-invalid={touched && !title.trim()}>
          <FieldLabel htmlFor="ev-title">Title</FieldLabel>
          <Input id="ev-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="UI/UX career masterclass" aria-invalid={touched && !title.trim()} />
        </Field>
        <div className="grid gap-4 md:grid-cols-2">
          <Field data-invalid={touched && !date}>
            <FieldLabel htmlFor="ev-date">Date</FieldLabel>
            <Input id="ev-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-invalid={touched && !date} />
          </Field>
          <Field>
            <FieldLabel htmlFor="ev-time">Start time</FieldLabel>
            <Input id="ev-time" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          </Field>
          <Choice
            id="ev-kind"
            label="Kind"
            value={kind}
            onChange={(v) => setKind(v ?? 'masterclass')}
            options={[
              { value: 'masterclass', label: 'Masterclass' },
              { value: 'webinar', label: 'Webinar' },
            ]}
          />
          <Choice id="ev-course" label="Course" value={courseId} onChange={setCourseId} noneLabel="All courses" options={data.courses.map((c) => ({ value: c.id, label: c.name }))} />
        </div>
        <FieldSet>
          <FieldLegend variant="label">Where</FieldLegend>
          <RadioGroup value={mode} onValueChange={(v) => setMode(v === 'physical' ? 'physical' : 'online')} className="flex flex-wrap gap-x-6 gap-y-3">
            {(
              [
                ['online', 'Online'],
                ['physical', 'In person'],
              ] as const
            ).map(([v, l]) => (
              <Field key={v} orientation="horizontal">
                <RadioGroupItem value={v} id={`ev-mode-${v}`} />
                <Label htmlFor={`ev-mode-${v}`} className="font-normal">
                  {l}
                </Label>
              </Field>
            ))}
          </RadioGroup>
        </FieldSet>
        <div className="grid gap-4 md:grid-cols-2">
          {mode === 'physical' && data.branches.length > 0 && (
            <Field data-invalid={touched && needsBranch}>
              <Choice id="ev-branch" label="Branch" value={branchId} onChange={setBranchId} noneLabel="Choose the branch" options={data.branches.map((b) => ({ value: b.id, label: b.name }))} />
              {touched && needsBranch && <FieldDescription>Choose where it happens.</FieldDescription>}
            </Field>
          )}
          <Field className={mode === 'online' ? 'md:col-span-2' : undefined}>
            <FieldLabel htmlFor="ev-venue">{mode === 'online' ? 'Joining link' : 'Venue'}</FieldLabel>
            <Input
              id="ev-venue"
              value={venue}
              onChange={(e) => setVenue(e.target.value)}
              placeholder={mode === 'online' ? 'https://zoom.us/j/…' : 'Room, floor and address'}
              inputMode={mode === 'online' ? 'url' : undefined}
            />
          </Field>
        </div>
        {event && can(viewer.role, 'manage_events') && (
          <div className="flex flex-col gap-3 border-t pt-4 md:flex-row md:items-center md:justify-between">
            <p className="text-sm text-muted-foreground">
              {attendees > 0 ? `${attendees} people are registered, so the event cannot be deleted. Remove them first if it was created by mistake.` : 'Nobody is registered, so the event can be deleted.'}
            </p>
            {attendees === 0 && <ConfirmButton label="Delete the event" title={`Delete ${event.title}?`} description="It is removed for everyone. This cannot be undone." onConfirm={remove} />}
          </div>
        )}
        <FormError result={result} />
      </FieldGroup>
    </DialogForm>
  )
}

// Fix or remove an attendee ------------------------------------------------------------

export function AttendeeDialog({ registration, open, onOpenChange }: { registration: Registration; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { data, run } = useSales()
  const [name, setName] = useState(registration.name)
  const [phone, setPhone] = useState(registration.phone)
  const [email, setEmail] = useState(registration.email ?? '')
  const [result, setResult] = useState<Result<unknown> | null>(null)
  const calls = data.eventCalls.filter((c) => c.registrationId === registration.id).length

  const save = () => {
    const r = run((d, ctx) => updateAttendee(d, ctx, registration.id, { name, phone, email: email || null }))
    setResult(r)
    if (!r.ok) return
    onOpenChange(false)
    saved(`Changes to ${name.trim()} saved`)
  }
  const remove = () => {
    const r = run((d, ctx) => removeAttendee(d, ctx, registration.id))
    setResult(r)
    if (!r.ok) return
    onOpenChange(false)
    saved(`${registration.name} removed from the event`)
  }

  return (
    <DialogForm
      open={open}
      onOpenChange={onOpenChange}
      title={`Edit ${registration.name}`}
      description="The phone and email are how this person is matched to a lead, so fix a typo here."
      onSubmit={save}
      submitLabel="Save changes"
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="att-name">Name</FieldLabel>
          <Input id="att-name" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field>
          <FieldLabel htmlFor="att-phone">Phone</FieldLabel>
          <Input id="att-phone" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <Field>
          <FieldLabel htmlFor="att-email">Email</FieldLabel>
          <Input id="att-email" type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <div className="flex flex-col gap-3 border-t pt-4 md:flex-row md:items-center md:justify-between">
          <p className="text-sm text-muted-foreground">Added by mistake? Remove them from this event.</p>
          <ConfirmButton
            label="Remove"
            title={`Remove ${registration.name}?`}
            description={calls > 0 ? `Their ${calls} logged ${calls === 1 ? 'call goes' : 'calls go'} with them. This cannot be undone.` : 'This cannot be undone.'}
            onConfirm={remove}
          />
        </div>
        <FormError result={result} />
      </FieldGroup>
    </DialogForm>
  )
}

// Log a call with an attendee -----------------------------------------------------------

export function AttendeeCallDialog({ registration, open, onOpenChange }: { registration: Registration; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { data, run } = useSales()
  const [outcome, setOutcome] = useState<CallOutcome>('answered')
  const [outcomeDetail, setOutcomeDetail] = useState('')
  const [note, setNote] = useState('')
  const [touched, setTouched] = useState(false)
  const [result, setResult] = useState<Result<unknown> | null>(null)
  const missingDetail = outcome === 'other' && !outcomeDetail.trim()
  const earlier = data.eventCalls.filter((c) => c.registrationId === registration.id).sort((a, b) => b.at.localeCompare(a.at))
  const who = (id: string) => data.staff.find((s) => s.id === id)?.name ?? 'Someone'

  const save = () => {
    setTouched(true)
    if (missingDetail) return
    const r = run((d, ctx) => logAttendeeCall(d, ctx, registration.id, { outcome, outcomeDetail, note }))
    setResult(r)
    if (!r.ok) return
    onOpenChange(false)
    saved(`Call with ${registration.name} saved`)
  }

  return (
    <DialogForm
      open={open}
      onOpenChange={onOpenChange}
      title={`Log a call with ${registration.name}`}
      description="Everyone works one list, so the call shows who rang and when."
      onSubmit={save}
      submitLabel="Save the call"
      wide
    >
      <FieldGroup>
        <FieldSet>
          <FieldLegend variant="label">How did the call go?</FieldLegend>
          <RadioGroup
            value={outcome}
            onValueChange={(v) => setOutcome(CALL_OUTCOMES.find((o) => o === v) ?? 'answered')}
            className="grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-3"
          >
            {CALL_OUTCOMES.map((o) => (
              <Field key={o} orientation="horizontal">
                <RadioGroupItem value={o} id={`att-outcome-${o}`} />
                <Label htmlFor={`att-outcome-${o}`} className="font-normal">
                  {LABELS.outcome[o]}
                </Label>
              </Field>
            ))}
          </RadioGroup>
        </FieldSet>
        {outcome === 'other' && (
          <Field data-invalid={touched && missingDetail}>
            <FieldLabel htmlFor="att-outcome-detail">What happened?</FieldLabel>
            <Input
              id="att-outcome-detail"
              autoComplete="off"
              maxLength={120}
              value={outcomeDetail}
              onChange={(e) => setOutcomeDetail(e.target.value)}
              aria-invalid={touched && missingDetail}
            />
            <FieldDescription>{touched && missingDetail ? 'Say what happened, in a few words.' : 'A few words; it shows as the outcome.'}</FieldDescription>
          </Field>
        )}
        <Field>
          <FieldLabel htmlFor="att-call-note">What did they say?</FieldLabel>
          <Textarea id="att-call-note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} />
        </Field>
        {earlier.length > 0 && (
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Earlier calls</h3>
            <ul className="flex flex-col gap-1.5 text-sm">
              {earlier.map((c) => (
                <li key={c.id}>
                  {`${outcomeText(c)} · ${who(c.by)}, ${dayTime(c.at)}`}
                  {c.note && <span className="block text-muted-foreground">{c.note}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        <FormError result={result} />
      </FieldGroup>
    </DialogForm>
  )
}
