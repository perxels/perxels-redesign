import { ArrowLeftIcon, CopyIcon, EllipsisIcon } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useMemo, useState } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { AppShell, signedIn } from '@/features/sales/Shell'
import { PaymentDialog } from '@/features/sales/dialogs'
import { dayTime, num } from '@/features/sales/format'
import { GroupDialog, MemberDialog, SlotBadge } from '@/features/sales/groups'
import { useNow } from '@/features/sales/use-now'
import { ListTable } from '@/features/sales/ListTable'
import { EmptyState, FigureRow, useNames } from '@/features/sales/parts'
import { useQueryState } from '@/features/sales/use-query-state'
import { can } from '@/lib/sales/access'
import { ERROR_TEXT, removeGroupMember, setGroupArchived } from '@/lib/sales/actions'
import { SLOT_FEE_WINDOW_HOURS, memberRows, type MemberRow } from '@/lib/sales/attention'
import { whatsappLink } from '@/lib/sales/phone'
import { canSeeLead } from '@/lib/sales/selectors'
import { useSales, useViewer } from '@/lib/sales/store'
import type { GroupMember, Lead } from '@/lib/sales/types'

type Open = { kind: 'add' } | { kind: 'edit-group' } | { kind: 'member'; row: MemberRow } | { kind: 'pay'; lead: Lead } | null

function GroupPage() {
  const router = useRouter()
  const { ix, data, run } = useSales()
  const viewer = useViewer()
  const names = useNames()
  const now = useNow()
  const [show, setShow] = useQueryState('show', 'all')
  const [open, setOpen] = useState<Open>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const id = typeof router.query.id === 'string' ? router.query.id : ''
  const group = data.groups.find((g) => g.id === id)

  const rows = useMemo(() => (group ? memberRows(ix, viewer, now, group.id) : []), [ix, viewer, now, group])
  const past = useMemo(
    () =>
      data.groupMembers
        .filter((m) => m.groupId === id && m.leftAt)
        .flatMap((m) => {
          const lead = ix.leadById.get(m.leadId)
          return lead && canSeeLead(viewer, lead) ? [{ member: m, lead }] : []
        }),
    [data.groupMembers, id, ix, viewer],
  )

  if (!group) {
    return (
      <AppShell section="whatsapp" title="Group not found">
        <EmptyState
          title="This group does not exist"
          description="It may have been made in another CRM, or the link is incomplete."
          action={
            <Button asChild variant="outline">
              <Link href="/sales/leads/groups">All WhatsApp groups</Link>
            </Button>
          }
        />
      </AppShell>
    )
  }

  const paid = rows.filter((r) => r.slot.kind === 'paid')
  // A lost lead still in the group is not chased; the row says lost instead.
  const waiting = rows.filter((r) => r.slot.kind === 'waiting' && !r.lead.loss)
  const overdue = rows.filter((r) => r.slot.kind === 'overdue' && !r.lead.loss)
  const shown = show === 'overdue' ? overdue : show === 'unpaid' ? [...overdue, ...waiting] : show === 'paid' ? paid : rows
  const sorted = [...shown].sort((a, b) => {
    const rank = (r: MemberRow) => (r.lead.loss ? 3 : r.slot.kind === 'overdue' ? 0 : r.slot.kind === 'waiting' ? 1 : 2)
    return rank(a) - rank(b) || a.member.joinedAt.localeCompare(b.member.joinedAt)
  })
  const manage = can(viewer.role, 'manage_groups')

  const remove = (m: GroupMember) => {
    const r = run((d, ctx) => removeGroupMember(d, ctx, m.id))
    setError(r.ok ? null : ERROR_TEXT[r.code])
  }
  const copyLink = async () => {
    if (!group.inviteLink) return
    try {
      await navigator.clipboard.writeText(group.inviteLink)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setError('The browser would not copy the link. Select it from Edit group instead.')
    }
  }

  return (
    <AppShell
      section="whatsapp"
      title={group.name}
      description={`${names.course(group.courseId)}, ${names.branch(group.branchId)}. ${SLOT_FEE_WINDOW_HOURS} hours from joining to pay the slot fee.${group.archived ? ' Archived.' : ''}`}
      actions={
        <>
          {group.inviteLink && (
            <Button type="button" variant="outline" onClick={() => void copyLink()}>
              <CopyIcon data-icon="inline-start" />
              {copied ? 'Link copied' : 'Copy invite link'}
            </Button>
          )}
          {!group.archived && (
            <Button type="button" onClick={() => setOpen({ kind: 'add' })}>
              Add a member
            </Button>
          )}
          {manage && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="icon" aria-label="More actions">
                  <EllipsisIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuGroup>
                  <DropdownMenuItem onSelect={() => setOpen({ kind: 'edit-group' })}>Edit group</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => run((d, ctx) => setGroupArchived(d, ctx, group.id, !group.archived))}>
                    {group.archived ? 'Bring back from the archive' : 'Archive the group'}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </>
      }
      toolbar={
        <div className="flex flex-col gap-4">
          <Link href="/sales/leads/groups" className="order-first -my-1 inline-flex w-fit items-center gap-1.5 py-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeftIcon className="size-4" aria-hidden="true" />
            All WhatsApp groups
          </Link>
          <ToggleGroup type="single" variant="outline" value={show} onValueChange={(x) => x && setShow(x)} aria-label="Show" className="flex-wrap">
            <ToggleGroupItem value="all" className="tabular-nums">{`Everyone ${rows.length}`}</ToggleGroupItem>
            <ToggleGroupItem value="unpaid" className="tabular-nums">{`Not paid ${overdue.length + waiting.length}`}</ToggleGroupItem>
            <ToggleGroupItem value="overdue" className="tabular-nums">{`Overdue ${overdue.length}`}</ToggleGroupItem>
            <ToggleGroupItem value="paid" className="tabular-nums">{`Paid ${paid.length}`}</ToggleGroupItem>
            <ToggleGroupItem value="left" className="tabular-nums">{`Left ${past.length}`}</ToggleGroupItem>
          </ToggleGroup>
        </div>
      }
    >
      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <FigureRow
        figures={[
          { label: 'Members', value: num(rows.length), note: 'In the group now' },
          { label: 'Slot fee paid', value: num(paid.length), note: `${num(paid.filter((r) => r.slot.kind === 'paid' && !r.slot.verified).length)} still to verify` },
          { label: 'Inside the 24 hours', value: num(waiting.length), note: 'Not paid yet, still in time' },
          { label: 'Overdue', value: num(overdue.length), note: overdue.length ? 'Past the deadline, unpaid' : 'Nobody is past the deadline', alarm: overdue.length ? 'critical' : null },
        ]}
      />

      {show === 'left' ? (
        past.length === 0 ? (
          <EmptyState title="Nobody has left this group" description="Members you remove stay listed here, so their history is not lost." />
        ) : (
          <ListTable
            label="Former members"
            rows={past}
            rowKey={(r) => r.member.id}
            columns={[
              {
                header: 'Lead',
                card: 'title',
                cell: (r) => (
                  <Link className="font-medium underline-offset-4 hover:underline" href={`/sales/leads/${r.lead.id}`}>
                    {r.lead.name}
                  </Link>
                ),
              },
              { header: 'Joined', className: 'tabular-nums', cell: (r) => dayTime(r.member.joinedAt) },
              { header: 'Left', className: 'tabular-nums', cell: (r) => (r.member.leftAt ? dayTime(r.member.leftAt) : '') },
              { header: 'Note', card: 'wide', className: 'max-w-72 whitespace-normal text-muted-foreground', cell: (r) => r.member.staffNote || r.member.leadComment || '' },
            ]}
          />
        )
      ) : sorted.length === 0 ? (
        <EmptyState
          title={rows.length === 0 ? 'Nobody in this group yet' : 'Nobody in this view'}
          description="Add leads as they join the WhatsApp group; the slot-fee countdown starts from the time they joined."
          action={
            !group.archived && rows.length === 0 ? (
              <Button type="button" variant="outline" onClick={() => setOpen({ kind: 'add' })}>
                Add a member
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ListTable
          label="Members"
          rows={sorted}
          rowKey={(r) => r.member.id}
          columns={[
            {
              header: 'Member',
              card: 'title',
              className: 'sticky left-0 z-1 bg-background',
              cell: (r) => (
                <>
                  <Link className="font-medium underline-offset-4 hover:underline" href={`/sales/leads/${r.lead.id}`}>
                    {r.lead.name}
                  </Link>
                  <a className="block text-sm text-muted-foreground tabular-nums underline-offset-4 hover:underline" href={whatsappLink(r.lead.phone)} target="_blank" rel="noreferrer">
                    {r.lead.phone}
                  </a>
                </>
              ),
            },
            {
              header: 'Slot fee',
              card: 'corner',
              cell: (r) =>
                r.lead.loss && r.slot.kind !== 'paid' ? (
                  <Badge variant="outline" className="rounded-md border-transparent bg-muted px-2 font-medium text-muted-foreground">
                    Marked lost
                  </Badge>
                ) : (
                  <SlotBadge status={r.slot} />
                ),
            },
            { header: 'School fee', cell: (r) => (r.fees?.school ? (r.fees.school === 'verified' ? 'Paid' : 'Paid, to verify') : <span className="text-muted-foreground">Not paid</span>) },
            { header: 'Location', cell: (r) => names.branch(r.lead.branchId) },
            { header: 'Joined', className: 'tabular-nums', cell: (r) => <span className="tabular-nums">{dayTime(r.member.joinedAt)}</span> },
            ...(viewer.role !== 'sales' ? [{ header: 'Telemarketer', cell: (r: MemberRow) => names.staff(r.lead.assignedTo) }] : []),
            {
              header: 'Comments',
              card: 'wide',
              className: 'max-w-80 whitespace-normal',
              cell: (r) =>
                r.member.leadComment || r.member.staffNote ? (
                  <>
                    {r.member.leadComment && <span className="block">{`“${r.member.leadComment}”`}</span>}
                    {r.member.staffNote && <span className="block text-sm text-muted-foreground">{r.member.staffNote}</span>}
                  </>
                ) : (
                  <span className="text-muted-foreground">None</span>
                ),
            },
            {
              header: 'Actions',
              hideHeader: true,
              card: 'footer',
              className: 'text-right',
              cell: (r) => (
                <>
                  {can(viewer.role, 'record_payment') && r.slot.kind !== 'paid' && (
                    <Button type="button" size="sm" variant="outline" onClick={() => setOpen({ kind: 'pay', lead: r.lead })}>
                      Record payment
                    </Button>
                  )}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button type="button" size="sm" variant="ghost" aria-label={`More for ${r.lead.name}`}>
                        <EllipsisIcon />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuGroup>
                        <DropdownMenuItem onSelect={() => setOpen({ kind: 'member', row: r })}>Edit</DropdownMenuItem>
                        {can(viewer.role, 'record_payment') && <DropdownMenuItem onSelect={() => setOpen({ kind: 'pay', lead: r.lead })}>Record a payment</DropdownMenuItem>}
                        <DropdownMenuItem variant="destructive" onSelect={() => remove(r.member)}>
                          Remove from the group
                        </DropdownMenuItem>
                      </DropdownMenuGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </>
              ),
            },
          ]}
        />
      )}

      {open?.kind === 'add' && <MemberDialog group={group} onClose={() => setOpen(null)} />}
      {open?.kind === 'member' && <MemberDialog group={group} lead={open.row.lead} member={open.row.member} onClose={() => setOpen(null)} />}
      {open?.kind === 'edit-group' && <GroupDialog group={group} onClose={() => setOpen(null)} />}
      {open?.kind === 'pay' && <PaymentDialog lead={open.lead} open onOpenChange={() => setOpen(null)} />}
    </AppShell>
  )
}

export default signedIn(GroupPage)
