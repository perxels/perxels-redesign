import Link from 'next/link'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { can } from '@/lib/sales/access'
import {
  CANCEL_REASON_MAX,
  ERROR_TEXT,
  addFollowUp,
  cancelPayment,
  addLead,
  findExistingLead,
  logCall,
  markLost,
  isPlaceholderReference,
  recordPayment,
  setLeadCampaign,
  updateLead,
  type PaymentInput,
  type Result,
} from '@/lib/sales/actions'
import { feesByLead } from '@/lib/sales/attention'
import { useSales, useViewer } from '@/lib/sales/store'
import {
  AFFORDABILITY,
  CALL_OUTCOMES,
  LABELS,
  LOSS_REASONS,
  PAYMENT_PLANS,
  READINESS,
  SOURCES,
  STAGES,
  type Affordability,
  type CallOutcome,
  type Lead,
  type LossReason,
  type Payment,
  type PaymentKind,
  type PaymentPlan,
  type Readiness,
  type Source,
  type Temperature,
} from '@/lib/sales/types'
import { saved } from './feedback'
import { dueText, money, num, todayOn } from './format'
import { MoneyInput, useNames } from './parts'
import { askForReminders } from './reminders'

const NONE = 'none'

/** Shows the failure for the last submit, with a link when the failure points at an existing record. */
export function FormError({ result, hrefFor }: { result: Result<unknown> | null; hrefFor?: (ref: string) => string }) {
  if (!result || result.ok) return null
  return (
    <Alert variant="destructive" role="alert">
      <AlertDescription>
        {ERROR_TEXT[result.code]}{' '}
        {result.ref && hrefFor && (
          <Link className="underline underline-offset-4" href={hrefFor(result.ref)}>
            Open it
          </Link>
        )}
      </AlertDescription>
    </Alert>
  )
}

export function Choice<T extends string>({
  id,
  label,
  value,
  onChange,
  options,
  noneLabel,
}: {
  id: string
  label: string
  value: T | null
  onChange: (v: T | null) => void
  options: readonly { value: T; label: string }[]
  noneLabel?: string
}) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select value={value ?? NONE} onValueChange={(v) => onChange(v === NONE ? null : (v as T))}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {noneLabel && <SelectItem value={NONE}>{noneLabel}</SelectItem>}
            {options.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  )
}

export function DialogForm({
  open,
  onOpenChange,
  title,
  description,
  children,
  onSubmit,
  submitLabel,
  wide,
  pending,
  closeLabel = 'Cancel',
  destructive,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  title: string
  description: string
  children: ReactNode
  onSubmit: () => void
  submitLabel: string
  wide?: boolean
  /** A submit is in flight: the button is disabled so a second click cannot repeat it. */
  pending?: boolean
  /** For forms whose own action is a cancelling, where a second "Cancel" button would be ambiguous. */
  closeLabel?: string
  /** The submit takes something away, so it is styled as a warning. */
  destructive?: boolean
}) {
  const submit = (e: FormEvent) => {
    e.preventDefault()
    onSubmit()
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={wide ? 'md:max-w-2xl' : 'md:max-w-lg'}>
        <form onSubmit={submit} className="flex flex-col gap-6" noValidate>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <div className="-mx-1 max-h-[min(65dvh,40rem)] overflow-y-auto px-1">{children}</div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {closeLabel}
            </Button>
            <Button type="submit" variant={destructive ? 'destructive' : 'default'} disabled={pending}>
              {pending && <Spinner data-icon="inline-start" />}
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export const opts = <T extends string>(values: readonly T[], labels: Record<T, string>) => values.map((v) => ({ value: v, label: labels[v] }))

const REMINDER_HINT = 'Whoever owns the lead is reminded.'

/** Confirms a save that scheduled a follow-up, and offers desktop reminders when it has a time (this runs inside the click, which browsers require). */
function followUpScheduled(title: string, on: string, time: string) {
  // Worded like the follow-up list: "Follow-up: Tomorrow, 14:30".
  saved(title, { description: `Follow-up: ${dueText({ dueOn: on, dueTime: time }, todayOn())}` })
  void askForReminders()
}

// Log a call ----------------------------------------------------------------

// After a conversation, the objection list ends with the two ways out that mark the lead lost
// instead. Answer ids are seeded slugs or UUIDs, so these two values never clash with one.
const NOT_INTERESTED = '-not-interested'
const LOST = '-lost'

/** Hints for the optional note on calls without a conversation, so the field reads as part of that outcome. */
const NOTE_HINT: Record<Exclude<CallOutcome, 'answered'>, string> = {
  unable_to_talk: 'Driving, asked to talk later',
  no_answer: 'Rang out twice',
  busy: 'Line busy both times',
  switched_off: 'Switched off since morning',
  voicemail: 'Left the usual message',
  callback_requested: 'In a meeting, asked for 2pm',
  wrong_number: 'The person who answered does not know them',
  other: 'Anything else worth knowing',
}

/**
 * The form follows the outcome. A conversation ("Answered – Conversation held") asks what they
 * said, why they have not joined yet and how warm they are; "Not interested" or "Lost" there ends it, so no
 * next step. Every other outcome takes an optional note and asks what comes next, except a
 * callback request, which always schedules the call back. A wrong number starts at "Mark as
 * lost" (unreachable).
 */
export function LogCallDialog({
  lead,
  open,
  onOpenChange,
  followUpId = null,
}: {
  lead: Lead
  open: boolean
  onOpenChange: (o: boolean) => void
  followUpId?: string | null
}) {
  const { run, data, ix } = useSales()
  const [outcome, setOutcome] = useState<CallOutcome>('answered')
  const [outcomeDetail, setOutcomeDetail] = useState('')
  const [note, setNote] = useState('')
  const names = useNames()
  // An objection answer id, or NOT_INTERESTED / LOST; null leaves the lead's answer as it is.
  const [status, setStatus] = useState<string | null>(null)
  const [temperature, setTemperature] = useState<Temperature | null>(lead.temperature)
  const [next, setNext] = useState<'follow_up' | 'none' | 'lost'>('follow_up')
  const [followUpOn, setFollowUpOn] = useState('')
  const [followUpTime, setFollowUpTime] = useState('')
  const [reason, setReason] = useState<LossReason | null>(null)
  const [result, setResult] = useState<Result<unknown> | null>(null)
  const [touched, setTouched] = useState(false)

  const conversation = outcome === 'answered'
  const callback = outcome === 'callback_requested'
  // A callback request always schedules the call back, whatever was picked before switching to it.
  const step = callback ? 'follow_up' : next
  // After a conversation, losing the lead is a status; otherwise it is a next step.
  const losing = conversation ? status === LOST || status === NOT_INTERESTED : step === 'lost'
  const asksReason = conversation ? status === LOST : step === 'lost'
  // A lead who has paid the slot fee has joined; what is left is the rest of the fee.
  const joined = STAGES.indexOf(ix.stageOf(lead)) >= STAGES.indexOf('slot_fee')
  const statusChoices = [
    ...data.answerOptions.filter((o) => o.question === 'objection' && (!o.hidden || o.id === lead.objectionId)).map((o) => ({ value: o.id, label: o.label })),
    { value: NOT_INTERESTED, label: 'Not interested (marks them lost)' },
    { value: LOST, label: 'Lost for another reason (marks them lost)' },
  ]
  const showNext = !(conversation && losing)
  const scheduling = showNext && step === 'follow_up'
  const nextOptions = conversation
    ? ([['follow_up', 'Follow up on a date'], ['none', 'Nothing scheduled']] as const)
    : ([['follow_up', 'Follow up on a date'], ['none', 'Nothing scheduled'], ['lost', 'Mark as lost']] as const)

  const missingDate = scheduling && !followUpOn
  const missingTime = scheduling && !followUpTime
  const missingReason = asksReason && !reason
  const missingDetail = outcome === 'other' && !outcomeDetail.trim()

  const pickOutcome = (o: CallOutcome) => {
    setOutcome(o)
    if (o === 'wrong_number') {
      setNext('lost')
      setReason((r) => r ?? 'unreachable')
    } else if (outcome === 'wrong_number' && next === 'lost' && reason === 'unreachable') {
      // Undo the wrong-number preset rather than carry "lost" into an outcome nobody chose it for.
      setNext('follow_up')
      setReason(null)
    } else if (o === 'answered' && next === 'lost') {
      // "Mark as lost" is not offered after a conversation; the status list covers it there.
      setNext('follow_up')
    }
  }

  const save = () => {
    setTouched(true)
    if (missingDate || missingTime || missingReason || missingDetail) return
    const said = note
    const lost =
      conversation && status === NOT_INTERESTED ? { reason: 'not_interested' as const, note: said }
      : losing && reason ? { reason, note: said }
      : null
    const r = run((d, ctx) =>
      logCall(d, ctx, {
        leadId: lead.id,
        outcome,
        outcomeDetail,
        note: said,
        objectionId: conversation && !losing ? status : null,
        temperature: conversation ? temperature : null,
        followUpOn: scheduling ? followUpOn : null,
        followUpTime: scheduling ? followUpTime : null,
        completesFollowUpId: followUpId,
        lost,
      }),
    )
    setResult(r)
    if (!r.ok) return
    onOpenChange(false)
    const title = `Call with ${lead.name} saved`
    if (lost) saved(title, { description: `${lead.name} is marked as lost.` })
    else if (scheduling) followUpScheduled(title, followUpOn, followUpTime)
    else saved(title)
  }

  return (
    <DialogForm
      open={open}
      onOpenChange={onOpenChange}
      title={`Log a call with ${lead.name}`}
      description="What happened, where they are now, and what comes next."
      onSubmit={save}
      submitLabel="Save the call"
      wide
    >
      <FieldGroup>
        <FieldSet>
          <FieldLegend variant="label">How did the call go?</FieldLegend>
          <RadioGroup value={outcome} onValueChange={(v) => pickOutcome(CALL_OUTCOMES.find((o) => o === v) ?? 'answered')} className="grid gap-x-4 gap-y-3 md:grid-cols-2 lg:grid-cols-3">
            {CALL_OUTCOMES.map((o) => (
              <Field key={o} orientation="horizontal">
                <RadioGroupItem value={o} id={`outcome-${o}`} />
                <Label htmlFor={`outcome-${o}`} className="font-normal">
                  {LABELS.outcome[o]}
                </Label>
              </Field>
            ))}
          </RadioGroup>
        </FieldSet>
        {outcome === 'other' && (
          <Field data-invalid={touched && missingDetail}>
            <FieldLabel htmlFor="call-outcome-detail">What happened?</FieldLabel>
            <Input
              id="call-outcome-detail"
              name="outcomeDetail"
              autoComplete="off"
              maxLength={120}
              placeholder="A relative answered and took a message"
              value={outcomeDetail}
              onChange={(e) => setOutcomeDetail(e.target.value)}
              aria-invalid={touched && missingDetail}
            />
            <FieldDescription>{touched && missingDetail ? 'Say what happened, in a few words.' : 'A few words; it shows as the outcome in the call log.'}</FieldDescription>
          </Field>
        )}
        {!conversation && (
          <Field>
            <FieldLabel htmlFor="call-note">Anything to add? (optional)</FieldLabel>
            <Textarea
              id="call-note"
              name="note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              placeholder={NOTE_HINT[outcome]}
            />
          </Field>
        )}
        {conversation && (
          <>
            <Field>
              <FieldLabel htmlFor="call-note">What did they say?</FieldLabel>
              <Textarea id="call-note" name="note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} />
            </Field>
            <div className="grid gap-4 md:grid-cols-2">
              <Choice
                id="call-status"
                label={joined ? 'Is anything holding up the rest of the fee?' : "Why hasn't this lead joined yet?"}
                value={status}
                onChange={setStatus}
                noneLabel={lead.objectionId ? `No change (${names.answer(lead.objectionId)})` : 'Not yet established'}
                options={statusChoices}
              />
              {!losing && (
                <Choice id="call-temp" label="How warm are they?" value={temperature} onChange={setTemperature} noneLabel="Not sure yet" options={opts(['hot', 'warm', 'cold'] as const, LABELS.temperature)} />
              )}
            </div>
            {status === NOT_INTERESTED && <FieldDescription>{`Saving marks ${lead.name} as lost, with "Not interested" as the reason. Their open follow-ups close.`}</FieldDescription>}
          </>
        )}
        {showNext && !callback && (
          <FieldSet>
            <FieldLegend variant="label">Next step</FieldLegend>
            <RadioGroup value={next} onValueChange={(v) => setNext(nextOptions.find(([o]) => o === v)?.[0] ?? 'follow_up')} className="flex flex-wrap gap-x-6 gap-y-3">
              {nextOptions.map(([v, l]) => (
                <Field key={v} orientation="horizontal">
                  <RadioGroupItem value={v} id={`next-${v}`} />
                  <Label htmlFor={`next-${v}`} className="font-normal">
                    {l}
                  </Label>
                </Field>
              ))}
            </RadioGroup>
          </FieldSet>
        )}
        {scheduling && (
          <div className="grid gap-4 md:grid-cols-2">
            <Field data-invalid={touched && missingDate}>
              <FieldLabel htmlFor="call-follow">{callback ? 'Call them back on' : 'Follow up on'}</FieldLabel>
              <Input
                id="call-follow"
                type="date"
                min={todayOn()}
                value={followUpOn}
                onChange={(e) => setFollowUpOn(e.target.value)}
                aria-invalid={touched && missingDate}
              />
              <FieldDescription>
                {touched && missingDate
                  ? callback ? 'Pick the day they asked for.' : 'Pick a date, or choose "Nothing scheduled".'
                  : callback ? 'A follow-up is created for that day, so the call back is not forgotten.' : 'It lands in their follow-up list on that day.'}
              </FieldDescription>
            </Field>
            <Field data-invalid={touched && missingTime}>
              <FieldLabel htmlFor="call-follow-time">{callback ? 'At the time they asked for' : 'At'}</FieldLabel>
              <Input id="call-follow-time" type="time" value={followUpTime} onChange={(e) => setFollowUpTime(e.target.value)} aria-invalid={touched && missingTime} />
              <FieldDescription>{touched && missingTime ? 'Pick a time.' : REMINDER_HINT}</FieldDescription>
            </Field>
          </div>
        )}
        {asksReason && (
          <Field data-invalid={touched && missingReason}>
            <Choice id="call-reason" label="Why are they lost?" value={reason} onChange={setReason} noneLabel="Choose a reason" options={opts(LOSS_REASONS, LABELS.loss)} />
            {touched && missingReason && <FieldDescription>Choose the reason; loss analysis is built from it.</FieldDescription>}
          </Field>
        )}
        <FormError result={result} />
      </FieldGroup>
    </DialogForm>
  )
}

// Add or edit a lead -------------------------------------------------------------

export function LeadDialog({
  open,
  onOpenChange,
  lead,
  onCreated,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  lead?: Lead
  onCreated?: (lead: Lead) => void
}) {
  const { data, run } = useSales()
  const viewer = useViewer()
  const [name, setName] = useState(lead?.name ?? '')
  const [phone, setPhone] = useState(lead?.phone ?? '')
  const [email, setEmail] = useState(lead?.email ?? '')
  const [courseId, setCourseId] = useState<string | null>(lead?.courseId ?? null)
  const [branchId, setBranchId] = useState<string | null>(lead?.branchId ?? viewer.branchId)
  const [classId, setClassId] = useState<string | null>(lead?.classId ?? null)
  const classes = data.classes.filter((c) => c.branchId === branchId)
  const [source, setSource] = useState<Source | null>(lead?.source ?? null)
  const [campaignId, setCampaignId] = useState<string | null>(lead?.campaignId ?? null)
  const [assignedTo, setAssignedTo] = useState<string | null>(lead?.assignedTo ?? null)
  const [notes, setNotes] = useState(lead?.notes ?? '')
  const [readiness, setReadiness] = useState<Readiness | null>(lead?.readiness ?? null)
  const [affordability, setAffordability] = useState<Affordability | null>(lead?.affordability ?? null)
  const [paymentPlan, setPaymentPlan] = useState<PaymentPlan | null>(lead?.paymentPlan ?? null)
  const [occupation, setOccupation] = useState(lead?.occupation ?? '')
  const [result, setResult] = useState<Result<unknown> | null>(null)
  const [touched, setTouched] = useState(false)
  const campaignEditable = !!lead && can(viewer.role, 'change_campaign')

  // Caught while typing, so nobody fills the whole form for a person who is already on file.
  const samePhone = lead ? null : findExistingLead(data, phone, null)
  const already = lead ? null : samePhone ?? findExistingLead(data, null, email)

  const save = () => {
    setTouched(true)
    if (already) return
    if (!name.trim() || (!lead && (!phone.trim() || !source))) return
    if (lead) {
      // One run, so a refused campaign change leaves the other edits unsaved too, not half-applied.
      const r = run((d, ctx) => {
        const edited = updateLead(d, ctx, lead.id, {
          name,
          email: email.trim() || null,
          courseId,
          branchId,
          classId,
          notes,
          readiness,
          affordability,
          paymentPlan,
          occupation: occupation.trim() || null,
        })
        return edited.ok && campaignEditable && campaignId !== lead.campaignId ? setLeadCampaign(d, ctx, lead.id, campaignId) : edited
      })
      setResult(r)
      if (!r.ok) return
      onOpenChange(false)
      saved(`Changes to ${name.trim()} saved`)
      return
    }
    const r = run((d, ctx) =>
      addLead(d, ctx, {
        name,
        phone,
        email: email || null,
        courseId,
        branchId,
        classId,
        source: source ?? 'other',
        campaignId,
        assignedTo,
        cohort: null,
        enquiredAt: new Date().toISOString(),
        notes,
        readiness,
        affordability,
        paymentPlan,
        occupation,
      }),
    )
    setResult(r)
    if (r.ok) {
      onOpenChange(false)
      saved(`${r.value.name} added to Leads`)
      onCreated?.(r.value)
    }
  }

  const sellers = data.staff.filter((s) => s.active && s.role === 'sales')
  return (
    <DialogForm
      open={open}
      onOpenChange={onOpenChange}
      title={lead ? `Edit ${lead.name}` : 'Add a lead'}
      description={
        !lead
          ? 'One person, one profile. A number already on file opens that profile instead.'
          : campaignEditable
            ? 'The original source stays as it was recorded. A campaign change is kept in the lead’s history and the change log.'
            : 'The original source and campaign stay as they were recorded.'
      }
      onSubmit={save}
      submitLabel={lead ? 'Save changes' : 'Add the lead'}
      wide
    >
      <FieldGroup>
        <div className="grid gap-4 md:grid-cols-2">
          <Field data-invalid={touched && !name.trim()}>
            <FieldLabel htmlFor="lead-name">Full name</FieldLabel>
            <Input id="lead-name" name="name" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={touched && !name.trim()} />
          </Field>
          <Field data-invalid={touched && !lead && !phone.trim()}>
            <FieldLabel htmlFor="lead-phone">Phone</FieldLabel>
            <Input
              id="lead-phone"
              name="phone"
              type="tel"
              inputMode="tel"
              placeholder="0803 123 4567"
              value={phone}
              disabled={!!lead}
              onChange={(e) => setPhone(e.target.value)}
              aria-invalid={touched && !lead && !phone.trim()}
            />
            {lead && <FieldDescription>The number is the profile key and cannot change here.</FieldDescription>}
          </Field>
          <Field>
            <FieldLabel htmlFor="lead-email">Email (optional)</FieldLabel>
            <Input id="lead-email" name="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          {already && (
            <Alert role="status" className="md:col-span-2">
              <AlertDescription>
                {`${already.name} is already a lead with this ${samePhone ? 'phone number' : 'email'}. Add anything new to their profile instead.`}{' '}
                <Link className="underline underline-offset-4" href={`/sales/leads/${already.id}`}>
                  Open {already.name}
                </Link>
              </AlertDescription>
            </Alert>
          )}
          <Choice id="lead-course" label="Course" value={courseId} onChange={setCourseId} noneLabel="Not decided" options={data.courses.map((c) => ({ value: c.id, label: c.name }))} />
          <Choice
            id="lead-branch"
            label="Preferred branch"
            value={branchId}
            onChange={(v) => {
              setBranchId(v)
              // Classes belong to one branch, so another branch starts with none chosen.
              if (v !== branchId) setClassId(null)
            }}
            noneLabel="Not decided"
            options={data.branches.map((b) => ({ value: b.id, label: b.name }))}
          />
          {classes.length > 0 && (
            <Choice id="lead-class" label="Class" value={classId} onChange={setClassId} noneLabel="Not agreed yet" options={classes.map((c) => ({ value: c.id, label: c.name }))} />
          )}
          {!lead && (
            <Field data-invalid={touched && !source}>
              <Choice id="lead-source" label="Where did they find us?" value={source} onChange={setSource} noneLabel="Choose a source" options={opts(SOURCES, LABELS.source)} />
            </Field>
          )}
          {(!lead || campaignEditable) && data.campaigns.length > 0 && (
            <Choice id="lead-campaign" label="Campaign (optional)" value={campaignId} onChange={setCampaignId} noneLabel="No campaign" options={data.campaigns.map((c) => ({ value: c.id, label: c.name }))} />
          )}
          {!lead && can(viewer.role, 'assign_leads') && (
            <Choice id="lead-owner" label="Telemarketer" value={assignedTo} onChange={setAssignedTo} noneLabel="Unassigned" options={sellers.map((s) => ({ value: s.id, label: s.name }))} />
          )}
        </div>
        <FieldSet>
          <FieldLegend variant="label">Lead form answers</FieldLegend>
          <div className="grid gap-4 md:grid-cols-2">
            <Choice id="lead-readiness" label="Can start" value={readiness} onChange={setReadiness} noneLabel="Not asked" options={opts(READINESS, LABELS.readiness)} />
            <Choice id="lead-afford" label="The fee and their budget" value={affordability} onChange={setAffordability} noneLabel="Not asked" options={opts(AFFORDABILITY, LABELS.affordability)} />
            <Choice id="lead-plan" label="Would pay" value={paymentPlan} onChange={setPaymentPlan} noneLabel="Not asked" options={opts(PAYMENT_PLANS, LABELS.paymentPlan)} />
            <Field>
              <FieldLabel htmlFor="lead-occupation">Occupation</FieldLabel>
              <Input id="lead-occupation" name="occupation" autoComplete="off" placeholder="Student, banker, freelancer…" value={occupation} onChange={(e) => setOccupation(e.target.value)} />
            </Field>
          </div>
        </FieldSet>
        <Field>
          <FieldLabel htmlFor="lead-notes">Notes</FieldLabel>
          <Textarea id="lead-notes" name="notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <FormError result={result} hrefFor={(ref) => `/sales/leads/${ref}`} />
      </FieldGroup>
    </DialogForm>
  )
}

// Record a payment -------------------------------------------------------------

/**
 * The payment fields and their checks, shared by "Record a payment" and by adding someone
 * to a WhatsApp group who has already paid. `read` returns the input, or null and shows
 * what is missing.
 */
export function usePaymentFields(lead: Lead, idPrefix = 'pay') {
  const { data } = useSales()
  const course = data.courses.find((c) => c.id === lead.courseId)
  const [kind, setKind] = useState<PaymentKind>('slot_fee')
  // The slot fee is the course's, set in Settings; only a school fee is typed.
  const fixedAmount = kind === 'slot_fee' ? course?.slotFee ?? null : null
  const [typed, setTyped] = useState('')
  const amount = fixedAmount !== null ? num(fixedAmount) : typed
  const [paidOn, setPaidOn] = useState(todayOn())
  const [reference, setReference] = useState('')
  // A school fee usually follows a slot fee that already named the start date.
  const [startsOn, setStartsOn] = useState(() => feesByLead(data.payments.filter((p) => p.leadId === lead.id)).get(lead.id)?.courseStartsOn ?? '')
  const [touched, setTouched] = useState(false)
  const amountValue = Number(amount.replace(/[,\s₦]/g, ''))
  const badAmount = !Number.isInteger(amountValue) || amountValue <= 0
  const missingStart = kind === 'slot_fee' && !startsOn
  const badReference = isPlaceholderReference(reference)

  const read = (): PaymentInput | null => {
    setTouched(true)
    if (badAmount || badReference || !paidOn || missingStart) return null
    return { leadId: lead.id, kind, amount: amountValue, paidOn, reference, courseStartsOn: startsOn || null }
  }

  const fields = (
    <>
      <Choice
        id={`${idPrefix}-kind`}
        label="What is it for?"
        value={kind}
        onChange={(v) => {
          setKind(v ?? 'slot_fee')
        }}
        options={opts(['slot_fee', 'school_fee'] as const, LABELS.payment)}
      />
      <div className="grid gap-4 md:grid-cols-2">
        <Field data-invalid={touched && badAmount}>
          <FieldLabel htmlFor={`${idPrefix}-amount`}>Amount in naira</FieldLabel>
          {fixedAmount !== null ? (
            <Input id={`${idPrefix}-amount`} value={amount} readOnly disabled className="tabular-nums" />
          ) : (
            <MoneyInput id={`${idPrefix}-amount`} value={amount} onValueChange={setTyped} aria-invalid={touched && badAmount} />
          )}
          <FieldDescription>
            {fixedAmount !== null
              ? 'The slot fee, set in Settings.'
              : touched && badAmount
                ? 'Enter whole naira, for example 10,000.'
                : kind === 'slot_fee'
                  ? 'No slot fee is set for this course in Settings.'
                  : course?.schoolFee
                    ? `Full school fee for ${course.name}: ${money(course.schoolFee)}`
                    : ' '}
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${idPrefix}-date`}>Paid on</FieldLabel>
          <Input id={`${idPrefix}-date`} type="date" max={todayOn()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
        </Field>
      </div>
      <Field data-invalid={touched && badReference}>
        <FieldLabel htmlFor={`${idPrefix}-ref`}>Bank or transfer reference</FieldLabel>
        <Input id={`${idPrefix}-ref`} name="reference" autoComplete="off" value={reference} onChange={(e) => setReference(e.target.value)} aria-invalid={touched && badReference} />
        <FieldDescription>
          {touched && badReference
            ? reference.trim()
              ? 'Type the real reference from the receipt; "null", "n/a" and similar cannot be used.'
              : 'Type the reference from the transfer receipt.'
            : 'A reference already on file is refused, so a payment is never counted twice.'}
        </FieldDescription>
      </Field>
      <Field data-invalid={touched && missingStart}>
        <FieldLabel htmlFor={`${idPrefix}-starts`}>{kind === 'slot_fee' ? 'Course starts on' : 'Course starts on (optional)'}</FieldLabel>
        <Input id={`${idPrefix}-starts`} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} aria-invalid={touched && missingStart} className="md:max-w-56" />
        <FieldDescription>
          {touched && missingStart ? 'Pick the start date of the class this slot fee holds a place in.' : 'School-fee reminders count down to this date.'}
        </FieldDescription>
      </Field>
    </>
  )
  return { fields, read, kind }
}

export function PaymentDialog({ lead, open, onOpenChange }: { lead: Lead; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { run } = useSales()
  const form = usePaymentFields(lead)
  const [result, setResult] = useState<Result<unknown> | null>(null)

  const save = () => {
    const input = form.read()
    if (!input) return
    const r = run((d, ctx) => recordPayment(d, ctx, input))
    setResult(r)
    if (!r.ok) return
    onOpenChange(false)
    saved(`${LABELS.payment[input.kind]} of ${money(input.amount)} recorded`, { description: `From ${lead.name}` })
  }

  return (
    <DialogForm
      open={open}
      onOpenChange={onOpenChange}
      title={`Record a payment from ${lead.name}`}
      description={
        form.kind === 'slot_fee'
          ? 'Record it once you have seen the money arrive. It counts as paid straight away.'
          : 'It counts as revenue once finance checks it against the bank statement.'
      }
      onSubmit={save}
      submitLabel="Record the payment"
    >
      <FieldGroup>
        {form.fields}
        <FormError result={result} hrefFor={(leadId) => `/sales/leads/${leadId}`} />
      </FieldGroup>
    </DialogForm>
  )
}

/**
 * Cancels a payment recorded by mistake. The fix for a wrong lead or amount is to cancel it here
 * and record it again correctly: the bank reference is free again once this one is cancelled.
 */
export function CancelPaymentDialog({ payment, onClose }: { payment: Payment; onClose: () => void }) {
  const { run, data } = useSales()
  const [reason, setReason] = useState('')
  const [result, setResult] = useState<Result<unknown> | null>(null)
  const [touched, setTouched] = useState(false)
  const lead = data.leads.find((l) => l.id === payment.leadId)
  const who = lead?.name ?? 'this lead'
  const missing = !reason.trim()
  const save = () => {
    setTouched(true)
    if (missing) return
    const r = run((d, ctx) => cancelPayment(d, ctx, payment.id, reason))
    setResult(r)
    if (!r.ok) return
    onClose()
    saved(`${LABELS.payment[payment.kind]} of ${money(payment.amount)} cancelled`, {
      description: `It no longer counts for ${who}. If it belongs to someone else or the amount was wrong, record it again on the right lead with the same reference.`,
    })
  }
  return (
    <DialogForm
      open
      onOpenChange={onClose}
      title={`Cancel ${LABELS.payment[payment.kind].toLowerCase()} of ${money(payment.amount)} from ${who}?`}
      description={`Reference ${payment.reference}. It stops counting in revenue and in ${who}'s fees and stage. It stays on record as cancelled, with your reason, and cannot be undone. Its reference can then be used again to record the payment correctly.`}
      onSubmit={save}
      submitLabel="Cancel the payment"
      closeLabel="Keep it"
      destructive
    >
      <FieldGroup>
        <Field data-invalid={touched && missing}>
          <FieldLabel htmlFor="cancel-reason">Why is it being cancelled?</FieldLabel>
          <Textarea
            id="cancel-reason"
            rows={2}
            maxLength={CANCEL_REASON_MAX}
            placeholder="Recorded on the wrong lead, and the amount was wrong"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            aria-invalid={touched && missing}
          />
          <FieldDescription>{touched && missing ? 'Say what was wrong, in a few words.' : "Shown with the payment, in the lead's history and in the audit log."}</FieldDescription>
        </Field>
        <FormError result={result} />
      </FieldGroup>
    </DialogForm>
  )
}

// Mark lost and schedule a follow-up ------------------------------------------------

export function LostDialog({ lead, open, onOpenChange }: { lead: Lead; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { run } = useSales()
  const [reason, setReason] = useState<LossReason | null>(null)
  const [note, setNote] = useState('')
  const [result, setResult] = useState<Result<unknown> | null>(null)
  const [touched, setTouched] = useState(false)
  const save = () => {
    setTouched(true)
    if (!reason) return
    const r = run((d, ctx) => markLost(d, ctx, lead.id, reason, note))
    setResult(r)
    if (!r.ok) return
    onOpenChange(false)
    saved(`${lead.name} marked as lost`, { description: LABELS.loss[reason] })
  }
  return (
    <DialogForm
      open={open}
      onOpenChange={onOpenChange}
      title={`Mark ${lead.name} as lost`}
      description="Their open follow-ups close. You can reactivate them later; this loss stays on record."
      onSubmit={save}
      submitLabel="Mark as lost"
    >
      <FieldGroup>
        <Field data-invalid={touched && !reason}>
          <Choice id="lost-reason" label="Reason" value={reason} onChange={setReason} noneLabel="Choose a reason" options={opts(LOSS_REASONS, LABELS.loss)} />
        </Field>
        <Field>
          <FieldLabel htmlFor="lost-note">Details (optional)</FieldLabel>
          <Textarea id="lost-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <FormError result={result} />
      </FieldGroup>
    </DialogForm>
  )
}

export function FollowUpDialog({ lead, open, onOpenChange }: { lead: Lead; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { run } = useSales()
  const [dueOn, setDueOn] = useState('')
  const [dueTime, setDueTime] = useState('')
  const [note, setNote] = useState('')
  const [result, setResult] = useState<Result<unknown> | null>(null)
  const [touched, setTouched] = useState(false)
  const save = () => {
    setTouched(true)
    if (!dueOn || !dueTime) return
    const r = run((d, ctx) => addFollowUp(d, ctx, lead.id, dueOn, dueTime, note))
    setResult(r)
    if (!r.ok) return
    onOpenChange(false)
    followUpScheduled(`Follow-up with ${lead.name} scheduled`, dueOn, dueTime)
  }
  return (
    <DialogForm
      open={open}
      onOpenChange={onOpenChange}
      title={`Schedule a follow-up with ${lead.name}`}
      description="It shows in the follow-up list of whoever owns this lead."
      onSubmit={save}
      submitLabel="Schedule it"
    >
      <FieldGroup>
        <div className="grid gap-4 md:grid-cols-2">
          <Field data-invalid={touched && !dueOn}>
            <FieldLabel htmlFor="fu-date">Date</FieldLabel>
            <Input id="fu-date" type="date" min={todayOn()} value={dueOn} onChange={(e) => setDueOn(e.target.value)} aria-invalid={touched && !dueOn} />
          </Field>
          <Field data-invalid={touched && !dueTime}>
            <FieldLabel htmlFor="fu-time">At</FieldLabel>
            <Input id="fu-time" type="time" value={dueTime} onChange={(e) => setDueTime(e.target.value)} aria-invalid={touched && !dueTime} />
          </Field>
        </div>
        <FieldDescription>{touched && (!dueOn || !dueTime) ? 'Pick a date and a time.' : REMINDER_HINT}</FieldDescription>
        <Field>
          <FieldLabel htmlFor="fu-note">What to do</FieldLabel>
          <Textarea id="fu-note" rows={2} placeholder="Send the payment plan" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <FormError result={result} />
      </FieldGroup>
    </DialogForm>
  )
}
