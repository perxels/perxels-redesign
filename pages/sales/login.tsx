import { EyeIcon, EyeOffIcon } from 'lucide-react'
import Head from 'next/head'
import Image from 'next/image'
import { useRouter } from 'next/router'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import Logo from '@/components/Logo'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { homeFor } from '@/features/sales/Shell'
import { ERROR_TEXT, type ErrorCode } from '@/lib/sales/actions'
import { useSales } from '@/lib/sales/store'

/** Only same-app paths are honoured, so a crafted ?next= cannot send people off-site. */
function safeNext(raw: unknown): string | null {
  return typeof raw === 'string' && /^\/sales(\/|$|\?)/.test(raw) ? raw : null
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function SignInForm({ onDone }: { onDone: () => void }) {
  const { signIn } = useSales()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [remember, setRemember] = useState(true)
  const [touched, setTouched] = useState(false)
  const [failed, setFailed] = useState<ErrorCode | null>(null)
  const [busy, setBusy] = useState(false)
  const [showReset, setShowReset] = useState(false)
  const emailBad = !EMAIL.test(email.trim())

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (emailBad || !password) {
      document.getElementById(emailBad ? 'email' : 'password')?.focus()
      return
    }
    setBusy(true)
    const r = await signIn(email, password, remember)
    setBusy(false)
    setFailed(r.ok ? null : r.code)
    if (r.ok) onDone()
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-6">
      <FieldGroup>
        <Field data-invalid={touched && emailBad}>
          <FieldLabel htmlFor="email">Email</FieldLabel>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="username"
            inputMode="email"
            placeholder="you@perxels.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={touched && emailBad}
            aria-describedby="email-help"
            className="h-10"
          />
          <FieldDescription id="email-help">
            {touched && emailBad
              ? 'Enter the email your admin set up for you.'
              : ' '}
          </FieldDescription>
        </Field>
        <Field data-invalid={touched && !password}>
          <FieldLabel htmlFor="password">Password</FieldLabel>
          <InputGroup className="h-10">
            <InputGroupInput
              id="password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={touched && !password}
            />
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                size="icon-xs"
                onClick={() => setShowPassword((s) => !s)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                aria-controls="password"
              >
                {showPassword ? <EyeOffIcon /> : <EyeIcon />}
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </Field>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Field orientation="horizontal" className="w-auto">
            <Checkbox
              id="remember"
              checked={remember}
              onCheckedChange={(v) => setRemember(v === true)}
            />
            <Label htmlFor="remember" className="font-normal">
              Remember this device
            </Label>
          </Field>
          <Button
            type="button"
            variant="link"
            className="h-auto px-0"
            onClick={() => setShowReset((s) => !s)}
            aria-expanded={showReset}
          >
            Forgot your password?
          </Button>
        </div>
        {showReset && (
          <p className="text-sm text-muted-foreground">
            Ask an admin to reset it. Accounts are managed by admins in Team and
            access.
          </p>
        )}
        {failed && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{ERROR_TEXT[failed]}</AlertDescription>
          </Alert>
        )}
      </FieldGroup>
      <Button type="submit" size="lg" className="h-10 w-full" disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in'}
      </Button>
    </form>
  )
}

export default function SalesLogin() {
  const router = useRouter()
  const { status, session } = useSales()
  const next = safeNext(router.query.next)
  // Signing in sets the session; this effect then sends the person on, to where
  // they were headed or to the first page their role can open.
  const go = () => undefined

  // Fires once per sign-in: the router object changes on every route event, and
  // re-running replace() mid-navigation restarts it.
  const sent = useRef(false)
  useEffect(() => {
    if (status.kind !== 'ready' || !session || sent.current) return
    sent.current = true
    void router.replace(next ?? homeFor(session.role))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- router and next are read at fire time, see above
  }, [status.kind, session])

  return (
    <>
      <Head>
        <title>Sign in · Perxels Sales</title>
        <meta
          name="description"
          content="Sign in to Perxels Sales, the admissions CRM for the Perxels team."
        />
        <meta name="robots" content="noindex" />
      </Head>
      <main className="grid min-h-dvh bg-muted p-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:gap-3">
        <section className="flex flex-col rounded-2xl bg-background px-6 py-8 md:px-12 lg:px-16">
          <div className="flex items-center gap-2">
            <Logo color="#34296B" />
            <span className="text-sm text-muted-foreground">Sales</span>
          </div>
          <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-8 py-12">
            <div className="flex flex-col gap-2">
              <h1 className="text-3xl font-semibold tracking-tight text-balance">
                Sign in to Perxels Sales
              </h1>
              <p className="text-muted-foreground">
                Admissions, calls and payments for the Perxels team.
              </p>
            </div>
            {status.kind === 'loading' ? (
              <div className="flex flex-col gap-4" aria-busy="true">
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : (
              <SignInForm onDone={go} />
            )}
          </div>
        </section>
        <aside className="hidden flex-col justify-between gap-10 overflow-hidden rounded-2xl bg-primary p-12 text-primary-foreground lg:flex">
          <div className="flex max-w-md flex-col gap-3">
            <p className="text-3xl font-semibold tracking-tight text-balance">
              Turn every enquiry into an opportunity.
            </p>
            <p className="text-primary-foreground/75">
              Manage prospective students, track conversations, follow up on
              leads and monitor payments, all from one place.
            </p>
          </div>
          <figure className="-mr-24 -mb-24 overflow-hidden rounded-tl-2xl border border-primary-foreground/15 bg-background">
            {/* A capture of the Overview screen with illustrative figures; no real lead or revenue data. */}
            <Image
              src="/assets/sales/overview.png"
              alt="The Perxels Sales overview: enquiries, enrolments and verified revenue above the admissions funnel."
              width={1440}
              height={900}
              sizes="56rem"
              className="block h-auto w-[56rem] max-w-none"
            />
          </figure>
        </aside>
      </main>
    </>
  )
}
