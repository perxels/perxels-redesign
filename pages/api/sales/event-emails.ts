import type { NextApiRequest, NextApiResponse } from 'next'
import { Resend } from 'resend'
import { DAILY_EMAIL_LIMIT, bodyToHtml, fillPlaceholders, parseSendRequest, placeholderValues } from '@/lib/sales/email'
import { fromRow } from '@/lib/sales/remote'
import { adminClient, reply, requireRole } from '@/lib/sales/server'

// Masterclass and webinar emails. Sending needs the Resend key, which never reaches the
// browser, so admins and telemarketers send through here.
//   POST { eventId, registrationIds (1–20), subject, body, templateId } -> { emails, logged }
// `emails` are the sent-email rows; `logged` is false when Resend sent them but the record
// could not be written (the emails still went, so the reply is not a failure).

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, code: 'invalid' })
  // Same roles as the send_event_emails capability in lib/sales/access.ts.
  const caller = await requireRole(req, ['admin', 'sales'])
  if (!caller.ok) return reply(res, caller)
  const input = parseSendRequest(req.body)
  if (!input.ok) return reply(res, input)
  const { eventId, registrationIds, subject, body } = input.value

  const apiKey = process.env.RESEND_API_KEY
  const from = process.env.RESEND_FROM_EMAIL
  // No fallback sender: Resend's test address only delivers to the account owner, so attendees would silently get nothing.
  if (!apiKey || !from) {
    console.error('sales emails: RESEND_API_KEY and RESEND_FROM_EMAIL must be set on the server')
    return reply(res, { ok: false, code: 'email_not_configured' })
  }

  const db = adminClient()
  const { data: event, error: eventError } = await db.from('events').select('id, title, date, start_time, venue').eq('id', eventId).maybeSingle()
  if (eventError) {
    console.error('sales emails: reading the event failed', eventError.code, eventError.message)
    return reply(res, { ok: false, code: 'save_failed' })
  }
  if (!event) return reply(res, { ok: false, code: 'not_found' })

  const { data: regs, error: regsError } = await db.from('registrations').select('id, name, email').eq('event_id', eventId).in('id', registrationIds)
  if (regsError) {
    console.error('sales emails: reading the attendees failed', regsError.code, regsError.message)
    return reply(res, { ok: false, code: 'save_failed' })
  }
  // Every id must be an attendee of this event with an address; anything else is a stale page or a forged request.
  if (!regs || regs.length !== registrationIds.length) return reply(res, { ok: false, code: 'not_found' })
  const people = regs.flatMap((r) => (typeof r.email === 'string' && r.email.includes('@') && typeof r.name === 'string' ? [{ id: String(r.id), name: r.name, email: r.email.trim() }] : []))
  if (people.length !== regs.length) return reply(res, { ok: false, code: 'invalid' })

  let templateId = input.value.templateId
  if (templateId) {
    const { data: t } = await db.from('email_templates').select('id').eq('id', templateId).maybeSingle()
    // Deleted while the dialog was open: the email still goes, just without the link back.
    if (!t) templateId = null
  }

  // A rolling 24 hours rather than a calendar day, so it is safe however Resend counts its day.
  const since = new Date(Date.now() - 86_400_000).toISOString()
  const { count, error: countError } = await db.from('event_emails').select('id', { count: 'exact', head: true }).gte('sent_at', since)
  if (countError) {
    console.error('sales emails: counting recent emails failed', countError.code, countError.message)
    return reply(res, { ok: false, code: 'save_failed' })
  }
  if ((count ?? 0) + people.length > DAILY_EMAIL_LIMIT) return reply(res, { ok: false, code: 'daily_limit' })

  const ev = { title: String(event.title), date: String(event.date), startTime: typeof event.start_time === 'string' ? event.start_time : null, venue: String(event.venue ?? '') }
  const messages = people.map((p) => {
    const values = placeholderValues(ev, p)
    const text = fillPlaceholders(body, values)
    return { person: p, subject: fillPlaceholders(subject, values), text, html: bodyToHtml(text) }
  })

  let sent: { data: { id: string }[] } | null = null
  try {
    const r = await new Resend(apiKey).batch.send(messages.map((m) => ({ from, to: [m.person.email], subject: m.subject, html: m.html, text: m.text })))
    if (r.error) {
      console.error('sales emails: Resend refused the batch', r.error.name, r.error.message)
      // Over the plan's quota (possibly used up by the website's own emails) reads as the daily limit.
      const name: string = r.error.name
      return reply(res, { ok: false, code: /quota/i.test(name) || /quota/i.test(r.error.message) ? 'daily_limit' : 'email_failed' })
    }
    sent = r.data
  } catch (e) {
    console.error('sales emails: calling Resend threw', e)
    return reply(res, { ok: false, code: 'email_failed' })
  }

  const sentAt = new Date().toISOString()
  const rows = messages.map((m, i) => ({
    id: crypto.randomUUID(),
    event_id: eventId,
    registration_id: m.person.id,
    to_name: m.person.name,
    to_email: m.person.email,
    subject: m.subject,
    template_id: templateId,
    sent_by: caller.value.id,
    sent_at: sentAt,
    provider_id: sent?.data[i]?.id ?? null,
  }))
  const { error: logError } = await db.from('event_emails').insert(rows)
  if (logError) console.error('sales emails: sent, but writing the record failed', logError.code, logError.message)
  return reply(res, { ok: true, value: { emails: rows.map(fromRow), logged: !logError } })
}
