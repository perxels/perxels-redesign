import { CircleAlertIcon, CircleCheckIcon, CloudUploadIcon, FileSpreadsheetIcon, XIcon } from 'lucide-react'
import Link from 'next/link'
import { useMemo, useRef, useState, type DragEvent } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { AppShell, signedIn } from '@/features/sales/Shell'
import { num } from '@/features/sales/format'
import { FigureRow, Section, useNames } from '@/features/sales/parts'
import { useQueryState } from '@/features/sales/use-query-state'
import { can } from '@/lib/sales/access'
import {
  FIELD_LABELS,
  IMPORT_FIELDS,
  commitImport,
  guessMapping,
  prepareRows,
  type Assignment,
  type Cell,
  type ImportSummary,
  type Mapping,
  UNLABELLED_COLUMNS,
} from '@/lib/sales/import'
import { useSales, useViewer } from '@/lib/sales/store'
import { LABELS, SOURCES, type Source } from '@/lib/sales/types'
import { cn } from '@/lib/utils'

const MAX_BYTES = 5 * 1024 * 1024
const MAX_ROWS = 5000
const NONE = 'none'

interface Sheet {
  file: string
  headers: string[]
  rows: Record<string, Cell>[]
}

type ReadError = 'wrong_type' | 'too_big' | 'unreadable' | 'empty' | 'too_many'

// The file picker's `accept` filter does not apply to dropped files, so the type is checked here.
const SPREADSHEET = /\.(xlsx|xls|csv)$/i

const READ_ERRORS: Record<ReadError, string> = {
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

async function readSheet(file: File): Promise<Sheet | ReadError> {
  if (!SPREADSHEET.test(file.name)) return 'wrong_type'
  if (file.size > MAX_BYTES) return 'too_big'
  try {
    const XLSX = await import('xlsx')
    const book = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true })
    const first = book.Sheets[book.SheetNames[0]]
    if (!first) return 'empty'
    const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(first, { defval: null, raw: true })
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

function DropZone({ onFile }: { onFile: (file: File) => void }) {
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

type FileState = { kind: 'reading' } | { kind: 'ready'; rows: number; columns: number } | { kind: 'error' }

function FileCard({ name, size, state, onRemove }: { name: string; size: number; state: FileState; onRemove: () => void }) {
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

function Pick({
  id,
  label,
  value,
  onChange,
  options,
  noneLabel,
  help,
}: {
  id: string
  label: string
  value: string | null
  onChange: (v: string | null) => void
  options: { value: string; label: string }[]
  noneLabel: string
  help?: string
}) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select value={value ?? NONE} onValueChange={(v) => onChange(v === NONE ? null : v)}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value={NONE}>{noneLabel}</SelectItem>
            {options.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      {help && <FieldDescription>{help}</FieldDescription>}
    </Field>
  )
}

function ImportLeads() {
  const { data, run } = useSales()
  const viewer = useViewer()
  const names = useNames()
  const [file, setFile] = useState<{ name: string; size: number } | null>(null)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState<ReadError | null>(null)
  const [sheet, setSheet] = useState<Sheet | null>(null)
  // Removing or replacing a file mid-read must not let the old read land afterwards.
  const readId = useRef(0)
  const [mapping, setMapping] = useState<Mapping | null>(null)
  const [source, setSource] = useState<Source>('other')
  const [courseId, setCourseId] = useState<string | null>(null)
  const [branchId, setBranchId] = useState<string | null>(null)
  const [campaignId, setCampaignId] = useState<string | null>(null)
  // An event page links here with ?event= so its sign-up sheet is registered, not imported as leads.
  const [eventParam, setEventParam] = useQueryState('event', '')
  const eventId = data.events.some((e) => e.id === eventParam) ? eventParam : null
  const setEventId = (v: string | null) => setEventParam(v ?? '')
  const [assign, setAssign] = useState<string>('even')
  const [done, setDone] = useState<{ summary: ImportSummary; eventId: string | null } | null>(null)

  const sellers = data.staff.filter((s) => s.active && s.role === 'sales')

  const onFile = async (chosen: File) => {
    const id = ++readId.current
    setFile({ name: chosen.name, size: chosen.size })
    setReading(true)
    setError(null)
    setSheet(null)
    setMapping(null)
    setDone(null)
    const result = await readSheet(chosen)
    if (id !== readId.current) return
    setReading(false)
    if (typeof result === 'string') {
      setError(result)
      return
    }
    setSheet(result)
    setMapping(guessMapping(result.headers))
  }

  const clearFile = () => {
    readId.current++
    setFile(null)
    setReading(false)
    setError(null)
    setSheet(null)
    setMapping(null)
  }

  const prepared = useMemo(
    () =>
      sheet && mapping
        ? prepareRows(sheet.rows, mapping, data, { source, campaignId, courseId, branchId }, new Date().toISOString())
        : [],
    [sheet, mapping, data, source, campaignId, courseId, branchId],
  )
  // An event sheet registers attendees instead of creating leads, so "new" and "repeat"
  // mean new to the event and already signed up for it.
  const counts = useMemo(() => {
    let created = 0
    let repeats = 0
    let skipped = 0
    const signedUp = new Set(data.registrations.filter((x) => x.eventId === eventId).map((x) => x.phone))
    for (const r of prepared) {
      if (r.errors.length || r.repeatOfLine !== null) skipped++
      else if (eventId ? r.phone !== null && signedUp.has(r.phone) : r.existingLeadId) repeats++
      else created++
    }
    return { created, repeats, skipped }
  }, [prepared, eventId, data.registrations])
  const eventTitle = eventId ? data.events.find((e) => e.id === eventId)?.title ?? 'the event' : null
  const problems = prepared.filter((r) => r.errors.length || r.warnings.length || r.repeatOfLine !== null)

  const assignment: Assignment = assign === 'even' ? { kind: 'even' } : assign === NONE ? { kind: 'none' } : { kind: 'one', staffId: assign }
  const needsMapping = !mapping?.name || !mapping?.phone

  const runImport = () => {
    const r = run((d, ctx) => commitImport(d, ctx, prepared, assignment, eventId))
    if (r.ok) {
      setDone({ summary: r.value, eventId })
      clearFile()
    }
  }

  return (
    <AppShell
      section="leads"
      title={eventTitle ? `Import sign-ups for ${eventTitle}` : 'Import leads'}
      description={
        eventTitle
          ? 'Free sign-ups are registered for the event only. They are not added to Leads or counted in the overview.'
          : 'From an Excel file, or a Google Sheet downloaded as .xlsx or .csv. Anyone already on file (same phone or email) is added to their existing profile.'
      }
    >
      {!can(viewer.role, 'import_leads') ? (
        <Alert>
          <AlertDescription>Your role cannot import leads. Ask an admin or the marketing team.</AlertDescription>
        </Alert>
      ) : (
        <>
          {done &&
            (done.eventId ? (
              <Alert role="status">
                <AlertTitle>{`${num(done.summary.registered)} attendees registered`}</AlertTitle>
                <AlertDescription>
                  {`${num(done.summary.repeats)} were already signed up and ${num(done.summary.skipped)} rows were skipped. No leads were created.`}{' '}
                  <Link className="underline underline-offset-4" href={`/sales/masterclass/${done.eventId}`}>
                    Open the event
                  </Link>
                </AlertDescription>
              </Alert>
            ) : (
              <Alert role="status">
                <AlertTitle>{`${num(done.summary.created)} new leads added`}</AlertTitle>
                <AlertDescription>
                  {`${num(done.summary.repeats)} repeat enquiries went onto existing profiles and ${num(done.summary.skipped)} rows were skipped.`}{' '}
                  <Link className="underline underline-offset-4" href="/sales/leads?status=new">
                    See who needs a first call
                  </Link>
                </AlertDescription>
              </Alert>
            ))}

          <Section title="Choose the file" description="The first sheet is read, and its first row must hold the column names.">
            {file ? (
              <FileCard
                name={file.name}
                size={file.size}
                state={reading ? { kind: 'reading' } : sheet ? { kind: 'ready', rows: sheet.rows.length, columns: sheet.headers.length } : { kind: 'error' }}
                onRemove={clearFile}
              />
            ) : (
              <DropZone onFile={onFile} />
            )}
            {error && (
              <Alert variant="destructive" role="alert">
                <AlertDescription>{READ_ERRORS[error]}</AlertDescription>
              </Alert>
            )}
          </Section>

          {sheet && mapping && (
            <>
              <Section title="Match the columns" description="Guessed from the column names. Name and phone are required.">
                <FieldGroup className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {IMPORT_FIELDS.map((f) => (
                    <Pick
                      key={f}
                      id={`map-${f}`}
                      label={FIELD_LABELS[f]}
                      value={mapping[f]}
                      onChange={(v) => setMapping({ ...mapping, [f]: v })}
                      noneLabel="Not in this sheet"
                      options={sheet.headers.map((h) => ({ value: h, label: h }))}
                    />
                  ))}
                </FieldGroup>
              </Section>

              <Section title="Fill the gaps" description="Used wherever a row leaves the column blank or the column is missing.">
                <FieldGroup className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {data.events.length > 0 && (
                    <Pick
                      id="def-event"
                      label="Masterclass or webinar sign-ups"
                      value={eventId}
                      onChange={setEventId}
                      noneLabel="No, these are leads"
                      help={eventId ? 'Everyone on this sheet is registered for the event. Nobody is added to Leads.' : 'Pick the event when this sheet is a free sign-up list.'}
                      options={data.events.map((e) => ({ value: e.id, label: e.title }))}
                    />
                  )}
                  {!eventId && (
                    <>
                  <Pick id="def-source" label="Source" value={source} onChange={(v) => setSource((v as Source) ?? 'other')} noneLabel="Other" options={SOURCES.filter((s) => s !== 'other').map((s) => ({ value: s, label: LABELS.source[s] }))} />
                  <Pick id="def-course" label="Course" value={courseId} onChange={setCourseId} noneLabel="Leave blank" options={data.courses.map((c) => ({ value: c.id, label: c.name }))} />
                  <Pick id="def-branch" label="Branch" value={branchId} onChange={setBranchId} noneLabel="Leave blank" options={data.branches.map((b) => ({ value: b.id, label: b.name }))} />
                  {data.campaigns.length > 0 && (
                    <Pick id="def-campaign" label="Campaign" value={campaignId} onChange={setCampaignId} noneLabel="None" options={data.campaigns.map((c) => ({ value: c.id, label: c.name }))} />
                  )}
                  <Pick
                    id="def-assign"
                    label="Share new leads with"
                    value={assign === NONE ? null : assign}
                    onChange={(v) => setAssign(v ?? NONE)}
                    noneLabel="Nobody yet"
                    options={[
                      ...(sellers.length > 0 ? [{ value: 'even', label: `All telemarketers, evenly (${sellers.length})` }] : []),
                      ...sellers.map((s) => ({ value: s.id, label: s.name })),
                    ]}
                  />
                    </>
                  )}
                </FieldGroup>
              </Section>

              <Section title="Check before importing">
                <FigureRow
                  figures={[
                    eventId
                      ? { label: 'New attendees', value: num(counts.created) }
                      : { label: 'New leads', value: num(counts.created) },
                    eventId
                      ? { label: 'Already signed up', value: num(counts.repeats), note: 'Left as they are' }
                      : { label: 'Already leads', value: num(counts.repeats), note: 'Same phone or email; added to their profile' },
                    { label: 'Skipped', value: num(counts.skipped), note: 'Listed below' },
                  ]}
                />
                {needsMapping ? (
                  <Alert variant="destructive">
                    <AlertDescription>Match the name and phone columns to continue.</AlertDescription>
                  </Alert>
                ) : (
                  problems.length > 0 && (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Row</TableHead>
                          <TableHead>Name</TableHead>
                          <TableHead>What happens</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {problems.slice(0, 50).map((r) => (
                          <TableRow key={r.line}>
                            <TableCell className="tabular-nums">{r.line}</TableCell>
                            <TableCell>{r.name || <span className="text-muted-foreground">No name</span>}</TableCell>
                            <TableCell className="whitespace-normal">
                              {r.errors.length > 0
                                ? `Skipped: ${r.errors.join(', ').toLowerCase()}`
                                : r.repeatOfLine !== null
                                  ? `Skipped: same person as row ${r.repeatOfLine} (phone or email)`
                                  : `Imported. ${r.warnings.join('. ')}`}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )
                )}
                {problems.length > 50 && <p className="text-sm text-muted-foreground">{`And ${num(problems.length - 50)} more rows with notes.`}</p>}
                <div className="flex flex-wrap items-center gap-3">
                  <Button type="button" disabled={needsMapping || (eventId ? counts.created : counts.created + counts.repeats) === 0} onClick={runImport}>
                    {eventId ? `Register ${num(counts.created)} attendees` : `Import ${num(counts.created + counts.repeats)} rows`}
                  </Button>
                  {eventTitle && <span className="text-sm text-muted-foreground">{`For ${eventTitle}; they stay out of Leads`}</span>}
                  {!eventId && courseId && <span className="text-sm text-muted-foreground">{`Blank courses become ${names.course(courseId)}`}</span>}
                </div>
              </Section>
            </>
          )}
        </>
      )}
    </AppShell>
  )
}

export default signedIn(ImportLeads)
