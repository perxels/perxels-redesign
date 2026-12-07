import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { AppShell, signedIn } from '@/features/sales/Shell'
import { notSaved } from '@/features/sales/feedback'
import { DropZone, FileCard, READ_ERRORS, readSheet, type ReadError, type Sheet } from '@/features/sales/SheetFile'
import { num } from '@/features/sales/format'
import { FigureRow, Section, useNames } from '@/features/sales/parts'
import { useQueryState } from '@/features/sales/use-query-state'
import { can } from '@/lib/sales/access'
import {
  FIELD_LABELS,
  IMPORT_FIELDS,
  commitImport,
  guessMapping,
  markLeadsOnFile,
  prepareRows,
  type Assignment,
  type ImportSummary,
  type Mapping,
} from '@/lib/sales/import'
import { seesEveryLead } from '@/lib/sales/selectors'
import { useSales, useViewer } from '@/lib/sales/store'
import { LABELS, SOURCES, type Source } from '@/lib/sales/types'

const NONE = 'none'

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
  const { data, run, whenSaved, leadsOnFile } = useSales()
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
  // Nobody by default, so a sheet is only ever shared out on purpose.
  const [assign, setAssign] = useState<string>(NONE)
  /** The last import, and whether its rows have reached the database yet (saves run in the background). */
  const [done, setDone] = useState<{ summary: ImportSummary; eventId: string | null; state: 'saving' | 'saved' | 'failed' } | null>(null)
  const importId = useRef(0)

  const sellers = data.staff.filter((s) => s.active && s.role === 'sales')
  const leadsAllowed = can(viewer.role, 'import_leads')
  // A telemarketer's new leads are always their own (addLead), so there is nobody to share them with.
  const sharesLeads = viewer.role !== 'sales'
  const eventsAllowed = can(viewer.role, 'manage_attendees') && data.events.length > 0
  // Attendees keep only their contact details as fields; every other column is kept as an answer.
  const fields = eventId || !leadsAllowed ? (['name', 'phone', 'email'] as const) : IMPORT_FIELDS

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

  const parsed = useMemo(
    () =>
      sheet && mapping
        ? prepareRows(sheet.rows, mapping, data, { source, campaignId, courseId, branchId }, new Date().toISOString())
        : [],
    [sheet, mapping, data, source, campaignId, courseId, branchId],
  )
  // Rows that would become new leads are checked against leads this viewer cannot see, which the
  // local data does not hold. Keyed by the values asked about, so a reply to an older question is dropped.
  const lookup = useMemo(() => {
    if (eventId || !leadsAllowed || seesEveryLead(viewer.role)) return null
    const phones = new Set<string>()
    const emails = new Set<string>()
    for (const r of parsed) {
      if (r.errors.length || r.repeatOfLine !== null || r.existingLeadId || !r.phone) continue
      phones.add(r.phone)
      if (r.email) emails.add(r.email)
    }
    const value = { phones: Array.from(phones).sort(), emails: Array.from(emails).sort() }
    return { ...value, key: JSON.stringify(value) }
  }, [parsed, eventId, leadsAllowed, viewer.role])
  const [lookupReply, setLookupReply] = useState<{ key: string; found: Set<string> | null } | null>(null)
  useEffect(() => {
    if (!lookup) return
    let current = true
    void leadsOnFile(lookup.phones, lookup.emails).then((r) => {
      if (!current) return
      // A refusal shows as the alert in "Check before importing", which also blocks the import.
      setLookupReply({ key: lookup.key, found: r.ok ? r.value : null })
    })
    return () => {
      current = false
    }
    // lookup.key stands for phones and emails; a new object with the same values must not ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookup?.key, leadsOnFile])
  const checked = lookup && lookupReply?.key === lookup.key ? lookupReply : null
  const checking = lookup !== null && checked === null
  const checkFailed = checked !== null && checked.found === null
  const prepared = useMemo(() => (checked?.found ? markLeadsOnFile(parsed, checked.found) : parsed), [parsed, checked])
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
    notSaved(r, 'Nothing was imported')
    if (!r.ok) return
    const summary = r.value
    const id = ++importId.current
    const what = eventId ? `${num(summary.registered)} attendees` : `${num(summary.created + summary.repeats)} rows`
    setDone({ summary, eventId, state: 'saving' })
    clearFile()
    window.scrollTo({ top: 0, behavior: 'smooth' })
    const toastId = toast.loading(`Saving ${what}…`, { description: 'Keep this tab open until it finishes.' })
    void whenSaved().then((saved) => {
      // A failed save already has its own toast (Shell's SaveErrorToast), which says why.
      if (!saved.ok) toast.dismiss(toastId)
      else
        toast.success(eventId ? `${num(summary.registered)} attendees registered` : `Import finished: ${num(summary.created)} new leads`, {
          id: toastId,
          description: eventId
            ? `${num(summary.repeats)} already signed up, ${num(summary.skipped)} skipped.`
            : `${num(summary.repeats)} added to existing profiles, ${num(summary.skipped)} skipped.`,
        })
      if (id === importId.current) setDone((x) => x && { ...x, state: saved.ok ? 'saved' : 'failed' })
    })
  }

  return (
    <AppShell
      section="leads"
      title={eventTitle ? `Import sign-ups for ${eventTitle}` : leadsAllowed ? 'Import leads' : 'Import event sign-ups'}
      // Sign-up imports belong to the event, though the page lives under /leads.
      parents={
        eventId && eventTitle
          ? [{ label: 'Masterclass', href: '/sales/masterclass' }, { label: eventTitle, href: `/sales/masterclass/${eventId}` }]
          : leadsAllowed
            ? undefined
            : [{ label: 'Masterclass', href: '/sales/masterclass' }]
      }
      description={
        eventTitle || !leadsAllowed
          ? 'Free sign-ups are registered for the event only. They are not added to Leads or counted in the overview.'
          : 'From an Excel file, or a Google Sheet downloaded as .xlsx or .csv. Anyone already on file (same phone or email) is added to their existing profile.'
      }
    >
      {!leadsAllowed && !eventsAllowed ? (
        <Alert>
          <AlertDescription>Your role cannot import leads. Ask an admin or the marketing team.</AlertDescription>
        </Alert>
      ) : (
        <>
          {done?.state === 'saving' && (
            <Alert role="status">
              <AlertTitle>Saving the import…</AlertTitle>
              <AlertDescription>Keep this tab open. This message changes when every row is saved.</AlertDescription>
            </Alert>
          )}
          {done?.state === 'failed' && (
            <Alert variant="destructive" role="alert">
              <AlertTitle>The import was not saved</AlertTitle>
              <AlertDescription>
                {done.eventId
                  ? 'Rows are saved in batches, so some people may already be registered. Importing the file again leaves those as they are.'
                  : 'Rows are saved in batches, so some may already be in Leads: check there before importing the file again, or those people will show a second enquiry.'}
              </AlertDescription>
            </Alert>
          )}
          {done?.state === 'saved' &&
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
              <Section
                title="Match the columns"
                description={eventId || !leadsAllowed ? "Guessed from the column names. Name and phone are required. Every other column is kept as the person's form answers." : 'Guessed from the column names. Name and phone are required.'}
              >
                <FieldGroup className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {fields.map((f) => (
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
                      noneLabel={leadsAllowed ? 'No, these are leads' : 'Choose the event'}
                      help={
                        eventId
                          ? 'Everyone on this sheet is registered for the event. Nobody is added to Leads.'
                          : leadsAllowed
                            ? 'Pick the event when this sheet is a free sign-up list.'
                            : 'Pick the event this sign-up sheet is for.'
                      }
                      options={data.events.map((e) => ({ value: e.id, label: e.title }))}
                    />
                  )}
                  {!eventId && leadsAllowed && (
                    <>
                  <Pick id="def-source" label={FIELD_LABELS.source} value={source} onChange={(v) => setSource((v as Source) ?? 'other')} noneLabel="Other" options={SOURCES.filter((s) => s !== 'other').map((s) => ({ value: s, label: LABELS.source[s] }))} />
                  <Pick id="def-course" label="Course" value={courseId} onChange={setCourseId} noneLabel="Leave blank" options={data.courses.map((c) => ({ value: c.id, label: c.name }))} />
                  <Pick id="def-branch" label={FIELD_LABELS.branch} value={branchId} onChange={setBranchId} noneLabel="Leave blank" options={data.branches.map((b) => ({ value: b.id, label: b.name }))} />
                  {data.campaigns.length > 0 && (
                    <Pick id="def-campaign" label={FIELD_LABELS.campaign} value={campaignId} onChange={setCampaignId} noneLabel="None" options={data.campaigns.map((c) => ({ value: c.id, label: c.name }))} />
                  )}
                  {sharesLeads && (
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
                  )}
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
                ) : checkFailed ? (
                  <Alert variant="destructive" role="alert">
                    <AlertDescription>
                      {"Could not check whether these people are already someone else's leads, so nothing can be imported yet. Choose the file again to retry."}
                    </AlertDescription>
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
                  <Button
                    type="button"
                    disabled={
                      needsMapping ||
                      checking ||
                      checkFailed ||
                      (!eventId && !leadsAllowed) ||
                      (eventId ? counts.created : counts.created + counts.repeats) === 0
                    }
                    onClick={runImport}
                  >
                    {eventId ? `Register ${num(counts.created)} attendees` : `Import ${num(counts.created + counts.repeats)} rows`}
                  </Button>
                  {checking && <span className="text-sm text-muted-foreground">Checking for people who are already leads…</span>}
                  {!eventId && !sharesLeads && <span className="text-sm text-muted-foreground">New leads are assigned to you</span>}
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
