// Domain model for the Perxels Sales CRM. Each collection is a Supabase table
// (supabase/migrations/*_sales_crm.sql) whose columns are these fields in snake_case.
// All money is whole naira. All timestamps are ISO strings; `*On` fields are
// calendar dates (yyyy-mm-dd) with no time component.

export type Role =
  | 'admin'
  | 'marketing'
  | 'sales'
  | 'branch_manager'
  | 'finance'

export interface Staff {
  id: string
  name: string
  email: string
  role: Role
  /** Only meaningful for branch managers: the branch whose leads they see. */
  branchId: string | null
  active: boolean
  createdAt: string
  /** A square JPEG data URL of at most 256px, or null to show initials. Set through crm_set_avatar only. */
  avatar: string | null
}

export interface Branch {
  id: string
  name: string
}

/**
 * A class run at a branch (weekday, weekend, premium…). Leads choose only a branch on the form;
 * the class is settled with the telemarketer later, so it is optional on the lead.
 */
export interface BranchClass {
  id: string
  branchId: string
  name: string
}

/**
 * Two questions with answer lists kept in the database (answer_options), not in the code:
 * "Why hasn't this lead joined yet?" (on a logged call) and "Why did this person choose
 * Perxels?" (on joining a WhatsApp group). The app only reads the lists; they are changed in
 * the Supabase table editor.
 */
export type AnswerQuestion = 'objection' | 'join_reason'

export interface AnswerOption {
  id: string
  question: AnswerQuestion
  label: string
  /** False for answers that are not reasons ("No objection", "Didn't say"): charts list them apart. Fixed once created. */
  isReason: boolean
  /** No longer offered; leads that gave it keep it, and charts still count it. */
  hidden: boolean
  /** Order within the question, from 1. */
  position: number
}

export interface Course {
  id: string
  name: string
  /** null until an admin sets it; revenue "potential" figures skip unset fees. */
  slotFee: number | null
  schoolFee: number | null
}

export const SOURCES = [
  'instagram',
  'facebook',
  'google',
  'tiktok',
  'website',
  'referral',
  'whatsapp',
  'event',
  'walk_in',
  'other',
] as const
export type Source = (typeof SOURCES)[number]

/** Ordered: index is progress. The last three are reached only through verified payments. */
export const STAGES = [
  'enquiry',
  'contacted',
  'whatsapp',
  'slot_fee',
  'school_fee',
  'enrolled',
] as const
export type Stage = (typeof STAGES)[number]
export type ManualStage = 'enquiry' | 'contacted' | 'whatsapp'

export type Temperature = 'hot' | 'warm' | 'cold'

/**
 * Where a lead stood after a conversation, from the old "Lead Status Update". No longer asked or
 * written (the objection answer replaced it); older leads keep theirs in the column and history.
 */
export const LEAD_STATUSES = [
  'interested',
  'considering',
  'waiting_payment',
  'not_ready',
  'next_batch',
] as const
export type LeadStatus = (typeof LEAD_STATUSES)[number]

// The qualifying questions on Perxels' enquiry form (the 2026 admission sheet). Each answer
// is null when the lead was not asked or did not answer.

/** "Readiness": how soon the lead says they can start. */
export const READINESS = ['immediately', 'two_weeks', 'one_month'] as const
export type Readiness = (typeof READINESS)[number]

/** "Investment ability (fits goal)": whether the lead says the fee fits their budget. */
export const AFFORDABILITY = ['fits', 'short'] as const
export type Affordability = (typeof AFFORDABILITY)[number]

/** "Installment preference": how the lead would like to pay the school fee. */
export const PAYMENT_PLANS = ['full', 'two', 'three'] as const
export type PaymentPlan = (typeof PAYMENT_PLANS)[number]

export const LOSS_REASONS = [
  'affordability',
  'not_ready',
  'other_school',
  'unreachable',
  'poor_follow_up',
  'wrong_course',
  'not_interested',
  'other',
] as const
export type LossReason = (typeof LOSS_REASONS)[number]

export interface Loss {
  reason: LossReason
  note: string
  at: string
  /** The stage the lead had reached when lost; drives "loss by funnel stage". */
  stage: Stage
  by: string
}

export interface PastLoss extends Loss {
  recoveredAt: string
  recoveredBy: string
}

export interface Touchpoint {
  at: string
  source: Source
  campaignId: string | null
  eventId: string | null
  note: string
}

export interface Lead {
  id: string
  name: string
  /** Normalised to local Nigerian form (0XXXXXXXXXX) when recognisable. */
  phone: string
  email: string | null
  courseId: string | null
  branchId: string | null
  /** One of `branchId`'s classes, or null until agreed; cleared whenever the branch changes. */
  classId: string | null
  /** The original source never changes after creation. */
  source: Source
  /** Set at creation; only an admin corrects it afterwards (setLeadCampaign), and each change is logged. */
  campaignId: string | null
  touchpoints: Touchpoint[]
  assignedTo: string | null
  manualStage: ManualStage
  /** From the old "Lead Status Update"; read only, see LEAD_STATUSES. */
  status: LeadStatus | null
  /** The latest answer to "Why hasn't this lead joined yet?" (an `objection` option); null until one is given. */
  objectionId: string | null
  /** "Why did this person choose Perxels?" (a `join_reason` option), asked when they join a WhatsApp group. */
  joinReasonId: string | null
  temperature: Temperature | null
  readiness: Readiness | null
  affordability: Affordability | null
  paymentPlan: PaymentPlan | null
  occupation: string | null
  cohort: string | null
  enquiredAt: string
  createdAt: string
  loss: Loss | null
  /** Every earlier loss, kept when the lead is recovered. */
  lossHistory: PastLoss[]
  notes: string
}

export const CALL_OUTCOMES = [
  'answered',
  'unable_to_talk',
  'no_answer',
  'busy',
  'switched_off',
  'voicemail',
  'callback_requested',
  'wrong_number',
  'other',
] as const
export type CallOutcome = (typeof CALL_OUTCOMES)[number]

export interface Call {
  id: string
  leadId: string
  by: string
  at: string
  outcome: CallOutcome
  /** What happened, in the caller's words, when none of the set outcomes fit; '' otherwise. */
  outcomeDetail: string
  note: string
}

export interface FollowUp {
  id: string
  leadId: string
  assignedTo: string | null
  dueOn: string
  /** Local time of day as HH:MM (24-hour), for reminders. Required on new ones; null on older ones means any time on `dueOn`. */
  dueTime: string | null
  note: string
  doneAt: string | null
  createdBy: string
  createdAt: string
}

export type PaymentKind = 'slot_fee' | 'school_fee'
export type PaymentStatus = 'pending' | 'verified' | 'rejected'

export interface Payment {
  id: string
  leadId: string
  kind: PaymentKind
  amount: number
  paidOn: string
  reference: string
  /** Free-text cohort from payments recorded before course start dates replaced it; no longer written. */
  cohort: string | null
  /** The date the course this payment holds a place on starts; null on older payments. */
  courseStartsOn: string | null
  status: PaymentStatus
  recordedBy: string
  recordedAt: string
  reviewedBy: string | null
  reviewedAt: string | null
  rejectReason: string
}

export interface Campaign {
  id: string
  name: string
  platform: Source
  courseId: string | null
  branchId: string | null
  startsOn: string
}

export interface Expense {
  id: string
  campaignId: string | null
  platform: Source
  amount: number
  spentOn: string
  courseId: string | null
  branchId: string | null
  note: string
  recordedBy: string
  recordedAt: string
}

export interface CrmEvent {
  id: string
  title: string
  kind: 'masterclass' | 'webinar'
  date: string
  /** Local start time as HH:MM (24-hour); null when not set. */
  startTime: string | null
  mode: 'online' | 'physical'
  /** Where it happens: an address, or the joining link for an online event; '' when not set. */
  venue: string
  branchId: string | null
  courseId: string | null
}

/**
 * Someone signed up for a free masterclass or webinar. Attendees are kept apart from leads
 * (leads come from paid marketing), so they never count in lead figures. The phone or email
 * is the only link: it shows whether an attendee is, or later became, a lead and paid.
 */
export interface Registration {
  id: string
  eventId: string
  name: string
  /** Normalised the same way as a lead's phone, so the two can be matched. */
  phone: string
  email: string | null
  /** The sign-up form's other answers, by column name, as the sheet had them. */
  answers: Record<string, string>
  registeredAt: string
  /** Set by the first logged call; older rows were ticked by hand with no call behind them. */
  called: boolean
  attended: boolean
}

/** A call to an attendee, logged like a lead call but counted apart from lead calls. */
export interface EventCall {
  id: string
  registrationId: string
  by: string
  at: string
  outcome: CallOutcome
  /** What happened, in the caller's words, when none of the set outcomes fit; '' otherwise. */
  outcomeDetail: string
  note: string
}

/**
 * What the database shares with event staff about a lead that has an attendee's phone or
 * email, for leads the viewer may not be able to open (crm_attendee_leads). Read-only.
 */
export interface AttendeeLead {
  id: string
  phone: string
  email: string | null
  assignedTo: string | null
  manualStage: ManualStage
  courseId: string | null
  source: Source
  createdAt: string
  lost: boolean
}

/** A verified payment by an AttendeeLead (crm_attendee_payments). Read-only. */
export type AttendeePayment = Pick<
  Payment,
  'id' | 'leadId' | 'kind' | 'amount' | 'paidOn'
>

/** A reusable masterclass or webinar email; `{{placeholders}}` are filled per person (lib/sales/email.ts). */
export interface EmailTemplate {
  id: string
  name: string
  subject: string
  body: string
  createdBy: string
  createdAt: string
  updatedAt: string
}

/**
 * One email that went out to an attendee. Written only by the send API after Resend accepted
 * it, so every row was sent. Read-only in the browser.
 */
export interface EventEmail {
  id: string
  eventId: string
  /** Null once the attendee was removed; the name and address stay as sent. */
  registrationId: string | null
  toName: string
  toEmail: string
  /** As sent, with the placeholders filled. */
  subject: string
  templateId: string | null
  sentBy: string
  sentAt: string
  /** Resend's id for the email, for looking it up in their dashboard. */
  providerId: string | null
}

export type ContactChannel = 'call' | 'whatsapp'

/**
 * A tap on the CRM's Call or WhatsApp link, for exactly one lead or one attendee. Written
 * straight to the database (not through actions) and read-only afterwards; `at` is the
 * database's clock. Admins see everyone's, others only their own.
 */
export interface ContactTap {
  id: string
  by: string
  at: string
  channel: ContactChannel
  leadId: string | null
  registrationId: string | null
}

export type ActivityKind =
  | 'created'
  | 'note'
  | 'stage'
  | 'temperature'
  | 'assigned'
  | 'lost'
  | 'recovered'
  | 'touchpoint'
  | 'group'
  | 'status'
  | 'campaign'

export interface Activity {
  id: string
  leadId: string
  at: string
  by: string
  kind: ActivityKind
  text: string
}

export interface AuditEntry {
  id: string
  at: string
  by: string
  entity: 'lead' | 'payment' | 'expense' | 'staff' | 'settings'
  entityId: string
  action: string
  detail: string
}

export interface WhatsappGroup {
  id: string
  name: string
  courseId: string | null
  branchId: string | null
  inviteLink: string | null
  archived: boolean
  createdBy: string
  createdAt: string
}

/**
 * A lead's place in a group. Phone, location and payments are read from the lead
 * and its payments, never copied here.
 */
export interface GroupMember {
  id: string
  groupId: string
  leadId: string
  /** Starts the slot-fee window. */
  joinedAt: string
  /** Set when they leave or are removed; the row stays as history. */
  leftAt: string | null
  addedBy: string
  leadComment: string
  staffNote: string
}

/** One person's working day, as reported by crm_heartbeat. `day` is the Lagos calendar date. */
export interface StaffDay {
  id: string
  staffId: string
  day: string
  firstSeenAt: string
  lastSeenAt: string
  activeSeconds: number
  signIns: number
}

export interface CrmData {
  branches: Branch[]
  classes: BranchClass[]
  answerOptions: AnswerOption[]
  courses: Course[]
  staff: Staff[]
  leads: Lead[]
  calls: Call[]
  followUps: FollowUp[]
  payments: Payment[]
  campaigns: Campaign[]
  expenses: Expense[]
  events: CrmEvent[]
  registrations: Registration[]
  eventCalls: EventCall[]
  activities: Activity[]
  audit: AuditEntry[]
  groups: WhatsappGroup[]
  groupMembers: GroupMember[]
  /** Admins get everyone's; everyone else only their own. */
  staffDays: StaffDay[]
  emailTemplates: EmailTemplate[]
  // Loaded but never saved back by `run` (lib/sales/remote.ts leaves them out of saving):
  // the first two come from database functions, the rest are written elsewhere.
  attendeeLeads: AttendeeLead[]
  attendeePayments: AttendeePayment[]
  eventEmails: EventEmail[]
  /** Admins get everyone's; everyone else only their own. */
  contactTaps: ContactTap[]
}

export const LABELS = {
  role: {
    admin: 'Admin',
    marketing: 'Marketing',
    sales: 'Telemarketer',
    branch_manager: 'Branch manager',
    finance: 'Finance',
  } satisfies Record<Role, string>,
  stage: {
    enquiry: 'New lead',
    contacted: 'Contacted',
    whatsapp: 'WhatsApp Group',
    slot_fee: 'Slot fee paid',
    school_fee: 'School fee paid',
    enrolled: 'Enrolled',
  } satisfies Record<Stage, string>,
  source: {
    instagram: 'Instagram',
    facebook: 'Facebook',
    google: 'Google',
    tiktok: 'TikTok',
    website: 'Website',
    referral: 'Referral',
    whatsapp: 'WhatsApp',
    event: 'Masterclass or webinar',
    walk_in: 'Walk-in',
    other: 'Other',
  } satisfies Record<Source, string>,
  temperature: {
    hot: 'Hot',
    warm: 'Warm',
    cold: 'Cold',
  } satisfies Record<Temperature, string>,
  leadStatus: {
    interested: 'Interested',
    considering: 'Considering',
    waiting_payment: 'Waiting for payment',
    not_ready: 'Not ready yet',
    next_batch: 'Wants next batch',
  } satisfies Record<LeadStatus, string>,
  readiness: {
    immediately: 'Immediately',
    two_weeks: 'In 2 weeks',
    one_month: 'In a month',
  } satisfies Record<Readiness, string>,
  affordability: {
    fits: 'Fits their budget',
    short: 'Over their budget',
  } satisfies Record<Affordability, string>,
  paymentPlan: {
    full: 'Pay once, in full',
    two: '2 instalments',
    three: '3 instalments',
  } satisfies Record<PaymentPlan, string>,
  loss: {
    affordability: 'Cannot afford the fees',
    not_ready: 'Not ready yet',
    other_school: 'Chose another school',
    unreachable: 'Unreachable',
    poor_follow_up: 'Poor follow-up',
    wrong_course: 'Wrong course or misfit',
    not_interested: 'No longer interested',
    other: 'Other',
  } satisfies Record<LossReason, string>,
  outcome: {
    answered: 'Answered – Conversation held',
    unable_to_talk: 'Answered – Unable to talk',
    no_answer: 'No answer',
    busy: 'Busy',
    switched_off: 'Switched off',
    voicemail: 'Voicemail',
    callback_requested: 'Asked for a callback',
    wrong_number: 'Wrong number',
    other: 'Something else',
  } satisfies Record<CallOutcome, string>,
  payment: {
    slot_fee: 'Slot fee',
    school_fee: 'School fee',
  } satisfies Record<PaymentKind, string>,
  paymentStatus: {
    pending: 'Pending',
    verified: 'Verified',
    // 'rejected' was a reviewer's verdict; with no review step left, it now means cancelled.
    rejected: 'Cancelled',
  } satisfies Record<PaymentStatus, string>,
}

/** Reasons a re-engagement can plausibly overturn; the rest are left alone. */
export const RECOVERABLE: readonly LossReason[] = [
  'affordability',
  'not_ready',
  'unreachable',
  'poor_follow_up',
  'other',
]
