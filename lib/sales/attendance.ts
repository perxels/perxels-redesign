import type { Cell } from './import'
import { normalizePhone } from './phone'
import type { Registration } from './types'

// Matches an attendance report (a Zoom or Meet export, or any sheet) to the people registered
// for an event. Phone and email matches are certain; name matches only suggest, because people
// join under nicknames, initials or a different name order, and someone must confirm them.

export interface AttendanceColumns {
  name: string | null
  phone: string | null
  email: string | null
}

export type AttendanceMatch =
  | { by: 'phone' | 'email'; registrationId: string }
  /** Ranked best first; `best` is set only when one person clearly fits better than the rest. */
  | { by: 'name'; suggestions: string[]; best: string | null }
  | { by: 'none' }

export interface AttendanceRow {
  line: number
  name: string
  phone: string | null
  email: string | null
  match: AttendanceMatch
  /** An earlier row in the file for the same person (people leave and rejoin a call). */
  repeatOfLine: number | null
}

const text = (v: Cell) => (v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v).trim())

// Honorifics are dropped before comparing: "Engr. Tobi" registered as "Tobi Adeyemi".
const TITLES = new Set([
  'mr', 'mrs', 'miss', 'ms', 'dr', 'engr', 'eng', 'prof', 'pastor', 'pst', 'rev', 'sir', 'madam', 'chief',
  'barr', 'arc', 'pharm', 'hon', 'alhaji', 'alhaja', 'deacon', 'dcn', 'evang', 'bro', 'sis',
])

/** Lower-case words with accents, punctuation and titles removed; "(Original Name)" parts are kept as extra words. */
export function nameWords(name: string): string[] {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w !== '' && !TITLES.has(w))
}

/**
 * How well one word stands for another: the same word, or a shortened form of it at least
 * three letters long ("Tobi" in "Oluwatobi", "Seun" in "Oluwaseun", "Chi" in "Chioma"), or an
 * initial ("A" for "Adeyemi").
 */
function wordScore(a: string, b: string): number {
  if (a === b) return 1
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  if (short.length >= 3 && (long.startsWith(short) || long.endsWith(short))) return 0.8
  if (short.length === 1 && long.startsWith(short)) return 0.3
  return 0
}

/** Each sheet word pairs with at most one registered word, best pairs first. */
export function nameScore(sheetName: string, registeredName: string): number {
  const sheet = nameWords(sheetName)
  const left = nameWords(registeredName)
  let total = 0
  for (const w of sheet) {
    let best = -1
    let bestScore = 0
    left.forEach((r, i) => {
      const sc = wordScore(w, r)
      if (sc > bestScore) [best, bestScore] = [i, sc]
    })
    if (best >= 0) {
      total += bestScore
      left.splice(best, 1)
    }
  }
  return total
}

/** One full or shortened word in common is enough to suggest someone; an initial alone is not. */
const SUGGEST_FROM = 0.8

export function matchAttendance(
  rows: Record<string, Cell>[],
  columns: AttendanceColumns,
  registrations: Registration[],
): AttendanceRow[] {
  const byPhone = new Map(registrations.map((r) => [r.phone, r]))
  const byEmail = new Map(registrations.filter((r) => r.email).map((r) => [r.email?.toLowerCase() ?? '', r]))
  const cell = (row: Record<string, Cell>, column: string | null) => (column ? text(row[column]) : '')

  const read = rows.map((row, i) => {
    const rawPhone = cell(row, columns.phone)
    const rawEmail = cell(row, columns.email).toLowerCase()
    return {
      line: i + 2, // header is line 1 in the sheet
      name: cell(row, columns.name),
      phone: rawPhone ? normalizePhone(rawPhone) : null,
      email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) ? rawEmail : null,
    }
  })

  // Certain matches first, so a name suggestion never offers someone already found by phone or email.
  const claimed = new Set<string>()
  const firstLine = new Map<string, number>()
  const certain = read.map((r) => {
    const keys: string[] = []
    if (r.phone) keys.push(`phone:${r.phone}`)
    if (r.email) keys.push(`email:${r.email}`)
    if (keys.length === 0 && r.name) keys.push(`name:${nameWords(r.name).join(' ')}`)
    let repeatOfLine: number | null = null
    for (const k of keys) {
      const earlier = firstLine.get(k)
      if (earlier === undefined) firstLine.set(k, r.line)
      else if (repeatOfLine === null) repeatOfLine = earlier
    }
    const phoneHit = r.phone ? byPhone.get(r.phone) : undefined
    const emailHit = r.email ? byEmail.get(r.email) : undefined
    const found: Extract<AttendanceMatch, { registrationId: string }> | null = phoneHit
      ? { by: 'phone', registrationId: phoneHit.id }
      : emailHit
        ? { by: 'email', registrationId: emailHit.id }
        : null
    if (found && repeatOfLine === null) claimed.add(found.registrationId)
    return { ...r, repeatOfLine, found }
  })

  return certain.map(({ found, ...r }): AttendanceRow => {
    // A rejoin is listed once; its later rows are shown as repeats and change nothing.
    if (r.repeatOfLine !== null) return { ...r, match: { by: 'none' } }
    if (found) return { ...r, match: found }
    if (!r.name) return { ...r, match: { by: 'none' } }
    const ranked = registrations
      .filter((x) => !claimed.has(x.id))
      .map((x) => ({ id: x.id, score: nameScore(r.name, x.name) }))
      .filter((x) => x.score >= SUGGEST_FROM)
      .sort((a, b) => b.score - a.score)
    if (ranked.length === 0) return { ...r, match: { by: 'none' } }
    const best = ranked.length === 1 || ranked[0].score > ranked[1].score ? ranked[0].id : null
    return { ...r, match: { by: 'name', suggestions: ranked.map((x) => x.id), best } }
  })
}

/** The row that looks most like a column header for an attendance list: it names a person column. */
export function isAttendanceHeader(cells: string[]): boolean {
  return cells.some((c) => /^(full ?name|name|first ?name|participant|display ?name|attendee)/i.test(c.trim()))
}
