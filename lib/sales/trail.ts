// The breadcrumb follows where someone came from, not only where a page sits: a lead opened
// from Follow-ups reads "Telemarketers › Follow-ups › Ada". The navigation (features/sales/Shell)
// decides where each page sits; this decides how one page's trail continues the last one's.

export interface Crumb {
  /** The path without query or hash: one page, whatever its filters. */
  key: string
  label: string
  /** The full path last seen, filters included, so going back restores them. */
  href: string
}

/** Pages opened from page after page keep only this many crumbs before them, so the bar never overflows. */
export const MAX_ANCESTORS = 4

export const pathKey = (href: string) => href.split(/[?#]/)[0]

export const crumb = (label: string, href: string): Crumb => ({ key: pathKey(href), label, href })

export const sameTrail = (a: readonly Crumb[], b: readonly Crumb[]) =>
  a.length === b.length && a.every((c, i) => c.key === b[i].key && c.label === b[i].label && c.href === b[i].href)

/**
 * The trail for `self`, ending with it.
 *
 * - `home` set (a sidebar page): always its place in the navigation, whatever came before.
 * - The same page again (new filters, a re-render): its earlier ancestors.
 * - Opened from another page: that page's trail, cut where `self` already appears (going back
 *   up), else extended by it.
 * - Nothing before it (a reload, a typed link): `fallback`, where the page sits.
 */
export function continueTrail(previous: readonly Crumb[], self: Crumb, home: readonly Crumb[] | null, fallback: readonly Crumb[]): Crumb[] {
  if (home) return [...home, self]
  if (previous.at(-1)?.key === self.key) return [...previous.slice(0, -1), self]
  if (previous.length === 0) return [...fallback, self]
  const i = previous.findIndex((c) => c.key === self.key)
  return [...(i >= 0 ? previous.slice(0, i) : previous).slice(-MAX_ANCESTORS), self]
}
