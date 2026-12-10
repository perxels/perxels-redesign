import { can, type Capability } from './access'
import { BODY_MAX, DAILY_EMAIL_LIMIT, MAX_TEMPLATES, NAME_MAX, SUBJECT_MAX, oneLine, unknownPlaceholders } from './email'
import { normalizePhone } from './phone'
import { TIME } from './reminders'
import { canSeeLead, deriveStage, findDuplicatePayment, verifiedTotals } from './selectors'
import {
  LABELS,
  type Affordability,
  type Activity,
  type AuditEntry,
  type AnswerOption,
  type AnswerQuestion,
  type CallOutcome,
  type CrmData,
  type CrmEvent,
  type EmailTemplate,
  type Expense,
  type Campaign,
  type GroupMember,
  type Lead,
  type LossReason,
  type ManualStage,
  type Payment,
  type PaymentKind,
  type PaymentPlan,
  type Readiness,
  type Registration,
  type Role,
  type Source,
  type Staff,
  type Temperature,
  type Touchpoint,
  type WhatsappGroup,
} from './types'

// Mutations. Each takes a draft the store has already cloned, so mutating it
// in place is safe; the store commits the draft only when the result is ok and
// then saves the changed rows to Supabase. These checks give instant feedback;
// the database's row-level security enforces the same rules for real.

export type ErrorCode =
  | 'forbidden'
  | 'not_found'
  | 'invalid_phone'
  | 'invalid'
  | 'duplicate_lead'
  | 'duplicate_payment'
  | 'duplicate_reference'
  | 'placeholder_reference'
  | 'duplicate_email'
  | 'not_lost'
  | 'already_cancelled'
  | 'already_registered'
  | 'event_has_attendees'
  | 'already_in_group'
  | 'stale'
  | 'save_failed'
  | 'load_failed'
  | 'invalid_login'
  | 'inactive'
  | 'weak_password'
  | 'template_limit'
  | 'unknown_placeholder'
  | 'daily_limit'
  | 'email_not_configured'
  | 'email_failed'

export type Result<T = undefined> =
  | { ok: true; value: T }
  | { ok: false; code: ErrorCode; ref?: string }

const ok = <T>(value: T): Result<T> => ({ ok: true, value })
const fail = (code: ErrorCode, ref?: string): Result<never> => ({ ok: false, code, ref })

export interface Ctx {
  actor: Staff
  now: string
}

const id = () => crypto.randomUUID()

function guard(ctx: Ctx, cap: Capability) {
  return can(ctx.actor.role, cap)
}

// Audit details are read as text in Team > Audit, so amounts are written grouped: ₦10,000.
const naira = (n: number) => `₦${n.toLocaleString('en-NG')}`

function audit(d: CrmData, ctx: Ctx, entity: AuditEntry['entity'], entityId: string, action: string, detail: string) {
  d.audit.unshift({ id: id(), at: ctx.now, by: ctx.actor.id, entity, entityId, action, detail })
}

function activity(d: CrmData, ctx: Ctx, leadId: string, kind: Activity['kind'], text: string) {
  d.activities.push({ id: id(), leadId, at: ctx.now, by: ctx.actor.id, kind, text })
}

function visibleLead(d: CrmData, ctx: Ctx, leadId: string): Lead | null {
  const lead = d.leads.find((l) => l.id === leadId)
  return lead && canSeeLead(ctx.actor, lead) ? lead : null
}

export function findLeadByPhone(d: CrmData, phone: string): Lead | null {
  const norm = normalizePhone(phone)
  return norm ? d.leads.find((l) => l.phone === norm) ?? null : null
}

const sameEmail = (a: string | null, b: string | null) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * The profile this person already has: same phone, or failing that the same email (people
 * fill the form again from another number). Only leads in `d` are checked; a telemarketer's
 * data holds only their own, and the database's unique phone catches the rest.
 */
export function findExistingLead(d: CrmData, phone: string | null, email: string | null): Lead | null {
  const byPhone = phone ? findLeadByPhone(d, phone) : null
  return byPhone ?? (email?.trim() ? d.leads.find((l) => sameEmail(l.email, email)) ?? null : null)
}

// Leads -------------------------------------------------------------------

export interface LeadInput {
  name: string
  phone: string
  email: string | null
  courseId: string | null
  branchId: string | null
  /** Omitted or null: no class agreed yet. Must be one of `branchId`'s classes. */
  classId?: string | null
  source: Source
  campaignId: string | null
  assignedTo: string | null
  cohort: string | null
  enquiredAt: string
  notes: string
  readiness: Readiness | null
  affordability: Affordability | null
  paymentPlan: PaymentPlan | null
  occupation: string | null
}

const TEMPERATURE_FOR: Record<Readiness, Temperature> = { immediately: 'hot', two_weeks: 'warm', one_month: 'cold' }

/**
 * A new lead's starting temperature from how soon they said they can start. Telemarketers
 * overrule it after the first call; later readiness edits leave their judgement alone.
 */
export const startingTemperature = (readiness: Readiness | null): Temperature | null => (readiness ? TEMPERATURE_FOR[readiness] : null)

/** One person, one profile: a phone or email already on file is refused with the existing lead's id. */
export function addLead(d: CrmData, ctx: Ctx, input: LeadInput): Result<Lead> {
  const phone = normalizePhone(input.phone)
  if (!phone) return fail('invalid_phone')
  if (!input.name.trim()) return fail('invalid')
  const classId = input.classId ?? null
  if (!classFits(d, input.branchId, classId)) return fail('invalid')
  const existing = findExistingLead(d, phone, input.email)
  if (existing) return fail('duplicate_lead', existing.id)
  // A telemarketer adding a lead owns it, or they could never see it again.
  const assignedTo = ctx.actor.role === 'sales' ? ctx.actor.id : input.assignedTo
  const lead: Lead = {
    id: id(),
    name: input.name.trim(),
    phone,
    email: input.email?.trim() || null,
    courseId: input.courseId,
    branchId: input.branchId,
    classId,
    source: input.source,
    campaignId: input.campaignId,
    touchpoints: [],
    assignedTo,
    manualStage: 'enquiry',
    status: null,
    objectionId: null,
    joinReasonId: null,
    temperature: startingTemperature(input.readiness),
    readiness: input.readiness,
    affordability: input.affordability,
    paymentPlan: input.paymentPlan,
    occupation: input.occupation?.trim() || null,
    cohort: input.cohort,
    enquiredAt: input.enquiredAt,
    createdAt: ctx.now,
    loss: null,
    lossHistory: [],
    notes: input.notes.trim(),
  }
  d.leads.push(lead)
  activity(d, ctx, lead.id, 'created', `Enquiry from ${LABELS.source[lead.source]}`)
  return ok(lead)
}

export type LeadPatch = Partial<
  Pick<Lead, 'name' | 'email' | 'courseId' | 'branchId' | 'classId' | 'cohort' | 'notes' | 'readiness' | 'affordability' | 'paymentPlan' | 'occupation'>
>

export function updateLead(d: CrmData, ctx: Ctx, leadId: string, patch: LeadPatch): Result {
  const lead = visibleLead(d, ctx, leadId)
  if (!lead) return fail('not_found')
  if (patch.name !== undefined && !patch.name.trim()) return fail('invalid')
  const branchId = patch.branchId !== undefined ? patch.branchId : lead.branchId
  // A new branch drops a class that belongs to the old one, wherever the branch is changed from.
  const classId = patch.classId !== undefined ? patch.classId : classFits(d, branchId, lead.classId) ? lead.classId : null
  if (!classFits(d, branchId, classId)) return fail('invalid')
  Object.assign(lead, patch, { classId })
  return ok(undefined)
}

/** No class, or a class of that branch: the same rule as leads_class_fkey in the database. */
const classFits = (d: CrmData, branchId: string | null, classId: string | null) =>
  classId === null || d.classes.some((c) => c.id === classId && c.branchId === branchId)

const ANSWER_FIELD = { objection: 'objectionId', join_reason: 'joinReasonId' } as const satisfies Record<AnswerQuestion, keyof Lead>
const ANSWER_HISTORY: Record<AnswerQuestion, string> = { objection: 'Not joined yet because', join_reason: 'Chose Perxels for' }

function offeredAnswer(d: CrmData, lead: Lead, question: AnswerQuestion, optionId: string): AnswerOption | null {
  const option = d.answerOptions.find((o) => o.id === optionId && o.question === question)
  return option && (!option.hidden || lead[ANSWER_FIELD[question]] === optionId) ? option : null
}

/**
 * Records a lead's answer to one of the two questions, with a line in its history when it
 * changes. A hidden answer is refused unless it is already the lead's, so editing a lead never
 * forces a new answer on it.
 */
export function setAnswer(d: CrmData, ctx: Ctx, leadId: string, question: AnswerQuestion, optionId: string): Result {
  const lead = visibleLead(d, ctx, leadId)
  if (!lead) return fail('not_found')
  const option = offeredAnswer(d, lead, question, optionId)
  if (!option) return fail('invalid')
  const field = ANSWER_FIELD[question]
  if (lead[field] === optionId) return ok(undefined)
  lead[field] = optionId
  activity(d, ctx, lead.id, 'status', `${ANSWER_HISTORY[question]}: ${option.label}`)
  return ok(undefined)
}

export function assignLead(d: CrmData, ctx: Ctx, leadId: string, staffId: string | null): Result {
  if (!guard(ctx, 'assign_leads')) return fail('forbidden')
  const lead = visibleLead(d, ctx, leadId)
  if (!lead) return fail('not_found')
  const to = staffId ? d.staff.find((s) => s.id === staffId) : null
  if (staffId && !to) return fail('not_found')
  lead.assignedTo = staffId
  activity(d, ctx, leadId, 'assigned', to ? `Assigned to ${to.name}` : 'Unassigned')
  audit(d, ctx, 'lead', leadId, 'assigned', to ? to.name : 'nobody')
  return ok(undefined)
}

/**
 * Corrects the campaign a lead is credited to (say, one picked wrongly or forgotten at import).
 * Marketers are paid on these counts, so the change is admin-only and lands in both the lead's
 * history and the audit log with the old and new campaign.
 */
export function setLeadCampaign(d: CrmData, ctx: Ctx, leadId: string, campaignId: string | null): Result {
  if (!guard(ctx, 'change_campaign')) return fail('forbidden')
  const lead = visibleLead(d, ctx, leadId)
  if (!lead) return fail('not_found')
  const to = campaignId ? d.campaigns.find((c) => c.id === campaignId) : null
  if (campaignId && !to) return fail('not_found')
  if (lead.campaignId === campaignId) return ok(undefined)
  const from = d.campaigns.find((c) => c.id === lead.campaignId)?.name ?? 'no campaign'
  lead.campaignId = campaignId
  const change = `${from} to ${to ? to.name : 'no campaign'}`
  activity(d, ctx, leadId, 'campaign', `Campaign changed from ${change}`)
  audit(d, ctx, 'lead', leadId, 'campaign', change)
  return ok(undefined)
}

export function setStage(d: CrmData, ctx: Ctx, leadId: string, stage: ManualStage): Result {
  const lead = visibleLead(d, ctx, leadId)
  if (!lead) return fail('not_found')
  if (lead.manualStage === stage) return ok(undefined)
  const from = lead.manualStage
  lead.manualStage = stage
  activity(d, ctx, leadId, 'stage', `Moved to ${LABELS.stage[stage]}`)
  audit(d, ctx, 'lead', leadId, 'stage', `${from} to ${stage}`)
  return ok(undefined)
}

export function setTemperature(d: CrmData, ctx: Ctx, leadId: string, t: Temperature | null): Result {
  const lead = visibleLead(d, ctx, leadId)
  if (!lead) return fail('not_found')
  if (lead.temperature === t) return ok(undefined)
  lead.temperature = t
  activity(d, ctx, leadId, 'temperature', t ? `Marked ${LABELS.temperature[t].toLowerCase()}` : 'Temperature cleared')
  return ok(undefined)
}

/** A repeat enquiry: the original source stays, the new contact is recorded beside it. */
export function addTouchpoint(d: CrmData, ctx: Ctx, leadId: string, tp: Touchpoint): Result {
  const lead = d.leads.find((l) => l.id === leadId)
  if (!lead) return fail('not_found')
  lead.touchpoints.push(tp)
  activity(d, ctx, leadId, 'touchpoint', `Came back through ${LABELS.source[tp.source]}${tp.note ? `: ${tp.note}` : ''}`)
  return ok(undefined)
}

export function addNote(d: CrmData, ctx: Ctx, leadId: string, text: string): Result {
  if (!visibleLead(d, ctx, leadId)) return fail('not_found')
  if (!text.trim()) return fail('invalid')
  activity(d, ctx, leadId, 'note', text.trim())
  return ok(undefined)
}

// Loss and recovery ----------------------------------------------------------

export function markLost(d: CrmData, ctx: Ctx, leadId: string, reason: LossReason, note: string): Result {
  const lead = visibleLead(d, ctx, leadId)
  if (!lead) return fail('not_found')
  const course = d.courses.find((c) => c.id === lead.courseId)
  const paid = verifiedTotals(d.payments.filter((p) => p.leadId === leadId)).get(leadId)
  lead.loss = { reason, note: note.trim(), at: ctx.now, stage: deriveStage(lead, paid, course), by: ctx.actor.id }
  // Open follow-ups on a lost lead would sit in "overdue" forever and skew compliance.
  d.followUps = d.followUps.filter((f) => f.leadId !== leadId || f.doneAt)
  activity(d, ctx, leadId, 'lost', `Lost: ${LABELS.loss[reason]}${note.trim() ? `. ${note.trim()}` : ''}`)
  audit(d, ctx, 'lead', leadId, 'lost', reason)
  return ok(undefined)
}

/** Reactivating keeps the loss on record so recovery reports can show what was overturned. */
export function recoverLead(d: CrmData, ctx: Ctx, leadId: string): Result {
  const lead = visibleLead(d, ctx, leadId)
  if (!lead) return fail('not_found')
  if (!lead.loss) return fail('not_lost')
  lead.lossHistory.push({ ...lead.loss, recoveredAt: ctx.now, recoveredBy: ctx.actor.id })
  lead.loss = null
  activity(d, ctx, leadId, 'recovered', 'Reactivated')
  audit(d, ctx, 'lead', leadId, 'recovered', '')
  return ok(undefined)
}

// Calls and follow-ups --------------------------------------------------------

export interface CallInput {
  leadId: string
  outcome: CallOutcome
  /** Required when the outcome is 'other'; ignored otherwise. */
  outcomeDetail: string
  note: string
  /** An `objection` answer, only after a conversation ('answered') like `temperature`; other outcomes are refused with either set. */
  objectionId: string | null
  temperature: Temperature | null
  followUpOn: string | null
  /** HH:MM on `followUpOn`; required with it, since every follow-up gets a reminder. */
  followUpTime: string | null
  /** The follow-up this call answers; it is closed when the call is logged. */
  completesFollowUpId: string | null
  lost: { reason: LossReason; note: string } | null
}

export function logCall(d: CrmData, ctx: Ctx, input: CallInput): Result {
  const lead = visibleLead(d, ctx, input.leadId)
  if (!lead) return fail('not_found')
  const outcomeDetail = input.outcome === 'other' ? input.outcomeDetail.trim() : ''
  if (input.outcome === 'other' && !outcomeDetail) return fail('invalid')
  // Where a lead stands and how warm they are can only be learnt by talking to them.
  if (input.outcome !== 'answered' && (input.objectionId || input.temperature)) return fail('invalid')
  if (input.objectionId && !offeredAnswer(d, lead, 'objection', input.objectionId)) return fail('invalid')
  // They asked to be called back, so the call back has to land in someone's follow-up list.
  if (input.outcome === 'callback_requested' && (!input.followUpOn || input.lost)) return fail('invalid')
  if (input.followUpOn && !input.lost && !input.followUpTime) return fail('invalid')
  d.calls.push({ id: id(), leadId: lead.id, by: ctx.actor.id, at: ctx.now, outcome: input.outcome, outcomeDetail, note: input.note.trim() })
  if (input.completesFollowUpId) {
    const f = d.followUps.find((x) => x.id === input.completesFollowUpId && x.leadId === lead.id)
    if (f && !f.doneAt) f.doneAt = ctx.now
  }
  if (input.lost) return markLost(d, ctx, lead.id, input.lost.reason, input.lost.note)
  // A conversation is what makes a lead contacted; "Answered – Unable to talk" is not one.
  if (input.outcome === 'answered' && lead.manualStage === 'enquiry') setStage(d, ctx, lead.id, 'contacted')
  if (input.objectionId) {
    const answered = setAnswer(d, ctx, lead.id, 'objection', input.objectionId)
    if (!answered.ok) return answered
  }
  if (input.temperature) setTemperature(d, ctx, lead.id, input.temperature)
  if (input.followUpOn && input.followUpTime) return addFollowUp(d, ctx, lead.id, input.followUpOn, input.followUpTime, input.note)
  return ok(undefined)
}

/**
 * `dueTime` is HH:MM, required so the owner is reminded at it. Follow-ups from before it was
 * required keep a null time (any time that day).
 */
export function addFollowUp(d: CrmData, ctx: Ctx, leadId: string, dueOn: string, dueTime: string, note: string): Result {
  const lead = visibleLead(d, ctx, leadId)
  if (!lead) return fail('not_found')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) return fail('invalid')
  if (!TIME.test(dueTime)) return fail('invalid')
  d.followUps.push({
    id: id(),
    leadId,
    assignedTo: lead.assignedTo ?? ctx.actor.id,
    dueOn,
    dueTime,
    note: note.trim(),
    doneAt: null,
    createdBy: ctx.actor.id,
    createdAt: ctx.now,
  })
  return ok(undefined)
}

// Payments -------------------------------------------------------------------

export interface PaymentInput {
  leadId: string
  kind: PaymentKind
  amount: number
  paidOn: string
  reference: string
  /** Required for a slot fee: the school-fee reminders count down to it. */
  courseStartsOn: string | null
}

/**
 * Filler typed to get past a required field ("null", "n/a", "-"). Kept out because references
 * are unique: the second "null" would be refused as a payment already recorded.
 */
const PLACEHOLDER_REFERENCES = new Set(['null', 'nil', 'nill', 'none', 'na', 'nothing', 'noref', 'noreference', 'undefined', 'test', 'xxx'])
export function isPlaceholderReference(reference: string): boolean {
  const s = reference.toLowerCase().replace(/[^a-z0-9]/g, '')
  return s === '' || /^0+$/.test(s) || PLACEHOLDER_REFERENCES.has(s)
}

const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v)

/**
 * A payment counts as revenue as soon as it is recorded, signed by whoever recorded it: the
 * client's rule is that staff confirm the transfer before logging it, so a second check only
 * slowed them down. A slot fee is the course's slot fee from Settings, never another amount.
 */
export function recordPayment(d: CrmData, ctx: Ctx, input: PaymentInput): Result<Payment> {
  if (!guard(ctx, 'record_payment')) return fail('forbidden')
  if (!visibleLead(d, ctx, input.leadId)) return fail('not_found')
  if (!Number.isInteger(input.amount) || input.amount <= 0) return fail('invalid')
  if (!input.reference.trim()) return fail('invalid')
  if (isPlaceholderReference(input.reference)) return fail('placeholder_reference')
  if (input.courseStartsOn !== null && !isDay(input.courseStartsOn)) return fail('invalid')
  if (input.kind === 'slot_fee' && !input.courseStartsOn) return fail('invalid')
  const slotFee = d.courses.find((c) => c.id === d.leads.find((l) => l.id === input.leadId)?.courseId)?.slotFee
  if (input.kind === 'slot_fee' && slotFee != null && input.amount !== slotFee) return fail('invalid')
  const dup = findDuplicatePayment(d.payments, input)
  // The lead, not the payment, so "Open it" goes to the person whose payment already has it.
  if (dup) return fail(dup.kind === 'reference' ? 'duplicate_reference' : 'duplicate_payment', dup.existing.leadId)
  const payment: Payment = {
    id: id(),
    ...input,
    reference: input.reference.trim(),
    cohort: null,
    status: 'verified',
    recordedBy: ctx.actor.id,
    recordedAt: ctx.now,
    reviewedBy: ctx.actor.id,
    reviewedAt: ctx.now,
    rejectReason: '',
  }
  d.payments.push(payment)
  audit(d, ctx, 'payment', payment.id, 'recorded', `${LABELS.payment[input.kind]} ${naira(input.amount)} ref ${payment.reference}`)
  return ok(payment)
}

export const CANCEL_REASON_MAX = 300

/**
 * Takes back a payment recorded by mistake (wrong lead, wrong amount). It stays on record as
 * cancelled, signed with who cancelled it and why, and stops counting everywhere: revenue,
 * the lead's stage and balance. Its bank reference is free again, so the correct payment can
 * be recorded with it. There is no undo; a cancelled payment is recorded again instead.
 */
export function cancelPayment(d: CrmData, ctx: Ctx, paymentId: string, reason: string): Result {
  if (!guard(ctx, 'cancel_payment')) return fail('forbidden')
  const payment = d.payments.find((p) => p.id === paymentId)
  if (!payment || !visibleLead(d, ctx, payment.leadId)) return fail('not_found')
  if (payment.status === 'rejected') return fail('already_cancelled')
  const why = reason.trim()
  if (!why || why.length > CANCEL_REASON_MAX) return fail('invalid')
  payment.status = 'rejected'
  payment.reviewedBy = ctx.actor.id
  payment.reviewedAt = ctx.now
  payment.rejectReason = why
  const lead = d.leads.find((l) => l.id === payment.leadId)
  audit(d, ctx, 'payment', payment.id, 'cancelled', `${LABELS.payment[payment.kind]} ${naira(payment.amount)} ref ${payment.reference} for ${lead?.name ?? 'a lead'}: ${why}`)
  return ok(undefined)
}

// WhatsApp groups ------------------------------------------------------------------

export interface GroupInput {
  name: string
  courseId: string | null
  branchId: string | null
  inviteLink: string | null
}

/** Creates a group, or edits one when `groupId` is given. */
export function saveGroup(d: CrmData, ctx: Ctx, groupId: string | null, input: GroupInput): Result<WhatsappGroup> {
  if (!guard(ctx, 'manage_groups')) return fail('forbidden')
  const name = input.name.trim()
  const inviteLink = input.inviteLink?.trim() || null
  if (!name) return fail('invalid')
  // Rendered as a link, so only web addresses are accepted (never javascript: or data:).
  if (inviteLink && !/^https:\/\/\S+$/i.test(inviteLink)) return fail('invalid')
  const fields = { name, courseId: input.courseId, branchId: input.branchId, inviteLink }
  if (groupId) {
    const g = d.groups.find((x) => x.id === groupId)
    if (!g) return fail('not_found')
    Object.assign(g, fields)
    return ok(g)
  }
  const group: WhatsappGroup = { id: id(), ...fields, archived: false, createdBy: ctx.actor.id, createdAt: ctx.now }
  d.groups.push(group)
  return ok(group)
}

/** Archived groups drop out of pickers and watch lists; their members' history stays. */
export function setGroupArchived(d: CrmData, ctx: Ctx, groupId: string, archived: boolean): Result {
  if (!guard(ctx, 'manage_groups')) return fail('forbidden')
  const g = d.groups.find((x) => x.id === groupId)
  if (!g) return fail('not_found')
  g.archived = archived
  return ok(undefined)
}

export interface MemberInput {
  /** ISO timestamp; not later than now. */
  joinedAt: string
  leadComment: string
  staffNote: string
}

function checkJoinedAt(joinedAt: string, now: string) {
  const t = Date.parse(joinedAt)
  // A minute of slack for clocks that run slightly ahead of the server's.
  return Number.isFinite(t) && t <= Date.parse(now) + 60_000
}

/**
 * Adds a lead to a group and moves an earlier-stage lead to "WhatsApp". Someone who
 * left and rejoins gets their old row back with a fresh join time, so a new slot-fee window.
 */
export function addGroupMember(d: CrmData, ctx: Ctx, groupId: string, leadId: string, input: MemberInput): Result<GroupMember> {
  const lead = visibleLead(d, ctx, leadId)
  const group = d.groups.find((g) => g.id === groupId)
  if (!lead || !group) return fail('not_found')
  if (!checkJoinedAt(input.joinedAt, ctx.now)) return fail('invalid')
  const fields = { joinedAt: new Date(input.joinedAt).toISOString(), leadComment: input.leadComment.trim(), staffNote: input.staffNote.trim() }
  let member = d.groupMembers.find((m) => m.groupId === groupId && m.leadId === leadId)
  if (member && !member.leftAt) return fail('already_in_group', member.id)
  if (member) Object.assign(member, fields, { leftAt: null })
  else {
    member = { id: id(), groupId, leadId, leftAt: null, addedBy: ctx.actor.id, ...fields }
    d.groupMembers.push(member)
  }
  activity(d, ctx, leadId, 'group', `Joined the WhatsApp group ${group.name}`)
  if (lead.manualStage !== 'whatsapp') setStage(d, ctx, leadId, 'whatsapp')
  return ok(member)
}

export function updateGroupMember(d: CrmData, ctx: Ctx, memberId: string, patch: Partial<MemberInput>): Result {
  const m = d.groupMembers.find((x) => x.id === memberId)
  if (!m || !visibleLead(d, ctx, m.leadId)) return fail('not_found')
  if (patch.joinedAt !== undefined) {
    if (!checkJoinedAt(patch.joinedAt, ctx.now)) return fail('invalid')
    m.joinedAt = new Date(patch.joinedAt).toISOString()
  }
  if (patch.leadComment !== undefined) m.leadComment = patch.leadComment.trim()
  if (patch.staffNote !== undefined) m.staffNote = patch.staffNote.trim()
  return ok(undefined)
}

/** Leaving keeps the row, so the lead's history still shows they were in the group. */
export function removeGroupMember(d: CrmData, ctx: Ctx, memberId: string): Result {
  const m = d.groupMembers.find((x) => x.id === memberId)
  if (!m || !visibleLead(d, ctx, m.leadId)) return fail('not_found')
  if (m.leftAt) return ok(undefined)
  m.leftAt = ctx.now
  const group = d.groups.find((g) => g.id === m.groupId)
  activity(d, ctx, m.leadId, 'group', group ? `Left the WhatsApp group ${group.name}` : 'Left a WhatsApp group')
  return ok(undefined)
}

// Marketing -------------------------------------------------------------------

export function addCampaign(d: CrmData, ctx: Ctx, input: Omit<Campaign, 'id'>): Result<Campaign> {
  if (!guard(ctx, 'manage_marketing')) return fail('forbidden')
  if (!input.name.trim()) return fail('invalid')
  const campaign = { ...input, name: input.name.trim(), id: id() }
  d.campaigns.push(campaign)
  return ok(campaign)
}

export function addExpense(
  d: CrmData,
  ctx: Ctx,
  input: Omit<Expense, 'id' | 'recordedBy' | 'recordedAt'>,
): Result {
  if (!guard(ctx, 'manage_marketing')) return fail('forbidden')
  if (!Number.isInteger(input.amount) || input.amount <= 0) return fail('invalid')
  const expense: Expense = { ...input, id: id(), recordedBy: ctx.actor.id, recordedAt: ctx.now }
  d.expenses.push(expense)
  audit(d, ctx, 'expense', expense.id, 'recorded', `${LABELS.source[input.platform]} ${naira(input.amount)}`)
  return ok(undefined)
}

// Events ---------------------------------------------------------------------

export type EventInput = Omit<CrmEvent, 'id'>

/** The fields as they will be stored, or null when something required is missing or malformed. */
function cleanEvent(d: CrmData, input: EventInput): EventInput | null {
  const title = input.title.trim()
  if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) return null
  if (input.startTime !== null && !TIME.test(input.startTime)) return null
  // An in-person event happens at a branch; online ones belong to none.
  const branchId = input.mode === 'physical' ? input.branchId : null
  if (input.mode === 'physical' && d.branches.length > 0 && !d.branches.some((b) => b.id === branchId)) return null
  return { ...input, title, branchId, venue: input.venue.trim() }
}

export function addEvent(d: CrmData, ctx: Ctx, input: EventInput): Result<CrmEvent> {
  if (!guard(ctx, 'manage_events')) return fail('forbidden')
  const clean = cleanEvent(d, input)
  if (!clean) return fail('invalid')
  const event = { ...clean, id: id() }
  d.events.push(event)
  return ok(event)
}

export function updateEvent(d: CrmData, ctx: Ctx, eventId: string, input: EventInput): Result {
  if (!guard(ctx, 'manage_events')) return fail('forbidden')
  const event = d.events.find((e) => e.id === eventId)
  if (!event) return fail('not_found')
  const clean = cleanEvent(d, input)
  if (!clean) return fail('invalid')
  Object.assign(event, clean)
  return ok(undefined)
}

/** Only an event nobody has registered for can go, so no attendee is ever lost with it. */
export function deleteEvent(d: CrmData, ctx: Ctx, eventId: string): Result {
  if (!guard(ctx, 'manage_events')) return fail('forbidden')
  if (!d.events.some((e) => e.id === eventId)) return fail('not_found')
  if (d.registrations.some((r) => r.eventId === eventId)) return fail('event_has_attendees')
  d.events = d.events.filter((e) => e.id !== eventId)
  return ok(undefined)
}

export interface AttendeeInput {
  name: string
  phone: string
  email: string | null
  /** The sign-up form's other answers, by column name. */
  answers?: Record<string, string>
}

const cleanEmail = (email: string | null) => email?.trim().toLowerCase() || null

/**
 * Signs someone up for a free event. Attendees never become leads here, so masterclass sign-ups
 * stay out of every lead figure; one phone can register once per event.
 */
export function registerForEvent(d: CrmData, ctx: Ctx, eventId: string, input: AttendeeInput): Result<Registration> {
  if (!guard(ctx, 'manage_attendees')) return fail('forbidden')
  if (!d.events.some((e) => e.id === eventId)) return fail('not_found')
  const phone = normalizePhone(input.phone)
  if (!phone) return fail('invalid_phone')
  if (!input.name.trim()) return fail('invalid')
  if (d.registrations.some((r) => r.eventId === eventId && r.phone === phone)) return fail('already_registered')
  const reg: Registration = {
    id: id(),
    eventId,
    name: input.name.trim(),
    phone,
    email: cleanEmail(input.email),
    answers: input.answers ?? {},
    registeredAt: ctx.now,
    called: false,
    attended: false,
  }
  d.registrations.push(reg)
  return ok(reg)
}

/** Fixes a mistyped name, phone or email; the phone is what links an attendee to a lead. */
export function updateAttendee(d: CrmData, ctx: Ctx, registrationId: string, input: Omit<AttendeeInput, 'answers'>): Result {
  if (!guard(ctx, 'manage_attendees')) return fail('forbidden')
  const r = d.registrations.find((x) => x.id === registrationId)
  if (!r) return fail('not_found')
  const phone = normalizePhone(input.phone)
  if (!phone) return fail('invalid_phone')
  if (!input.name.trim()) return fail('invalid')
  if (d.registrations.some((x) => x.id !== r.id && x.eventId === r.eventId && x.phone === phone)) return fail('already_registered')
  Object.assign(r, { name: input.name.trim(), phone, email: cleanEmail(input.email) })
  return ok(undefined)
}

/** For a wrong entry. The database removes the attendee's logged calls with them. */
export function removeAttendee(d: CrmData, ctx: Ctx, registrationId: string): Result {
  if (!guard(ctx, 'manage_attendees')) return fail('forbidden')
  if (!d.registrations.some((x) => x.id === registrationId)) return fail('not_found')
  d.registrations = d.registrations.filter((x) => x.id !== registrationId)
  return ok(undefined)
}

export function setAttended(d: CrmData, ctx: Ctx, registrationId: string, attended: boolean): Result {
  if (!guard(ctx, 'manage_attendees')) return fail('forbidden')
  const r = d.registrations.find((x) => x.id === registrationId)
  if (!r) return fail('not_found')
  r.attended = attended
  return ok(undefined)
}

export interface AttendeeCallInput {
  outcome: CallOutcome
  outcomeDetail: string
  note: string
}

export function logAttendeeCall(d: CrmData, ctx: Ctx, registrationId: string, input: AttendeeCallInput): Result {
  if (!guard(ctx, 'manage_attendees')) return fail('forbidden')
  const r = d.registrations.find((x) => x.id === registrationId)
  if (!r) return fail('not_found')
  const outcomeDetail = input.outcome === 'other' ? input.outcomeDetail.trim() : ''
  if (input.outcome === 'other' && !outcomeDetail) return fail('invalid')
  d.eventCalls.push({ id: id(), registrationId, by: ctx.actor.id, at: ctx.now, outcome: input.outcome, outcomeDetail, note: input.note.trim() })
  r.called = true
  return ok(undefined)
}

/**
 * Turns an interested attendee into a lead, on purpose and one at a time: sign-ups never become
 * leads by themselves. Refused when the attendee already is a lead by phone or email, including
 * a colleague's lead the actor cannot open. A telemarketer owns the lead they make (addLead).
 */
export function makeLeadFromAttendee(d: CrmData, ctx: Ctx, registrationId: string): Result<Lead> {
  if (!guard(ctx, 'manage_attendees')) return fail('forbidden')
  const r = d.registrations.find((x) => x.id === registrationId)
  const event = r && d.events.find((e) => e.id === r.eventId)
  if (!r || !event) return fail('not_found')
  const email = cleanEmail(r.email)
  const known = d.attendeeLeads.find((a) => a.phone === r.phone || (!!email && cleanEmail(a.email) === email))
  if (known) return fail('duplicate_lead', known.id)
  return addLead(d, ctx, {
    name: r.name,
    phone: r.phone,
    email: r.email,
    courseId: event.courseId,
    branchId: event.branchId,
    source: 'event',
    campaignId: null,
    assignedTo: null,
    cohort: null,
    enquiredAt: ctx.now,
    notes: `From ${event.title} (${event.date})`,
    readiness: null,
    affordability: null,
    paymentPlan: null,
    occupation: null,
  })
}

export interface AttendanceSummary {
  marked: number
  added: number
  skipped: number
}

/**
 * Saves a reviewed attendance sheet: ticks the matched attendees and registers, as attended,
 * the people who came without signing up. Someone already registered is skipped, not doubled.
 */
export function saveAttendance(
  d: CrmData,
  ctx: Ctx,
  eventId: string,
  input: { registrationIds: string[]; add: AttendeeInput[] },
): Result<AttendanceSummary> {
  if (!guard(ctx, 'manage_attendees')) return fail('forbidden')
  if (!d.events.some((e) => e.id === eventId)) return fail('not_found')
  const summary: AttendanceSummary = { marked: 0, added: 0, skipped: 0 }
  for (const regId of Array.from(new Set(input.registrationIds))) {
    const r = d.registrations.find((x) => x.id === regId && x.eventId === eventId)
    if (!r) {
      summary.skipped++
      continue
    }
    r.attended = true
    summary.marked++
  }
  for (const person of input.add) {
    const r = registerForEvent(d, ctx, eventId, person)
    if (!r.ok) {
      summary.skipped++
      continue
    }
    r.value.attended = true
    summary.added++
  }
  return ok(summary)
}

// Staff and settings ------------------------------------------------------------

export interface StaffInput {
  name: string
  email: string
  role: Role
  branchId: string | null
}

export const MIN_PASSWORD = 8

export interface NewStaff extends StaffInput {
  password: string
}

const ROLES: readonly Role[] = ['admin', 'marketing', 'sales', 'branch_manager', 'finance']
const str = (v: unknown) => (typeof v === 'string' ? v : '')

/**
 * Checks a new-account request. It arrives at the server from the browser, so
 * nothing about its shape is assumed. Duplicate emails are caught by Supabase Auth.
 */
export function parseNewStaff(raw: unknown): Result<NewStaff> {
  if (typeof raw !== 'object' || raw === null) return fail('invalid')
  // Any non-null object can be read field by field; every field stays unknown until checked below.
  const r = raw as Record<string, unknown>
  const name = str(r.name).trim()
  const email = str(r.email).trim().toLowerCase()
  const role = ROLES.find((x) => x === r.role)
  const branchId = typeof r.branchId === 'string' && r.branchId ? r.branchId : null
  const password = str(r.password)
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !role) return fail('invalid')
  if (role === 'branch_manager' && !branchId) return fail('invalid')
  if (password.length < MIN_PASSWORD) return fail('weak_password')
  return ok({ name, email, role, branchId: role === 'branch_manager' ? branchId : null, password })
}

export function updateStaff(
  d: CrmData,
  ctx: Ctx,
  staffId: string,
  patch: Partial<Pick<Staff, 'role' | 'branchId' | 'active'>>,
): Result {
  if (!guard(ctx, 'manage_staff')) return fail('forbidden')
  const s = d.staff.find((x) => x.id === staffId)
  if (!s) return fail('not_found')
  // Keep at least one active admin, or nobody could manage accounts again.
  const losesAdmin = s.role === 'admin' && (patch.active === false || (patch.role && patch.role !== 'admin'))
  if (losesAdmin && d.staff.filter((x) => x.role === 'admin' && x.active).length <= 1) return fail('forbidden')
  const role = patch.role ?? s.role
  const branchId = patch.branchId !== undefined ? patch.branchId : s.branchId
  if (role === 'branch_manager' && !branchId) return fail('invalid')
  const before = { ...s }
  Object.assign(s, patch, { branchId: role === 'branch_manager' ? branchId : null })
  const detail = describeStaffChange(d, before, s)
  if (detail) audit(d, ctx, 'staff', s.id, 'updated', detail)
  return ok(undefined)
}

/** The change in words for the history table, e.g. "Admin to Telemarketer"; '' when nothing changed. */
function describeStaffChange(d: CrmData, before: Staff, after: Staff): string {
  const branch = (id: string | null) => d.branches.find((b) => b.id === id)?.name ?? 'no branch'
  const roleName = (s: Staff) => (s.role === 'branch_manager' ? `${LABELS.role[s.role]} (${branch(s.branchId)})` : LABELS.role[s.role])
  const parts: string[] = []
  if (before.role !== after.role || before.branchId !== after.branchId) parts.push(`${roleName(before)} to ${roleName(after)}`)
  if (before.active !== after.active) parts.push(after.active ? 'Reactivated' : 'Deactivated')
  return parts.join('; ')
}

export function saveCourse(
  d: CrmData,
  ctx: Ctx,
  course: { id: string | null; name: string; slotFee: number | null; schoolFee: number | null },
): Result {
  if (!guard(ctx, 'manage_settings')) return fail('forbidden')
  if (!course.name.trim()) return fail('invalid')
  for (const fee of [course.slotFee, course.schoolFee])
    if (fee !== null && (!Number.isInteger(fee) || fee < 0)) return fail('invalid')
  const existing = course.id ? d.courses.find((c) => c.id === course.id) : null
  if (existing) Object.assign(existing, { ...course, id: existing.id, name: course.name.trim() })
  else d.courses.push({ ...course, id: id(), name: course.name.trim() })
  audit(d, ctx, 'settings', course.id ?? 'new', 'course saved', `${course.name} slot ${course.slotFee === null ? 'not set' : naira(course.slotFee)} school ${course.schoolFee === null ? 'not set' : naira(course.schoolFee)}`)
  return ok(undefined)
}

export function saveBranch(d: CrmData, ctx: Ctx, branch: { id: string | null; name: string }): Result {
  if (!guard(ctx, 'manage_settings')) return fail('forbidden')
  if (!branch.name.trim()) return fail('invalid')
  const existing = branch.id ? d.branches.find((b) => b.id === branch.id) : null
  if (existing) existing.name = branch.name.trim()
  else d.branches.push({ id: id(), name: branch.name.trim() })
  return ok(undefined)
}

/** Adds (id null) or renames a class at a branch. Names are unique within the branch. */
export function saveClass(d: CrmData, ctx: Ctx, cls: { id: string | null; branchId: string; name: string }): Result {
  if (!guard(ctx, 'manage_settings')) return fail('forbidden')
  const name = cls.name.trim()
  if (!name || name.length > 80 || !d.branches.some((b) => b.id === cls.branchId)) return fail('invalid')
  const taken = d.classes.some((c) => c.branchId === cls.branchId && c.id !== cls.id && c.name.toLowerCase() === name.toLowerCase())
  if (taken) return fail('invalid')
  const existing = cls.id ? d.classes.find((c) => c.id === cls.id) : null
  if (cls.id && !existing) return fail('not_found')
  if (existing) existing.name = name
  else d.classes.push({ id: id(), branchId: cls.branchId, name })
  return ok(undefined)
}

// Email templates ----------------------------------------------------------------

export interface TemplateInput {
  name: string
  subject: string
  body: string
}

/** Creates (templateId null) or edits a template. At most MAX_TEMPLATES; the database holds the same limit. */
export function saveEmailTemplate(d: CrmData, ctx: Ctx, templateId: string | null, input: TemplateInput): Result<EmailTemplate> {
  if (!guard(ctx, 'manage_email_templates')) return fail('forbidden')
  const name = input.name.trim()
  const subject = oneLine(input.subject)
  const body = input.body.trim()
  if (!name || !subject || !body || name.length > NAME_MAX || subject.length > SUBJECT_MAX || body.length > BODY_MAX) return fail('invalid')
  if (unknownPlaceholders(`${subject}\n${body}`).length > 0) return fail('unknown_placeholder')
  if (templateId) {
    const t = d.emailTemplates.find((x) => x.id === templateId)
    if (!t) return fail('not_found')
    Object.assign(t, { name, subject, body, updatedAt: ctx.now })
    return ok(t)
  }
  if (d.emailTemplates.length >= MAX_TEMPLATES) return fail('template_limit')
  const t: EmailTemplate = { id: id(), name, subject, body, createdBy: ctx.actor.id, createdAt: ctx.now, updatedAt: ctx.now }
  d.emailTemplates.push(t)
  return ok(t)
}

/** Emails already sent from it keep their record; only the link back to the template is cleared. */
export function deleteEmailTemplate(d: CrmData, ctx: Ctx, templateId: string): Result {
  if (!guard(ctx, 'manage_email_templates')) return fail('forbidden')
  if (!d.emailTemplates.some((t) => t.id === templateId)) return fail('not_found')
  d.emailTemplates = d.emailTemplates.filter((t) => t.id !== templateId)
  return ok(undefined)
}

export const ERROR_TEXT: Record<ErrorCode, string> = {
  forbidden: 'Your role cannot do this. Ask an admin.',
  not_found: 'That record no longer exists, or it is outside what you can see.',
  invalid_phone: 'That phone number has too few digits. Check it and try again.',
  invalid: 'Some fields are missing or not valid. Check the form and try again.',
  duplicate_lead: 'This person is already a lead (same phone number or email).',
  duplicate_payment: 'This payment is already recorded: same person, fee, amount and date.',
  duplicate_reference: 'Another payment already uses this bank reference, so it was not recorded twice. Type the exact reference from the receipt.',
  placeholder_reference: 'Type the reference from the transfer receipt. Words like "null" or "n/a" cannot be used, because each reference can only be used once.',
  duplicate_email: 'Someone on the team already uses this email.',
  not_lost: 'This lead is not marked as lost.',
  already_cancelled: 'This payment is already cancelled.',
  already_registered: 'Someone with this phone number is already registered for the event.',
  event_has_attendees: 'This event has people registered. Remove them first, or keep the event.',
  already_in_group: 'This lead is already in that group.',
  stale: 'Someone else changed this record first. The page now shows the latest version.',
  save_failed: 'The change could not be saved. Check your connection, then try again.',
  load_failed: 'The CRM could not be loaded. Check your connection, then try again.',
  invalid_login: 'That email and password do not match an account.',
  inactive: 'This account is deactivated. Ask an admin to reactivate it.',
  weak_password: `Passwords need at least ${MIN_PASSWORD} characters.`,
  template_limit: `There can be ${MAX_TEMPLATES} templates at most. Edit or delete one first.`,
  unknown_placeholder: 'A {{placeholder}} in the text is not one of the listed ones. Fix the spelling or remove it.',
  daily_limit: `That would go over the email limit of ${DAILY_EMAIL_LIMIT} in 24 hours. Send to fewer people, or wait and send the rest later.`,
  email_not_configured: 'Email sending is not set up on the server yet. Ask whoever runs the website to add the Resend settings.',
  email_failed: 'The email service refused the send, so nothing went out. Try again in a minute.',
}
