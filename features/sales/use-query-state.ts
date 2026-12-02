import { useRouter } from 'next/router'
import { useCallback } from 'react'

/**
 * Filters, tabs and pages live in the URL so a view can be shared or reloaded.
 * Returns the param (or the fallback) and a setter that drops it when it equals
 * the fallback, keeping URLs short.
 */
export function useQueryState(key: string, fallback: string): [string, (value: string) => void] {
  const router = useRouter()
  const raw = router.query[key]
  const value = typeof raw === 'string' ? raw : fallback
  const set = useCallback(
    (next: string) => {
      const query = { ...router.query }
      if (next === fallback) delete query[key]
      else query[key] = next
      // Changing a filter resets pagination, or page 7 of a 2-page result shows nothing.
      if (key !== 'page') delete query.page
      void router.replace({ pathname: router.pathname, query }, undefined, { shallow: true, scroll: false })
    },
    [router, key, fallback],
  )
  return [value, set]
}
