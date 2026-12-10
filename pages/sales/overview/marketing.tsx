import Link from 'next/link'
import { useMemo, useState, type FormEvent } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { AppShell, signedIn } from '@/features/sales/Shell'
import { day, money, num, todayOn } from '@/features/sales/format'
import { saved } from '@/features/sales/feedback'
import { EmptyState, FigureRow, MoneyInput, useNames } from '@/features/sales/parts'
import { useQueryState } from '@/features/sales/use-query-state'
import { can } from '@/lib/sales/access'
import { ERROR_TEXT, addCampaign, addExpense, type Result } from '@/lib/sales/actions'
import { campaignPerformance, spendBy, sum, type SpendRow } from '@/lib/sales/selectors'
import { useSales, useViewer } from '@/lib/sales/store'
import { LABELS, SOURCES, type Source } from '@/lib/sales/types'

const NONE = 'none'
const PLATFORMS = SOURCES.filter((s) => !['referral', 'walk_in', 'event'].includes(s))

function Pick({ id, label, value, onChange, options, noneLabel }: { id: string; label: string; value: string | null; onChange: (v: string | null) => void; options: { value: string; label: string }[]; noneLabel?: string }) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select value={value ?? NONE} onValueChange={(v) => onChange(v === NONE ? null : v)}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {noneLabel && <SelectItem value={NONE}>{noneLabel}</SelectItem>}
            {options.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  )
}

function CampaignDialog({ onClose }: { onClose: () => void }) {
  const { data, run } = useSales()
  const [name, setName] = useState('')
  const [platform, setPlatform] = useState<string | null>('instagram')
  const [courseId, setCourseId] = useState<string | null>(null)
  const [branchId, setBranchId] = useState<string | null>(null)
  const [startsOn, setStartsOn] = useState(todayOn())
  const [result, setResult] = useState<Result<unknown> | null>(null)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const r = run((d, ctx) => addCampaign(d, ctx, { name, platform: (platform as Source) ?? 'other', courseId, branchId, startsOn }))
    setResult(r)
    if (!r.ok) return
    onClose()
    saved(`${name.trim()} campaign added`)
  }
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent>
        <form onSubmit={submit} noValidate className="flex flex-col gap-6">
          <DialogHeader>
            <DialogTitle>New campaign</DialogTitle>
            <DialogDescription>Leads imported or added with this campaign are credited to it.</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field data-invalid={result?.ok === false && !name.trim()}>
              <FieldLabel htmlFor="c-name">Name</FieldLabel>
              <Input id="c-name" placeholder="UI/UX on Instagram, January" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <div className="grid gap-4 md:grid-cols-2">
              <Pick id="c-platform" label="Platform" value={platform} onChange={setPlatform} options={PLATFORMS.map((s) => ({ value: s, label: LABELS.source[s] }))} />
              <Field>
                <FieldLabel htmlFor="c-start">Starts</FieldLabel>
                <Input id="c-start" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
              </Field>
              <Pick id="c-course" label="Course" value={courseId} onChange={setCourseId} noneLabel="All courses" options={data.courses.map((c) => ({ value: c.id, label: c.name }))} />
              <Pick id="c-branch" label="Branch" value={branchId} onChange={setBranchId} noneLabel="All branches" options={data.branches.map((b) => ({ value: b.id, label: b.name }))} />
            </div>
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
            <Button type="submit">Create the campaign</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function ExpenseDialog({ onClose }: { onClose: () => void }) {
  const { data, run } = useSales()
  const [campaignId, setCampaignId] = useState<string | null>(data.campaigns[data.campaigns.length - 1]?.id ?? null)
  const [platform, setPlatform] = useState<string | null>('instagram')
  const [amount, setAmount] = useState('')
  const [spentOn, setSpentOn] = useState(todayOn())
  const [courseId, setCourseId] = useState<string | null>(null)
  const [branchId, setBranchId] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [result, setResult] = useState<Result<unknown> | null>(null)
  const campaign = data.campaigns.find((c) => c.id === campaignId)
  const value = Number(amount.replace(/[,\s₦]/g, ''))
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const r = run((d, ctx) =>
      addExpense(d, ctx, {
        campaignId,
        platform: campaign?.platform ?? ((platform as Source) || 'other'),
        amount: value,
        spentOn,
        courseId: campaign?.courseId ?? courseId,
        branchId: campaign?.branchId ?? branchId,
        note,
      }),
    )
    setResult(r)
    if (!r.ok) return
    onClose()
    saved(`Spend of ${money(value)} recorded`, { description: campaign ? `For ${campaign.name}` : undefined })
  }
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent>
        <form onSubmit={submit} noValidate className="flex flex-col gap-6">
          <DialogHeader>
            <DialogTitle>Record ad spend</DialogTitle>
            <DialogDescription>Tie it to a campaign where you can; course and branch come from the campaign.</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Pick id="e-campaign" label="Campaign" value={campaignId} onChange={setCampaignId} noneLabel="No campaign" options={data.campaigns.map((c) => ({ value: c.id, label: c.name }))} />
            <div className="grid gap-4 md:grid-cols-2">
              <Field data-invalid={result?.ok === false}>
                <FieldLabel htmlFor="e-amount">Amount in naira</FieldLabel>
                <MoneyInput id="e-amount" value={amount} onValueChange={setAmount} aria-invalid={result?.ok === false} />
                <FieldDescription>Whole naira, for example 50,000.</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="e-date">Spent on</FieldLabel>
                <Input id="e-date" type="date" max={todayOn()} value={spentOn} onChange={(e) => setSpentOn(e.target.value)} />
              </Field>
              {!campaign && (
                <>
                  <Pick id="e-platform" label="Platform" value={platform} onChange={setPlatform} options={PLATFORMS.map((s) => ({ value: s, label: LABELS.source[s] }))} />
                  <Pick id="e-course" label="Course" value={courseId} onChange={setCourseId} noneLabel="Not specific" options={data.courses.map((c) => ({ value: c.id, label: c.name }))} />
                  <Pick id="e-branch" label="Branch" value={branchId} onChange={setBranchId} noneLabel="Not specific" options={data.branches.map((b) => ({ value: b.id, label: b.name }))} />
                </>
              )}
            </div>
            <Field>
              <FieldLabel htmlFor="e-note">Note (optional)</FieldLabel>
              <Input id="e-note" value={note} onChange={(e) => setNote(e.target.value)} />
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
            <Button type="submit">Record the spend</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function SpendTable({
  rows,
  label,
  nameOf,
  hrefOf,
  assisted,
}: {
  rows: SpendRow[]
  label: string
  nameOf: (key: string) => string
  /** Where a row's name leads, when there is a list of the people behind its numbers. */
  hrefOf?: (key: string) => string
  assisted?: boolean
}) {
  const cost = (spend: number, n: number) => (n === 0 ? 'n/a' : money(Math.round(spend / n)))
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="sticky left-0 z-1 bg-background">{label}</TableHead>
          <TableHead className="text-right">Spend</TableHead>
          <TableHead className="text-right">Leads</TableHead>
          <TableHead className="text-right">Per lead</TableHead>
          <TableHead className="text-right">Paying</TableHead>
          <TableHead className="text-right">Per paying student</TableHead>
          <TableHead className="text-right">Revenue</TableHead>
          {assisted && <TableHead className="text-right">Assisted</TableHead>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.key}>
            <TableCell className="sticky left-0 z-1 bg-background font-medium">
              {hrefOf ? (
                <Link className="underline-offset-4 hover:underline" href={hrefOf(r.key)}>
                  {nameOf(r.key)}
                </Link>
              ) : (
                nameOf(r.key)
              )}
            </TableCell>
            <TableCell className="text-right tabular-nums">{money(r.spend)}</TableCell>
            <TableCell className="text-right tabular-nums">{num(r.leads)}</TableCell>
            <TableCell className="text-right tabular-nums">{cost(r.spend, r.leads)}</TableCell>
            <TableCell className="text-right tabular-nums">{num(r.paying)}</TableCell>
            <TableCell className="text-right tabular-nums">{cost(r.spend, r.paying)}</TableCell>
            <TableCell className="text-right tabular-nums">{money(r.revenue)}</TableCell>
            {assisted && <TableCell className="text-right tabular-nums">{num(r.assisted)}</TableCell>}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

function Marketing() {
  const { ix, data } = useSales()
  const viewer = useViewer()
  const names = useNames()
  const [tab, setTab] = useQueryState('tab', 'campaigns')
  const [dialog, setDialog] = useState<'campaign' | 'expense' | null>(null)
  const perf = useMemo(() => campaignPerformance(ix).sort((a, b) => b.spend - a.spend), [ix])
  const platforms = useMemo(() => spendBy(ix, 'platform').filter((r) => r.spend > 0), [ix])
  const branches = useMemo(() => spendBy(ix, 'branch').filter((r) => r.spend > 0), [ix])
  const spend = sum(data.expenses.map((e) => e.amount))
  const campaignLeads = sum(perf.map((r) => r.leads))
  const paying = sum(perf.map((r) => r.paying))
  const manage = can(viewer.role, 'manage_marketing')

  return (
    <AppShell
      section="campaigns"
      title="Marketing"
      description="What each campaign cost, and the students it brought in."
      actions={
        manage && (
          <>
            <Button type="button" variant="outline" onClick={() => setDialog('campaign')}>
              New campaign
            </Button>
            <Button type="button" onClick={() => setDialog('expense')}>
              Record ad spend
            </Button>
          </>
        )
      }
      toolbar={
        <ToggleGroup type="single" variant="outline" value={tab} onValueChange={(v) => v && setTab(v)} aria-label="View" className="flex-wrap">
          <ToggleGroupItem value="campaigns">Campaigns</ToggleGroupItem>
          <ToggleGroupItem value="platforms">By platform</ToggleGroupItem>
          <ToggleGroupItem value="branches">By branch</ToggleGroupItem>
          <ToggleGroupItem value="spend">Spend log</ToggleGroupItem>
        </ToggleGroup>
      }
    >
      {data.campaigns.length === 0 && data.expenses.length === 0 ? (
        <EmptyState
          title="No campaigns or ad spend yet"
          description="Create a campaign, record what it costs, and pick it when importing leads. Cost per lead and per paying student follow."
          action={manage ? <Button type="button" onClick={() => setDialog('campaign')}>New campaign</Button> : undefined}
        />
      ) : (
        <>
          <FigureRow
            figures={[
              { label: 'Ad spend, all time', value: money(spend) },
              { label: 'Leads from campaigns', value: num(campaignLeads), note: campaignLeads ? `${money(Math.round(spend / campaignLeads))} each` : undefined },
              { label: 'Paying students', value: num(paying), note: paying ? `${money(Math.round(spend / paying))} each` : undefined },
            ]}
          />
          {tab === 'campaigns' && (
            <>
              <p className="text-sm text-muted-foreground">A lead belongs to the campaign it first came from. Assisted counts leads another campaign brought back.</p>
              <SpendTable
                rows={perf}
                label="Campaign"
                nameOf={(k) => names.campaign(k)}
                hrefOf={(k) => `/sales/leads?campaign=${encodeURIComponent(k)}`}
                assisted
              />
            </>
          )}
          {tab === 'platforms' && <SpendTable rows={platforms} label="Platform" nameOf={(k) => LABELS.source[k as Source] ?? k} />}
          {tab === 'branches' && <SpendTable rows={branches} label="Branch" nameOf={(k) => (k ? names.branch(k) : 'Not branch specific')} />}
          {tab === 'spend' && (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Campaign</TableHead>
                  <TableHead>Platform</TableHead>
                  <TableHead>Branch</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Recorded by</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {[...data.expenses]
                  .sort((a, b) => b.spentOn.localeCompare(a.spentOn))
                  .slice(0, 200)
                  .map((e) => (
                    <TableRow key={e.id}>
                      <TableCell className="tabular-nums">{day(e.spentOn)}</TableCell>
                      <TableCell>{e.campaignId ? names.campaign(e.campaignId) : <span className="text-muted-foreground">None</span>}</TableCell>
                      <TableCell>{LABELS.source[e.platform]}</TableCell>
                      <TableCell>{e.branchId ? names.branch(e.branchId) : <span className="text-muted-foreground">All</span>}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(e.amount)}</TableCell>
                      <TableCell>{names.staff(e.recordedBy)}</TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          )}
        </>
      )}
      {dialog === 'campaign' && <CampaignDialog onClose={() => setDialog(null)} />}
      {dialog === 'expense' && <ExpenseDialog onClose={() => setDialog(null)} />}
    </AppShell>
  )
}

export default signedIn(Marketing)
