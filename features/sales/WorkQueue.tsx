import { BanknoteIcon, CalendarClockIcon, PhoneIncomingIcon, UsersIcon } from 'lucide-react'
import Link from 'next/link'
import { useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { FIRST_CALL_HOURS, firstCallStatus, memberRows, slotFeeWatch } from '@/lib/sales/attention'
import { canSee } from '@/lib/sales/access'
import { untouchedLeads, visibleFollowUps } from '@/lib/sales/selectors'
import { useSales, useViewer } from '@/lib/sales/store'
import { num, todayOn } from './format'
import { FigureRow, Section, type Figure } from './parts'
import { useNow } from './use-now'

/**
 * The work waiting on the viewer right now, as figures at the top of the leads page: new leads
 * nobody has called, follow-ups due, and group members past the slot-fee deadline. The list
 * below is where the leads themselves are; its filters narrow it to any of these. A telemarketer
 * sees their own; managers see everyone they can see.
 */
export function WorkQueue() {
  const { ix } = useSales()
  const viewer = useViewer()
  const nowMs = useNow()
  const today = todayOn()
  const seller = viewer.role === 'sales'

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
    </Section>
  )
}
