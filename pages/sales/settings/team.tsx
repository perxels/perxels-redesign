import { format, formatDistanceStrict, parseISO } from 'date-fns'
import { toast } from 'sonner'
import { useRouter } from 'next/router'
import { CircleUserRoundIcon, ClockIcon, MoonIcon, WifiIcon } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ListTable } from '@/features/sales/ListTable'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { AppShell, signedIn } from '@/features/sales/Shell'
import { PhotoDialog, StaffAvatar } from '@/features/sales/StaffPhoto'
import { day, dayTime, num, todayOn } from '@/features/sales/format'
import { ClearFilters, EmptyState, FigureRow, FilterSelect, useNames } from '@/features/sales/parts'
import { useNow } from '@/features/sales/use-now'
import { cn } from '@/lib/utils'
import { localDay, teamActivity, type Presence, type StaffActivity } from '@/lib/sales/selectors'
import { useQueryState } from '@/features/sales/use-query-state'
import { can } from '@/lib/sales/access'
import { ERROR_TEXT, MIN_PASSWORD, updateStaff, type Result } from '@/lib/sales/actions'
import { useSales, useViewer } from '@/lib/sales/store'
import { report, saved } from '@/features/sales/feedback'
import { LABELS, type AuditEntry, type Role, type Staff } from '@/lib/sales/types'

const ROLES: Role[] = ['sales', 'branch_manager', 'marketing', 'finance', 'admin']

const ROLE_HELP: Record<Role, string> = {
  sales: 'Calls and follows up the leads assigned to them.',
  branch_manager: 'Sees and assigns the leads of one branch.',
  marketing: 'Runs campaigns, records ad spend, imports leads.',
  finance: 'Records payments and reads the reports.',
  admin: 'Everything, including accounts and settings.',
}

function StaffDialog({ onClose }: { onClose: () => void }) {
  const { data, createStaff } = useSales()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('sales')
  const [branchId, setBranchId] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const [result, setResult] = useState<Result<unknown> | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    const r = await createStaff({ name, email, role, branchId, password })
    setBusy(false)
    setResult(r)
    if (!r.ok) return
    onClose()
    saved(`${name.trim()} can now sign in`, { description: 'Give them their email and temporary password privately.' })
  }
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent>
        <form onSubmit={submit} noValidate className="flex flex-col gap-6">
          <DialogHeader>
            <DialogTitle>Add a team member</DialogTitle>
            <DialogDescription>They sign in with this email and the password you set here. Pass it on privately; they can change it from their account menu.</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="s-name">Full name</FieldLabel>
              <Input id="s-name" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="s-email">Work email</FieldLabel>
              <Input id="s-email" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="s-password">Temporary password</FieldLabel>
              <Input id="s-password" type="text" autoComplete="new-password" spellCheck={false} value={password} onChange={(e) => setPassword(e.target.value)} aria-describedby="s-password-help" />
              <FieldDescription id="s-password-help">{`At least ${MIN_PASSWORD} characters.`}</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="s-role">Role</FieldLabel>
              <Select value={role} onValueChange={(v) => setRole(v as Role)}>
                <SelectTrigger id="s-role" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {ROLES.map((r) => (
                      <SelectItem key={r} value={r}>
                        {LABELS.role[r]}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <FieldDescription>{ROLE_HELP[role]}</FieldDescription>
            </Field>
            {role === 'branch_manager' && (
              <Field>
                <FieldLabel htmlFor="s-branch">Branch</FieldLabel>
                <Select value={branchId ?? ''} onValueChange={setBranchId}>
                  <SelectTrigger id="s-branch" className="w-full">
                    <SelectValue placeholder="Choose the branch" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {data.branches.map((b) => (
                        <SelectItem key={b.id} value={b.id}>
                          {b.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
            )}
            {result && !result.ok && (
              <Alert variant="destructive" role="alert">
                <AlertDescription>{ERROR_TEXT[result.code]}</AlertDescription>
              </Alert>
            )}
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Adding…' : 'Add them'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function PasswordDialog({ person, onClose }: { person: Staff; onClose: () => void }) {
  const { setStaffPassword } = useSales()
  const [password, setPassword] = useState('')
  const [result, setResult] = useState<Result<unknown> | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    const r = await setStaffPassword(person.id, password)
    setBusy(false)
    setResult(r)
    if (!r.ok) return
    onClose()
    saved(`New password set for ${person.name}`, { description: 'Pass it on privately. Their old one no longer works.' })
  }
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent>
        <form onSubmit={submit} noValidate className="flex flex-col gap-6">
          <DialogHeader>
            <DialogTitle>{`Set a new password for ${person.name}`}</DialogTitle>
            <DialogDescription>Their old password stops working. Pass the new one on privately; they can change it from their account menu.</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="reset-password">New password</FieldLabel>
              <Input id="reset-password" type="text" autoComplete="new-password" spellCheck={false} value={password} onChange={(e) => setPassword(e.target.value)} aria-describedby="reset-password-help" />
              <FieldDescription id="reset-password-help">{`At least ${MIN_PASSWORD} characters.`}</FieldDescription>
            </Field>
            {result && !result.ok && (
              <Alert variant="destructive" role="alert">
                <AlertDescription>{ERROR_TEXT[result.code]}</AlertDescription>
              </Alert>
            )}
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Setting…' : 'Set password'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

const PRESENCE: Record<Presence, { label: string; dot: string }> = {
  online: { label: 'Online', dot: 'bg-success' },
  away: { label: 'Away', dot: 'bg-warning' },
  offline: { label: 'Offline', dot: 'bg-muted-foreground/40' },
}

const hm = (seconds: number) => {
  const m = Math.round(seconds / 60)
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`
}

/** More than this online with nothing recorded is worth a question. */
const IDLE_FLAG_SECONDS = 60 * 60

/**
 * Who is working: presence from the CRM's once-a-minute heartbeat, time spent in the CRM,
 * and the work they recorded that day. The list refreshes itself every minute.
 */
function ActivityView() {
  const { ix, refresh } = useSales()
  const now = useNow()
  const today = todayOn()
  const [dayParam, setDay] = useQueryState('day', today)
  const shownDay = /^\d{4}-\d{2}-\d{2}$/.test(dayParam) ? dayParam : today
  const isToday = shownDay === today
  useEffect(() => {
    const t = window.setInterval(refresh, 60_000)
    return () => window.clearInterval(t)
  }, [refresh])
  const rows = useMemo(() => teamActivity(ix, shownDay, now), [ix, shownDay, now])
  const online = rows.filter((r) => r.presence === 'online').length
  const worked = rows.filter((r) => r.day || r.calls || r.actions).length
  const absent = rows.filter((r) => !r.day && r.staff.role === 'sales')
  const idle = rows.filter((r) => r.day && r.day.activeSeconds >= IDLE_FLAG_SECONDS && r.calls + r.actions === 0)
  const lastSeen = (r: StaffActivity) => (r.lastSeenAt ? formatDistanceStrict(new Date(r.lastSeenAt), now, { addSuffix: true }) : 'Never')

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <Input type="date" aria-label="Day" max={today} value={shownDay} onChange={(e) => setDay(e.target.value || today)} className="w-auto bg-card" />
        <p className="text-sm text-muted-foreground">Time counts only while someone is clicking, typing or scrolling in the CRM; an open tab left alone adds nothing.</p>
      </div>
      <FigureRow
        figures={[
          ...(isToday ? [{ label: 'Online now', value: num(online), icon: WifiIcon, note: `of ${num(rows.length)} active accounts` }] : []),
          { label: isToday ? 'Worked today' : 'Worked that day', value: num(worked), icon: CircleUserRoundIcon, note: 'Opened the CRM or recorded work' },
          {
            label: 'Telemarketers not in',
            value: num(absent.length),
            icon: MoonIcon,
            note: absent.length ? absent.map((r) => r.staff.name).join(', ') : 'Every telemarketer opened the CRM',
            alarm: absent.length ? 'warning' : null,
          },
          {
            label: 'Online, nothing recorded',
            value: num(idle.length),
            icon: ClockIcon,
            note: idle.length ? idle.map((r) => r.staff.name).join(', ') : 'Time online matches work logged',
            alarm: idle.length ? 'critical' : null,
          },
        ]}
      />
      <ListTable
        label="Team activity"
        rows={rows}
        rowKey={(r) => r.staff.id}
        columns={[
          {
            header: 'Person',
            card: 'title',
            className: 'sticky left-0 z-1 bg-background',
            cell: (r) => (
              <>
                <span className="font-medium">{r.staff.name}</span>
                <span className="block text-sm text-muted-foreground">{LABELS.role[r.staff.role]}</span>
              </>
            ),
          },
          {
            header: 'Now',
            card: 'corner',
            cell: (r) => (
              <span className="inline-flex items-center gap-2 text-sm">
                <span className={cn('size-2 rounded-full', PRESENCE[r.presence].dot)} aria-hidden="true" />
                {r.presence === 'offline' ? `Last seen ${lastSeen(r)}` : PRESENCE[r.presence].label}
              </span>
            ),
          },
          { header: 'First seen', className: 'tabular-nums', cell: (r) => (r.day ? <span className="tabular-nums">{format(parseISO(r.day.firstSeenAt), 'HH:mm')}</span> : <span className="text-muted-foreground">Not in</span>) },
          { header: 'Last seen', className: 'tabular-nums', cell: (r) => (r.day ? <span className="tabular-nums">{format(parseISO(r.day.lastSeenAt), 'HH:mm')}</span> : '—') },
          { header: 'Time active', className: 'text-right tabular-nums', cell: (r) => <span className="tabular-nums">{r.day ? hm(r.day.activeSeconds) : '0m'}</span> },
          { header: 'Calls', className: 'text-right tabular-nums', cell: (r) => <span className="tabular-nums">{num(r.calls)}</span> },
          { header: 'Other work', className: 'text-right tabular-nums', cell: (r) => <span className="tabular-nums">{num(r.actions)}</span> },
          {
            header: 'Flag',
            card: 'wide',
            cell: (r) =>
              r.day && r.day.activeSeconds >= IDLE_FLAG_SECONDS && r.calls + r.actions === 0 ? (
                <span className="text-sm font-medium text-destructive">{`${hm(r.day.activeSeconds)} online, no work recorded`}</span>
              ) : !r.day && r.staff.role === 'sales' ? (
                <span className="text-sm text-warning">Did not open the CRM</span>
              ) : r.lastActionAt ? (
                <span className="text-sm text-muted-foreground">{`Last recorded work ${dayTime(r.lastActionAt)}`}</span>
              ) : (
                <span className="text-sm text-muted-foreground">—</span>
              ),
          },
          {
            header: 'Last sign-in',
            cell: (r) => <span className="text-sm text-muted-foreground">{r.lastSignInDay ? (r.lastSignInDay === today ? 'Today' : day(r.lastSignInDay)) : 'Not since tracking began'}</span>,
          },
        ]}
      />
    </div>
  )
}

const ENTITIES: AuditEntry['entity'][] = ['lead', 'payment', 'expense', 'staff', 'settings']

/** The change history with filters for who, what, which change, a day and free text. */
function AuditView() {
  const { data } = useSales()
  const names = useNames()
  const router = useRouter()
  const [who] = useQueryState('who', 'all')
  const [entity] = useQueryState('entity', 'all')
  const [action] = useQueryState('action', 'all')
  const [on, setOn] = useQueryState('on', '')
  const [text, setText] = useState('')
  const actions = useMemo(() => Array.from(new Set(data.audit.map((a) => a.action))).sort(), [data.audit])
  const leadName = (a: AuditEntry) => (a.entity === 'lead' ? data.leads.find((l) => l.id === a.entityId)?.name ?? 'Lead' : a.entity)
  const rows = useMemo(() => {
    const q = text.trim().toLowerCase()
    return data.audit.filter(
      (a) =>
        (who === 'all' || a.by === who) &&
        (entity === 'all' || a.entity === entity) &&
        (action === 'all' || a.action === action) &&
        (!on || localDay(a.at) === on) &&
        (!q || `${a.detail} ${a.action} ${a.entity === 'lead' ? data.leads.find((l) => l.id === a.entityId)?.name ?? '' : ''}`.toLowerCase().includes(q)),
    )
  }, [data.audit, data.leads, who, entity, action, on, text])
  const filtered = who !== 'all' || entity !== 'all' || action !== 'all' || !!on || !!text.trim()

  if (data.audit.length === 0)
    return <EmptyState title="No changes recorded yet" description="Payments, lead status, ad spend and account changes are logged here with who made them." />
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <FilterSelect label="Who" param="who" allLabel="Anyone" options={data.staff.map((s) => ({ value: s.id, label: s.name }))} />
        <FilterSelect label="What" param="entity" allLabel="Any record" options={ENTITIES.map((e) => ({ value: e, label: e[0].toUpperCase() + e.slice(1) }))} />
        <FilterSelect label="Change" param="action" allLabel="Any change" options={actions.map((x) => ({ value: x, label: x[0].toUpperCase() + x.slice(1) }))} />
        <Input type="date" aria-label="Day" value={on} onChange={(e) => setOn(e.target.value)} className="w-auto bg-card" />
        <Input type="search" aria-label="Search the details" placeholder="Search details" value={text} onChange={(e) => setText(e.target.value)} className="w-56 bg-card" />
        {filtered && (
          <ClearFilters
            onClick={() => {
              setText('')
              void router.replace({ pathname: router.pathname, query: { tab: 'audit' } }, undefined, { shallow: true, scroll: false })
            }}
          />
        )}
      </div>
      <p className="text-sm text-muted-foreground tabular-nums" role="status">
        {`${num(rows.length)} ${rows.length === 1 ? 'change' : 'changes'}${filtered ? ' match' : ''}`}
        {rows.length > 300 && '. The latest 300 are shown.'}
      </p>
      {rows.length === 0 ? (
        <EmptyState title="No changes match" description="Widen the filters, or pick another day." />
      ) : (
        <ListTable
          label="Change history"
          rows={rows.slice(0, 300)}
          rowKey={(a) => a.id}
          columns={[
            { header: 'When', card: 'corner', cell: (a) => <span className="text-sm text-muted-foreground tabular-nums">{dayTime(a.at)}</span> },
            { header: 'Who', cell: (a) => names.staff(a.by) },
            {
              header: 'What',
              card: 'title',
              className: 'capitalize',
              cell: (a) => <span className="font-medium capitalize">{leadName(a)}</span>,
            },
            { header: 'Change', cell: (a) => a.action },
            { header: 'Detail', card: 'wide', className: 'max-w-96 whitespace-normal text-muted-foreground', cell: (a) => <span className="text-muted-foreground">{a.detail}</span> },
          ]}
        />
      )}
    </div>
  )
}

function Team() {
  const { data, run } = useSales()
  const viewer = useViewer()
  const names = useNames()
  const [tab, setTab] = useQueryState('tab', 'people')
  const [adding, setAdding] = useState(false)
  const [resetting, setResetting] = useState<Staff | null>(null)
  const [photo, setPhoto] = useState<Staff | null>(null)
  const manage = can(viewer.role, 'manage_staff')

  const change = (s: Staff, patch: Parameters<typeof updateStaff>[3]) => {
    const r = run((d, ctx) => updateStaff(d, ctx, s.id, patch))
    // updateStaff refuses with 'forbidden' when the change would leave no active admin.
    if (!r.ok && r.code === 'forbidden') {
      toast.error('That change was not saved', { description: 'Keep at least one active admin, or nobody could manage accounts.' })
      return
    }
    const title =
      patch.active === false ? `${s.name} deactivated`
      : patch.active === true ? `${s.name} reactivated`
      : patch.role && patch.role !== s.role ? `${s.name} is now ${LABELS.role[patch.role]}`
      : patch.branchId ? `${s.name} moved to ${data.branches.find((b) => b.id === patch.branchId)?.name ?? 'another branch'}`
      : `Changes to ${s.name} saved`
    report(r, title)
  }

  const staff = [...data.staff].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name))

  return (
    <AppShell
      section="team"
      title="Team and access"
      description="Who can sign in, and what each role can see and change."
      actions={
        manage && (
          <Button type="button" onClick={() => setAdding(true)}>
            Add a team member
          </Button>
        )
      }
      toolbar={
        can(viewer.role, 'view_audit') && (
          <ToggleGroup type="single" variant="outline" value={tab} onValueChange={(v) => v && setTab(v)} aria-label="View">
            <ToggleGroupItem value="people">People</ToggleGroupItem>
            <ToggleGroupItem value="activity">Activity</ToggleGroupItem>
            <ToggleGroupItem value="audit">Change history</ToggleGroupItem>
          </ToggleGroup>
        )
      }
    >
      {tab === 'audit' && can(viewer.role, 'view_audit') ? (
        <AuditView />
      ) : tab === 'activity' && can(viewer.role, 'view_audit') ? (
        <ActivityView />      ) : (
        <ListTable
          label="People"
          rows={staff}
          rowKey={(s) => s.id}
          columns={[
            {
              header: 'Name',
              card: 'title',
              className: 'sticky left-0 z-1 bg-background',
              cell: (s) => (
                <span className="flex items-center gap-3">
                  <StaffAvatar person={s} className="shrink-0" />
                  <span className="min-w-0">
                    <span className="font-medium">{s.name}</span>
                    <span className="block text-sm text-muted-foreground">{s.email}</span>
                  </span>
                </span>
              ),
            },
            {
              header: 'Role',
              card: 'wide',
              cell: (s) =>
                manage && s.id !== viewer.id ? (
                  <Select value={s.role} onValueChange={(v) => change(s, { role: v as Role, branchId: v === 'branch_manager' ? s.branchId ?? data.branches[0]?.id ?? null : null })}>
                    <SelectTrigger size="sm" aria-label={`Role for ${s.name}`} className="w-full lg:w-auto lg:min-w-40">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {ROLES.map((r) => (
                          <SelectItem key={r} value={r}>
                            {LABELS.role[r]}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                ) : (
                  LABELS.role[s.role]
                ),
            },
            {
              header: 'Branch',
              card: 'wide',
              cell: (s) =>
                s.role === 'branch_manager' && manage ? (
                  <Select value={s.branchId ?? ''} onValueChange={(v) => change(s, { branchId: v })}>
                    <SelectTrigger size="sm" aria-label={`Branch for ${s.name}`} className="w-full lg:w-auto lg:min-w-32">
                      <SelectValue placeholder="Choose" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {data.branches.map((b) => (
                          <SelectItem key={b.id} value={b.id}>
                            {b.name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                ) : s.role === 'branch_manager' ? (
                  names.branch(s.branchId)
                ) : (
                  <span className="text-muted-foreground">All</span>
                ),
            },
            {
              header: 'Status',
              card: 'corner',
              cell: (s) => (
                <Badge variant="outline" className={s.active ? undefined : 'text-muted-foreground'}>
                  {s.active ? 'Active' : 'Deactivated'}
                </Badge>
              ),
            },
            ...(manage
              ? [
                  {
                    header: 'Actions',
                    hideHeader: true,
                    card: 'footer' as const,
                    className: 'text-right',
                    cell: (s: Staff) =>
                      s.id === viewer.id ? null : (
                        <>
                          <Button type="button" size="sm" variant="ghost" onClick={() => setPhoto(s)}>
                            Photo
                          </Button>
                          <Button type="button" size="sm" variant="ghost" onClick={() => setResetting(s)}>
                            Set password
                          </Button>
                          <Button type="button" size="sm" variant="ghost" onClick={() => change(s, { active: !s.active })}>
                            {s.active ? 'Deactivate' : 'Reactivate'}
                          </Button>
                        </>
                      ),
                  },
                ]
              : []),
          ]}
        />
      )}
      {adding && <StaffDialog onClose={() => setAdding(false)} />}
      {resetting && <PasswordDialog person={resetting} onClose={() => setResetting(null)} />}
      {photo && <PhotoDialog person={photo} onClose={() => setPhoto(null)} />}
    </AppShell>
  )
}

export default signedIn(Team)
