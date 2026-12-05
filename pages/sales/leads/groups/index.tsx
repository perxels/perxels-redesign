import { CircleAlertIcon, ClockIcon, HourglassIcon, UsersRoundIcon } from 'lucide-react'
import Link from 'next/link'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { AppShell, signedIn } from '@/features/sales/Shell'
import { PaymentDialog } from '@/features/sales/dialogs'
import { day, dayTime, money, num, todayOn } from '@/features/sales/format'
import { GroupDialog, SchoolBadge, SlotBadge } from '@/features/sales/groups'
import { useNow } from '@/features/sales/use-now'
import { ListTable } from '@/features/sales/ListTable'
import { EmptyState, FigureRow, FilterSelect, useNames } from '@/features/sales/parts'
import { useQueryState } from '@/features/sales/use-query-state'
import { can } from '@/lib/sales/access'
import {
  SCHOOL_FEE_CHASE_DAYS,
  SLOT_FEE_WINDOW_HOURS,
  START_SOON_DAYS,
  memberRows,
  schoolFeeWatch,
  slotFeeWatch,
  type MemberRow,
  type SchoolRow,
} from '@/lib/sales/attention'
import { ContactLink } from '@/features/sales/ContactLink'
import { sum } from '@/lib/sales/selectors'
import { useSales, useViewer } from '@/lib/sales/store'
import type { Lead, WhatsappGroup } from '@/lib/sales/types'

const LeadCell = ({ lead, sub }: { lead: Lead; sub?: string }) => (
  <>
    <Link className="font-medium underline-offset-4 hover:underline" href={`/sales/leads/${lead.id}`}>
      {lead.name}
    </Link>
    <ContactLink channel="whatsapp" phone={lead.phone} contact={{ leadId: lead.id }} className="block text-sm text-muted-foreground tabular-nums underline-offset-4 hover:underline">
      {sub ?? lead.phone}
    </ContactLink>
  </>
)

function Groups() {
  const { ix, data } = useSales()
  const viewer = useViewer()
  const names = useNames()
  const now = useNow()
  const today = todayOn()
  const [tab, setTab] = useQueryState('tab', 'groups')
  const [owner] = useQueryState('owner', 'all')
  const [archived, setArchived] = useQueryState('archived', 'no')
  const [creating, setCreating] = useState(false)
  const [paying, setPaying] = useState<Lead | null>(null)
  const manager = viewer.role !== 'sales'

  const v = useMemo(() => {
    const members = memberRows(ix, viewer, now)
    const mineOnly = (l: Lead) => owner === 'all' || (owner === 'none' ? !l.assignedTo : l.assignedTo === owner)
    const slot = slotFeeWatch(members).filter((r) => mineOnly(r.lead))
    const school = schoolFeeWatch(ix, viewer, today).filter((r) => mineOnly(r.lead))
    const byGroup = new Map<string, MemberRow[]>()
    for (const r of members) byGroup.set(r.group.id, [...(byGroup.get(r.group.id) ?? []), r])
    const groups = data.groups
      .filter((g) => (archived === 'yes' ? g.archived : !g.archived))
      .map((g) => {
        const rows = byGroup.get(g.id) ?? []
        return {
          group: g,
          members: rows.length,
          paid: rows.filter((r) => r.slot.kind === 'paid').length,
          waiting: rows.filter((r) => r.slot.kind === 'waiting').length,
          overdue: rows.filter((r) => r.slot.kind === 'overdue' && !r.lead.loss).length,
        }
      })
      .sort((a, b) => b.overdue - a.overdue || b.group.createdAt.localeCompare(a.group.createdAt))
    return {
      members,
      slot,
      overdue: slot.filter((r) => r.slot.kind === 'overdue'),
      waiting: slot.filter((r) => r.slot.kind === 'waiting'),
      school,
      schoolDue: school.filter((r) => r.level !== 'waiting'),
      groups,
    }
  }, [ix, data.groups, viewer, now, today, owner, archived])

  const inGroups = new Set(v.members.map((r) => r.lead.id)).size
  const stake = sum(v.schoolDue.map((r) => r.atStake ?? 0))

  return (
    <AppShell
      section="whatsapp"
      title="WhatsApp groups"
      description={`Who joined each group, and who still owes a fee. Members have ${SLOT_FEE_WINDOW_HOURS} hours from joining to pay the slot fee.`}
      actions={
        can(viewer.role, 'manage_groups') && (
          <Button type="button" onClick={() => setCreating(true)}>
            Create a group
          </Button>
        )
      }
      toolbar={
        <div className="flex flex-col gap-3">
          <ToggleGroup type="single" variant="outline" value={tab} onValueChange={(x) => x && setTab(x)} aria-label="View" className="flex-wrap">
            <ToggleGroupItem value="groups">Groups</ToggleGroupItem>
            <ToggleGroupItem value="slot" className="tabular-nums">{`Slot fee due ${v.slot.length}`}</ToggleGroupItem>
            <ToggleGroupItem value="school" className="tabular-nums">{`School fee due ${v.schoolDue.length}`}</ToggleGroupItem>
          </ToggleGroup>
          {tab !== 'groups' && manager && (
            <div className="flex flex-wrap items-center gap-2">
              <FilterSelect
                label="Telemarketer"
                param="owner"
                allLabel="Everyone"
                options={[...data.staff.filter((s) => s.role === 'sales').map((s) => ({ value: s.id, label: s.name })), { value: 'none', label: 'Unassigned' }]}
              />
            </div>
          )}
        </div>
      }
    >
      <FigureRow
        figures={[
          { label: 'In a group', value: num(inGroups), note: `${num(v.groups.length)} ${archived === 'yes' ? 'archived' : 'live'} groups`, icon: UsersRoundIcon },
          { label: 'Inside the 24 hours', value: num(v.waiting.length), note: 'Not paid yet, still in time', icon: HourglassIcon },
          {
            label: 'Slot fee overdue',
            value: num(v.overdue.length),
            note: v.overdue.length ? 'In a group past the deadline' : 'Nobody is past the deadline',
            icon: CircleAlertIcon,
            alarm: v.overdue.length ? 'critical' : null,
          },
          {
            label: 'School fee due',
            value: num(v.schoolDue.length),
            note: stake > 0 ? `${money(stake)} still to come` : `Slot fee ${SCHOOL_FEE_CHASE_DAYS}+ days ago, or starting soon`,
            icon: ClockIcon,
            alarm: v.school.some((r) => r.level === 'urgent') ? 'critical' : v.schoolDue.length ? 'warning' : null,
          },
        ]}
      />

      {tab === 'groups' && (
        <>
          <div className="flex justify-end">
            <ToggleGroup type="single" variant="outline" size="sm" value={archived} onValueChange={(x) => x && setArchived(x)} aria-label="Which groups">
              <ToggleGroupItem value="no">Live</ToggleGroupItem>
              <ToggleGroupItem value="yes">Archived</ToggleGroupItem>
            </ToggleGroup>
          </div>
          {v.groups.length === 0 ? (
            <EmptyState
              title={archived === 'yes' ? 'No archived groups' : 'No WhatsApp groups yet'}
              description="Create a group for each class you invite leads into, then add leads as they join."
              action={
                can(viewer.role, 'manage_groups') && archived !== 'yes' ? (
                  <Button type="button" variant="outline" onClick={() => setCreating(true)}>
                    Create a group
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <ListTable
              label="WhatsApp groups"
              rows={v.groups}
              rowKey={(r) => r.group.id}
              columns={[
                {
                  header: 'Group',
                  card: 'title',
                  className: 'sticky left-0 z-1 bg-background',
                  cell: (r) => (
                    <>
                      <Link className="font-medium underline-offset-4 hover:underline" href={`/sales/leads/groups/${r.group.id}`}>
                        {r.group.name}
                      </Link>
                      <span className="block text-sm text-muted-foreground">{`${names.course(r.group.courseId)}, ${names.branch(r.group.branchId)}`}</span>
                    </>
                  ),
                },
                { header: 'Members', className: 'text-right tabular-nums', cell: (r) => <span className="tabular-nums">{num(r.members)}</span> },
                { header: 'Slot fee paid', className: 'text-right tabular-nums', cell: (r) => <span className="tabular-nums text-success">{num(r.paid)}</span> },
                { header: 'Inside 24 hours', className: 'text-right tabular-nums', cell: (r) => <span className="tabular-nums">{num(r.waiting)}</span> },
                {
                  header: 'Overdue',
                  card: 'corner',
                  className: 'text-right tabular-nums',
                  cell: (r) =>
                    r.overdue > 0 ? (
                      <span className="rounded-md bg-destructive-soft px-2 py-0.5 text-sm font-semibold text-destructive tabular-nums">{`${num(r.overdue)} overdue`}</span>
                    ) : (
                      <span className="text-sm text-muted-foreground">None overdue</span>
                    ),
                },
                { header: 'Created', className: 'tabular-nums', cell: (r: { group: WhatsappGroup }) => <span className="text-sm text-muted-foreground">{day(r.group.createdAt)}</span> },
              ]}
            />
          )}
        </>
      )}

      {tab === 'slot' &&
        (v.slot.length === 0 ? (
          <EmptyState title="Everyone in a group has paid the slot fee" description="Members who have not paid show here from the moment they join, and turn red once the 24 hours are up." />
        ) : (
          <ListTable
            label="Slot fees due"
            rows={v.slot}
            rowKey={(r) => r.member.id}
            columns={[
              { header: 'Lead', card: 'title', className: 'sticky left-0 z-1 bg-background', cell: (r) => <LeadCell lead={r.lead} /> },
              { header: 'Status', card: 'corner', cell: (r) => <SlotBadge status={r.slot} /> },
              {
                header: 'Group',
                cell: (r) => (
                  <Link className="underline-offset-4 hover:underline" href={`/sales/leads/groups/${r.group.id}`}>
                    {r.group.name}
                  </Link>
                ),
              },
              { header: 'Joined', className: 'tabular-nums', cell: (r) => <span className="tabular-nums">{dayTime(r.member.joinedAt)}</span> },
              ...(manager ? [{ header: 'Telemarketer', cell: (r: MemberRow) => names.staff(r.lead.assignedTo) }] : []),
              { header: 'What they said', card: 'wide', className: 'max-w-72 whitespace-normal', cell: (r) => r.member.leadComment || <span className="text-muted-foreground">Nothing noted</span> },
              ...(can(viewer.role, 'record_payment')
                ? [
                    {
                      header: 'Actions',
                      hideHeader: true,
                      card: 'footer' as const,
                      cell: (r: MemberRow) => (
                        <Button type="button" size="sm" variant="outline" onClick={() => setPaying(r.lead)}>
                          Record payment
                        </Button>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        ))}

      {tab === 'school' &&
        (v.school.length === 0 ? (
          <EmptyState title="No slot-fee payer is waiting on a school fee" description="Anyone who has paid a slot fee but no school fee shows here, most urgent first." />
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">{`Red: the course starts within ${START_SOON_DAYS} days. Amber: the slot fee was paid ${SCHOOL_FEE_CHASE_DAYS} or more days ago. Blue: still recent.`}</p>
            <ListTable
              label="School fees due"
              rows={v.school}
              rowKey={(r) => r.lead.id}
              columns={[
                { header: 'Student', card: 'title', className: 'sticky left-0 z-1 bg-background', cell: (r: SchoolRow) => <LeadCell lead={r.lead} sub={names.course(r.lead.courseId)} /> },
                { header: 'Status', card: 'corner', cell: (r) => <SchoolBadge row={r} /> },
                { header: 'Slot fee paid', className: 'tabular-nums', cell: (r) => <span className="tabular-nums">{`${day(r.slotPaidOn)}, ${r.daysSinceSlot} days ago`}</span> },
                { header: 'Course starts', className: 'tabular-nums', cell: (r) => (r.startsOn ? day(r.startsOn) : <span className="text-muted-foreground">Not recorded</span>) },
                { header: 'Still to come', className: 'text-right tabular-nums', cell: (r) => (r.atStake === null ? <span className="text-muted-foreground">Fee not set</span> : <span className="tabular-nums">{money(r.atStake)}</span>) },
                ...(manager ? [{ header: 'Telemarketer', cell: (r: SchoolRow) => names.staff(r.lead.assignedTo) }] : []),
                ...(can(viewer.role, 'record_payment')
                  ? [
                      {
                        header: 'Actions',
                        hideHeader: true,
                        card: 'footer' as const,
                        cell: (r: SchoolRow) => (
                          <Button type="button" size="sm" variant="outline" onClick={() => setPaying(r.lead)}>
                            Record payment
                          </Button>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
          </div>
        ))}

      {creating && <GroupDialog onClose={() => setCreating(false)} />}
      {paying && <PaymentDialog lead={paying} open onOpenChange={() => setPaying(null)} />}
    </AppShell>
  )
}

export default signedIn(Groups)
