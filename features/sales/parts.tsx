import {
  ArrowDownRightIcon,
  ArrowUpRightIcon,
  XIcon,
  type LucideIcon,
} from 'lucide-react'
import Link from 'next/link'
import { useId, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '@/components/ui/empty'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { FIRST_CALL_HOURS, firstCallStatus } from '@/lib/sales/attention'
import { type FunnelStep, type Scope } from '@/lib/sales/selectors'
import { useSales } from '@/lib/sales/store'
import { LABELS, STAGES, type Stage, type Temperature } from '@/lib/sales/types'
import { ageShort, groupDigits, initials, monthLabel, monthShort, num, pct } from './format'
import { PeriodFilter, usePeriod } from './period'
import { useQueryState } from './use-query-state'

// `--i` staggers the entry animations in styles/sales.css; typed here so style props stay checked.
declare module 'react' {
  interface CSSProperties {
    '--i'?: number
  }
}

// The journey rail ----------------------------------------------------------
// The CRM's one recurring object: six steps from enquiry to enrolment. The same
// steps are the funnel on Overview, the progress mark in every table row, and
// the header of a lead's profile. Steps reached are brand purple; a lead who has enrolled
// turns the whole rail success green, and a lost lead's rail goes grey.

function railTone(i: number, at: number, lost: boolean) {
  if (i > at) return 'bg-border'
  if (lost) return 'bg-muted-foreground'
  return at === STAGES.length - 1 ? 'bg-success' : 'bg-brand'
}

export function JourneyRail({
  stage,
  lost = false,
  size = 'sm',
  showName = true,
}: {
  stage: Stage
  lost?: boolean
  size?: 'sm' | 'lg'
  /** Off where the stage is already written beside the rail; screen readers still hear it. */
  showName?: boolean
}) {
  const at = STAGES.indexOf(stage)
  const label = `${LABELS.stage[stage]}, step ${at + 1} of ${STAGES.length}${
    lost ? ', lost' : ''
  }`
  if (size === 'sm') {
    return (
      // Wraps so a narrow card cell puts the step name under the dots instead of clipping it.
      <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1" title={label}>
        <span className="flex shrink-0 gap-0.5" aria-hidden="true">
          {STAGES.map((s, i) => (
            <span
              key={s}
              className={cn('h-1.5 w-3 rounded-full', railTone(i, at, lost))}
            />
          ))}
        </span>
        {showName && (
          <span
            className={cn(
              'text-sm',
              lost && 'text-muted-foreground line-through',
            )}
          >
            {LABELS.stage[stage]}
          </span>
        )}
        <span className="sr-only">{label}</span>
      </span>
    )
  }
  return (
    <ol
      className="grid grid-cols-3 gap-x-2 gap-y-4 md:grid-cols-6"
      aria-label={`Journey: ${label}`}
    >
      {STAGES.map((s, i) => {
        const done = i <= at
        return (
          <li
            key={s}
            className="flex min-w-0 flex-col gap-2"
            aria-current={i === at ? 'step' : undefined}
          >
            <span
              className={cn('h-2 rounded-full', railTone(i, at, lost))}
              aria-hidden="true"
            />
            <span
              className={cn(
                'truncate text-sm',
                done ? 'text-foreground' : 'text-muted-foreground',
                i === at && 'font-semibold',
              )}
            >
              {LABELS.stage[s]}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

/** The funnel as a ledger: each step's count, its share of enquiries and the step-to-step rate. */
export function FunnelLedger({
  steps,
  hrefFor,
}: {
  steps: FunnelStep[]
  hrefFor: (stage: Stage) => string
}) {
  const top = steps[0]?.reached ?? 0
  // The step that leaks most is the one worth a colour (loss red); the rest stay quiet so it stands out.
  const worst = Math.max(
    0,
    ...steps.filter((s) => s.stage !== 'enrolled').map((s) => s.stoppedHere),
  )
  return (
    <table className="w-full border-collapse text-sm">
      <caption className="sr-only">
        Leads reaching each step of the admissions journey
      </caption>
      <thead>
        <tr className="text-left text-muted-foreground">
          <th scope="col" className="w-28 pb-3 font-normal">
            Step
          </th>
          <th scope="col" className="w-2/5 pb-3 font-normal">
            <span className="sr-only">Share of leads</span>
          </th>
          <th scope="col" className="pb-3 text-right font-normal">
            Leads
          </th>
          <th scope="col" className="w-20 pb-3 pl-4 text-right font-normal">
            Share
          </th>
          <th
            scope="col"
            className="hidden w-32 pb-3 pl-4 text-right font-normal whitespace-nowrap md:table-cell"
          >
            From last step
          </th>
          <th
            scope="col"
            className="hidden w-32 pb-3 pl-4 text-right font-normal whitespace-nowrap md:table-cell"
          >
            Stopped here
          </th>
        </tr>
      </thead>
      <tbody>
        {steps.map((s, i) => (
          <tr key={s.stage} className="border-t">
            <th scope="row" className="py-3 pr-4 text-left font-medium">
              {LABELS.stage[s.stage]}
            </th>
            <td className="py-3 pr-4">
              <span
                className="block h-2 overflow-hidden rounded-full bg-chart-5"
                aria-hidden="true"
              >
                <span
                  className="sales-grow-x block h-full rounded-full bg-brand"
                  style={{
                    width:
                      top === 0
                        ? 0
                        : `${Math.max(
                            (s.reached / top) * 100,
                            s.reached > 0 ? 1.5 : 0,
                          )}%`,
                    '--i': i,
                  }}
                />
              </span>
            </td>
            <td className="py-3 text-right font-semibold tabular-nums">
              {num(s.reached)}
            </td>
            <td className="py-3 text-right tabular-nums text-muted-foreground">
              {pct(s.ofTotal)}
            </td>
            <td className="hidden py-3 text-right tabular-nums text-muted-foreground md:table-cell">
              {i === 0 ? '' : pct(s.fromPrevious)}
            </td>
            <td className="hidden py-3 text-right tabular-nums md:table-cell">
              {s.stoppedHere > 0 && s.stage !== 'enrolled' ? (
                <Link
                  className={cn(
                    'inline-flex h-7 min-w-9 items-center justify-center rounded-md px-2 font-semibold transition-[color,background-color,transform] duration-(--dur-short) active:scale-95',
                    s.stoppedHere === worst
                      ? 'bg-destructive-soft text-destructive hover:bg-destructive hover:text-primary-foreground'
                      : 'bg-muted hover:bg-brand hover:text-brand-foreground',
                  )}
                  title={
                    s.stoppedHere === worst
                      ? 'Most leads stop at this step'
                      : undefined
                  }
                  href={hrefFor(s.stage)}
                >
                  {num(s.stoppedHere)}
                </Link>
              ) : (
                ''
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

// Figures -------------------------------------------------------------------

const signedPct = new Intl.NumberFormat('en-NG', {
  style: 'percent',
  maximumFractionDigits: 0,
  signDisplay: 'exceptZero',
})

/** Whether a change is good news: null for no change. */
const verdict = (change: number, goodWhen: 'up' | 'down' = 'up') =>
  change === 0 ? null : change > 0 === (goodWhen === 'up')

/** A measured change, tinted by whether the direction is good news; zero reads neutral. */
export function DeltaPill({
  change,
  goodWhen = 'up',
}: {
  change: number
  goodWhen?: 'up' | 'down'
}) {
  const good = verdict(change, goodWhen)
  // The arrow follows the number, the colour follows the verdict: fewer losses is a green arrow down.
  const Arrow =
    change > 0 ? ArrowUpRightIcon : change < 0 ? ArrowDownRightIcon : null
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center gap-0.5 rounded-md px-1.5 text-xs font-medium tabular-nums',
        good === null && 'bg-muted text-muted-foreground',
        good === true && 'bg-success-soft text-success',
        good === false && 'bg-destructive-soft text-destructive',
      )}
    >
      {Arrow && <Arrow className="-ml-0.5 size-3.5" aria-hidden="true" />}
      {signedPct.format(change)}
    </span>
  )
}

/** What a measure means, not a hue: volume is brand, gains are success, losses are destructive. */
const TINT = {
  brand: 'text-brand',
  success: 'text-success',
  destructive: 'text-destructive',
} as const

/**
 * A small area line of a series, oldest first. Decorative: the figure it sits under says the
 * number, so the drawing is hidden from assistive tech.
 */
export function Sparkline({
  values,
  tone = 'brand',
  className,
}: {
  values: number[]
  tone?: keyof typeof TINT
  className?: string
}) {
  const id = useId()
  if (values.length < 2) return null
  const W = 120
  const H = 32
  const peak = Math.max(...values, 1)
  const pts = values.map(
    (v, i) =>
      [(i / (values.length - 1)) * W, H - 3 - (v / peak) * (H - 6)] as const,
  )
  const line = pts
    .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(' ')
  const [lx, ly] = pts[pts.length - 1]
  return (
    <span
      className={cn('relative block h-8 w-full', TINT[tone], className)}
      aria-hidden="true"
    >
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="size-full overflow-visible"
      >
        <defs>
          <linearGradient id={`${id}f`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="currentColor" stopOpacity="0.22" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
          {/* Revealed by a growing clip, not a dash offset: dash lengths go wrong under a
              non-scaling stroke, and the stroke must not stretch with the card. */}
          <clipPath id={`${id}c`}>
            <rect
              x={-4}
              y={-4}
              width={W + 8}
              height={H + 8}
              className="sales-grow-x"
            />
          </clipPath>
        </defs>
        <g clipPath={`url(#${id}c)`}>
          <path d={`${line} L${W},${H} L0,${H} Z`} fill={`url(#${id}f)`} />
          <path
            d={line}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.75}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </g>
      </svg>
      {/* HTML, not an SVG circle: the drawing stretches to the card and would squash a circle. */}
      <span
        className="sales-pop absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-current ring-2 ring-card"
        style={{ left: `${(lx / W) * 100}%`, top: `${(ly / H) * 100}%` }}
      />
    </span>
  )
}

export interface Figure {
  label: string
  value: string
  note?: ReactNode
  icon?: LucideIcon
  tone?: keyof typeof TINT
  /**
   * Change between two complete periods, as a ratio (0.12 = +12%), and the words naming them
   * ("vs Oct", "Nov vs Oct"). null means the earlier period had nothing to compare against.
   */
  delta?: { change: number | null; label: string; goodWhen?: 'up' | 'down' }
  /** The same measure over recent complete months, oldest first. */
  trend?: number[]
  /** Paints the whole card when the figure is a problem to act on now, not a measure to read. */
  alarm?: 'critical' | 'warning' | null
}

/** A row of figure cards; each holds one figure, its label and what it is measured against. */
export function FigureRow({ figures }: { figures: Figure[] }) {
  return (
    // Columns follow the row's own width, not the screen's: the same row sits full-width on a
    // page and inside a padded Section, and at 320px two cards left labels ~27px wide.
    <div className="@container">
    <dl className="grid grid-cols-1 gap-3 @min-[22rem]:grid-cols-2 md:gap-4 lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none">
      {figures.map((f, i) => {
        // The line takes the delta's verdict, so a falling count of something good never draws green.
        const good =
          f.delta && f.delta.change !== null
            ? verdict(f.delta.change, f.delta.goodWhen)
            : null
        const line = good === null ? f.tone : good ? 'success' : 'destructive'
        return (
          <div
            key={f.label}
            className={cn(
              'sales-rise flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-4 @min-[22rem]:last:odd:col-span-2 md:p-6 lg:last:odd:col-span-1',
              f.alarm === 'critical' && 'border-destructive/40 bg-destructive-soft text-destructive',
              f.alarm === 'warning' && 'border-warning/40 bg-warning-soft',
            )}
            style={{ '--i': i }}
          >
            {/* The icon sits inside the dt: a dl's groups may hold only dt and dd. */}
            <dt className="flex items-start justify-between gap-3 text-sm font-medium">
              <span className="min-w-0 pt-1">{f.label}</span>
              {/* Icons stay neutral; colour is kept for the delta and trend, where it carries a verdict. */}
              {f.icon && (
                <span
                  className="grid size-9 shrink-0 place-items-center rounded-full border text-muted-foreground"
                  aria-hidden="true"
                >
                  <f.icon className="size-4" />
                </span>
              )}
            </dt>
            {/* Keyed on the value so a filter change replays the swap and the new number is noticed. */}
            <dd
              key={f.value}
              className="sales-swap text-xl font-semibold tracking-tight tabular-nums md:text-2xl"
            >
              {f.value}
            </dd>
            {f.delta && f.delta.change !== null && (
              <dd className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <DeltaPill
                  change={f.delta.change}
                  goodWhen={f.delta.goodWhen}
                />
                <span>{f.delta.label}</span>
              </dd>
            )}
            {f.note && (
              <dd className="text-xs text-muted-foreground">{f.note}</dd>
            )}
            {f.trend && f.trend.length > 1 && (
              <dd className="mt-auto pt-2">
                <Sparkline values={f.trend} tone={line} />
              </dd>
            )}
          </div>
        )
      })}
    </dl>
    </div>
  )
}

/** A card holding one region of a screen: its heading, an optional action and the content. */
export function Section({
  title,
  description,
  action,
  children,
  className,
}: {
  title: string
  description?: string
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section
      className={cn(
        'sales-rise flex min-w-0 flex-col gap-5 rounded-xl border bg-card p-5 md:p-6',
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-lg font-medium tracking-tight">{title}</h2>
          {description && (
            <p className="text-sm text-pretty text-muted-foreground">
              {description}
            </p>
          )}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

// Badges --------------------------------------------------------------------
// Soft tinted pills: the hue carries the state, the word carries the meaning.

const pill = 'rounded-md border-transparent px-2 font-medium'

export function TemperatureBadge({ t }: { t: Temperature | null }) {
  if (!t) return <span className="text-sm text-muted-foreground">Not set</span>
  return (
    <Badge
      variant="outline"
      className={cn(
        pill,
        t === 'hot' && 'bg-hot-soft text-hot',
        t === 'warm' && 'bg-warning-soft text-warning',
        t === 'cold' && 'bg-info-soft text-info',
      )}
    >
      {LABELS.temperature[t]}
    </Badge>
  )
}

/**
 * How long a lead has waited for its first call. Amber while inside the first-call window
 * (waiting is the amber rule), red once it is past it.
 */
export function FirstCallBadge({ createdAt, nowMs }: { createdAt: string; nowMs: number }) {
  const { level, hours } = firstCallStatus(createdAt, nowMs)
  const text =
    level === 'late'
      ? `Not called for ${ageShort(hours)}`
      : level === 'soon'
        ? `Call now, ${ageShort(Math.max(FIRST_CALL_HOURS - hours, 1))} left`
        : `New, added ${ageShort(hours)} ago`
  return (
    <Badge variant="outline" className={cn(pill, level === 'late' ? 'bg-destructive-soft text-destructive' : 'bg-warning-soft text-warning')}>
      {text}
    </Badge>
  )
}

export function PaymentStatusBadge({
  status,
}: {
  status: 'pending' | 'verified' | 'rejected'
}) {
  return (
    <Badge
      variant="outline"
      className={cn(
        pill,
        status === 'verified' && 'bg-success-soft text-success',
        status === 'pending' && 'bg-warning-soft text-warning',
        status === 'rejected' && 'bg-destructive-soft text-destructive',
      )}
    >
      {LABELS.paymentStatus[status]}
    </Badge>
  )
}

// Charts (inline SVG, drawn for the data) -------------------------------------

const TONE = {
  brand: 'bg-brand',
  success: 'bg-success',
  destructive: 'bg-destructive',
  muted: 'bg-chart-4',
} as const

/** A thin track filled to a share; decorative, so the share must also be written as text nearby. */
export function Meter({
  share,
  tone = 'success',
  i = 0,
  className,
}: {
  share: number | null
  tone?: keyof typeof TONE
  i?: number
  className?: string
}) {
  const w = share === null ? 0 : Math.min(Math.max(share, 0), 1) * 100
  return (
    <span
      className={cn(
        'block h-2 overflow-hidden rounded-full bg-chart-5',
        className,
      )}
      aria-hidden="true"
    >
      <span
        className={cn('sales-grow-x block h-full rounded-full', TONE[tone])}
        style={{ width: `${w}%`, '--i': i }}
      />
    </span>
  )
}

/** Horizontal bars for a ranked breakdown; the label and figure are text, the bar only scale. */
export function BarList({
  rows,
  total,
  tone = 'brand',
}: {
  rows: { label: string; value: number; href?: string }[]
  total: number
  tone?: keyof typeof TONE
}) {
  const max = Math.max(...rows.map((r) => r.value), 1)
  return (
    <ul className="flex flex-col gap-4">
      {rows.map((r, i) => (
        <li
          key={r.label}
          className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2"
        >
          <span className="truncate text-sm">
            {r.href ? (
              <Link
                href={r.href}
                className="underline decoration-border underline-offset-4 hover:decoration-foreground"
              >
                {r.label}
              </Link>
            ) : (
              r.label
            )}
          </span>
          <span className="text-sm tabular-nums">
            <span className="font-semibold">{num(r.value)}</span>
            <span className="ml-2 text-muted-foreground">
              {pct(total === 0 ? null : r.value / total, 0)}
            </span>
          </span>
          <Meter
            share={r.value / max}
            tone={tone}
            i={i}
            className="col-span-2"
          />
        </li>
      ))}
    </ul>
  )
}

/** 1, 2 or 5 times a power of ten: gridlines that land on round counts. */
function niceStep(raw: number) {
  if (raw <= 1) return 1
  const pow = 10 ** Math.floor(Math.log10(raw))
  const n = raw / pow
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow
}

/**
 * Monthly columns: enquiries as a pale pill for context, slot-fee payers as a brand pill
 * over it, the series the chart argues from. One y-axis, baseline at zero; hovering a
 * month reads out both counts.
 */
export function MonthColumns({
  points,
}: {
  points: { month: string; enquiries: number; slotFees: number }[]
}) {
  const [hover, setHover] = useState<number | null>(null)
  const peak = Math.max(
    ...points.map((p) => Math.max(p.enquiries, p.slotFees)),
    1,
  )
  const step = niceStep(peak / 4)
  const top = Math.ceil(peak / step) * step
  const ticks = Array.from(
    { length: Math.round(top / step) + 1 },
    (_, i) => i * step,
  )
  const W = 640
  const H = 240
  const left = 40
  const pad = { top: 10, bottom: 28 }
  const plot = H - pad.top - pad.bottom
  const base = pad.top + plot
  const slot = (W - left) / points.length
  // Thin pills: a wide pill turns a small count into a blob once its radius exceeds its height.
  const bar = Math.min(14, slot * 0.22)
  const y = (v: number) => base - (v / top) * plot
  const cx = (i: number) => left + slot * i + slot / 2
  const summary = points
    .map(
      (p) =>
        `${monthShort(p.month)}: ${p.enquiries} leads, ${
          p.slotFees
        } paid the slot fee`,
    )
    .join('; ')
  const shown = hover === null ? null : points[hover]

  return (
    <figure className="flex flex-col gap-4">
      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="h-auto w-full"
          role="img"
          aria-label={summary}
          onMouseLeave={() => setHover(null)}
        >
          {ticks.map((t) => (
            <line
              key={t}
              x1={left}
              x2={W}
              y1={y(t)}
              y2={y(t)}
              className="stroke-border"
              strokeWidth={1}
              strokeDasharray={t === 0 ? undefined : '3 5'}
            />
          ))}
          {points.map((p, i) => {
            const x = cx(i) - bar / 2
            return (
              <g
                key={p.month}
                onMouseEnter={() => setHover(i)}
                className="transition-opacity duration-(--dur-short)"
                opacity={hover === null || hover === i ? 1 : 0.4}
              >
                <rect
                  x={left + slot * i}
                  y={pad.top}
                  width={slot}
                  height={plot}
                  fill="transparent"
                />
                {p.enquiries > 0 && (
                  <rect
                    x={x}
                    y={y(p.enquiries)}
                    width={bar}
                    height={base - y(p.enquiries)}
                    rx={bar / 2}
                    className="sales-grow-y fill-chart-4"
                    style={{ '--i': i }}
                  />
                )}
                {p.slotFees > 0 && (
                  <rect
                    x={x}
                    y={y(p.slotFees)}
                    width={bar}
                    height={base - y(p.slotFees)}
                    rx={bar / 2}
                    className="sales-grow-y fill-chart-1"
                    style={{ '--i': i + 2 }}
                  />
                )}
              </g>
            )
          })}
        </svg>
        {/* Axis labels are HTML placed in the SVG's own proportions: SVG text would shrink with
            the drawing and fall to a few pixels on a phone. */}
        <div
          aria-hidden="true"
          className="pointer-events-none text-xs text-muted-foreground tabular-nums"
        >
          {ticks.map((t) => (
            <span
              key={t}
              className="absolute -translate-y-1/2 pr-2 text-right whitespace-nowrap"
              style={{
                left: 0,
                width: `${(left / W) * 100}%`,
                top: `${(y(t) / H) * 100}%`,
              }}
            >
              {num(t)}
            </span>
          ))}
          {points.map((p, i) => (
            <span
              key={p.month}
              className={cn(
                'absolute -translate-x-1/2',
                hover === i && 'text-foreground',
              )}
              style={{
                left: `${(cx(i) / W) * 100}%`,
                top: `${((base + 8) / H) * 100}%`,
              }}
            >
              {monthShort(p.month)}
            </span>
          ))}
        </div>
        {shown && hover !== null && (
          <div
            className="pointer-events-none absolute z-10 flex min-w-40 -translate-x-1/2 -translate-y-full flex-col gap-1 rounded-lg border bg-popover px-3 py-2 text-sm shadow-lift"
            style={{
              left: `${(cx(hover) / W) * 100}%`,
              top: `${
                (Math.min(y(shown.enquiries), y(shown.slotFees)) / H) * 100 - 2
              }%`,
            }}
            aria-hidden="true"
          >
            <span className="font-medium">{monthLabel(shown.month)}</span>
            <span className="flex items-center justify-between gap-4 text-muted-foreground">
              <span className="inline-flex items-center gap-2">
                <span className="size-2 rounded-full bg-chart-4" />
                Leads
              </span>
              <span className="font-semibold text-foreground tabular-nums">
                {num(shown.enquiries)}
              </span>
            </span>
            <span className="flex items-center justify-between gap-4 text-muted-foreground">
              <span className="inline-flex items-center gap-2">
                <span className="size-2 rounded-full bg-chart-1" />
                Paid the slot fee
              </span>
              <span className="font-semibold text-foreground tabular-nums">
                {num(shown.slotFees)}
              </span>
            </span>
          </div>
        )}
      </div>
      <figcaption className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
        <span className="inline-flex items-center gap-2">
          <span
            className="size-2.5 rounded-full bg-chart-4"
            aria-hidden="true"
          />
          Leads
        </span>
        <span className="inline-flex items-center gap-2">
          <span
            className="size-2.5 rounded-full bg-chart-1"
            aria-hidden="true"
          />
          Paid the slot fee
        </span>
      </figcaption>
    </figure>
  )
}

// Scope filters -------------------------------------------------------------

const ALL = 'all'

export function useScope(): Scope {
  const { range } = usePeriod('period')
  const [branch] = useQueryState('branch', ALL)
  const [course] = useQueryState('course', ALL)
  return {
    period: range,
    branchId: branch === ALL ? null : branch,
    courseId: course === ALL ? null : course,
  }
}

export function FilterSelect({
  label,
  param,
  options,
  allLabel,
  fallback = ALL,
}: {
  label: string
  param: string
  options: { value: string; label: string }[]
  allLabel: string
  /** The value when the param is absent, if the page defaults to something narrower than "all". */
  fallback?: string
}) {
  const [value, setValue] = useQueryState(param, fallback)
  return (
    <Select value={value} onValueChange={setValue}>
      <SelectTrigger
        aria-label={label}
        className={cn(
          'min-w-32 border-border bg-card transition-[color,background-color,border-color] duration-(--dur-short) hover:border-brand-tint',
          // A narrowed filter reads as on, so nobody misreads a cut of the data as the whole of it.
          value !== ALL && 'border-brand-tint bg-brand-soft text-brand',
        )}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectItem value={ALL}>{allLabel}</SelectItem>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

/**
 * Resets a list's filters. Brand-coloured and outlined so it stands out beside the filters it
 * clears, the way a narrowed filter does.
 */
export function ClearFilters({ onClick, className }: { onClick: () => void; className?: string }) {
  return (
    <Button
      type="button"
      variant="outline"
      onClick={onClick}
      className={cn('border-brand-tint bg-brand-soft text-brand hover:border-brand hover:bg-brand hover:text-brand-foreground', className)}
    >
      <XIcon data-icon="inline-start" aria-hidden="true" />
      Clear filters
    </Button>
  )
}

/**
 * A naira amount that groups its thousands as it is typed ("10,000"). `value` is the text as
 * shown; callers strip the commas when they read it, as they already did for pasted amounts.
 */
export function MoneyInput({
  value,
  onValueChange,
  ...props
}: Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'inputMode'> & {
  value: string
  onValueChange: (value: string) => void
}) {
  // The shadcn Input takes no ref under React 18, so the element comes from the change event.
  const pending = useRef<{ el: HTMLInputElement; at: number } | null>(null)
  useLayoutEffect(() => {
    const p = pending.current
    pending.current = null
    if (p && document.activeElement === p.el) p.el.setSelectionRange(p.at, p.at)
  }, [value])
  return (
    <Input
      inputMode="numeric"
      autoComplete="off"
      value={value}
      onChange={(e) => {
        const raw = e.target.value
        const next = groupDigits(raw)
        if (next !== raw) {
          // Put the caret back after the same number of digits; otherwise every added or
          // removed comma throws it to the end mid-edit.
          const digits = raw.slice(0, e.target.selectionStart ?? raw.length).replace(/\D/g, '').length
          let at = 0
          for (let seen = 0; at < next.length && seen < digits; at++) if (/\d/.test(next[at])) seen++
          pending.current = { el: e.target, at }
        }
        onValueChange(next)
      }}
      {...props}
    />
  )
}

/** Period, branch and course: the three cuts every management view shares. */
export function ScopeBar({
  period = true,
  children,
}: {
  period?: boolean
  children?: ReactNode
}) {
  const { data, session } = useSales()
  const branchLocked = session?.role === 'branch_manager'
  return (
    <div className="flex flex-wrap items-center gap-2">
      {period && <PeriodFilter param="period" months={12} />}
      {!branchLocked && (
        <FilterSelect
          label="Branch"
          param="branch"
          allLabel="All branches"
          options={data.branches.map((b) => ({ value: b.id, label: b.name }))}
        />
      )}
      <FilterSelect
        label="Course"
        param="course"
        allLabel="All courses"
        options={data.courses.map((c) => ({ value: c.id, label: c.name }))}
      />
      {children}
    </div>
  )
}

// States --------------------------------------------------------------------

export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  )
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <Empty className="border border-dashed bg-card">
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {action && <EmptyContent>{action}</EmptyContent>}
    </Empty>
  )
}

/** Initials in the brand tint. One tint for everyone: warm hues are kept for temperature and status. */
export function Initials({
  name,
  className,
}: {
  name: string
  className?: string
}) {
  return (
    <span
      className={cn(
        'grid size-9 shrink-0 place-items-center rounded-full bg-brand-soft text-xs font-semibold text-brand',
        className,
      )}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  )
}

/** Names for ids across the app; a deleted or unknown id reads as a dash, never as a raw id. */
export function useNames() {
  const { data } = useSales()
  const find = <T extends { id: string; name: string }>(
    xs: T[],
    id: string | null,
  ) => (id ? xs.find((x) => x.id === id)?.name ?? '' : '')
  return {
    course: (id: string | null) => find(data.courses, id) || 'No course',
    branch: (id: string | null) => find(data.branches, id) || 'No branch',
    /** The class's name, or '' when none is agreed. */
    cls: (id: string | null) => find(data.classes, id),
    /** The branch with its class when one is agreed: "Abuja, Weekday". */
    branchClass: (branchId: string | null, classId: string | null) => {
      const branch = find(data.branches, branchId) || 'No branch'
      const cls = find(data.classes, classId)
      return cls ? `${branch}, ${cls}` : branch
    },
    staff: (id: string | null) => find(data.staff, id) || 'Unassigned',
    campaign: (id: string | null) => find(data.campaigns, id) || 'No campaign',
    /** An answer's wording, or '' when there is none. */
    answer: (id: string | null) => (id ? data.answerOptions.find((o) => o.id === id)?.label ?? '' : ''),
  }
}
