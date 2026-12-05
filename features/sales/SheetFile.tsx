import { CircleAlertIcon, CircleCheckIcon, CloudUploadIcon, FileSpreadsheetIcon, XIcon } from 'lucide-react'
import { useRef, useState, type DragEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { UNLABELLED_COLUMNS, type Cell } from '@/lib/sales/import'
import { cn } from '@/lib/utils'
import { num } from './format'

// Reading an Excel or CSV file chosen or dropped on an import screen (leads, sign-ups, attendance).

const MAX_BYTES = 5 * 1024 * 1024
const MAX_ROWS = 5000

export interface Sheet {
  file: string
  headers: string[]
  rows: Record<string, Cell>[]
}

export type ReadError = 'wrong_type' | 'too_big' | 'unreadable' | 'empty' | 'too_many'

// The file picker's `accept` filter does not apply to dropped files, so the type is checked here.
const SPREADSHEET = /\.(xlsx|xls|csv)$/i

export const READ_ERRORS: Record<ReadError, string> = {
  wrong_type: 'Only Excel (.xlsx, .xls) and CSV files can be imported. In Google Sheets: File, Download, Microsoft Excel.',
  too_big: 'The file is over 5 MB. Split it, or remove columns you do not need, and try again.',
  unreadable: 'That file could not be read. Save it as .xlsx or .csv (in Google Sheets: File, Download) and try again.',
  empty: 'The first sheet has no rows under its header row.',
  too_many: `The sheet has more than ${MAX_ROWS.toLocaleString('en-NG')} rows. Import it in parts.`,
}

/** Cells from SheetJS are typed loosely; keep only the kinds the importer understands. */
function toCell(v: unknown): Cell {
  if (v === null || v === undefined) return null
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || v instanceof Date) return v
  return String(v)
}

/**
 * Reads the first sheet. Its first row holds the column names unless `isHeader` is given: then
 * the first row it accepts, within the first 30, is used instead, because exports such as Zoom's
 * attendance report put a block of meeting details above the list.
 */
export async function readSheet(file: File, isHeader?: (cells: string[]) => boolean): Promise<Sheet | ReadError> {
  if (!SPREADSHEET.test(file.name)) return 'wrong_type'
  if (file.size > MAX_BYTES) return 'too_big'
  try {
    const XLSX = await import('xlsx')
    const book = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true })
    const first = book.Sheets[book.SheetNames[0]]
    if (!first) return 'empty'
    let range: number | undefined
    if (isHeader && first['!ref']) {
      const top = XLSX.utils.sheet_to_json<unknown[]>(first, { header: 1, defval: null, raw: true, blankrows: true }).slice(0, 30)
      const at = top.findIndex((row) => isHeader(row.map((c) => (c === null || c === undefined ? '' : String(c)))))
      if (at > 0) range = XLSX.utils.decode_range(first['!ref']).s.r + at
    }
    const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(first, { defval: null, raw: true, range })
    if (raw.length === 0) return 'empty'
    if (raw.length > MAX_ROWS) return 'too_many'
    // SheetJS names headerless columns __EMPTY, __EMPTY_1, …; their text is folded into one
    // offered column so call notes written beside the form are kept.
    const keys = Object.keys(raw[0])
    const named = keys.filter((h) => !h.startsWith('__EMPTY'))
    const unnamed = keys.filter((h) => h.startsWith('__EMPTY'))
    const unlabelled = (r: Record<string, unknown>) =>
      unnamed
        .map((h) => toCell(r[h]))
        .filter((v) => v !== null && String(v).trim() !== '')
        .map((v) => String(v).trim())
        .join('; ')
    const keepUnlabelled = raw.some((r) => unlabelled(r) !== '')
    const headers = keepUnlabelled ? [...named, UNLABELLED_COLUMNS] : named
    const rows = raw.map((r): Record<string, Cell> => ({
      ...Object.fromEntries(named.map((h) => [h, toCell(r[h])])),
      ...(keepUnlabelled ? { [UNLABELLED_COLUMNS]: unlabelled(r) || null } : {}),
    }))
    return { file: file.name, headers, rows }
  } catch {
    return 'unreadable'
  }
}

const bytes = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

export function DropZone({ onFile }: { onFile: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  // dragenter and dragleave also fire when the pointer crosses child elements;
  // counting them keeps the highlight steady while a file is held over the zone.
  const depth = useRef(0)
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes('Files')

  return (
    <div
      onDragEnter={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        depth.current++
        setOver(true)
      }}
      onDragOver={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1)
        if (depth.current === 0) setOver(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        depth.current = 0
        setOver(false)
        const file = e.dataTransfer.files[0]
        if (file) onFile(file)
      }}
      className={cn(
        'flex flex-col items-center gap-5 rounded-xl border-2 border-dashed px-6 py-12 text-center transition-colors duration-(--dur-short)',
        over ? 'border-brand bg-brand-soft' : 'border-border bg-muted/30',
      )}
    >
      <span
        className={cn(
          'grid size-14 place-items-center rounded-full border-2 border-dashed transition-colors duration-(--dur-short)',
          over ? 'border-brand text-brand' : 'text-muted-foreground',
        )}
        aria-hidden="true"
      >
        <CloudUploadIcon className="size-6" />
      </span>
      <div className="flex flex-col gap-1">
        <p className="text-base font-medium">{over ? 'Drop the file to read it' : 'Choose a file or drag and drop it here'}</p>
        <p className="text-sm text-muted-foreground">Excel (.xlsx, .xls) or CSV, up to 5 MB and 5,000 rows.</p>
      </div>
      <Button type="button" variant="outline" onClick={() => input.current?.click()}>
        Browse files
      </Button>
      <input
        ref={input}
        type="file"
        accept=".xlsx,.xls,.csv"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const file = e.target.files?.[0]
          // Cleared so choosing the same file again after removing it still fires.
          e.target.value = ''
          if (file) onFile(file)
        }}
      />
    </div>
  )
}

export type FileState = { kind: 'reading' } | { kind: 'ready'; rows: number; columns: number } | { kind: 'error' }

export function FileCard({ name, size, state, onRemove }: { name: string; size: number; state: FileState; onRemove: () => void }) {
  return (
    <div className="flex items-center gap-4 rounded-xl border bg-card p-4">
      <span
        className={cn(
          'grid size-11 shrink-0 place-items-center rounded-lg',
          state.kind === 'error' ? 'bg-destructive/10 text-destructive' : 'bg-success-soft text-success',
        )}
        aria-hidden="true"
      >
        <FileSpreadsheetIcon className="size-5" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="truncate font-medium" title={name}>
          {name}
        </p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground" role="status">
          <span className="tabular-nums">{bytes(size)}</span>
          <span aria-hidden="true">·</span>
          {state.kind === 'reading' ? (
            <span className="inline-flex items-center gap-1.5">
              <Spinner /> Reading…
            </span>
          ) : state.kind === 'ready' ? (
            <span className="inline-flex items-center gap-1.5 text-success">
              <CircleCheckIcon className="size-4" />
              <span className="tabular-nums">{`${num(state.rows)} rows, ${state.columns} columns`}</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-destructive">
              <CircleAlertIcon className="size-4" /> Could not use this file
            </span>
          )}
        </p>
      </div>
      <Button type="button" size="icon" variant="ghost" onClick={onRemove} aria-label={`Remove ${name}`}>
        <XIcon />
      </Button>
    </div>
  )
}
