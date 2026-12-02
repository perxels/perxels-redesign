import { ArrowRightIcon, BanknoteIcon, CalendarClockIcon, ClockAlertIcon, PhoneIncomingIcon, UsersIcon } from 'lucide-react'
import Link from 'next/link'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { FIRST_CALL_HOURS, firstCallStatus, memberRows, slotFeeWatch } from '@/lib/sales/attention'
import { canSee } from '@/lib/sales/access'
import { untouchedLeads, visibleFollowUps } from '@/lib/sales/selectors'
import { useSales, useViewer } from '@/lib/sales/store'
import type { Lead } from '@/lib/sales/types'
import { LogCallDialog } from './dialogs'
import { num, todayOn } from './format'
import { FigureRow, FirstCallBadge, Section, useNames, type Figure } from './parts'
import { useNow } from './use-now'

/** How many uncalled leads the queue lists before pointing at the full list. */
const SHOWN = 8

/**
 * The work waiting on the viewer right now, first thing on the overview: new leads nobody has
 * called, follow-ups due, and group members past the slot-fee deadline. A telemarketer sees
 * their own; managers see everyone they can see, with who holds each lead.
 */
export function WorkQueue() {
  const { ix } = useSales()
  const viewer = useViewer()
  const names = useNames()
  const nowMs = useNow()
  const today = todayOn()
  const seller = viewer.role === 'sales'
  const [calling, setCalling] = useState<Lead | null>(null)

  const q = useMemo(() => {
    const uncalled = untouchedLeads(ix, viewer)
    const follow = visibleFollowUps(ix, viewer).filter((f) => !f.doneAt && (!seller || f.assignedTo === viewer.id))
    return {
      uncalled,
      late: uncalled.filter((l) => firstCallStatus(l.createdAt, nowMs).level === 'late').length,
      dueToday: follow.filter((f) => f.dueOn === today).length,
      overdue: follow.filter((f) => f.dueOn < today).length,
      slotLate: canSee(viewer.role, 'whatsapp') ? slotFeeWatch(memberRows(ix, viewer, nowMs)).filter((r) => r.slot.kind === 'overdue').length : 0,
      active: ix.data.leads.filter((l) => !l.loss && (!seller || l.assignedTo === viewer.id)).length,
    }
  }, [ix, viewer, seller, nowMs, today])

  const figures: Figure[] = [
    {
      label: 'Not called yet',
      value: num(q.uncalled.length),
      icon: PhoneIncomingIcon,
      note: q.late > 0 ? `${num(q.late)} waiting over ${FIRST_CALL_HOURS} hours` : `Call within ${FIRST_CALL_HOURS} hours of being added`,
      alarm: q.late > 0 ? 'critical' : q.uncalled.length > 0 ? 'warning' : null,
    },
    {
      label: 'Follow-ups today',
      value: num(q.dueToday),
      icon: CalendarClockIcon,
      note: q.overdue > 0 ? `${num(q.overdue)} more overdue` : 'None overdue',
      alarm: q.overdue > 0 ? 'warning' : null,
    },
    ...(canSee(viewer.role, 'whatsapp')
      ? [
          {
            label: 'Slot fees to chase',
            value: num(q.slotLate),
            icon: BanknoteIcon,
            note: 'In a group past the 24-hour deadline',
            alarm: q.slotLate > 0 ? ('critical' as const) : null,
          },
        ]
      : []),
    { label: seller ? 'Your active leads' : 'Active leads', value: num(q.active), icon: UsersIcon, note: 'Not lost' },
  ]

  return (
    <Section
      title={seller ? 'Your work today' : 'Waiting on the team'}
      description={`New leads first: every lead should get a call within ${FIRST_CALL_HOURS} hours of being added. Any call counts, answered or not.`}
      action={
        q.dueToday + q.overdue > 0 ? (
          <Button asChild variant="outline" size="sm">
            <Link href={q.overdue > 0 ? '/sales/telemarketing/follow-ups?view=overdue' : '/sales/telemarketing/follow-ups'}>Open follow-ups</Link>
          </Button>
        ) : undefined
      }
    >
      <FigureRow figures={figures} />
      {q.uncalled.length === 0 ? (
        <p className="text-sm text-muted-foreground">Every lead has had a first call.</p>
      ) : (
        <ul className="flex flex-col divide-y">
          {q.uncalled.slice(0, SHOWN).map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
              {/* A real basis, not flex-1's zero: zero let the badge and button squeeze this
                  column to a letter wide on phones instead of wrapping below it. */}
              <span className="flex min-w-0 grow basis-48 flex-col">
                <Link href={`/sales/leads/${l.id}`} className="w-fit font-medium underline-offset-4 hover:text-brand hover:underline">
                  {l.name}
                </Link>
                <span className="text-sm text-muted-foreground tabular-nums">
                  <a href={`tel:${l.phone}`} className="hover:text-foreground">
                    {l.phone}
                  </a>
                  {!seller && ` · ${l.assignedTo ? names.staff(l.assignedTo) : 'No telemarketer yet'}`}
                </span>
              </span>
              <FirstCallBadge createdAt={l.createdAt} nowMs={nowMs} />
              <Button type="button" size="sm" onClick={() => setCalling(l)}>
                Log a call
              </Button>
            </li>
          ))}
        </ul>
      )}
      {q.uncalled.length > SHOWN && (
        <Link href="/sales/leads?status=new" className="inline-flex w-fit items-center gap-1 text-sm font-medium text-brand underline-offset-4 hover:underline">
          {`See all ${num(q.uncalled.length)} not called yet`}
          <ArrowRightIcon className="size-3.5" aria-hidden="true" />
        </Link>
      )}
      {q.late > 0 && !seller && (
        <p className="flex items-center gap-2 text-sm text-destructive">
          <ClockAlertIcon className="size-4 shrink-0" aria-hidden="true" />
          {`${num(q.late)} new ${q.late === 1 ? 'lead has' : 'leads have'} gone over ${FIRST_CALL_HOURS} hours without a call. Telemarketer health shows who holds them.`}
        </p>
      )}
      {calling && <LogCallDialog key={calling.id} lead={calling} open onOpenChange={() => setCalling(null)} />}
    </Section>
  )
}
