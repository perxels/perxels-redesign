// Domain model for the Perxels Sales CRM. Each collection is a Supabase table
// (supabase/migrations/*_sales_crm.sql) whose columns are these fields in snake_case.
// All money is whole naira. All timestamps are ISO strings; `*On` fields are
// calendar dates (yyyy-mm-dd) with no time component.

export type Role = 'admin' | 'marketing' | 'sales' | 'branch_manager' | 'finance'

export interface Staff {
  id: string
  name: string
  email: string
  role: Role
  /** Only meaningful for branch managers: the branch whose leads they see. */
  branchId: string | null
  active: boolean
  createdAt: string
}

export interface Branch {
  id: string
  name: string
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
  /** The original source and campaign never change after creation. */
  source: Source
  campaignId: string | null
  touchpoints: Touchpoint[]
  assignedTo: string | null
  manualStage: ManualStage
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
  mode: 'online' | 'physical'
  branchId: string | null
  courseId: string | null
}

/**
 * Someone signed up for a free masterclass or webinar. Attendees are kept apart from leads
 * (leads come from paid marketing), so they never count in lead figures. The phone is the
 * only link: it shows whether an attendee is, or later became, a lead and paid.
 */
export interface Registration {
  id: string
  eventId: string
  name: string
  /** Normalised the same way as a lead's phone, so the two can be matched. */
  phone: string
  email: string | null
  registeredAt: string
  called: boolean
  attended: boolean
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
  activities: Activity[]
  audit: AuditEntry[]
  groups: WhatsappGroup[]
  groupMembers: GroupMember[]
  /** Admins get everyone's; everyone else only their own. */
  staffDays: StaffDay[]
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
    whatsapp: 'WhatsApp',
    slot_fee: 'Slot fee',
    school_fee: 'School fee',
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
    answered: 'Answered',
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
    rejected: 'Rejected',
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
