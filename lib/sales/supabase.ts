import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// Browser-side Supabase client for the Sales CRM. Every request carries the
// signed-in user's token, so the database's row-level security decides what
// it can read and write; nothing here is trusted beyond that.

const REMEMBER_KEY = 'perxels-sales:remember'

// "Remember this device" picks where the auth session lives: localStorage
// survives closing the browser, sessionStorage ends with the tab.
const sessionStorageChoice = {
  getItem: (key: string) => window.localStorage.getItem(key) ?? window.sessionStorage.getItem(key),
  setItem: (key: string, value: string) => {
    const keep = window.localStorage.getItem(REMEMBER_KEY) !== 'no'
    ;(keep ? window.localStorage : window.sessionStorage).setItem(key, value)
    ;(keep ? window.sessionStorage : window.localStorage).removeItem(key)
  },
  removeItem: (key: string) => {
    window.localStorage.removeItem(key)
    window.sessionStorage.removeItem(key)
  },
}

export function setRemember(remember: boolean) {
  window.localStorage.setItem(REMEMBER_KEY, remember ? 'yes' : 'no')
}

let client: SupabaseClient | null = null

/** Browser only: it reads web storage, so call it from effects and handlers, never during render on the server. */
export function salesClient(): SupabaseClient {
  if (client) return client
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY must be set')
  client = createClient(url, key, {
    auth: { storage: sessionStorageChoice, storageKey: 'perxels-sales-auth', persistSession: true, autoRefreshToken: true },
  })
  return client
}
