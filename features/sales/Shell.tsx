import {
  BellIcon,
  ChevronRightIcon,
  ChevronsUpDownIcon,
  HouseIcon,
  KeyRoundIcon,
  LogOutIcon,
  PhoneIcon,
  PresentationIcon,
  SearchIcon,
  SettingsIcon,
  SirenIcon,
  TriangleAlertIcon,
  UndoDotIcon,
  UserRoundCogIcon,
  UsersIcon,
  XIcon,
} from 'lucide-react'
import { Geist } from 'next/font/google'
import Head from 'next/head'
import Link from 'next/link'
import { useRouter } from 'next/router'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react'
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from '@/components/ui/alert'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '@/components/ui/empty'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group'
import { Separator } from '@/components/ui/separator'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarTrigger,
} from '@/components/ui/sidebar'
import { Skeleton } from '@/components/ui/skeleton'
import { TooltipProvider } from '@/components/ui/tooltip'
import Logo from '@/components/Logo'
import { cn } from '@/lib/utils'
import { canSee, type Section } from '@/lib/sales/access'
import { ERROR_TEXT } from '@/lib/sales/actions'
import { attentionFor, firstCallStatus, memberRows, schoolFeeWatch, slotFeeWatch, teamHealth, type AttentionItem } from '@/lib/sales/attention'
import { untouchedLeads, visibleFollowUps } from '@/lib/sales/selectors'
import { SalesStoreProvider, useSales, useViewer } from '@/lib/sales/store'
import { LABELS, type Role } from '@/lib/sales/types'
import { ChangePasswordDialog } from './ChangePassword'
import { initials, todayOn } from './format'
import { useNow } from './use-now'
import { useQueryState } from './use-query-state'

const geist = Geist({ subsets: ['latin'], variable: '--font-geist-sans' })

/** Mounted once in _app for every /sales route, so data survives page changes. */
export function SalesRoot({ children }: { children: ReactNode }) {
  return (
    <SalesStoreProvider>
      {/* The family goes on :root, not the app div: dialogs and menus portal to <body>. */}
      <style jsx global>{`
        :root {
          --font-geist-sans: ${geist.style.fontFamily};
        }
      `}</style>
      <TooltipProvider delayDuration={900}>
        <div
          data-sales-app=""
          className="min-h-dvh bg-canvas font-sans text-foreground antialiased"
        >
          {children}
        </div>
      </TooltipProvider>
    </SalesStoreProvider>
  )
}

// Navigation -------------------------------------------------------------------
// Five sections, as agreed with Perxels; every other screen sits under one of them.

interface Page {
  section: Section
  href: string
  label: string
}

interface Area {
  label: string
  icon: ComponentType
  /** Matches every route in the area, so nested pages keep it highlighted. */
  prefix: string
  pages: Page[]
}

const AREAS: Area[] = [
  {
    label: 'Overview',
    icon: HouseIcon,
    prefix: '/sales/overview',
    pages: [
      { section: 'overview', href: '/sales/overview', label: 'Summary' },
      {
        section: 'campaigns',
        href: '/sales/overview/marketing',
        label: 'Marketing',
      },
      { section: 'reports', href: '/sales/overview/reports', label: 'Reports' },
    ],
  },
  {
    label: 'Leads',
    icon: UsersIcon,
    prefix: '/sales/leads',
    pages: [
      { section: 'leads', href: '/sales/leads', label: 'All leads' },
      { section: 'whatsapp', href: '/sales/leads/groups', label: 'WhatsApp groups' },
      { section: 'payments', href: '/sales/leads/payments', label: 'Payments' },
    ],
  },
  {
    label: 'Telemarketers',
    icon: PhoneIcon,
    prefix: '/sales/telemarketing',
    pages: [
      { section: 'calls', href: '/sales/telemarketing', label: 'Performance' },
      {
        section: 'follow-ups',
        href: '/sales/telemarketing/follow-ups',
        label: 'Follow-ups',
      },
      {
        section: 'calls',
        href: '/sales/telemarketing/calls',
        label: 'Call log',
      },
    ],
  },
  {
    label: 'Masterclass',
    icon: PresentationIcon,
    prefix: '/sales/masterclass',
    pages: [{ section: 'events', href: '/sales/masterclass', label: 'Events' }],
  },
  {
    label: 'Loss analysis',
    icon: UndoDotIcon,
    prefix: '/sales/loss-analysis',
    pages: [
      { section: 'loss', href: '/sales/loss-analysis', label: 'Loss analysis' },
    ],
  },
]

const visiblePages = (role: Role, area: Area) =>
  area.pages.filter((p) => canSee(role, p.section))

/** The page a route belongs to: the longest href it sits under, so /sales/leads/[id] stays on "All leads". */
const currentPage = (pages: Page[], path: string) =>
  pages
    .filter((p) => path === p.href || path.startsWith(`${p.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href

/** The first page a role may open: where sign-in lands. */
export function homeFor(role: Role): string {
  for (const a of AREAS) {
    const first = visiblePages(role, a)[0]
    if (first) return first.href
  }
  return '/sales/overview'
}

interface Badge {
  n: number
  /** Money or a person is at risk now: the badge turns red instead of amber. */
  critical?: boolean
}

interface Waiting {
  /** Follow-ups due by today. */
  due: number
  badges: Record<string, Badge>
  items: AttentionItem[]
}

/** Work waiting on the viewer, worked out once per page and shared by the sidebar, top bar and alert strip. */
function useWaiting(): Waiting {
  const { ix } = useSales()
  const viewer = useViewer()
  const now = useNow()
  const today = todayOn()
  return useMemo(() => {
    const due = visibleFollowUps(ix, viewer).filter((f) => !f.doneAt && f.dueOn <= today).length
    const pending = canSee(viewer.role, 'payments') ? ix.data.payments.filter((p) => p.status === 'pending').length : 0
    // New leads nobody has called: red once any has waited past the first-call window.
    const uncalled = untouchedLeads(ix, viewer)
    const badges: Record<string, Badge> = {
      '/sales/leads': { n: uncalled.length, critical: uncalled.some((l) => firstCallStatus(l.createdAt, now).level === 'late') },
      '/sales/telemarketing/follow-ups': { n: due },
      '/sales/leads/payments': { n: pending },
    }
    if (canSee(viewer.role, 'whatsapp')) {
      const slot = slotFeeWatch(memberRows(ix, viewer, now)).filter((r) => r.slot.kind === 'overdue').length
      const school = schoolFeeWatch(ix, viewer, today).filter((r) => r.level === 'urgent').length
      badges['/sales/leads/groups'] = { n: slot + school, critical: true }
    }
    if (canSee(viewer.role, 'calls') && viewer.role !== 'sales') {
      const struggling = teamHealth(ix, viewer, today, now).filter((h) => h.level === 'critical').length
      badges['/sales/telemarketing'] = { n: struggling, critical: true }
    }
    return { due, badges, items: attentionFor(ix, viewer, today, now) }
  }, [ix, viewer, today, now])
}

const BADGE_TONE = {
  warning: 'bg-warning-soft text-warning',
  critical: 'bg-destructive-soft text-destructive',
}

const areaOf = (path: string) =>
  AREAS.find((a) => path === a.prefix || path.startsWith(`${a.prefix}/`))

function AppSidebar({ badges }: { badges: Record<string, Badge> }) {
  const router = useRouter()
  const { signOut } = useSales()
  const viewer = useViewer()
  const [changingPassword, setChangingPassword] = useState(false)
  const path = router.pathname

  return (
    <Sidebar>
      <SidebarHeader className="h-16 justify-center border-b px-5">
        <Link
          href={homeFor(viewer.role)}
          aria-label="Perxels Sales home"
          className="flex items-center gap-2.5 rounded-md"
        >
          <span className="text-brand">
            <Logo color="currentColor" />
          </span>
          <span className="rounded-md bg-brand-soft px-1.5 py-0.5 text-xs font-medium text-brand">
            Sales
          </span>
        </Link>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup className="px-3 py-4">
          <SidebarGroupContent>
            <SidebarMenu className="gap-1">
              {AREAS.map((area) => {
                const pages = visiblePages(viewer.role, area)
                if (pages.length === 0) return null
                const inArea =
                  path === area.prefix || path.startsWith(`${area.prefix}/`)
                const areaBadge = pages.reduce(
                  (n, p) => n + (badges[p.href]?.n ?? 0),
                  0,
                )
                const areaCritical = pages.some(
                  (p) => badges[p.href]?.critical && badges[p.href].n > 0,
                )
                return (
                  <SidebarMenuItem key={area.label}>
                    <SidebarMenuButton
                      asChild
                      isActive={inArea}
                      className="h-9 rounded-lg px-3 font-medium transition-[color,background-color,transform] duration-(--dur-short) active:scale-[0.98] data-active:bg-sidebar-primary [&_svg]:transition-transform [&_svg]:duration-(--dur-short) hover:[&_svg]:translate-x-0.5 data-active:hover:[&_svg]:translate-x-0 data-active:text-sidebar-primary-foreground data-active:hover:bg-sidebar-primary data-active:hover:text-sidebar-primary-foreground"
                    >
                      <Link href={pages[0].href}>
                        <area.icon />
                        <span>{area.label}</span>
                      </Link>
                    </SidebarMenuButton>
                    {!inArea && areaBadge > 0 && (
                      <SidebarMenuBadge
                        className={cn(
                          'sales-pop top-2! right-2.5 rounded-md px-1.5 font-semibold',
                          areaCritical
                            ? 'bg-destructive-soft text-destructive!'
                            : 'bg-warning-soft text-warning!',
                        )}
                        aria-label={`${areaBadge} waiting`}
                      >
                        {areaBadge}
                      </SidebarMenuBadge>
                    )}
                    {inArea && pages.length > 1 && (
                      <SidebarMenuSub className="mt-1 mb-1 gap-0.5">
                        {pages.map((p) => {
                          const badge = badges[p.href]?.n ?? 0
                          const tone = badges[p.href]?.critical ? 'critical' : 'warning'
                          return (
                            <SidebarMenuSubItem key={p.href}>
                              <SidebarMenuSubButton
                                asChild
                                isActive={p.href === currentPage(pages, path)}
                                className="h-8 rounded-md text-muted-foreground transition-[color,background-color] duration-(--dur-short) hover:text-foreground data-active:bg-sidebar-accent data-active:font-medium data-active:text-brand"
                              >
                                <Link href={p.href} className="justify-between">
                                  <span>{p.label}</span>
                                  {badge > 0 && (
                                    <span className={cn('sales-pop rounded-md px-1.5 text-xs font-semibold tabular-nums', BADGE_TONE[tone])}>
                                      {badge}
                                    </span>
                                  )}
                                </Link>
                              </SidebarMenuSubButton>
                            </SidebarMenuSubItem>
                          )
                        })}
                      </SidebarMenuSub>
                    )}
                  </SidebarMenuItem>
                )
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="p-3">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              className="h-14 rounded-lg border bg-card px-2.5 data-[state=open]:bg-sidebar-accent"
            >
              <Avatar className="size-9 rounded-full">
                <AvatarFallback className="rounded-full bg-brand text-brand-foreground">
                  {initials(viewer.name)}
                </AvatarFallback>
              </Avatar>
              <span className="grid flex-1 text-left leading-tight">
                <span className="truncate text-sm font-medium">
                  {viewer.name}
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {LABELS.role[viewer.role]}
                </span>
              </span>
              <ChevronsUpDownIcon className="ml-auto" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side="top"
            align="start"
            className="w-(--radix-dropdown-menu-trigger-width) min-w-56"
          >
            <DropdownMenuLabel className="font-normal">
              <span className="block text-sm">{viewer.name}</span>
              <span className="block text-xs text-muted-foreground">
                {viewer.email}
              </span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {(canSee(viewer.role, 'team') ||
              canSee(viewer.role, 'settings')) && (
              <>
                <DropdownMenuGroup>
                  {canSee(viewer.role, 'team') && (
                    <DropdownMenuItem asChild>
                      <Link href="/sales/settings/team">
                        <UserRoundCogIcon />
                        Team and access
                      </Link>
                    </DropdownMenuItem>
                  )}
                  {canSee(viewer.role, 'settings') && (
                    <DropdownMenuItem asChild>
                      <Link href="/sales/settings">
                        <SettingsIcon />
                        Settings
                      </Link>
                    </DropdownMenuItem>
                  )}
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuGroup>
              <DropdownMenuItem onSelect={() => setChangingPassword(true)}>
                <KeyRoundIcon />
                Change password
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  void signOut().then(() => router.replace('/sales/login'))
                }}
              >
                <LogOutIcon />
                Sign out
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {changingPassword && <ChangePasswordDialog onClose={() => setChangingPassword(false)} />}
      </SidebarFooter>
    </Sidebar>
  )
}

// Guard --------------------------------------------------------------------------

function ShellSkeleton() {
  return (
    <div
      className="flex min-h-dvh bg-canvas"
      aria-busy="true"
      aria-label="Loading Perxels Sales"
    >
      <div className="hidden w-64 shrink-0 border-r bg-sidebar md:block">
        <div className="flex h-16 items-center border-b px-5">
          <Skeleton className="h-6 w-28" />
        </div>
        <div className="flex flex-col gap-2 p-3">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-10 w-full rounded-lg" />
          ))}
        </div>
      </div>
      <div className="flex-1">
        <div className="h-16 border-b bg-background" />
        <div className="flex flex-col gap-6 p-4 md:p-6 lg:p-8">
          <Skeleton className="h-8 w-56" />
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-32 rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-80 w-full rounded-xl" />
        </div>
      </div>
    </div>
  )
}

function StoreError() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl items-center p-6">
      <Empty>
        <EmptyHeader>
          <EmptyTitle>Perxels Sales could not load</EmptyTitle>
          <EmptyDescription>{ERROR_TEXT.load_failed}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button type="button" onClick={() => window.location.reload()}>
            Try again
          </Button>
        </EmptyContent>
      </Empty>
    </main>
  )
}

/**
 * Wraps a page so its body runs only with a signed-in account: loading, a
 * failed load and signed-out visitors are handled here, before the page's hooks run.
 */
export function signedIn(Page: ComponentType) {
  function SignedInPage() {
    const router = useRouter()
    const { status, session } = useSales()
    const signedOut = status.kind === 'ready' && !session
    // The router object changes identity on every route event; depending on it
    // re-fired replace() mid-navigation, so the redirect runs once per sign-out.
    const sent = useRef(false)
    useEffect(() => {
      if (!signedOut) {
        sent.current = false
        return
      }
      if (sent.current) return
      sent.current = true
      void router.replace({
        pathname: '/sales/login',
        query: { next: router.asPath },
      })
      // eslint-disable-next-line react-hooks/exhaustive-deps -- router is read at fire time, see above
    }, [signedOut])
    if (status.kind === 'error') return <StoreError />
    if (status.kind === 'loading' || !session) return <ShellSkeleton />
    return <Page />
  }
  SignedInPage.displayName = `SignedIn(${Page.displayName ?? Page.name})`
  return SignedInPage
}

// Shell --------------------------------------------------------------------------

interface ShellProps {
  section: Section
  title: string
  description?: string
  actions?: ReactNode
  /** Sits under the title row: scope filters, tabs. */
  toolbar?: ReactNode
  children: ReactNode
}

/**
 * The one lead search. On the leads page it filters the table in place (the `q` param);
 * anywhere else it opens the leads page with the search applied.
 */
function LeadSearch({
  className,
  inputClassName,
  autoFocus,
  onSearched,
}: {
  className?: string
  inputClassName?: string
  autoFocus?: boolean
  onSearched?: () => void
}) {
  const router = useRouter()
  const onLeads = router.pathname === '/sales/leads'
  const [applied, apply] = useQueryState('q', '')
  const current = onLeads ? applied : ''
  const [q, setQ] = useState(current)
  // Follows the URL, so "Clear filters" or a back step on the leads page empties the box too.
  useEffect(() => setQ(current), [current])
  return (
    <form
      role="search"
      className={className}
      onSubmit={(e) => {
        e.preventDefault()
        const term = q.trim()
        if (onLeads) apply(term)
        else void router.push(term ? { pathname: '/sales/leads', query: { q: term } } : '/sales/leads')
        onSearched?.()
      }}
    >
      <InputGroup className={cn('h-9 border-border bg-card transition-colors duration-(--dur-short) hover:border-brand-tint', inputClassName)}>
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput
          type="search"
          name="q"
          autoFocus={autoFocus}
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            if (onLeads && !e.target.value) apply('')
          }}
          placeholder="Search leads by name, phone or email"
          aria-label="Search leads by name, phone or email"
        />
      </InputGroup>
    </form>
  )
}

function TopBar({ title, due }: { title: string; due: number }) {
  const router = useRouter()
  const viewer = useViewer()
  const area = areaOf(router.pathname)
  const areaHome = area ? visiblePages(viewer.role, area)[0]?.href : undefined
  const canSearch = canSee(viewer.role, 'leads')
  // Phones have no room for the search box beside the title, so it opens over the bar.
  const [searching, setSearching] = useState(false)
  const searchButton = useRef<HTMLButtonElement>(null)
  const closeSearch = () => {
    setSearching(false)
    searchButton.current?.focus()
  }
  useEffect(() => setSearching(false), [router.asPath])
  return (
    <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center gap-3 border-b bg-background px-4 md:px-6 lg:px-8">
      {canSearch && searching && (
        <div
          className="absolute inset-0 z-10 flex items-center gap-2 bg-background px-4 md:hidden"
          onKeyDown={(e) => {
            if (e.key === 'Escape') closeSearch()
          }}
        >
          <LeadSearch className="min-w-0 flex-1" inputClassName="w-full" autoFocus onSearched={closeSearch} />
          <Button type="button" variant="ghost" size="icon" className="size-9 shrink-0 rounded-lg" aria-label="Close search" onClick={closeSearch}>
            <XIcon />
          </Button>
        </div>
      )}
      <SidebarTrigger className="size-9 rounded-lg" />
      <Separator orientation="vertical" className="h-5!" />
      <nav aria-label="Breadcrumb" className="min-w-0">
        <ol className="flex min-w-0 items-center gap-1.5 text-sm">
          {area && areaHome && area.label !== title && (
            <>
              <li className="hidden shrink-0 md:block">
                <Link
                  href={areaHome}
                  className="text-muted-foreground transition-colors duration-(--dur-short) hover:text-foreground"
                >
                  {area.label}
                </Link>
              </li>
              <li className="hidden shrink-0 md:block" aria-hidden="true">
                <ChevronRightIcon className="size-3.5 text-muted-foreground" />
              </li>
            </>
          )}
          <li aria-current="page" className="truncate font-medium">
            {title}
          </li>
        </ol>
      </nav>
      <div className="ml-auto flex items-center gap-2">
        {canSearch && <LeadSearch className="hidden md:block" inputClassName="w-56 lg:w-80" />}
        {canSearch && (
          <Button
            ref={searchButton}
            type="button"
            variant="outline"
            size="icon"
            className="size-9 rounded-lg bg-card md:hidden"
            aria-label="Search leads"
            aria-expanded={searching}
            onClick={() => setSearching(true)}
          >
            <SearchIcon />
          </Button>
        )}
        {canSee(viewer.role, 'follow-ups') && (
          <Button
            asChild
            variant="outline"
            size="icon"
            className="relative size-9 rounded-lg bg-card [&_svg]:origin-top [&_svg]:transition-transform [&_svg]:duration-(--dur-medium) hover:[&_svg]:-rotate-12"
          >
            <Link
              href="/sales/telemarketing/follow-ups"
              aria-label={due > 0 ? `Follow-ups, ${due} due` : 'Follow-ups'}
            >
              <BellIcon />
              {due > 0 && (
                <span className="sales-pop absolute -top-1 -right-1 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-warning px-1 ring-2 ring-background text-[10px] leading-none font-semibold text-primary-foreground tabular-nums">
                  {due}
                </span>
              )}
            </Link>
          </Button>
        )}
      </div>
    </header>
  )
}

const HIDDEN_KEY = 'perxels-sales:attention-hidden'

/**
 * The alert strip at the top of every page: what the viewer should act on now, worst first.
 * Red with a pulsing siren when money or a person is at risk, amber otherwise. Hiding it
 * lasts until the problems change or the browser session ends, so a new problem always shows.
 */
function AttentionStrip({ items }: { items: AttentionItem[] }) {
  const signature = items.map((i) => i.key).join('|')
  // The shell renders only in the browser (signedIn waits for the client-side session), so storage is there.
  const [hidden, setHidden] = useState(() => window.sessionStorage.getItem(HIDDEN_KEY))
  const [expanded, setExpanded] = useState(false)
  if (items.length === 0 || hidden === signature) return null
  const critical = items.some((i) => i.level === 'critical')
  const shown = expanded ? items : items.slice(0, 3)
  const Icon = critical ? SirenIcon : TriangleAlertIcon
  return (
    <section
      aria-label="Needs your attention"
      className={cn(
        'sales-rise flex flex-col gap-3 rounded-xl border px-4 py-3 md:flex-row md:items-start md:gap-4 md:px-5',
        critical ? 'border-destructive/40 bg-destructive-soft' : 'border-warning/40 bg-warning-soft',
      )}
    >
      <div className={cn('flex shrink-0 items-center gap-2 font-semibold', critical ? 'text-destructive' : 'text-warning')}>
        {/* Plain ternary, not cn(…, critical && …): that call on a ternary-picked component
            sent Turbopack (Next 16.0.8) into an endless compile loop that hung every page. */}
        <Icon className={critical ? 'size-5 motion-safe:animate-pulse' : 'size-5'} aria-hidden="true" />
        {critical ? 'Act now' : 'Needs attention'}
      </div>
      <ul className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm">
        {/* Phones show only the worst item until expanded: three filled the whole first
            screen of every page, so the page itself started below the fold. */}
        {shown.map((i, n) => (
          <li key={i.key} className={cn('flex flex-wrap items-baseline gap-x-2', !expanded && n > 0 && 'hidden md:flex')}>
            <span className={i.level === 'critical' ? 'font-medium text-destructive' : undefined}>{i.text}</span>
            <Link href={i.href} className="font-medium text-brand underline underline-offset-4">
              {i.action}
            </Link>
          </li>
        ))}
        {items.length > 1 && (
          <li className={cn(items.length <= 3 && 'md:hidden')}>
            <button type="button" className="text-sm text-muted-foreground underline underline-offset-4" onClick={() => setExpanded((x) => !x)}>
              {expanded ? (
                'Show fewer'
              ) : (
                <>
                  <span className="md:hidden">{`${items.length - 1} more`}</span>
                  <span className="hidden md:inline">{`${items.length - 3} more`}</span>
                </>
              )}
            </button>
          </li>
        )}
      </ul>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="self-end md:self-start"
        onClick={() => {
          window.sessionStorage.setItem(HIDDEN_KEY, signature)
          setHidden(signature)
        }}
      >
        Hide until something changes
      </Button>
    </section>
  )
}

export function AppShell({
  section,
  title,
  description,
  actions,
  toolbar,
  children,
}: ShellProps) {
  const { saveError, dismissSaveError } = useSales()
  const viewer = useViewer()
  const waiting = useWaiting()
  const allowed = canSee(viewer.role, section)

  return (
    <SidebarProvider>
      <Head>
        <title>{`${title} · Perxels Sales`}</title>
        <meta name="robots" content="noindex" />
      </Head>
      <AppSidebar badges={waiting.badges} />
      <SidebarInset className="min-w-0 bg-canvas">
        <TopBar title={title} due={waiting.due} />
        <main className="mx-auto flex w-full max-w-[1440px] min-w-0 flex-col gap-6 p-4 md:p-6">
          {saveError && (
            <Alert variant="destructive" role="alert">
              <AlertTitle>
                {saveError === 'load_failed'
                  ? 'Could not fetch the latest changes'
                  : 'Your last change was not saved'}
              </AlertTitle>
              <AlertDescription>{ERROR_TEXT[saveError]}</AlertDescription>
              <AlertAction>
                <Button type="button" size="sm" variant="outline" onClick={dismissSaveError}>
                  Dismiss
                </Button>
              </AlertAction>
            </Alert>
          )}
          {allowed && <AttentionStrip items={waiting.items} />}
          {allowed ? (
            <>
              {/* Title and actions share a row; with actions present, filters take the row below. */}
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-end justify-between gap-4">
                  <div className="flex min-w-0 flex-col gap-1">
                    <h1 className="text-2xl font-semibold tracking-tight text-balance">
                      {title}
                    </h1>
                    {description && (
                      <p className="max-w-[65ch] text-pretty text-muted-foreground">
                        {description}
                      </p>
                    )}
                  </div>
                  {(actions ?? toolbar) && (
                    <div className="flex flex-wrap items-center gap-2">
                      {actions ?? toolbar}
                    </div>
                  )}
                </div>
                {actions && toolbar}
              </div>
              {children}
            </>
          ) : (
            <Empty>
              <EmptyHeader>
                {/* The page's only heading here, so it is the h1 a screen reader lands on. */}
                <EmptyTitle>
                  <h1>{`${LABELS.role[viewer.role]}s cannot open ${title.toLowerCase()}`}</h1>
                </EmptyTitle>
                <EmptyDescription>
                  Ask an admin if your work needs it.
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button asChild variant="outline">
                  <Link href={homeFor(viewer.role)}>Go to your start page</Link>
                </Button>
              </EmptyContent>
            </Empty>
          )}
        </main>
      </SidebarInset>
    </SidebarProvider>
  )
}
