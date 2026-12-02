/**
 * Normalise a phone number so one person always maps to one lead profile.
 * Nigerian numbers arrive as 0803…, 803…, 234803…, +234 803 …; all become
 * 0803XXXXXXX. Anything else (foreign numbers) keeps its digits with a leading +.
 * Returns null when there are too few digits to be a phone number at all.
 */
export function normalizePhone(raw: string): string | null {
  const trimmed = raw.trim()
  const digits = trimmed.replace(/\D/g, '')
  if (digits.length < 7) return null
  // A stray leading zero before the country code ("0+234803…") is a typo, not part of the number.
  const intl = digits.replace(/^0+(?=234\d{10}$)/, '')
  if (intl.length === 13 && intl.startsWith('234')) return `0${intl.slice(3)}`
  if (digits.length === 11 && digits.startsWith('0')) return digits
  // Spreadsheets often drop the leading zero of a Nigerian mobile number.
  if (digits.length === 10 && /^[789]/.test(digits)) return `0${digits}`
  return trimmed.startsWith('+') ? `+${digits}` : digits
}

/** Link for opening a WhatsApp chat with a normalised number. */
export function whatsappLink(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  const intl = digits.length === 11 && digits.startsWith('0') ? `234${digits.slice(1)}` : digits
  return `https://wa.me/${intl}`
}
