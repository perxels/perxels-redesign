import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ERROR_TEXT, MIN_PASSWORD, type Ctx, type ErrorCode, type NewStaff, type Result } from './actions'
import { readEventEmail, type SendRequest } from './email'
import { codeFor, diff, fetchAll, push, toRow, type Op } from './remote'
import { buildIndex, type Index } from './selectors'
import { salesClient, setRemember } from './supabase'
import type { ContactChannel, ContactTap, CrmData, Staff } from './types'

// The CRM lives in Supabase. The signed-in user's visible rows are loaded once
// and kept in memory; `run` is still the single write path. It applies an action
// to a local copy at once (screens stay synchronous), then saves the changed rows
// in the background, one save after another. If the database refuses a save, the
// data is reloaded from the server and `saveError` says why.

export function emptyData(): CrmData {
  return {
    branches: [],
    classes: [],
    answerOptions: [],
    courses: [],
    staff: [],
    leads: [],
    calls: [],
    followUps: [],
    payments: [],
    campaigns: [],
    expenses: [],
    events: [],
    registrations: [],
    eventCalls: [],
    activities: [],
    audit: [],
    groups: [],
    groupMembers: [],
    staffDays: [],
    emailTemplates: [],
    attendeeLeads: [],
    attendeePayments: [],
    eventEmails: [],
    contactTaps: [],
  }
}

type Status = { kind: 'loading' } | { kind: 'ready' } | { kind: 'error'; code: 'load_failed' }

interface Store {
  status: Status
  data: CrmData
  ix: Index
  session: Staff | null
  /** The last save the server refused (the data has been reloaded since), or a failed refresh. */
  saveError: ErrorCode | null
  dismissSaveError: () => void
  /** Fetches the latest rows from the server; skipped while a save is in flight. */
  refresh: () => void
  run: <T>(action: (draft: CrmData, ctx: Ctx) => Result<T>) => Result<T>
  /**
   * Resolves once every save queued so far has reached the database: ok, or the code of the
   * first one refused (which `saveError` also reports). For screens that confirm a large save,
   * such as an import, only after it has really landed.
   */
  whenSaved: () => Promise<Result>
  signIn: (email: string, password: string, remember: boolean) => Promise<Result>
  signOut: () => Promise<void>
  createStaff: (input: NewStaff) => Promise<Result>
  setStaffPassword: (staffId: string, password: string) => Promise<Result>
  changePassword: (password: string) => Promise<Result>
  /** Sets or clears (null) a staff photo: anyone their own, admins anyone's. `avatar` is a JPEG data URL. */
  setAvatar: (staffId: string, avatar: string | null) => Promise<Result>
  /** Sends through the API; on success the sent emails join the local data. `logged` false: sent, but the record was not saved. */
  sendEventEmails: (input: SendRequest) => Promise<Result<{ sent: number; logged: boolean }>>
  /** Records a tap on a Call or WhatsApp link. Resolves when the database has it, or with the reason it does not. */
  recordContact: (channel: ContactChannel, target: { leadId: string } | { registrationId: string }) => Promise<Result>
  /**
   * Which of these phones and lower-cased emails already belong to a lead, including leads the
   * viewer cannot see. Reveals nothing else about those leads. Read only, nothing joins the data.
   */
  leadsOnFile: (phones: string[], emails: string[]) => Promise<Result<Set<string>>>
}

const StoreContext = createContext<Store | null>(null)

const HEARTBEAT_MS = 60_000
/** No click, key or scroll for this long and the person counts as away. */
const IDLE_AFTER_MS = 5 * 60_000

const ok: Result = { ok: true, value: undefined }
const fail = (code: ErrorCode): Result<never> => ({ ok: false, code })
const isErrorCode = (v: unknown): v is ErrorCode => typeof v === 'string' && Object.prototype.hasOwnProperty.call(ERROR_TEXT, v)

const token = async () => (await salesClient().auth.getSession()).data.session?.access_token

/** Our API routes always answer with a Result; anything else counts as a failed request. */
async function callApi(path: string, method: 'POST' | 'PATCH', body: object, token?: string): Promise<Result<unknown>> {
  let json: unknown
  try {
    const res = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    })
    json = await res.json()
  } catch {
    return fail('save_failed')
  }
  if (typeof json !== 'object' || json === null || !('ok' in json)) return fail('save_failed')
  if (json.ok === true) return { ok: true, value: 'value' in json ? json.value : undefined }
  return fail('code' in json && isErrorCode(json.code) ? json.code : 'save_failed')
}

/** A staff row as the staff API returns it, checked before it joins the store. */
function readStaff(v: unknown): Staff | null {
  if (typeof v !== 'object' || v === null) return null
  const ROLES = ['admin', 'marketing', 'sales', 'branch_manager', 'finance'] as const
  const role = 'role' in v ? ROLES.find((r) => r === v.role) : undefined
  if (!('id' in v) || typeof v.id !== 'string' || !('name' in v) || typeof v.name !== 'string') return null
  if (!('email' in v) || typeof v.email !== 'string' || !role) return null
  const branchId = 'branchId' in v && typeof v.branchId === 'string' ? v.branchId : null
  const createdAt = 'createdAt' in v && typeof v.createdAt === 'string' ? v.createdAt : new Date().toISOString()
  return { id: v.id, name: v.name, email: v.email, role, branchId, active: true, createdAt, avatar: null }
}

export function SalesStoreProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>({ kind: 'loading' })
  const [data, setData] = useState<CrmData>(emptyData)
  const [userId, setUserId] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<ErrorCode | null>(null)
  // Actions read the latest data synchronously, even twice within one event handler.
  const dataRef = useRef(data)
  // Saves run strictly in order: a call's lead must exist before the call does.
  const queue = useRef<Promise<void>>(Promise.resolve())
  const pending = useRef(0)
  const stale = useRef(false)
  // The outcome of the saves queued since the queue was last empty: ok, or the first refusal.
  const settled = useRef<Promise<Result>>(Promise.resolve(ok))

  const replace = useCallback((next: CrmData) => {
    dataRef.current = next
    setData(next)
  }, [])

  /** Reloads from the server unless a save is still in flight, whose change the reload would hide. */
  const refresh = useCallback(async () => {
    const r = await fetchAll(salesClient())
    if (!r.ok) {
      setSaveError(r.code)
      return
    }
    if (pending.current > 0) {
      stale.current = true
      return
    }
    replace(r.value)
  }, [replace])

  const save = useCallback(
    (ops: Op[]) => {
      // With nothing in flight, older outcomes were already reported and do not carry over.
      const earlier = pending.current > 0 ? settled.current : Promise.resolve(ok)
      pending.current++
      const done = queue.current.then(async (): Promise<Result> => {
        const r = await push(salesClient(), ops).catch((e: unknown): Result => {
          console.error('Saving to Supabase threw', e)
          return fail('save_failed')
        })
        if (!r.ok) {
          setSaveError(r.code)
          stale.current = true
        }
        pending.current--
        if (pending.current === 0 && stale.current) {
          stale.current = false
          await refresh()
        }
        const before = await earlier
        return before.ok ? r : before
      })
      queue.current = done.then(() => undefined)
      settled.current = done
    },
    [refresh],
  )

  /** Loads the CRM for a signed-in user, or signs them out when their account is missing or deactivated. */
  const enter = useCallback(
    async (uid: string): Promise<Result> => {
      const r = await fetchAll(salesClient())
      if (!r.ok) return r
      const me = r.value.staff.find((s) => s.id === uid)
      if (!me?.active) {
        await salesClient().auth.signOut({ scope: 'local' })
        replace(emptyData())
        return fail('inactive')
      }
      replace(r.value)
      setUserId(uid)
      return ok
    },
    [replace],
  )

  useEffect(() => {
    // The browser-only prototype kept its whole CRM, sample records included, under these
    // keys. Nothing reads them now; removing them keeps old sample data off this device.
    window.localStorage.removeItem('perxels-sales:data:v1')
    window.localStorage.removeItem('perxels-sales:session')
    window.sessionStorage.removeItem('perxels-sales:session')
    const client = salesClient()
    let live = true
    const start = async (uid: string | null) => {
      if (uid) {
        const r = await enter(uid)
        if (!live) return
        if (!r.ok && r.code === 'load_failed') return setStatus({ kind: 'error', code: 'load_failed' })
      }
      setStatus({ kind: 'ready' })
    }
    const { data: sub } = client.auth.onAuthStateChange((event, session) => {
      // supabase-js deadlocks if its own calls are awaited inside this callback, so work is deferred.
      if (event === 'INITIAL_SESSION') setTimeout(() => void start(session?.user.id ?? null), 0)
      if (event === 'SIGNED_OUT') {
        setUserId(null)
        replace(emptyData())
      }
    })
    return () => {
      live = false
      sub.subscription.unsubscribe()
    }
  }, [enter, replace])

  // Other people change the CRM too: catch up whenever the tab comes back into view.
  useEffect(() => {
    if (!userId) return
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || pending.current > 0) return
      queue.current = queue.current.then(refresh)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [userId, refresh])

  // Working time for Team › Activity: a beat once a minute while the tab is in view and
  // the person has used the page recently, so a tab left open over lunch adds nothing.
  const justSignedIn = useRef(false)
  useEffect(() => {
    if (!userId) return
    let lastInput = Date.now()
    const onInput = () => {
      lastInput = Date.now()
    }
    const beat = (signIn: boolean) => {
      void salesClient()
        .rpc('crm_heartbeat', { p_sign_in: signIn })
        .then(({ error }) => {
          // Losing a beat only shortens the recorded time; the person's work is unaffected.
          if (error) console.warn('Activity heartbeat was refused', error.message)
        })
    }
    beat(justSignedIn.current)
    justSignedIn.current = false
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && Date.now() - lastInput < IDLE_AFTER_MS) beat(false)
    }, HEARTBEAT_MS)
    const events = ['pointerdown', 'pointermove', 'keydown', 'scroll'] as const
    events.forEach((e) => window.addEventListener(e, onInput, { passive: true }))
    return () => {
      window.clearInterval(timer)
      events.forEach((e) => window.removeEventListener(e, onInput))
    }
  }, [userId])

  const refreshNow = useCallback(() => {
    if (pending.current > 0) return
    queue.current = queue.current.then(refresh)
  }, [refresh])

  // Closing the tab mid-save would lose the change; the browser asks first.
  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => {
      if (pending.current > 0) e.preventDefault()
    }
    window.addEventListener('beforeunload', onLeave)
    return () => window.removeEventListener('beforeunload', onLeave)
  }, [])

  const session = useMemo(() => data.staff.find((s) => s.id === userId && s.active) ?? null, [data.staff, userId])

  const run = useCallback(
    <T,>(action: (draft: CrmData, ctx: Ctx) => Result<T>): Result<T> => {
      const actor = dataRef.current.staff.find((s) => s.id === userId && s.active)
      if (!actor) return fail('forbidden')
      const before = dataRef.current
      const draft = structuredClone(before)
      const result = action(draft, { actor, now: new Date().toISOString() })
      if (!result.ok) return result
      const ops = diff(before, draft)
      replace(draft)
      if (ops.length > 0) save(ops)
      return result
    },
    [userId, replace, save],
  )

  const whenSaved = useCallback(() => (pending.current > 0 ? settled.current : Promise.resolve(ok)), [])

  const signIn = useCallback(
    async (email: string, password: string, remember: boolean): Promise<Result> => {
      setRemember(remember)
      const { data: auth, error } = await salesClient().auth.signInWithPassword({ email: email.trim().toLowerCase(), password })
      if (error || !auth.user) return fail(error?.code === 'invalid_credentials' ? 'invalid_login' : 'load_failed')
      justSignedIn.current = true
      return enter(auth.user.id)
    },
    [enter],
  )

  const signOut = useCallback(async () => {
    const { error } = await salesClient().auth.signOut()
    // The local session is cleared either way; a failed server-side revoke only leaves the old token to expire.
    if (error) console.warn('Sign-out could not reach Supabase', error.message)
    setUserId(null)
    replace(emptyData())
  }, [replace])

  const createStaff = useCallback(
    async (input: NewStaff): Promise<Result> => {
      const r = await callApi('/api/sales/staff', 'POST', input, await token())
      if (!r.ok) return r
      const staff = readStaff(r.value)
      if (!staff) return fail('save_failed')
      // Already saved by the server, so it joins the local data without another save.
      replace({ ...dataRef.current, staff: [...dataRef.current.staff, staff] })
      return ok
    },
    [replace],
  )

  const setStaffPassword = useCallback(
    async (staffId: string, password: string): Promise<Result> => {
      const r = await callApi('/api/sales/staff', 'PATCH', { id: staffId, password }, await token())
      return r.ok ? ok : r
    },
    [],
  )

  const changePassword = useCallback(async (password: string): Promise<Result> => {
    if (password.length < MIN_PASSWORD) return fail('weak_password')
    const { error } = await salesClient().auth.updateUser({ password })
    if (!error) return ok
    return fail(error.code === 'weak_password' ? 'weak_password' : error.code === 'same_password' ? 'invalid' : 'save_failed')
  }, [])

  const setAvatar = useCallback(
    async (staffId: string, avatar: string | null): Promise<Result> => {
      const { error } = await salesClient().rpc('crm_set_avatar', { p_staff: staffId, p_avatar: avatar })
      if (error) return fail(codeFor(error))
      // Saved by the function already, so it joins the local data without another save.
      replace({ ...dataRef.current, staff: dataRef.current.staff.map((s) => (s.id === staffId ? { ...s, avatar } : s)) })
      return ok
    },
    [replace],
  )

  const sendEventEmails = useCallback(
    async (input: SendRequest): Promise<Result<{ sent: number; logged: boolean }>> => {
      const r = await callApi('/api/sales/event-emails', 'POST', input, await token())
      if (!r.ok) return r
      const v = r.value
      const rows = typeof v === 'object' && v !== null && 'emails' in v && Array.isArray(v.emails) ? v.emails.map(readEventEmail) : null
      const logged = typeof v === 'object' && v !== null && 'logged' in v ? v.logged === true : false
      if (!rows || rows.some((x) => x === null)) {
        // The server said the emails went; only its reply is unreadable, so fetch the record instead of claiming failure.
        refreshNow()
        return { ok: true, value: { sent: input.registrationIds.length, logged } }
      }
      const emails = rows.flatMap((x) => (x ? [x] : []))
      replace({ ...dataRef.current, eventEmails: [...dataRef.current.eventEmails, ...emails] })
      return { ok: true, value: { sent: emails.length, logged } }
    },
    [replace, refreshNow],
  )

  const recordContact = useCallback(
    async (channel: ContactChannel, target: { leadId: string } | { registrationId: string }): Promise<Result> => {
      if (!userId) return fail('forbidden')
      const tap: ContactTap = {
        id: crypto.randomUUID(),
        by: userId,
        at: new Date().toISOString(),
        channel,
        leadId: 'leadId' in target ? target.leadId : null,
        registrationId: 'registrationId' in target ? target.registrationId : null,
      }
      replace({ ...dataRef.current, contactTaps: [...dataRef.current.contactTaps, tap] })
      // Straight to the database, outside the save queue: a pending save makes the browser ask
      // before leaving, and following a tel: link can count as leaving the page.
      const { error } = await salesClient().from('contact_taps').insert(toRow({ ...tap }))
      if (!error) return ok
      console.warn('A Call or WhatsApp tap was not recorded', error.code, error.message)
      return fail(codeFor(error))
    },
    [userId, replace],
  )

  const leadsOnFile = useCallback(async (phones: string[], emails: string[]): Promise<Result<Set<string>>> => {
    if (phones.length === 0 && emails.length === 0) return { ok: true, value: new Set() }
    const { data: found, error } = await salesClient().rpc('crm_leads_on_file', { p_phones: phones, p_emails: emails })
    if (error) return fail(codeFor(error))
    if (!Array.isArray(found) || !found.every((v): v is string => typeof v === 'string')) return fail('load_failed')
    return { ok: true, value: new Set(found) }
  }, [])

  const dismissSaveError = useCallback(() => setSaveError(null), [])

  const ix = useMemo(() => buildIndex(data), [data])

  const value = useMemo(
    () => ({
      status,
      data,
      ix,
      session,
      saveError,
      dismissSaveError,
      refresh: refreshNow,
      run,
      whenSaved,
      signIn,
      signOut,
      createStaff,
      setStaffPassword,
      changePassword,
      setAvatar,
      sendEventEmails,
      recordContact,
      leadsOnFile,
    }),
    [status, data, ix, session, saveError, dismissSaveError, refreshNow, run, whenSaved, signIn, signOut, createStaff, setStaffPassword, changePassword, setAvatar, sendEventEmails, recordContact, leadsOnFile],
  )
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}

export function useSales(): Store {
  const store = useContext(StoreContext)
  if (!store) throw new Error('useSales must be used inside SalesStoreProvider')
  return store
}

/** For screens behind the auth guard, where a session is guaranteed. */
export function useViewer(): Staff {
  const { session } = useSales()
  if (!session) throw new Error('useViewer called outside the signed-in shell')
  return session
}
