import { format, parseISO } from 'date-fns'
import type { Result } from './actions'
import type { CrmEvent, EventEmail } from './types'

// Masterclass and webinar emails. Shared by the send dialog (instant feedback) and the
// API route that actually sends (pages/api/sales/event-emails.ts), so both apply one set of rules.

/**
 * Emails the CRM lets out per rolling 24 hours. NOT VERIFIED: this is the daily cap of
 * Resend's free plan as understood when this was built (100 a day, 3,000 a month); check
 * resend.com/pricing and change it here if the plan or its limits differ. The count covers
 * CRM emails only: the website's own Resend emails (OTPs, payment reminders) share the same
 * account and quota but are not counted, so Resend can still refuse before this is reached.
 */
export const DAILY_EMAIL_LIMIT = 100
/** Most people one send goes to, as agreed with Perxels. */
export const MAX_RECIPIENTS = 20
/** Same limit as the email_templates_limit trigger in the migration. */
export const MAX_TEMPLATES = 3
export const NAME_MAX = 80
export const SUBJECT_MAX = 200
export const BODY_MAX = 5000

export const PLACEHOLDERS = [
  { key: 'first_name', label: 'Their first name' },
  { key: 'name', label: 'Their full name' },
  { key: 'event', label: 'The event title' },
  { key: 'date', label: 'The event date' },
  { key: 'time', label: 'The start time' },
  { key: 'link', label: 'The joining link, or the venue' },
] as const
export type PlaceholderKey = (typeof PLACEHOLDERS)[number]['key']

const TOKEN = /\{\{\s*([a-zA-Z_]+)\s*\}\}/g
const isKey = (k: string): k is PlaceholderKey => PLACEHOLDERS.some((p) => p.key === k)

/** Placeholders the text uses that nothing fills, as typed; sending is refused while any remain. */
export function unknownPlaceholders(text: string): string[] {
  const out = new Set<string>()
  for (const m of Array.from(text.matchAll(TOKEN))) if (!isKey(m[1].toLowerCase())) out.add(m[0])
  return Array.from(out)
}

/** What each placeholder becomes for one attendee. Empty when the event lacks it (no time set). */
export function placeholderValues(event: Pick<CrmEvent, 'title' | 'date' | 'startTime' | 'venue'>, person: { name: string }): Record<PlaceholderKey, string> {
  const name = person.name.trim()
  return {
    first_name: name.split(/\s+/)[0] ?? '',
    name,
    event: event.title,
    date: format(parseISO(event.date), 'EEEE d MMMM yyyy'),
    time: event.startTime ? format(parseISO(`${event.date}T${event.startTime}`), 'h:mm a') : '',
    link: event.venue,
  }
}

export function fillPlaceholders(text: string, values: Record<PlaceholderKey, string>): string {
  return text.replace(TOKEN, (whole, key: string) => {
    const k = key.toLowerCase()
    return isKey(k) ? values[k] : whole
  })
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/**
 * Plain text as simple HTML: blank lines start paragraphs, single line breaks stay, and web
 * addresses become links. Everything is escaped first, so names and answers from sign-up
 * sheets cannot inject markup.
 */
export function bodyToHtml(text: string): string {
  const paragraphs = text
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n{2,}/)
    .map((p) => escapeHtml(p).replace(/https?:\/\/[^\s<]+/g, (url) => `<a href="${url}">${url}</a>`).replace(/\n/g, '<br>'))
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#1a1a1a">${paragraphs.map((p) => `<p style="margin:0 0 16px">${p}</p>`).join('')}</div>`
}

/** A subject is one line; pasted line breaks would break the email header. */
export const oneLine = (s: string) => s.replace(/\s*[\r\n]+\s*/g, ' ').trim()

export interface SendRequest {
  eventId: string
  registrationIds: string[]
  subject: string
  body: string
  /** The template it started from, for the record; null when written from scratch. */
  templateId: string | null
}

/** Checks a send request crossing into the API: shape, limits and placeholders. */
export function parseSendRequest(raw: unknown): Result<SendRequest> {
  const bad: Result<never> = { ok: false, code: 'invalid' }
  if (typeof raw !== 'object' || raw === null) return bad
  const eventId = 'eventId' in raw && typeof raw.eventId === 'string' ? raw.eventId : ''
  const ids = 'registrationIds' in raw && Array.isArray(raw.registrationIds) ? raw.registrationIds : null
  const subject = 'subject' in raw && typeof raw.subject === 'string' ? oneLine(raw.subject) : ''
  const body = 'body' in raw && typeof raw.body === 'string' ? raw.body.trim() : ''
  const templateId = 'templateId' in raw && typeof raw.templateId === 'string' ? raw.templateId : null
  if (!eventId || !ids || !subject || !body) return bad
  const registrationIds = ids.filter((x): x is string => typeof x === 'string' && x.length > 0)
  if (registrationIds.length !== ids.length || new Set(registrationIds).size !== ids.length) return bad
  if (registrationIds.length === 0 || registrationIds.length > MAX_RECIPIENTS) return bad
  if (subject.length > SUBJECT_MAX || body.length > BODY_MAX) return bad
  if (unknownPlaceholders(`${subject}\n${body}`).length > 0) return { ok: false, code: 'unknown_placeholder' }
  return { ok: true, value: { eventId, registrationIds, subject, body, templateId } }
}

const str = (v: object, k: string): string | null => {
  // Any object can be read by key; the value is still unknown and is checked right here.
  const x: unknown = (v as Record<string, unknown>)[k]
  return typeof x === 'string' ? x : null
}

/** A sent-email row as the API returns it, checked before it joins the store. */
export function readEventEmail(v: unknown): EventEmail | null {
  if (typeof v !== 'object' || v === null) return null
  const id = str(v, 'id')
  const eventId = str(v, 'eventId')
  const toName = str(v, 'toName')
  const toEmail = str(v, 'toEmail')
  const subject = str(v, 'subject')
  const sentBy = str(v, 'sentBy')
  const sentAt = str(v, 'sentAt')
  if (!id || !eventId || toName === null || !toEmail || !subject || !sentBy || !sentAt) return null
  return { id, eventId, registrationId: str(v, 'registrationId'), toName, toEmail, subject, templateId: str(v, 'templateId'), sentBy, sentAt, providerId: str(v, 'providerId') }
}

/** CRM emails sent in the 24 hours before `nowMs`: what DAILY_EMAIL_LIMIT is measured against. */
export const sentInLastDay = (emails: readonly Pick<EventEmail, 'sentAt'>[], nowMs: number) =>
  emails.filter((e) => Date.parse(e.sentAt) > nowMs - 86_400_000).length
