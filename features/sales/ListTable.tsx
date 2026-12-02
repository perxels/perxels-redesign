import { Fragment, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'

/**
 * Where a column goes on a card, below `lg`:
 * - `title`: the heading block, top left (who or what the row is)
 * - `corner`: top right, beside the title (a menu or a status)
 * - `field`: a labelled value in the card's two-column grid (the default)
 * - `wide`: a labelled value across the card (free text, wide controls)
 * - `footer`: the bottom row, for the row's buttons
 * - `hidden`: on the table only
 */
export type CardSlot = 'title' | 'corner' | 'field' | 'wide' | 'footer' | 'hidden'

/** A cell that renders nothing leaves no footer row behind it. */
const present = (n: ReactNode) => n !== null && n !== undefined && n !== false

export interface Column<T> {
  /** The table heading, and the field's label on a card. */
  header: string
  /** Keeps the heading for screen readers only, as on an actions column. */
  hideHeader?: boolean
  cell: (row: T) => ReactNode
  /** Applied to the heading and every cell, on the table only. */
  className?: string
  card?: CardSlot
}

/**
 * A list of records that is a table on wide screens and a stack of cards on phones and
 * tablets. Working lists put their action (a menu, a checkbox, "Verify") in the last
 * column; on a phone that column sat past the right edge of a scrolling table, so the
 * thing a caller came to tap was out of sight. Cards keep every value and action on
 * screen. Both renderings are in the page and CSS shows one, so a resize or rotation
 * needs no re-render and no hydration-time guess at the screen size.
 */
export function ListTable<T>({
  label,
  rows,
  rowKey,
  columns,
}: {
  /** Names the card list for screen readers, since cards have no column headings. */
  label: string
  rows: readonly T[]
  rowKey: (row: T) => string
  columns: readonly Column<T>[]
}) {
  const slot = (s: CardSlot) => columns.filter((c) => (c.card ?? 'field') === s)
  const title = slot('title')
  const corner = slot('corner')
  // Wide fields go after the paired ones, so a lone field never sits beside an empty cell.
  const details = [...slot('field'), ...slot('wide')]
  const footer = slot('footer')

  return (
    <>
      <div className="hidden lg:block">
        <Table>
          <TableHeader>
            <TableRow>
              {columns.map((c) => (
                <TableHead key={c.header} className={c.className}>
                  {c.hideHeader ? <span className="sr-only">{c.header}</span> : c.header}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={rowKey(r)}>
                {columns.map((c) => (
                  <TableCell key={c.header} className={c.className}>
                    {c.card === 'footer' ? <div className="flex justify-end gap-2">{c.cell(r)}</div> : c.cell(r)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <ul aria-label={label} className="grid gap-3 md:grid-cols-2 lg:hidden">
        {rows.map((r) => {
          const actions = footer.map((c) => [c.header, c.cell(r)] as const).filter(([, n]) => present(n))
          return (
          <li key={rowKey(r)} className="flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-4">
            {(title.length > 0 || corner.length > 0) && (
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-0.5 wrap-break-word">
                  {title.map((c) => (
                    <div key={c.header}>{c.cell(r)}</div>
                  ))}
                </div>
                {corner.map((c) => (
                  <div key={c.header} className="-mt-1 -mr-1 shrink-0">
                    {c.cell(r)}
                  </div>
                ))}
              </div>
            )}
            {details.length > 0 && (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                {details.map((c) => (
                  <div key={c.header} className={cn('flex min-w-0 flex-col gap-1', c.card === 'wide' && 'col-span-2')}>
                    <dt className="text-xs text-muted-foreground">{c.header}</dt>
                    <dd className="min-w-0 wrap-break-word">{c.cell(r)}</dd>
                  </div>
                ))}
              </dl>
            )}
            {actions.length > 0 && (
              // Buttons share the row and grow taller: these are the taps the card exists for.
              <div className="flex gap-2 border-t pt-3 **:data-[slot=button]:h-10 **:data-[slot=button]:flex-1">
                {actions.map(([k, n]) => <Fragment key={k}>{n}</Fragment>)}
              </div>
            )}
          </li>
          )
        })}
      </ul>
    </>
  )
}
