import { ArrowLeftIcon, EllipsisIcon, MessageCircleIcon, PhoneIcon } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Field, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Textarea } from '@/components/ui/textarea'
import { AppShell, signedIn } from '@/features/sales/Shell'
import { FollowUpDialog, LeadDialog, LogCallDialog, LostDialog, PaymentDialog } from '@/features/sales/dialogs'
import { MemberDialog, SlotBadge } from '@/features/sales/groups'
import { useNow } from '@/features/sales/use-now'
import { day, dayTime, dueLabel, money, outcomeText, todayOn } from '@/features/sales/format'
import { EmptyState, JourneyRail, PaymentStatusBadge, Section, TemperatureBadge, useNames } from '@/features/sales/parts'
import { can, canSee } from '@/lib/sales/access'
import { ERROR_TEXT, addNote, assignLead, recoverLead, setFollowUpDone, setTemperature } from '@/lib/sales/actions'
import { whatsappLink } from '@/lib/sales/phone'
import { feesByLead, slotStatus } from '@/lib/sales/attention'
import { canSeeLead } from '@/lib/sales/selectors'
import { useSales, useViewer } from '@/lib/sales/store'
import { LABELS, type Temperature } from '@/lib/sales/types'

type Dialog = 'call' | 'follow' | 'pay' | 'lost' | 'edit' | 'group' | null

interface Entry {
  at: string
  who: string
  title: string
  body?: string
}

function LeadProfile() {
  const router = useRouter()
  const { ix, data, run } = useSales()
  const viewer = useViewer()
  const names = useNames()
  const [dialog, setDialog] = useState<Dialog>(null)
  const [note, setNote] = useState('')
  const [noteError, setNoteError] = useState('')
  const now = useNow()
  const id = typeof router.query.id === 'string' ? router.query.id : ''
  const lead = data.leads.find((l) => l.id === id)
  const today = todayOn()

  const timeline = useMemo<Entry[]>(() => {
    if (!lead) return []
    const out: Entry[] = []
    for (const c of data.calls)
      if (c.leadId === lead.id) out.push({ at: c.at, who: names.staff(c.by), title: `Call: ${outcomeText(c).toLowerCase()}`, body: c.note })
    for (const a of data.activities) if (a.leadId === lead.id) out.push({ at: a.at, who: names.staff(a.by), title: a.text })
    for (const p of data.payments) {
      if (p.leadId !== lead.id) continue
      out.push({ at: p.recordedAt, who: names.staff(p.recordedBy), title: `${LABELS.payment[p.kind]} of ${money(p.amount)} recorded`, body: `Reference ${p.reference}` })
      if (p.reviewedAt && p.reviewedBy)
        out.push({
          at: p.reviewedAt,
          who: names.staff(p.reviewedBy),
          title: `${LABELS.payment[p.kind]} of ${money(p.amount)} ${p.status}`,
          body: p.rejectReason || undefined,
        })
    }
    return out.sort((a, b) => b.at.localeCompare(a.at))
  }, [lead, data.calls, data.activities, data.payments, names])

  if (!lead || !canSeeLead(viewer, lead)) {
    return (
      <AppShell section="leads" title="Lead not found">
        <EmptyState
          title="This lead is not in your list"
          description="It may have been reassigned, or the link is from another browser's data."
          action={
            <Button asChild variant="outline">
              <Link href="/sales/leads">Back to all leads</Link>
            </Button>
          }
        />
      </AppShell>
    )
  }

  const stage = ix.stageOf(lead)
  const payments = data.payments.filter((p) => p.leadId === lead.id).sort((a, b) => b.paidOn.localeCompare(a.paidOn))
  const followUps = data.followUps.filter((f) => f.leadId === lead.id).sort((a, b) => a.dueOn.localeCompare(b.dueOn))
  const open = followUps.filter((f) => !f.doneAt)
  // Attendees are kept apart from leads; the shared phone is the only link.
  const regs = data.registrations.filter((r) => r.phone === lead.phone)
  const paid = ix.paid.get(lead.id)
  const fee = lead.courseId ? ix.courseById.get(lead.courseId)?.schoolFee ?? null : null
  const sellers = data.staff.filter((s) => s.active && s.role === 'sales')
  const fees = feesByLead(payments).get(lead.id)
  const memberships = data.groupMembers
    .filter((m) => m.leadId === lead.id && !m.leftAt)
    .flatMap((m) => {
      const g = data.groups.find((x) => x.id === m.groupId)
      return g ? [{ member: m, group: g }] : []
    })
  const joinable = data.groups.filter((g) => !g.archived && !memberships.some((m) => m.group.id === g.id))

  const saveNote = (e: FormEvent) => {
    e.preventDefault()
    if (!note.trim()) {
      setNoteError('Write the note first.')
      return
    }
    const r = run((d, ctx) => addNote(d, ctx, lead.id, note))
    if (r.ok) {
      setNote('')
      setNoteError('')
    } else setNoteError(ERROR_TEXT[r.code])
  }

  const details: [string, ReactNode][] = [
    ['Phone', <a key="p" className="tabular-nums underline-offset-4 hover:underline" href={`tel:${lead.phone}`}>{lead.phone}</a>],
    ['Email', lead.email ? <span key="e" className="break-all">{lead.email}</span> : <span className="text-muted-foreground">Not given</span>],
    ['Course', names.course(lead.courseId)],
    ['Preferred branch', names.branch(lead.branchId)],
    ['Enquired', day(lead.enquiredAt)],
    ['Came from', LABELS.source[lead.source]],
    ['Campaign', lead.campaignId ? names.campaign(lead.campaignId) : <span className="text-muted-foreground">None</span>],
    ['Course starts', fees?.courseStartsOn ? day(fees.courseStartsOn) : <span className="text-muted-foreground">Not recorded</span>],
    // Cohorts were typed in before course start dates replaced them; older leads keep theirs.
    ...(lead.cohort ? ([['Cohort', lead.cohort]] as [string, ReactNode][]) : []),
    ['Can start', lead.readiness ? LABELS.readiness[lead.readiness] : <span className="text-muted-foreground">Not asked</span>],
    [
      'Budget',
      lead.affordability ? (
        // A "no" is the one answer here a caller must plan around, so it alone carries a colour.
        <span className={lead.affordability === 'short' ? 'text-destructive' : undefined}>{LABELS.affordability[lead.affordability]}</span>
      ) : (
        <span className="text-muted-foreground">Not asked</span>
      ),
    ],
    ['Would pay', lead.paymentPlan ? LABELS.paymentPlan[lead.paymentPlan] : <span className="text-muted-foreground">Not asked</span>],
    ['Occupation', lead.occupation ?? <span className="text-muted-foreground">Not given</span>],
  ]

  return (
    <AppShell
      section="leads"
      title={lead.name}
      description={`${names.course(lead.courseId)}, ${names.branch(lead.branchId)}. Enquired ${day(lead.enquiredAt)}.`}
      actions={
        <>
          <Button asChild variant="outline">
            <a href={whatsappLink(lead.phone)} target="_blank" rel="noreferrer">
              <MessageCircleIcon data-icon="inline-start" />
              WhatsApp
            </a>
          </Button>
          <Button asChild variant="outline">
            <a href={`tel:${lead.phone}`}>
              <PhoneIcon data-icon="inline-start" />
              Call
            </a>
          </Button>
          {!lead.loss && (
            <Button type="button" onClick={() => setDialog('call')}>
              Log a call
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="icon" aria-label="More actions">
                <EllipsisIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                {!lead.loss && <DropdownMenuItem onSelect={() => setDialog('follow')}>Schedule a follow-up</DropdownMenuItem>}
                {can(viewer.role, 'record_payment') && <DropdownMenuItem onSelect={() => setDialog('pay')}>Record a payment</DropdownMenuItem>}
                {!lead.loss && canSee(viewer.role, 'whatsapp') && <DropdownMenuItem onSelect={() => setDialog('group')}>Add to a WhatsApp group</DropdownMenuItem>}
                <DropdownMenuItem onSelect={() => setDialog('edit')}>Edit details</DropdownMenuItem>
                {!lead.loss && (
                  <DropdownMenuItem variant="destructive" onSelect={() => setDialog('lost')}>
                    Mark as lost
                  </DropdownMenuItem>
                )}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
      toolbar={
        <div className="flex flex-col gap-5">
          <Link href="/sales/leads" className="order-first -my-1 inline-flex w-fit items-center gap-1.5 py-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeftIcon className="size-4" aria-hidden="true" />
            All leads
          </Link>
          <JourneyRail stage={stage} lost={!!lead.loss} size="lg" />
        </div>
      }
    >
      {lead.loss && (
        <Alert variant="destructive">
          <AlertTitle>{`Lost on ${day(lead.loss.at)}: ${LABELS.loss[lead.loss.reason].toLowerCase()}`}</AlertTitle>
          <AlertDescription>
            {`They had reached ${LABELS.stage[lead.loss.stage].toLowerCase()}.`} {lead.loss.note}
          </AlertDescription>
          <AlertAction>
            <Button type="button" size="sm" variant="outline" onClick={() => run((d, ctx) => recoverLead(d, ctx, lead.id))}>
              Reactivate
            </Button>
          </AlertAction>
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        {/* Details first in the source: on a phone they come before a long call history, and screen readers and tab order follow. */}
        <aside className="flex flex-col gap-8 rounded-xl border bg-card p-6 lg:order-last">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-sm">
            {details.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="min-w-0 break-words">{v}</dd>
              </div>
            ))}
            <dt className="self-center text-muted-foreground">Temperature</dt>
            <dd>
              <Select
                value={lead.temperature ?? 'none'}
                onValueChange={(v) => run((d, ctx) => setTemperature(d, ctx, lead.id, v === 'none' ? null : (v as Temperature)))}
              >
                <SelectTrigger size="sm" aria-label="Temperature" className="max-w-full bg-background">
                  <SelectValue>
                    <TemperatureBadge t={lead.temperature} />
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="none">Not set</SelectItem>
                    {(['hot', 'warm', 'cold'] as const).map((t) => (
                      <SelectItem key={t} value={t}>
                        {LABELS.temperature[t]}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </dd>
            <dt className="self-center text-muted-foreground">Telemarketer</dt>
            <dd>
              {can(viewer.role, 'assign_leads') ? (
                <Select value={lead.assignedTo ?? 'none'} onValueChange={(v) => run((d, ctx) => assignLead(d, ctx, lead.id, v === 'none' ? null : v))}>
                  <SelectTrigger size="sm" aria-label="Telemarketer" className="w-full bg-background">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="none">Unassigned</SelectItem>
                      {sellers.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              ) : (
                names.staff(lead.assignedTo)
              )}
            </dd>
          </dl>
          {lead.notes && (
            <p className="text-sm text-pretty">
              <span className="font-medium">First note: </span>
              {lead.notes}
            </p>
          )}

          <Separator />
          <div className="flex flex-col gap-3">
            <h2 className="font-semibold">Payments</h2>
            {fee !== null && paid && paid.slot + paid.school > 0 && (
              <p className="text-sm tabular-nums">
                {money(paid.slot + paid.school)} verified of {money(fee)}, {money(Math.max(fee - paid.slot - paid.school, 0))} to go.
              </p>
            )}
            {payments.length === 0 ? (
              <p className="text-sm text-muted-foreground">No payments recorded.</p>
            ) : (
              <ul className="flex flex-col gap-2 text-sm">
                {payments.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block">{`${LABELS.payment[p.kind]}, ${money(p.amount)}`}</span>
                      <span className="block text-muted-foreground">{day(p.paidOn)}</span>
                    </span>
                    <PaymentStatusBadge status={p.status} />
                  </li>
                ))}
              </ul>
            )}
          </div>

          {canSee(viewer.role, 'whatsapp') && (
            <>
              <Separator />
              <div className="flex flex-col gap-3">
                <h2 className="font-semibold">WhatsApp groups</h2>
                {memberships.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Not in a group.</p>
                ) : (
                  <ul className="flex flex-col gap-3 text-sm">
                    {memberships.map(({ member, group }) => (
                      <li key={member.id} className="flex items-start justify-between gap-3">
                        <span className="min-w-0">
                          <Link href={`/sales/leads/groups/${group.id}`} className="block underline-offset-4 hover:underline">
                            {group.name}
                          </Link>
                          <span className="block text-muted-foreground">{`Joined ${dayTime(member.joinedAt)}`}</span>
                          {member.leadComment && <span className="block text-muted-foreground">{`“${member.leadComment}”`}</span>}
                        </span>
                        <SlotBadge status={slotStatus(member.joinedAt, fees, now)} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}

          <Separator />
          <div className="flex flex-col gap-3">
            <h2 className="font-semibold">Follow-ups</h2>
            {open.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing scheduled.</p>
            ) : (
              <ul className="flex flex-col gap-3 text-sm">
                {open.map((f) => (
                  <li key={f.id} className="flex items-start justify-between gap-3">
                    <span className="min-w-0">
                      <span className={f.dueOn < today ? 'block text-destructive' : 'block'}>{dueLabel(f.dueOn, today)}</span>
                      {f.note && <span className="block text-muted-foreground">{f.note}</span>}
                    </span>
                    <Button type="button" size="sm" variant="outline" onClick={() => run((d, ctx) => setFollowUpDone(d, ctx, f.id, true))}>
                      Done
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {(regs.length > 0 || lead.touchpoints.length > 0) && (
            <>
              <Separator />
              <div className="flex flex-col gap-3">
                <h2 className="font-semibold">Other contacts</h2>
                <ul className="flex flex-col gap-2 text-sm">
                  {regs.map((r) => {
                    const ev = data.events.find((e) => e.id === r.eventId)
                    return (
                      <li key={r.id}>
                        <Link href={`/sales/masterclass/${r.eventId}`} className="underline-offset-4 hover:underline">
                          {ev?.title ?? 'Event'}
                        </Link>
                        <span className="block text-muted-foreground">{r.attended ? 'Attended' : 'Registered, did not attend'}</span>
                      </li>
                    )
                  })}
                  {lead.touchpoints
                    .filter((t) => !t.eventId)
                    .map((t) => (
                      <li key={t.at}>
                        {LABELS.source[t.source]}
                        <span className="block text-muted-foreground">{`${day(t.at)}. ${t.note}`}</span>
                      </li>
                    ))}
                </ul>
              </div>
            </>
          )}

          {lead.lossHistory.length > 0 && (
            <>
              <Separator />
              <div className="flex flex-col gap-3">
                <h2 className="font-semibold">Earlier losses</h2>
                <ul className="flex flex-col gap-2 text-sm">
                  {lead.lossHistory.map((h) => (
                    <li key={h.at}>
                      {LABELS.loss[h.reason]}
                      <span className="block text-muted-foreground">{`Lost ${day(h.at)}, won back ${day(h.recoveredAt)}`}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </aside>

        <Section title="History" description="Calls, notes and payments, newest first.">
          <form onSubmit={saveNote} className="flex flex-col gap-2">
            <Field data-invalid={!!noteError}>
              <FieldLabel htmlFor="note" className="sr-only">
                Add a note
              </FieldLabel>
              <Textarea id="note" rows={2} placeholder="Add a note about this lead" value={note} onChange={(e) => setNote(e.target.value)} aria-invalid={!!noteError} />
              {noteError && <p className="text-sm text-destructive">{noteError}</p>}
            </Field>
            <Button type="submit" variant="outline" className="w-fit">
              Add the note
            </Button>
          </form>
          <ol className="flex flex-col">
            {timeline.map((e, i) => (
              <li key={`${e.at}-${i}`} className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-4 border-t py-3">
                <time dateTime={e.at} className="text-sm text-muted-foreground tabular-nums">
                  {dayTime(e.at)}
                </time>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-medium">{e.title}</span>
                  {e.body && <p className="text-pretty text-muted-foreground">{e.body}</p>}
                  <span className="text-sm text-muted-foreground">{e.who}</span>
                </div>
              </li>
            ))}
          </ol>
        </Section>
      </div>

      {dialog === 'call' && <LogCallDialog lead={lead} open onOpenChange={() => setDialog(null)} followUpId={open[0] && open[0].dueOn <= today ? open[0].id : null} />}
      {dialog === 'follow' && <FollowUpDialog lead={lead} open onOpenChange={() => setDialog(null)} />}
      {dialog === 'pay' && <PaymentDialog lead={lead} open onOpenChange={() => setDialog(null)} />}
      {dialog === 'lost' && <LostDialog lead={lead} open onOpenChange={() => setDialog(null)} />}
      {dialog === 'edit' && <LeadDialog lead={lead} open onOpenChange={() => setDialog(null)} />}
      {dialog === 'group' && <MemberDialog lead={lead} groups={joinable} onClose={() => setDialog(null)} />}
    </AppShell>
  )
}

export default signedIn(LeadProfile)
