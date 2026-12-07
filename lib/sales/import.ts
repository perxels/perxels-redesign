import { addLead, addTouchpoint, findExistingLead, registerForEvent, type Ctx, type Result } from './actions'
import { normalizePhone } from './phone'
import { SOURCES, type Affordability, type BranchClass, type CrmData, type PaymentPlan, type Readiness, type Source } from './types'

// Turns rows read from an Excel or Google Sheets export into leads. Rows are
// untrusted (any header, any cell type), so every value is narrowed here before
// it reaches the store.

export const IMPORT_FIELDS = [
  'name',
  'phone',
  'email',
  'course',
  'branch',
  'source',
  'campaign',
  'date',
  'readiness',
  'affordability',
  'paymentPlan',
  'occupation',
  'notes',
] as const
export type ImportField = (typeof IMPORT_FIELDS)[number]
export type Mapping = Record<ImportField, string | null>

// Short hints in brackets, not descriptions: the client found the bare names unclear.
export const FIELD_LABELS: Record<ImportField, string> = {
  name: 'Full name',
  phone: 'Phone (WhatsApp number)',
  email: 'Email',
  course: 'Course',
  branch: 'Branch (preferred location)',
  source: 'Source (IG, TikTok, Google)',
  campaign: 'Campaign (the ad they came from)',
  date: 'Enquiry date (form timestamp)',
  readiness: 'Readiness (when they can start)',
  affordability: 'Fee fits budget (investment ability)',
  paymentPlan: 'Instalment preference (full, 2 or 3)',
  occupation: 'Occupation',
  notes: 'Notes (call remarks)',
}

/**
 * The column the import screen builds from every column that has no header. Perxels'
 * telemarketers write call notes in unlabelled columns beside the form's own, so these
 * are offered as notes rather than dropped.
 */
export const UNLABELLED_COLUMNS = 'Unlabelled columns'

// Matched against squashed headers in field order; a header is used once. Hints must not
// be short fragments of other words ("ad" sits inside "readiness").
const HINTS: Record<ImportField, string[]> = {
  name: ['fullname', 'name', 'firstname', 'student'],
  phone: ['phone', 'whatsapp', 'mobile', 'number', 'tel'],
  email: ['email', 'mail'],
  course: ['course', 'programme', 'program', 'track', 'interest'],
  branch: ['branch', 'location', 'centre', 'center', 'city', 'mode'],
  source: ['source', 'hear', 'channel', 'platform', 'referrer'],
  campaign: ['campaign', 'utm', 'adset', 'adname'],
  date: ['timestamp', 'date', 'created', 'submitted'],
  readiness: ['readiness', 'ready', 'whencanyoustart'],
  affordability: ['investment', 'afford', 'budget', 'fitsgoal'],
  paymentPlan: ['installment', 'instalment', 'paymentplan'],
  occupation: ['occupation', 'profession', 'job'],
  notes: ['note', 'comment', 'remark', 'message', squash(UNLABELLED_COLUMNS)],
}

// A declaration, not a const: HINTS above calls it while the module is still initialising.
function squash(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '')
}

export function guessMapping(headers: string[]): Mapping {
  const used = new Set<string>()
  const out = {} as Mapping
  for (const field of IMPORT_FIELDS) {
    const hit = HINTS[field]
      .map((hint) => headers.find((h) => !used.has(h) && squash(h).includes(hint)))
      .find((h): h is string => !!h)
    out[field] = hit ?? null
    if (hit) used.add(hit)
  }
  return out
}

export type Cell = string | number | boolean | Date | null | undefined

function text(v: Cell): string {
  if (v === null || v === undefined) return ''
  if (v instanceof Date) return v.toISOString()
  return String(v).trim()
}

/**
 * Telemarketers type call notes straight into the form's cells after two or more dashes
 * ("7058761791--NEXT WEEK FRIDAY", "yaba---not picking"). Splits a cell into the answer
 * and that remark. A single hyphen is left alone: it belongs to words like "self-employed".
 */
export function splitRemark(v: Cell): { value: Cell; remark: string } {
  if (typeof v !== 'string') return { value: v, remark: '' }
  const m = v.match(/^([\s\S]*?)\s*-{2,}\s*([\s\S]*)$/)
  return m ? { value: m[1].trim(), remark: m[2].trim() } : { value: v, remark: '' }
}

/**
 * Accepts Date cells, ISO strings and slash dates. Slash dates are read
 * day-first (Nigerian usage) unless the first part cannot be a day-of-month pair,
 * as in Google Forms' US-style timestamps (11/26/2026).
 */
export function parseDate(v: Cell): string | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString()
  const s = text(v)
  if (!s) return null
  const slash = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[ T](\d{1,2}):(\d{2}))?/)
  if (slash) {
    let [a, b] = [Number(slash[1]), Number(slash[2])]
    const year = Number(slash[3].length === 2 ? `20${slash[3]}` : slash[3])
    if (b > 12 && a <= 12) [a, b] = [b, a]
    if (a > 31 || b > 12) return null
    const dt = new Date(year, b - 1, a, Number(slash[4] ?? 9), Number(slash[5] ?? 0))
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString()
  }
  const t = Date.parse(s)
  return Number.isNaN(t) ? null : new Date(t).toISOString()
}

export function parseSource(v: Cell): Source | null {
  const s = squash(text(v))
  if (!s) return null
  const table: [string, Source][] = [
    ['insta', 'instagram'],
    ['ig', 'instagram'],
    ['face', 'facebook'],
    ['fb', 'facebook'],
    ['meta', 'facebook'],
    ['google', 'google'],
    ['search', 'google'],
    ['tiktok', 'tiktok'],
    ['website', 'website'],
    ['web', 'website'],
    ['refer', 'referral'],
    ['friend', 'referral'],
    ['whatsapp', 'whatsapp'],
    ['master', 'event'],
    ['webinar', 'event'],
    ['walk', 'walk_in'],
  ]
  const exact = SOURCES.find((x) => squash(x) === s)
  return exact ?? table.find(([k]) => s.includes(k))?.[1] ?? 'other'
}

/** The form's answers: "Immediately", "2weeks", "1month". */
export function parseReadiness(v: Cell): Readiness | null {
  const s = squash(text(v))
  if (!s) return null
  if (/^(immediate|now|asap)/.test(s)) return 'immediately'
  if (/^(2|two)week/.test(s)) return 'two_weeks'
  if (/^(1|one)?month/.test(s)) return 'one_month'
  return null
}

/** "Investment Ability (Fits Goal)": yes or no. */
export function parseAffordability(v: Cell): Affordability | null {
  const s = squash(text(v))
  if (s.startsWith('yes')) return 'fits'
  if (s.startsWith('no')) return 'short'
  return null
}

/** "Pay once (full payment)", "Pay in 2 installments", "Pay in 3 installments". */
export function parsePaymentPlan(v: Cell): PaymentPlan | null {
  const s = squash(text(v))
  if (!s) return null
  if (/once|full/.test(s)) return 'full'
  if (/(^|in)(2|two)/.test(s)) return 'two'
  if (/(^|in)(3|three)/.test(s)) return 'three'
  return null
}

/** Matches a cell to a named record by squashed name, either way round ("UI/UX" finds "UI/UX Design"). */
function matchByName<T extends { id: string; name: string }>(items: T[], v: Cell): T | null {
  const s = squash(text(v))
  if (!s) return null
  return items.find((i) => squash(i.name) === s) ?? items.find((i) => squash(i.name).includes(s) || s.includes(squash(i.name))) ?? null
}

/**
 * The class a branch cell names besides the branch ("Abuja - Weekend" finds Weekend at Abuja).
 * Only whole class names inside the cell count; the form usually gives the branch alone.
 */
function matchClass(classes: BranchClass[], v: Cell): BranchClass | null {
  const s = squash(text(v))
  if (!s) return null
  return classes.find((c) => squash(c.name) !== '' && s.includes(squash(c.name))) ?? null
}

/** Local mobile numbers start 070, 080, 081, 090 or 091 and run to eleven digits. */
const NIGERIAN_MOBILE = /^0[789][01]\d{8}$/

export interface Defaults {
  source: Source
  campaignId: string | null
  courseId: string | null
  branchId: string | null
}

export interface PreparedRow {
  line: number
  name: string
  phone: string | null
  email: string | null
  courseId: string | null
  branchId: string | null
  /** Set when the branch cell also names one of that branch's classes ("Abuja weekday"). */
  classId: string | null
  source: Source
  campaignId: string | null
  enquiredAt: string
  readiness: Readiness | null
  affordability: Affordability | null
  paymentPlan: PaymentPlan | null
  occupation: string | null
  /** The notes column plus every remark split out of another cell, each labelled with its column. */
  notes: string
  /** Blocking: the row will not import. */
  errors: string[]
  /** Informational: the row imports, with a blank where the cell could not be matched. */
  warnings: string[]
  /** An existing lead with this phone or email; the row becomes a repeat enquiry on that profile. */
  existingLeadId: string | null
  /** An earlier row in this file with the same phone or email. */
  repeatOfLine: number | null
  /**
   * Every filled cell outside the name, phone and email columns, by column name. Kept on
   * event attendees so callers see the sign-up form's answers; lead imports ignore it.
   */
  answers: Record<string, string>
}

export function prepareRows(
  rows: Record<string, Cell>[],
  mapping: Mapping,
  data: CrmData,
  defaults: Defaults,
  nowIso: string,
): PreparedRow[] {
  const seen = new Map<string, number>()
  const seenEmail = new Map<string, number>()
  return rows.map((row, i) => {
    const line = i + 2 // header is line 1 in the sheet
    const errors: string[] = []
    const warnings: string[] = []
    const remarks: string[] = []
    // Every answer cell may carry a typed-in remark; the remark goes to notes under its column's name.
    const cell = (f: ImportField): Cell => {
      const column = mapping[f]
      if (!column) return undefined
      const { value, remark } = splitRemark(row[column])
      if (remark) remarks.push(`${column}: ${remark}`)
      return value
    }

    const name = text(cell('name'))
    const rawPhone = text(cell('phone'))
    const emailText = text(cell('email')).toLowerCase()
    // Sheets carry month dividers ("AUGUST ADS") and blank lines between real rows.
    if (!name && !rawPhone && !emailText) {
      return { ...blank(line, defaults, nowIso), errors: ['A heading or blank row, not a lead'] }
    }
    if (!name) errors.push('No name')
    const phone = rawPhone ? normalizePhone(rawPhone) : null
    if (!phone) errors.push(rawPhone ? `Phone "${rawPhone}" is not a number` : 'No phone')
    else if (!phone.startsWith('+') && !NIGERIAN_MOBILE.test(phone)) warnings.push(`Phone "${rawPhone}" does not look like a Nigerian mobile number`)
    const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailText) ? emailText : null
    if (emailText && !email) warnings.push(`Email "${emailText}" left blank`)
    const courseCell = cell('course')
    const course = matchByName(data.courses, courseCell)
    if (text(courseCell) && !course) warnings.push(`Course "${text(courseCell)}" not found`)
    const branchCell = cell('branch')
    const branch = matchByName(data.branches, branchCell)
    if (text(branchCell) && !branch) warnings.push(`Branch "${text(branchCell)}" not found`)
    const cls = branch ? matchClass(data.classes.filter((c) => c.branchId === branch.id), branchCell) : null
    const campaignCell = cell('campaign')
    const campaign = matchByName(data.campaigns, campaignCell)
    if (text(campaignCell) && !campaign) warnings.push(`Campaign "${text(campaignCell)}" not found`)
    const dateCell = cell('date')
    const enquiredAt = parseDate(dateCell)
    if (text(dateCell) && !enquiredAt) warnings.push('Date not readable, used today')
    const readinessCell = cell('readiness')
    const readiness = parseReadiness(readinessCell)
    if (text(readinessCell) && !readiness) warnings.push(`Readiness "${text(readinessCell)}" not understood`)
    const affordabilityCell = cell('affordability')
    const affordability = parseAffordability(affordabilityCell)
    if (text(affordabilityCell) && !affordability) warnings.push(`Budget answer "${text(affordabilityCell)}" not understood`)
    const planCell = cell('paymentPlan')
    const paymentPlan = parsePaymentPlan(planCell)
    if (text(planCell) && !paymentPlan) warnings.push(`Instalment answer "${text(planCell)}" not understood`)
    const occupation = text(cell('occupation')) || null
    const source = parseSource(cell('source')) ?? defaults.source
    const notes = [text(cell('notes')), ...remarks].filter(Boolean).join('\n')

    const contact = new Set([mapping.name, mapping.phone, mapping.email])
    const answers = Object.fromEntries(
      Object.entries(row)
        .filter(([column]) => !contact.has(column))
        .map(([column, v]) => [column, text(v)])
        .filter(([, v]) => v !== ''),
    )
    const existing = phone ? findExistingLead(data, phone, email) : null
    const repeatOfLine = (phone ? seen.get(phone) : undefined) ?? (email ? seenEmail.get(email) : undefined) ?? null
    if (phone && repeatOfLine === null) {
      seen.set(phone, line)
      if (email) seenEmail.set(email, line)
    }
    return {
      line,
      name,
      phone,
      email,
      courseId: course?.id ?? defaults.courseId,
      branchId: branch?.id ?? defaults.branchId,
      classId: cls?.id ?? null,
      source,
      campaignId: campaign?.id ?? defaults.campaignId,
      enquiredAt: enquiredAt ?? nowIso,
      readiness,
      affordability,
      paymentPlan,
      occupation,
      notes,
      errors,
      warnings,
      existingLeadId: existing?.id ?? null,
      repeatOfLine,
      answers,
    }
  })
}

/**
 * Skips rows that belong to a lead the importer cannot see (a colleague's, another branch's, or
 * nobody's yet). prepareRows only checks the importer's own data, and the database refuses a
 * second lead with the same phone, which would stop the save partway through the sheet.
 * `onFile` holds phones and lower-cased emails, as crm_leads_on_file returns them.
 */
export function markLeadsOnFile(rows: PreparedRow[], onFile: ReadonlySet<string>): PreparedRow[] {
  return rows.map((r) =>
    r.errors.length === 0 &&
    r.repeatOfLine === null &&
    !r.existingLeadId &&
    ((r.phone !== null && onFile.has(r.phone)) || (r.email !== null && onFile.has(r.email)))
      ? { ...r, errors: ['Already a lead you cannot open (ask an admin)'] }
      : r,
  )
}

function blank(line: number, defaults: Defaults, nowIso: string): PreparedRow {
  return {
    line,
    name: '',
    phone: null,
    email: null,
    courseId: defaults.courseId,
    branchId: defaults.branchId,
    classId: null,
    source: defaults.source,
    campaignId: defaults.campaignId,
    enquiredAt: nowIso,
    readiness: null,
    affordability: null,
    paymentPlan: null,
    occupation: null,
    notes: '',
    errors: [],
    warnings: [],
    existingLeadId: null,
    repeatOfLine: null,
    answers: {},
  }
}

export type Assignment = { kind: 'none' } | { kind: 'even' } | { kind: 'one'; staffId: string }

export interface ImportSummary {
  created: number
  repeats: number
  skipped: number
  registered: number
}

/**
 * Applies prepared rows to a draft. Invalid rows and in-file repeats are skipped, never half-written.
 * With an event, the sheet is that event's sign-up list: rows become attendees, never leads,
 * because masterclass and webinar sign-ups are free and must stay out of lead figures.
 */
export function commitImport(
  d: CrmData,
  ctx: Ctx,
  rows: PreparedRow[],
  assignment: Assignment,
  eventId: string | null,
): Result<ImportSummary> {
  if (eventId) return commitAttendees(d, ctx, rows, eventId)
  const sellers = d.staff.filter((s) => s.role === 'sales' && s.active)
  if (assignment.kind === 'even' && sellers.length === 0) return { ok: false, code: 'invalid' }
  const summary: ImportSummary = { created: 0, repeats: 0, skipped: 0, registered: 0 }
  let turn = 0
  for (const row of rows) {
    if (row.errors.length > 0 || row.repeatOfLine !== null || !row.phone) {
      summary.skipped++
      continue
    }
    if (row.existingLeadId) {
      addTouchpoint(d, ctx, row.existingLeadId, {
        at: row.enquiredAt,
        source: row.source,
        campaignId: row.campaignId,
        eventId: null,
        note: 'Enquired again (spreadsheet import)',
      })
      summary.repeats++
    } else {
      const assignedTo =
        assignment.kind === 'one' ? assignment.staffId : assignment.kind === 'even' ? sellers[turn++ % sellers.length].id : null
      const created = addLead(d, ctx, {
        name: row.name,
        phone: row.phone,
        email: row.email,
        courseId: row.courseId,
        branchId: row.branchId,
        classId: row.classId,
        source: row.source,
        campaignId: row.campaignId,
        assignedTo,
        cohort: null,
        enquiredAt: row.enquiredAt,
        notes: row.notes,
        readiness: row.readiness,
        affordability: row.affordability,
        paymentPlan: row.paymentPlan,
        occupation: row.occupation,
      })
      if (!created.ok) {
        summary.skipped++
        continue
      }
      summary.created++
    }
  }
  return { ok: true, value: summary }
}

function commitAttendees(d: CrmData, ctx: Ctx, rows: PreparedRow[], eventId: string): Result<ImportSummary> {
  const summary: ImportSummary = { created: 0, repeats: 0, skipped: 0, registered: 0 }
  for (const row of rows) {
    if (row.errors.length > 0 || row.repeatOfLine !== null || !row.phone) {
      summary.skipped++
      continue
    }
    const r = registerForEvent(d, ctx, eventId, { name: row.name, phone: row.phone, email: row.email, answers: row.answers })
    if (r.ok) summary.registered++
    else if (r.code === 'already_registered') summary.repeats++
    else summary.skipped++
  }
  return { ok: true, value: summary }
}
