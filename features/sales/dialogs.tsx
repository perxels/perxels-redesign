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
import { Textarea } from '@/components/ui/textarea'
import { can } from '@/lib/sales/access'
import {
  ERROR_TEXT,
  addFollowUp,
  addLead,
  findExistingLead,
  logCall,
  markLost,
  recordPayment,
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
  type Affordability,
  type CallOutcome,
  type Lead,
  type LossReason,
  type ManualStage,
  type PaymentKind,
  type PaymentPlan,
  type Readiness,
  type Source,
  type Temperature,
} from '@/lib/sales/types'
import { todayOn } from './format'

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
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  title: string
  description: string
  children: ReactNode
  onSubmit: () => void
  submitLabel: string
  wide?: boolean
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
              Cancel
            </Button>
            <Button type="submit">{submitLabel}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export const opts = <T extends string>(values: readonly T[], labels: Record<T, string>) => values.map((v) => ({ value: v, label: labels[v] }))

// Log a call ----------------------------------------------------------------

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
  const { run } = useSales()
  const [outcome, setOutcome] = useState<CallOutcome>('answered')
  const [outcomeDetail, setOutcomeDetail] = useState('')
  const [note, setNote] = useState('')
  const [stage, setStage] = useState<ManualStage | null>(null)
  const [temperature, setTemperature] = useState<Temperature | null>(lead.temperature)
  const [next, setNext] = useState<'follow_up' | 'none' | 'lost'>('follow_up')
  const [followUpOn, setFollowUpOn] = useState('')
  const [reason, setReason] = useState<LossReason | null>(null)
  const [result, setResult] = useState<Result<unknown> | null>(null)
  const [touched, setTouched] = useState(false)

  const missingDate = next === 'follow_up' && !followUpOn
  const missingReason = next === 'lost' && !reason
  const missingDetail = outcome === 'other' && !outcomeDetail.trim()

  const save = () => {
    setTouched(true)
    if (missingDate || missingReason || missingDetail) return
    const r = run((d, ctx) =>
      logCall(d, ctx, {
        leadId: lead.id,
        outcome,
        outcomeDetail,
        note,
        stage,
        temperature,
        followUpOn: next === 'follow_up' ? followUpOn : null,
        completesFollowUpId: followUpId,
        lost: next === 'lost' && reason ? { reason, note } : null,
      }),
    )
    setResult(r)
    if (r.ok) onOpenChange(false)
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
          <RadioGroup value={outcome} onValueChange={(v) => setOutcome(v as CallOutcome)} className="grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-3">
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
        <Field>
          <FieldLabel htmlFor="call-note">What did they say?</FieldLabel>
          <Textarea id="call-note" name="note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} />
        </Field>
        <div className="grid gap-4 md:grid-cols-2">
          <Choice
            id="call-stage"
            label="Have they moved on?"
            value={stage}
            onChange={setStage}
            noneLabel="No change"
            options={[
              { value: 'contacted', label: 'Spoke with them' },
              { value: 'whatsapp', label: 'Joined the WhatsApp group' },
            ]}
          />
          <Choice id="call-temp" label="How warm are they?" value={temperature} onChange={setTemperature} noneLabel="Not sure yet" options={opts(['hot', 'warm', 'cold'] as const, LABELS.temperature)} />
        </div>
        <FieldSet>
          <FieldLegend variant="label">Next step</FieldLegend>
          <RadioGroup value={next} onValueChange={(v) => setNext(v as typeof next)} className="flex flex-wrap gap-x-6 gap-y-3">
            {(
              [
                ['follow_up', 'Follow up on a date'],
                ['none', 'Nothing scheduled'],
                ['lost', 'Mark as lost'],
              ] as const
            ).map(([v, l]) => (
              <Field key={v} orientation="horizontal">
                <RadioGroupItem value={v} id={`next-${v}`} />
                <Label htmlFor={`next-${v}`} className="font-normal">
                  {l}
                </Label>
              </Field>
            ))}
          </RadioGroup>
        </FieldSet>
        {next === 'follow_up' && (
          <Field data-invalid={touched && missingDate}>
            <FieldLabel htmlFor="call-follow">Follow up on</FieldLabel>
            <Input
              id="call-follow"
              type="date"
              min={todayOn()}
              value={followUpOn}
              onChange={(e) => setFollowUpOn(e.target.value)}
              aria-invalid={touched && missingDate}
              className="md:max-w-56"
            />
            <FieldDescription>{touched && missingDate ? 'Pick a date, or choose "Nothing scheduled".' : 'It lands in their follow-up list on that day.'}</FieldDescription>
          </Field>
        )}
        {next === 'lost' && (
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

  // Caught while typing, so nobody fills the whole form for a person who is already on file.
  const samePhone = lead ? null : findExistingLead(data, phone, null)
  const already = lead ? null : samePhone ?? findExistingLead(data, null, email)

  const save = () => {
    setTouched(true)
    if (already) return
    if (!name.trim() || (!lead && (!phone.trim() || !source))) return
    if (lead) {
      const r = run((d, ctx) => updateLead(d, ctx, lead.id, {
          name,
          email: email.trim() || null,
          courseId,
          branchId,
          notes,
          readiness,
          affordability,
          paymentPlan,
          occupation: occupation.trim() || null,
        }),)
      setResult(r)
      if (r.ok) onOpenChange(false)
      return
    }
    const r = run((d, ctx) =>
      addLead(d, ctx, {
        name,
        phone,
        email: email || null,
        courseId,
        branchId,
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
      onCreated?.(r.value)
    }
  }

  const sellers = data.staff.filter((s) => s.active && s.role === 'sales')
  return (
    <DialogForm
      open={open}
      onOpenChange={onOpenChange}
      title={lead ? `Edit ${lead.name}` : 'Add a lead'}
      description={lead ? 'The original source and campaign stay as they were recorded.' : 'One person, one profile. A number already on file opens that profile instead.'}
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
          <Choice id="lead-branch" label="Preferred branch" value={branchId} onChange={setBranchId} noneLabel="Not decided" options={data.branches.map((b) => ({ value: b.id, label: b.name }))} />
          {!lead && (
            <Field data-invalid={touched && !source}>
              <Choice id="lead-source" label="Where did they find us?" value={source} onChange={setSource} noneLabel="Choose a source" options={opts(SOURCES, LABELS.source)} />
            </Field>
          )}
          {!lead && data.campaigns.length > 0 && (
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
  const [amount, setAmount] = useState(course?.slotFee ? String(course.slotFee) : '')
  const [paidOn, setPaidOn] = useState(todayOn())
  const [reference, setReference] = useState('')
  // A school fee usually follows a slot fee that already named the start date.
  const [startsOn, setStartsOn] = useState(() => feesByLead(data.payments.filter((p) => p.leadId === lead.id)).get(lead.id)?.courseStartsOn ?? '')
  const [touched, setTouched] = useState(false)
  const amountValue = Number(amount.replace(/[,\s₦]/g, ''))
  const badAmount = !Number.isInteger(amountValue) || amountValue <= 0
  const missingStart = kind === 'slot_fee' && !startsOn

  const read = (): PaymentInput | null => {
    setTouched(true)
    if (badAmount || !reference.trim() || !paidOn || missingStart) return null
    return { leadId: lead.id, kind, amount: amountValue, paidOn, reference, courseStartsOn: startsOn || null }
  }

  const fields = (
    <>
      <Choice
        id={`${idPrefix}-kind`}
        label="What is it for?"
        value={kind}
        onChange={(v) => {
          const next = v ?? 'slot_fee'
          setKind(next)
          const fee = next === 'slot_fee' ? course?.slotFee : null
          if (fee) setAmount(String(fee))
        }}
        options={opts(['slot_fee', 'school_fee'] as const, LABELS.payment)}
      />
      <div className="grid gap-4 md:grid-cols-2">
        <Field data-invalid={touched && badAmount}>
          <FieldLabel htmlFor={`${idPrefix}-amount`}>Amount in naira</FieldLabel>
          <Input id={`${idPrefix}-amount`} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={touched && badAmount} />
          <FieldDescription>{touched && badAmount ? 'Enter whole naira, for example 10000.' : kind === 'school_fee' && course?.schoolFee ? `Full school fee for ${course.name}: ₦${course.schoolFee.toLocaleString('en-NG')}` : ' '}</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${idPrefix}-date`}>Paid on</FieldLabel>
          <Input id={`${idPrefix}-date`} type="date" max={todayOn()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
        </Field>
      </div>
      <Field data-invalid={touched && !reference.trim()}>
        <FieldLabel htmlFor={`${idPrefix}-ref`}>Bank or transfer reference</FieldLabel>
        <Input id={`${idPrefix}-ref`} name="reference" autoComplete="off" value={reference} onChange={(e) => setReference(e.target.value)} aria-invalid={touched && !reference.trim()} />
        <FieldDescription>A reference already on file is refused, so a payment is never counted twice.</FieldDescription>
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
  return { fields, read }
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
    if (r.ok) onOpenChange(false)
  }

  return (
    <DialogForm
      open={open}
      onOpenChange={onOpenChange}
      title={`Record a payment from ${lead.name}`}
      description="It counts as revenue once finance checks it against the bank statement."
      onSubmit={save}
      submitLabel="Record the payment"
    >
      <FieldGroup>
        {form.fields}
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
    if (r.ok) onOpenChange(false)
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
  const [note, setNote] = useState('')
  const [result, setResult] = useState<Result<unknown> | null>(null)
  const [touched, setTouched] = useState(false)
  const save = () => {
    setTouched(true)
    if (!dueOn) return
    const r = run((d, ctx) => addFollowUp(d, ctx, lead.id, dueOn, note))
    setResult(r)
    if (r.ok) onOpenChange(false)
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
        <Field data-invalid={touched && !dueOn}>
          <FieldLabel htmlFor="fu-date">Date</FieldLabel>
          <Input id="fu-date" type="date" min={todayOn()} value={dueOn} onChange={(e) => setDueOn(e.target.value)} aria-invalid={touched && !dueOn} className="md:max-w-56" />
        </Field>
        <Field>
          <FieldLabel htmlFor="fu-note">What to do</FieldLabel>
          <Textarea id="fu-note" rows={2} placeholder="Send the payment plan" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <FormError result={result} />
      </FieldGroup>
    </DialogForm>
  )
}
