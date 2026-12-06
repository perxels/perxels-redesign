import { format, parseISO } from 'date-fns'
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { can } from '@/lib/sales/access'
import { addGroupMember, recordPayment, saveGroup, setAnswer, updateGroupMember, updateLead, type PaymentInput, type Result } from '@/lib/sales/actions'
import { SLOT_FEE_WINDOW_HOURS, feesByLead, slotStatus, type SchoolRow, type SlotStatus } from '@/lib/sales/attention'
import { canSeeLead } from '@/lib/sales/selectors'
import { useSales, useViewer } from '@/lib/sales/store'
import { LABELS, type GroupMember, type Lead, type PaymentKind, type WhatsappGroup } from '@/lib/sales/types'
import { Choice, DialogForm, FormError, usePaymentFields } from './dialogs'
import { saved } from './feedback'
import { dayTime, money } from './format'

// WhatsApp groups: the badges that say where each member stands, and the forms for
// groups and members. A member's phone, location and payments are read from (and
// written to) the lead and its payments; the membership holds only its own facts.

const pill = 'rounded-md border-transparent px-2 font-medium tabular-nums'

/** "5h", "2d 3h": short enough for a badge. */
export function span(ms: number) {
  const hours = Math.floor(ms / 3_600_000)
  if (hours < 1) return `${Math.max(1, Math.round(ms / 60_000))}m`
  if (hours < 48) return `${hours}h`
  const days = Math.floor(hours / 24)
  return `${days}d ${hours % 24}h`
}

export function SlotBadge({ status }: { status: SlotStatus }) {
  switch (status.kind) {
    case 'paid':
      return (
        <Badge variant="outline" className={cn(pill, status.verified ? 'bg-success-soft text-success' : 'bg-warning-soft text-warning')}>
          {status.verified ? 'Slot fee paid' : 'Slot fee to verify'}
        </Badge>
      )
    case 'waiting':
      return (
        <Badge variant="outline" className={cn(pill, 'bg-warning-soft text-warning')}>
          {`${span(status.msLeft)} left to pay`}
        </Badge>
      )
    case 'overdue':
      return (
        <Badge variant="outline" className={cn(pill, 'bg-destructive-soft text-destructive')}>
          {`Overdue ${span(status.msLate)}`}
        </Badge>
      )
  }
}

export function SchoolBadge({ row }: { row: SchoolRow }) {
  const text =
    row.daysToStart === null
      ? `${row.daysSinceSlot} days since slot fee`
      : row.daysToStart < 0
        ? `Started ${-row.daysToStart} day${row.daysToStart === -1 ? '' : 's'} ago`
        : row.daysToStart === 0
          ? 'Starts today'
          : `Starts in ${row.daysToStart} day${row.daysToStart === 1 ? '' : 's'}`
  return (
    <Badge
      variant="outline"
      className={cn(
        pill,
        row.level === 'urgent' && 'bg-destructive-soft text-destructive',
        row.level === 'chase' && 'bg-warning-soft text-warning',
        row.level === 'waiting' && 'bg-info-soft text-info',
      )}
    >
      {text}
    </Badge>
  )
}

// Groups ------------------------------------------------------------------------

export function GroupDialog({ group, onClose, onSaved }: { group?: WhatsappGroup; onClose: () => void; onSaved?: (g: WhatsappGroup) => void }) {
  const { data, run } = useSales()
  const [name, setName] = useState(group?.name ?? '')
  const [courseId, setCourseId] = useState<string | null>(group?.courseId ?? null)
  const [branchId, setBranchId] = useState<string | null>(group?.branchId ?? null)
  const [inviteLink, setInviteLink] = useState(group?.inviteLink ?? '')
  const [touched, setTouched] = useState(false)
  const [result, setResult] = useState<Result<unknown> | null>(null)
  const badLink = !!inviteLink.trim() && !/^https:\/\/\S+$/i.test(inviteLink.trim())

  const save = () => {
    setTouched(true)
    if (!name.trim() || badLink) return
    const r = run((d, ctx) => saveGroup(d, ctx, group?.id ?? null, { name, courseId, branchId, inviteLink }))
    setResult(r)
    if (r.ok) {
      saved(group ? `Changes to ${r.value.name} saved` : `${r.value.name} created`)
      onSaved?.(r.value)
      onClose()
    }
  }

  return (
    <DialogForm
      open
      onOpenChange={onClose}
      title={group ? `Edit ${group.name}` : 'Create a WhatsApp group'}
      description="Mirror the group you made in WhatsApp, so the team can see who joined and who still owes the slot fee."
      onSubmit={save}
      submitLabel={group ? 'Save changes' : 'Create the group'}
    >
      <FieldGroup>
        <Field data-invalid={touched && !name.trim()}>
          <FieldLabel htmlFor="g-name">Group name</FieldLabel>
          <Input id="g-name" autoComplete="off" placeholder="UI/UX January class" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={touched && !name.trim()} />
        </Field>
        <div className="grid gap-4 md:grid-cols-2">
          <Choice id="g-course" label="Course" value={courseId} onChange={setCourseId} noneLabel="Any course" options={data.courses.map((c) => ({ value: c.id, label: c.name }))} />
          <Choice id="g-branch" label="Branch" value={branchId} onChange={setBranchId} noneLabel="Any branch" options={data.branches.map((b) => ({ value: b.id, label: b.name }))} />
        </div>
        <Field data-invalid={touched && badLink}>
          <FieldLabel htmlFor="g-link">Invite link (optional)</FieldLabel>
          <Input id="g-link" type="url" inputMode="url" autoComplete="off" placeholder="https://chat.whatsapp.com/…" value={inviteLink} onChange={(e) => setInviteLink(e.target.value)} aria-invalid={touched && badLink} />
          <FieldDescription>{touched && badLink ? 'Paste the full link, starting with https://' : 'Kept here so anyone on the team can send it to a lead.'}</FieldDescription>
        </Field>
        <FormError result={result} />
      </FieldGroup>
    </DialogForm>
  )
}

// Members --------------------------------------------------------------------------

const toLocalInput = (iso: string) => format(parseISO(iso), "yyyy-MM-dd'T'HH:mm")

/** Picks a lead the viewer can see; leads already in the group are left out. */
function LeadPicker({ exclude, value, onChange }: { exclude: Set<string>; value: Lead | null; onChange: (l: Lead | null) => void }) {
  const { data } = useSales()
  const viewer = useViewer()
  const [query, setQuery] = useState('')
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    const digits = q.replace(/\D/g, '')
    return data.leads
      .filter((l) => canSeeLead(viewer, l) && !l.loss && !exclude.has(l.id))
      .filter((l) => !q || l.name.toLowerCase().includes(q) || (digits.length >= 3 && l.phone.includes(digits)))
      .slice(0, 30)
  }, [data.leads, viewer, exclude, query])

  if (value)
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2">
        <span className="min-w-0">
          <span className="block truncate font-medium">{value.name}</span>
          <span className="block text-sm text-muted-foreground tabular-nums">{value.phone}</span>
        </span>
        <button type="button" className="text-sm text-brand underline-offset-4 hover:underline" onClick={() => onChange(null)}>
          Change
        </button>
      </div>
    )
  return (
    <Command shouldFilter={false} className="rounded-lg border">
      <CommandInput placeholder="Search leads by name or phone" value={query} onValueChange={setQuery} />
      <CommandList className="max-h-56">
        <CommandEmpty>No lead matches. Add them on the leads page first.</CommandEmpty>
        <CommandGroup>
          {matches.map((l) => (
            <CommandItem key={l.id} value={l.id} onSelect={() => onChange(l)}>
              <span className="min-w-0 flex-1 truncate">{l.name}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{l.phone}</span>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  )
}

type ReadPayment = () => PaymentInput | null

/**
 * Payment fields for a lead, mounted only once a lead is chosen so they start from that
 * lead's course. The parent reads them through `reader` when the form is saved.
 */
function PaymentNow({ lead, reader, onKind }: { lead: Lead; reader: MutableRefObject<ReadPayment | null>; onKind: (kind: PaymentKind) => void }) {
  const form = usePaymentFields(lead, 'member-pay')
  useEffect(() => onKind(form.kind), [form.kind, onKind])
  useEffect(() => {
    reader.current = form.read
  })
  useEffect(
    () => () => {
      reader.current = null
    },
    [reader],
  )
  return <>{form.fields}</>
}

/**
 * Adds a lead to a group, or edits a membership. Phone and payment status are read from the
 * lead; changing the location updates the lead itself; a payment ticked here is recorded as an
 * ordinary payment (see recordPayment), so it appears everywhere payments do.
 */
export function MemberDialog({
  group,
  groups,
  lead: fixedLead,
  member,
  onClose,
}: {
  /** The group, when adding from a group page or editing. */
  group?: WhatsappGroup
  /** Live groups to choose from, when adding from a lead's profile. */
  groups?: WhatsappGroup[]
  lead?: Lead
  member?: GroupMember
  onClose: () => void
}) {
  const { data, run } = useSales()
  const viewer = useViewer()
  const [lead, setLead] = useState<Lead | null>(fixedLead ?? null)
  const [groupId, setGroupId] = useState<string | null>(group?.id ?? null)
  const [branchId, setBranchId] = useState<string | null>(fixedLead?.branchId ?? null)
  const [joinedAt, setJoinedAt] = useState(toLocalInput(member?.joinedAt ?? new Date().toISOString()))
  const [leadComment, setLeadComment] = useState(member?.leadComment ?? '')
  const [staffNote, setStaffNote] = useState(member?.staffNote ?? '')
  const [joinReason, setJoinReason] = useState<string | null>(fixedLead?.joinReasonId ?? null)
  const [paying, setPaying] = useState(false)
  const [payKind, setPayKind] = useState<PaymentKind>('slot_fee')
  const readPayment = useRef<ReadPayment | null>(null)
  const [touched, setTouched] = useState(false)
  const [result, setResult] = useState<Result<unknown> | null>(null)

  const inGroup = useMemo(
    () => new Set(data.groupMembers.filter((m) => m.groupId === groupId && !m.leftAt).map((m) => m.leadId)),
    [data.groupMembers, groupId],
  )
  const fees = lead ? feesByLead(data.payments.filter((p) => p.leadId === lead.id)).get(lead.id) : undefined
  const joinedIso = joinedAt ? new Date(joinedAt).toISOString() : null
  const badJoin = !joinedIso || Number.isNaN(Date.parse(joinedIso)) || Date.parse(joinedIso) > Date.now() + 60_000
  const slot = lead && joinedIso && !badJoin ? slotStatus(joinedIso, fees, Date.now()) : null
  const canPay = can(viewer.role, 'record_payment')
  // Asked of everyone joining, so the chart covers every student; not saying is an answer too.
  // Memberships from before the question are edited without it.
  const missingReason = !member && !joinReason
  const reasonChoices = data.answerOptions
    .filter((o) => o.question === 'join_reason' && (!o.hidden || o.id === lead?.joinReasonId))
    .map((o) => ({ value: o.id, label: o.label }))

  const pickLead = (l: Lead | null) => {
    setLead(l)
    setBranchId(l?.branchId ?? null)
    setJoinReason(l?.joinReasonId ?? null)
    setPaying(false)
  }

  const save = () => {
    setTouched(true)
    if (!lead || !groupId || badJoin || !joinedIso || missingReason) return
    const payment = paying ? readPayment.current?.() ?? null : null
    if (paying && !payment) return
    const r = run((d, ctx): Result<unknown> => {
      if (branchId !== lead.branchId) {
        const moved = updateLead(d, ctx, lead.id, { branchId })
        if (!moved.ok) return moved
      }
      if (joinReason) {
        const answered = setAnswer(d, ctx, lead.id, 'join_reason', joinReason)
        if (!answered.ok) return answered
      }
      const saved = member
        ? updateGroupMember(d, ctx, member.id, { joinedAt: joinedIso, leadComment, staffNote })
        : addGroupMember(d, ctx, groupId, lead.id, { joinedAt: joinedIso, leadComment, staffNote })
      if (!saved.ok || !payment) return saved
      return recordPayment(d, ctx, payment)
    })
    setResult(r)
    if (!r.ok) return
    onClose()
    const groupName = group?.name ?? data.groups.find((g) => g.id === groupId)?.name ?? 'the group'
    saved(member ? `Changes to ${lead.name} saved` : `${lead.name} added to ${groupName}`, {
      description: payment ? `${LABELS.payment[payment.kind]} of ${money(payment.amount)} recorded` : undefined,
    })
  }

  const title = member && lead ? `${lead.name} in ${group?.name ?? 'the group'}` : group ? `Add someone to ${group.name}` : `Add ${lead?.name ?? 'a lead'} to a WhatsApp group`

  return (
    <DialogForm open onOpenChange={onClose} title={title} description={`They have ${SLOT_FEE_WINDOW_HOURS} hours from joining to pay the slot fee.`} onSubmit={save} submitLabel={member ? 'Save changes' : 'Add to the group'} wide>
      <FieldGroup>
        {!group && groups && (
          <Field data-invalid={touched && !groupId}>
            <Choice id="m-group" label="Group" value={groupId} onChange={setGroupId} noneLabel="Choose a group" options={groups.map((g) => ({ value: g.id, label: g.name }))} />
            {groups.length === 0 && <FieldDescription>No groups yet. Create one on the WhatsApp groups page.</FieldDescription>}
          </Field>
        )}
        {!fixedLead && (
          <Field data-invalid={touched && !lead}>
            <FieldLabel>Lead</FieldLabel>
            <LeadPicker exclude={inGroup} value={lead} onChange={pickLead} />
          </Field>
        )}
        {lead && (
          <>
            <div className="grid gap-4 md:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="m-phone">WhatsApp number</FieldLabel>
                <Input id="m-phone" value={lead.phone} readOnly disabled className="tabular-nums" />
                <FieldDescription>From the lead&apos;s profile.</FieldDescription>
              </Field>
              <Field>
                <Choice id="m-branch" label="Location they chose" value={branchId} onChange={setBranchId} noneLabel="Not decided" options={data.branches.map((b) => ({ value: b.id, label: b.name }))} />
                <FieldDescription>Saved on the lead, so it changes everywhere.</FieldDescription>
              </Field>
              <Field data-invalid={touched && badJoin}>
                <FieldLabel htmlFor="m-joined">Joined the group</FieldLabel>
                <Input id="m-joined" type="datetime-local" max={toLocalInput(new Date().toISOString())} value={joinedAt} onChange={(e) => setJoinedAt(e.target.value)} aria-invalid={touched && badJoin} />
                <FieldDescription>{touched && badJoin ? 'Pick when they joined; it cannot be in the future.' : 'Change it if they joined before you logged it.'}</FieldDescription>
              </Field>
              <Field data-invalid={touched && missingReason}>
                <Choice id="m-join-reason" label="Why did this person choose Perxels?" value={joinReason} onChange={setJoinReason} noneLabel="Choose the main reason" options={reasonChoices} />
                <FieldDescription>{touched && missingReason ? 'Pick their main reason. If they gave none, pick the answer for that.' : 'Their main reason. Saved on the lead.'}</FieldDescription>
              </Field>
              <FieldSet>
                <FieldLegend variant="label">Fees so far</FieldLegend>
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 text-sm">
                  <dt className="text-muted-foreground">Slot fee</dt>
                  <dd>{slot ? <SlotBadge status={slot} /> : '—'}</dd>
                  <dt className="text-muted-foreground">School fee</dt>
                  <dd>{fees?.school ? (fees.school === 'verified' ? 'Paid' : 'Paid, to verify') : 'Not paid'}</dd>
                  {slot?.kind !== 'paid' && slot && (
                    <>
                      <dt className="text-muted-foreground">Due by</dt>
                      <dd className="tabular-nums">{dayTime(slot.dueAt)}</dd>
                    </>
                  )}
                </dl>
              </FieldSet>
            </div>
            {canPay && (
              <Field orientation="horizontal">
                <Checkbox id="m-paying" checked={paying} onCheckedChange={(c) => setPaying(c === true)} />
                <Label htmlFor="m-paying" className="font-normal">
                  They have paid: record the payment now
                </Label>
              </Field>
            )}
            {paying && (
              <FieldSet className="rounded-lg border p-4">
                <FieldLegend variant="label">{`Payment from ${lead.name}`}</FieldLegend>
                <PaymentNow key={lead.id} lead={lead} reader={readPayment} onKind={setPayKind} />
              </FieldSet>
            )}
            {/* Notes explain why someone has not paid yet; a slot fee paid now leaves nothing to explain. */}
            {!(paying && payKind === 'slot_fee') && (
              <>
                <Field>
                  <FieldLabel htmlFor="m-lead-comment">What they said</FieldLabel>
                  <Textarea id="m-lead-comment" rows={2} placeholder="Will pay on Friday after salary" value={leadComment} onChange={(e) => setLeadComment(e.target.value)} />
                </Field>
                <Field>
                  <FieldLabel htmlFor="m-staff-note">{`${LABELS.role.sales} note (optional)`}</FieldLabel>
                  <Textarea id="m-staff-note" rows={2} placeholder="Sent the account details; follow up tomorrow" value={staffNote} onChange={(e) => setStaffNote(e.target.value)} />
                </Field>
              </>
            )}
          </>
        )}
        <FormError result={result} hrefFor={(ref) => (data.groupMembers.some((m) => m.id === ref) ? `/sales/leads/groups/${groupId}` : `/sales/leads/${ref}`)} />
      </FieldGroup>
    </DialogForm>
  )
}
