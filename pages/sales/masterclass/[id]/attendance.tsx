import Link from 'next/link'
import { useRouter } from 'next/router'
import { useMemo, useRef, useState } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { FieldGroup } from '@/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { AppShell, signedIn } from '@/features/sales/Shell'
import { notSaved } from '@/features/sales/feedback'
import { DropZone, FileCard, READ_ERRORS, readSheet, type ReadError, type Sheet } from '@/features/sales/SheetFile'
import { Choice } from '@/features/sales/dialogs'
import { num } from '@/features/sales/format'
import { EmptyState, FigureRow, Section } from '@/features/sales/parts'
import { can } from '@/lib/sales/access'
import { saveAttendance, type AttendanceSummary } from '@/lib/sales/actions'
import { isAttendanceHeader, matchAttendance, type AttendanceColumns } from '@/lib/sales/attendance'
import { guessMapping } from '@/lib/sales/import'
import { useSales, useViewer } from '@/lib/sales/store'

const NOBODY = 'nobody'

function Attendance() {
  const router = useRouter()
  const { data, run } = useSales()
  const viewer = useViewer()
  const id = typeof router.query.id === 'string' ? router.query.id : ''
  const event = data.events.find((e) => e.id === id)
  const regs = useMemo(() => data.registrations.filter((r) => r.eventId === id), [data.registrations, id])

  const [file, setFile] = useState<{ name: string; size: number } | null>(null)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState<ReadError | null>(null)
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const readId = useRef(0)
  const [columns, setColumns] = useState<AttendanceColumns>({ name: null, phone: null, email: null })
  // Name matches by sheet line: who they were matched to, and whether someone confirmed it.
  const [picked, setPicked] = useState<Record<number, string | null>>({})
  const [confirmed, setConfirmed] = useState<Set<number>>(new Set())
  const [adding, setAdding] = useState<Set<number>>(new Set())
  const [done, setDone] = useState<AttendanceSummary | null>(null)

  const rows = useMemo(() => (sheet ? matchAttendance(sheet.rows, columns, regs) : []), [sheet, columns, regs])

  const reset = () => {
    setPicked({})
    setConfirmed(new Set())
    setAdding(new Set())
  }

  const onFile = async (chosen: File) => {
    const n = ++readId.current
    setFile({ name: chosen.name, size: chosen.size })
    setReading(true)
    setError(null)
    setSheet(null)
    setDone(null)
    reset()
    const result = await readSheet(chosen, isAttendanceHeader)
    if (n !== readId.current) return
    setReading(false)
    if (typeof result === 'string') return setError(result)
    const guess = guessMapping(result.headers)
    setSheet(result)
    setColumns({ name: guess.name, phone: guess.phone, email: guess.email })
  }

  const clearFile = () => {
    readId.current++
    setFile(null)
    setReading(false)
    setError(null)
    setSheet(null)
    reset()
  }

  if (!event) {
    return (
      <AppShell section="events" title="Event not found">
        <EmptyState title="This event does not exist" description="It may have been deleted." action={<Button asChild variant="outline"><Link href="/sales/masterclass">All events</Link></Button>} />
      </AppShell>
    )
  }

  const certain = rows.filter((r) => r.match.by === 'phone' || r.match.by === 'email')
  const named = rows.flatMap((r) => (r.match.by === 'name' ? [{ row: r, match: r.match }] : []))
  const unmatched = rows.filter((r) => r.match.by === 'none' && r.repeatOfLine === null && (r.name || r.phone || r.email))
  const repeats = rows.filter((r) => r.repeatOfLine !== null)
  const choiceFor = (line: number, best: string | null) => (line in picked ? picked[line] : best)
  const confirmedIds = named.flatMap(({ row, match }) => {
    const choice = choiceFor(row.line, match.best)
    return confirmed.has(row.line) && choice ? [choice] : []
  })
  const ids = [...certain.flatMap((r) => (r.match.by === 'phone' || r.match.by === 'email' ? [r.match.registrationId] : [])), ...confirmedIds]
  const toAdd = unmatched.filter((r) => adding.has(r.line) && r.phone)
  const regName = (regId: string) => regs.find((r) => r.id === regId)?.name ?? 'Unknown'
  const regLabel = (regId: string) => {
    const r = regs.find((x) => x.id === regId)
    return r ? `${r.name} (${r.phone})` : 'Unknown'
  }

  const toggle = (set: Set<number>, line: number, on: boolean) => {
    const next = new Set(set)
    if (on) next.add(line)
    else next.delete(line)
    return next
  }

  const save = () => {
    const r = run((d, ctx) => saveAttendance(d, ctx, event.id, { registrationIds: ids, add: toAdd.map((x) => ({ name: x.name, phone: x.phone ?? '', email: x.email })) }))
    notSaved(r, 'Attendance was not saved')
    if (r.ok) {
      setDone(r.value)
      clearFile()
    }
  }

  return (
    <AppShell
      section="events"
      title={`Attendance for ${event.title}`}
      parents={[{ label: 'Masterclass', href: '/sales/masterclass' }, { label: event.title, href: `/sales/masterclass/${event.id}` }]}
      description="Import the attendance report (Zoom, Google Meet, or any sheet with names). People are matched by phone, then email, then name."
    >
      {!can(viewer.role, 'manage_attendees') ? (
        <Alert>
          <AlertDescription>Your role cannot mark attendance. Ask an admin.</AlertDescription>
        </Alert>
      ) : (
        <>
          {done && (
            <Alert role="status">
              <AlertTitle>{`${num(done.marked + done.added)} marked as attended`}</AlertTitle>
              <AlertDescription>
                {`${num(done.added)} of them were added because they came without signing up.${done.skipped ? ` ${num(done.skipped)} could not be saved.` : ''}`}{' '}
                <Link className="underline underline-offset-4" href={`/sales/masterclass/${event.id}`}>
                  Open the event
                </Link>
              </AlertDescription>
            </Alert>
          )}

          <Section title="Choose the file" description="Excel or CSV. A block of meeting details above the list is skipped.">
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

          {sheet && (
            <>
              <Section title="Match the columns" description="Guessed from the column names. A name column is needed; phone and email make matches certain.">
                <FieldGroup className="grid gap-4 md:grid-cols-3">
                  {(['name', 'phone', 'email'] as const).map((f) => (
                    <Choice
                      key={f}
                      id={`att-col-${f}`}
                      label={{ name: 'Name', phone: 'Phone', email: 'Email' }[f]}
                      value={columns[f]}
                      onChange={(v) => {
                        reset()
                        setColumns({ ...columns, [f]: v })
                      }}
                      noneLabel="Not in this sheet"
                      options={sheet.headers.map((h) => ({ value: h, label: h }))}
                    />
                  ))}
                </FieldGroup>
              </Section>

              <Section title="Check before saving">
                <FigureRow
                  figures={[
                    { label: 'Found by phone or email', value: num(certain.length), note: 'Marked as attended' },
                    { label: 'Names to confirm', value: num(named.length), note: `${num(confirmedIds.length)} confirmed` },
                    { label: 'Not on the list', value: num(unmatched.length), note: `${num(toAdd.length)} to add` },
                    { label: 'Repeats', value: num(repeats.length), note: 'Rejoined the call; counted once' },
                  ]}
                />

                {named.length > 0 && (
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                      <h3 className="font-medium">Names to confirm</h3>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setConfirmed(new Set(named.filter(({ row, match }) => choiceFor(row.line, match.best)).map(({ row }) => row.line)))}
                      >
                        Confirm every suggested match
                      </Button>
                    </div>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>In the sheet</TableHead>
                          <TableHead>Registered as</TableHead>
                          <TableHead>Confirm</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {named.map(({ row, match }) => {
                          const choice = choiceFor(row.line, match.best)
                          const rest = regs.filter((r) => !match.suggestions.includes(r.id))
                          return (
                            <TableRow key={row.line}>
                              <TableCell className="whitespace-normal">
                                {row.name}
                                {row.email && <span className="block text-sm text-muted-foreground">{row.email}</span>}
                              </TableCell>
                              <TableCell>
                                <Select
                                  value={choice ?? NOBODY}
                                  onValueChange={(v) => {
                                    setPicked({ ...picked, [row.line]: v === NOBODY ? null : v })
                                    setConfirmed(toggle(confirmed, row.line, v !== NOBODY))
                                  }}
                                >
                                  <SelectTrigger className="w-full min-w-56" aria-label={`Who ${row.name} is`}>
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectGroup>
                                      <SelectItem value={NOBODY}>Nobody registered</SelectItem>
                                    </SelectGroup>
                                    <SelectGroup>
                                      <SelectLabel>Likely</SelectLabel>
                                      {match.suggestions.map((regId) => (
                                        <SelectItem key={regId} value={regId}>
                                          {regLabel(regId)}
                                        </SelectItem>
                                      ))}
                                    </SelectGroup>
                                    {rest.length > 0 && (
                                      <SelectGroup>
                                        <SelectLabel>Everyone else</SelectLabel>
                                        {rest.map((r) => (
                                          <SelectItem key={r.id} value={r.id}>
                                            {regLabel(r.id)}
                                          </SelectItem>
                                        ))}
                                      </SelectGroup>
                                    )}
                                  </SelectContent>
                                </Select>
                              </TableCell>
                              <TableCell>
                                <label className="-m-2 inline-flex p-2.5">
                                  <Checkbox
                                    checked={confirmed.has(row.line)}
                                    disabled={!choice}
                                    aria-label={choice ? `${row.name} is ${regName(choice)}` : `Choose who ${row.name} is first`}
                                    onCheckedChange={(v) => setConfirmed(toggle(confirmed, row.line, v === true))}
                                  />
                                </label>
                              </TableCell>
                            </TableRow>
                          )
                        })}
                      </TableBody>
                    </Table>
                  </div>
                )}

                {unmatched.length > 0 && (
                  <div className="flex flex-col gap-3">
                    <h3 className="font-medium">Not on the list</h3>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>In the sheet</TableHead>
                          <TableHead>Add as an attendee</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {unmatched.map((r) => (
                          <TableRow key={r.line}>
                            <TableCell className="whitespace-normal">
                              {r.name || <span className="text-muted-foreground">No name</span>}
                              {(r.phone || r.email) && <span className="block text-sm text-muted-foreground">{[r.phone, r.email].filter(Boolean).join(', ')}</span>}
                            </TableCell>
                            <TableCell className="whitespace-normal">
                              {r.phone && r.name ? (
                                <label className="inline-flex items-center gap-2">
                                  <Checkbox checked={adding.has(r.line)} onCheckedChange={(v) => setAdding(toggle(adding, r.line, v === true))} />
                                  <span className="text-sm">Came without signing up</span>
                                </label>
                              ) : (
                                <span className="text-sm text-muted-foreground">
                                  {r.name ? 'No phone in the sheet. Register them by hand on the event page if they should count.' : 'No name. Left out.'}
                                </span>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}

                {!columns.name && !columns.phone && !columns.email ? (
                  <Alert variant="destructive">
                    <AlertDescription>Match at least the name column to continue.</AlertDescription>
                  </Alert>
                ) : (
                  <div className="flex flex-wrap items-center gap-3">
                    <Button type="button" disabled={ids.length + toAdd.length === 0} onClick={save}>
                      {`Mark ${num(new Set(ids).size + toAdd.length)} as attended`}
                    </Button>
                    {named.length > confirmedIds.length && (
                      <span className="text-sm text-muted-foreground">{`${num(named.length - confirmedIds.length)} unconfirmed names are left as they are`}</span>
                    )}
                  </div>
                )}
              </Section>
            </>
          )}
        </>
      )}
    </AppShell>
  )
}

export default signedIn(Attendance)
