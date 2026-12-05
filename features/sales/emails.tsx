import { useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { ERROR_TEXT, deleteEmailTemplate, saveEmailTemplate, type Result } from '@/lib/sales/actions'
import {
  BODY_MAX,
  DAILY_EMAIL_LIMIT,
  MAX_RECIPIENTS,
  NAME_MAX,
  PLACEHOLDERS,
  SUBJECT_MAX,
  fillPlaceholders,
  placeholderValues,
  sentInLastDay,
  unknownPlaceholders,
} from '@/lib/sales/email'
import { useSales } from '@/lib/sales/store'
import type { CrmEvent, EmailTemplate, Registration } from '@/lib/sales/types'
import { Choice, DialogForm, FormError } from './dialogs'
import { ConfirmButton } from './events'
import { dayShort, num } from './format'
import { useNow } from './use-now'

// Masterclass and webinar emails: the send dialog on an event page, and the template editor.

/** Buttons that drop a {{placeholder}} into the body where the cursor is. */
function PlaceholderPicker({ onPick }: { onPick: (token: string) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm text-muted-foreground">Filled in for each person. Tap one to add it where the cursor is.</span>
      <div className="flex flex-wrap gap-1.5">
        {PLACEHOLDERS.map((p) => (
          <Button key={p.key} type="button" size="sm" variant="outline" className="font-mono text-xs" title={p.label} onClick={() => onPick(`{{${p.key}}}`)}>
            {`{{${p.key}}}`}
          </Button>
        ))}
      </div>
    </div>
  )
}

/** Subject and body fields shared by sending and by templates. `idPrefix` names the fields' ids. */
function useMessageFields(idPrefix: string, initial: { subject: string; body: string }) {
  const [subject, setSubject] = useState(initial.subject)
  const [body, setBody] = useState(initial.body)
  const bodyId = `${idPrefix}-body`
  const insert = (token: string) => {
    // Found by id: the shared Textarea does not pass a ref through on React 18. It keeps its
    // cursor position after losing focus to the button that was tapped.
    const el = document.getElementById(bodyId)
    const field = el instanceof HTMLTextAreaElement ? el : null
    const at = field ? field.selectionStart : body.length
    const end = field ? field.selectionEnd : body.length
    setBody(`${body.slice(0, at)}${token}${body.slice(end)}`)
    requestAnimationFrame(() => {
      field?.focus()
      field?.setSelectionRange(at + token.length, at + token.length)
    })
  }
  const unknown = unknownPlaceholders(`${subject}\n${body}`)
  return { idPrefix, subject, setSubject, body, setBody, insert, unknown }
}

function MessageFields({ m, touched }: { m: ReturnType<typeof useMessageFields>; touched: boolean }) {
  const { idPrefix } = m
  return (
    <>
      <Field data-invalid={touched && !m.subject.trim()}>
        <FieldLabel htmlFor={`${idPrefix}-subject`}>Subject</FieldLabel>
        <Input id={`${idPrefix}-subject`} maxLength={SUBJECT_MAX} value={m.subject} onChange={(e) => m.setSubject(e.target.value)} aria-invalid={touched && !m.subject.trim()} />
      </Field>
      <Field data-invalid={(touched && !m.body.trim()) || m.unknown.length > 0}>
        <FieldLabel htmlFor={`${idPrefix}-body`}>Message</FieldLabel>
        <Textarea
          id={`${idPrefix}-body`}
          rows={9}
          maxLength={BODY_MAX}
          value={m.body}
          onChange={(e) => m.setBody(e.target.value)}
          aria-invalid={(touched && !m.body.trim()) || m.unknown.length > 0}
          placeholder={'Hi {{first_name}},\n\nThis is a reminder that {{event}} starts on {{date}} at {{time}}.\n\nJoin here: {{link}}'}
        />
        <FieldDescription>
          {m.unknown.length > 0 ? `Not a placeholder: ${m.unknown.join(', ')}. Fix the spelling or remove it.` : 'Plain text. A blank line starts a new paragraph; links become clickable.'}
        </FieldDescription>
      </Field>
      <PlaceholderPicker onPick={m.insert} />
    </>
  )
}

// Send ------------------------------------------------------------------------------

const WHO = ['all', 'attended', 'absent', 'not_emailed'] as const
type Who = (typeof WHO)[number]

export function EmailDialog({
  event,
  only,
  open,
  onOpenChange,
}: {
  event: CrmEvent
  /** Email this one attendee; null to choose from everyone at the event with an email address. */
  only: Registration | null
  open: boolean
  onOpenChange: (o: boolean) => void
}) {
  const { data, sendEventEmails } = useSales()
  const nowMs = useNow()
  const [templateId, setTemplateId] = useState<string | null>(null)
  const m = useMessageFields('em', { subject: '', body: '' })
  const [picked, setPicked] = useState<Set<string>>(() => new Set(only ? [only.id] : []))
  const [who, setWho] = useState<Who>('all')
  const [touched, setTouched] = useState(false)
  const [pending, setPending] = useState(false)
  const [result, setResult] = useState<Result<unknown> | null>(null)

  const reachable = data.registrations.filter((r) => r.eventId === event.id && r.email)
  const emailedCount = new Map<string, number>()
  for (const e of data.eventEmails) if (e.eventId === event.id && e.registrationId) emailedCount.set(e.registrationId, (emailedCount.get(e.registrationId) ?? 0) + 1)
  const listed = reachable.filter((r) => (who === 'attended' ? r.attended : who === 'absent' ? !r.attended : who === 'not_emailed' ? !emailedCount.has(r.id) : true))
  const left = Math.max(0, DAILY_EMAIL_LIMIT - sentInLastDay(data.eventEmails, nowMs))
  const cap = Math.min(MAX_RECIPIENTS, left)
  const first = reachable.find((r) => picked.has(r.id)) ?? only
  const preview = first ? placeholderValues(event, first) : null

  const chooseTemplate = (id: string | null) => {
    setTemplateId(id)
    const t = data.emailTemplates.find((x) => x.id === id)
    if (t) {
      m.setSubject(t.subject)
      m.setBody(t.body)
    }
  }
  const toggle = (id: string, on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  const pickShown = () => setPicked(new Set(listed.slice(0, cap).map((r) => r.id)))

  const missing = !m.subject.trim() || !m.body.trim() || picked.size === 0
  const send = async () => {
    setTouched(true)
    setResult(null)
    if (missing || m.unknown.length > 0 || picked.size > cap || pending) return
    setPending(true)
    const r = await sendEventEmails({ eventId: event.id, registrationIds: Array.from(picked), subject: m.subject, body: m.body, templateId })
    setPending(false)
    // The dialog stays open with the reason beside the form, like every other form error.
    if (!r.ok) {
      setResult(r)
      return
    }
    onOpenChange(false)
    toast.success(r.value.sent === 1 && first ? `Email sent to ${first.name}` : `Email sent to ${num(r.value.sent)} people`)
    if (!r.value.logged)
      toast.warning('Sent, but not recorded', {
        description: 'The emails went out, but the record of them was not saved, so they do not show here or count toward the daily limit. Tell an admin.',
        duration: Infinity,
      })
  }

  return (
    <DialogForm
      open={open}
      onOpenChange={onOpenChange}
      title={only ? `Email ${only.name}` : `Email people from ${event.title}`}
      description={`${num(left)} of ${num(DAILY_EMAIL_LIMIT)} emails left in the last 24 hours. Up to ${MAX_RECIPIENTS} people per send.`}
      onSubmit={() => void send()}
      submitLabel={pending ? 'Sending…' : picked.size > 1 ? `Send to ${num(picked.size)} people` : 'Send'}
      pending={pending}
      wide
    >
      <FieldGroup>
        {only ? (
          <p className="text-sm">
            <span className="text-muted-foreground">To </span>
            {`${only.name} <${only.email ?? ''}>`}
          </p>
        ) : (
          <FieldSet>
            <FieldLegend variant="label">{`Who gets it (${num(picked.size)} of ${num(cap)} chosen)`}</FieldLegend>
            <div className="flex flex-wrap items-center gap-2">
              <ToggleGroup type="single" variant="outline" size="sm" value={who} onValueChange={(v) => setWho(WHO.find((x) => x === v) ?? who)} aria-label="Show">
                <ToggleGroupItem value="all">Everyone</ToggleGroupItem>
                <ToggleGroupItem value="attended">Attended</ToggleGroupItem>
                <ToggleGroupItem value="absent">Did not attend</ToggleGroupItem>
                <ToggleGroupItem value="not_emailed">Not emailed yet</ToggleGroupItem>
              </ToggleGroup>
              <Button type="button" size="sm" variant="ghost" onClick={pickShown} disabled={listed.length === 0 || cap === 0}>
                {`Choose the first ${Math.min(cap, listed.length)} shown`}
              </Button>
              {picked.size > 0 && (
                <Button type="button" size="sm" variant="ghost" onClick={() => setPicked(new Set())}>
                  Clear
                </Button>
              )}
            </div>
            {listed.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nobody here has an email address.</p>
            ) : (
              <ul className="flex max-h-56 flex-col gap-0.5 overflow-y-auto rounded-md border p-1">
                {listed.map((r) => {
                  const on = picked.has(r.id)
                  const sent = emailedCount.get(r.id) ?? 0
                  return (
                    <li key={r.id}>
                      <label className="flex cursor-pointer items-center gap-3 rounded-sm px-2 py-1.5 hover:bg-muted has-disabled:cursor-not-allowed has-disabled:opacity-60">
                        <Checkbox checked={on} disabled={!on && picked.size >= cap} onCheckedChange={(v) => toggle(r.id, v === true)} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm">{r.name}</span>
                          <span className="block truncate text-xs text-muted-foreground">{r.email}</span>
                        </span>
                        {r.attended && <Badge variant="outline">Attended</Badge>}
                        {sent > 0 && <Badge variant="outline">{sent === 1 ? 'Emailed once' : `Emailed ${sent}×`}</Badge>}
                      </label>
                    </li>
                  )
                })}
              </ul>
            )}
            {touched && picked.size === 0 && <FieldDescription className="text-destructive">Choose at least one person.</FieldDescription>}
          </FieldSet>
        )}
        {cap === 0 && <p className="text-sm text-destructive">{ERROR_TEXT.daily_limit}</p>}
        {data.emailTemplates.length > 0 && (
          <Choice
            id="em-template"
            label="Start from a template"
            value={templateId}
            onChange={chooseTemplate}
            noneLabel="Write from scratch"
            options={data.emailTemplates.map((t) => ({ value: t.id, label: t.name }))}
          />
        )}
        <MessageFields m={m} touched={touched} />
        {preview && first && (m.subject.trim() || m.body.trim()) && (
          <details className="rounded-md border p-3 text-sm">
            <summary className="cursor-pointer text-muted-foreground">{`Preview for ${first.name}`}</summary>
            <p className="mt-2 font-medium">{fillPlaceholders(m.subject, preview)}</p>
            <p className="mt-2 whitespace-pre-wrap">{fillPlaceholders(m.body, preview)}</p>
          </details>
        )}
        <FormError result={result} />
      </FieldGroup>
    </DialogForm>
  )
}

/** "Reminder · 3 Dec" for the last email an attendee got, with how many in all. */
export function lastEmailLine(emails: readonly { subject: string; sentAt: string }[]): string | null {
  if (emails.length === 0) return null
  const last = emails.reduce((a, b) => (b.sentAt > a.sentAt ? b : a))
  return `${last.subject} · ${dayShort(last.sentAt)}${emails.length > 1 ? ` (${emails.length} in all)` : ''}`
}

// Templates ----------------------------------------------------------------------------

export function TemplateDialog({ template, open, onOpenChange }: { template: EmailTemplate | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { run } = useSales()
  const [name, setName] = useState(template?.name ?? '')
  const m = useMessageFields('tpl', { subject: template?.subject ?? '', body: template?.body ?? '' })
  const [touched, setTouched] = useState(false)
  const [result, setResult] = useState<Result<unknown> | null>(null)

  const save = () => {
    setTouched(true)
    if (!name.trim() || !m.subject.trim() || !m.body.trim() || m.unknown.length > 0) return
    const r = run((d, ctx) => saveEmailTemplate(d, ctx, template?.id ?? null, { name, subject: m.subject, body: m.body }))
    setResult(r)
    if (!r.ok) return
    onOpenChange(false)
    toast.success(template ? `${r.value.name} saved` : `${r.value.name} added`)
  }
  const remove = () => {
    if (!template) return
    const r = run((d, ctx) => deleteEmailTemplate(d, ctx, template.id))
    setResult(r)
    if (!r.ok) return
    onOpenChange(false)
    toast.success(`${template.name} deleted`)
  }

  return (
    <DialogForm
      open={open}
      onOpenChange={onOpenChange}
      title={template ? `Edit ${template.name}` : 'New email template'}
      description="Senders pick it when emailing masterclass or webinar attendees, and can still edit it before sending."
      onSubmit={save}
      submitLabel={template ? 'Save changes' : 'Add the template'}
      wide
    >
      <FieldGroup>
        <Field data-invalid={touched && !name.trim()}>
          <FieldLabel htmlFor="tpl-name">Name</FieldLabel>
          <Input id="tpl-name" maxLength={NAME_MAX} placeholder="Day-before reminder" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={touched && !name.trim()} />
          <FieldDescription>Only the team sees this.</FieldDescription>
        </Field>
        <MessageFields m={m} touched={touched} />
        {template && (
          <div className="flex flex-col gap-3 border-t pt-4 md:flex-row md:items-center md:justify-between">
            <p className="text-sm text-muted-foreground">Emails already sent from it stay in each event&apos;s record.</p>
            <ConfirmButton label="Delete" title={`Delete ${template.name}?`} description="It is removed for everyone. This cannot be undone." onConfirm={remove} />
          </div>
        )}
        <FormError result={result} />
      </FieldGroup>
    </DialogForm>
  )
}
