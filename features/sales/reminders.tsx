import { BellOffIcon, BellRingIcon } from 'lucide-react'
import { useRouter } from 'next/router'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { dueReminders } from '@/lib/sales/reminders'
import { useSales, useViewer } from '@/lib/sales/store'
import { todayOn } from './format'
import { useNow } from './use-now'

// Follow-up reminders while the CRM is open: a toast on the page, and a desktop notification
// when the tab is in the background and the person allowed them. Nothing runs when the CRM is
// closed (agreed with Perxels: no server job, no push service).

const SHOWN_KEY = 'perxels-sales:reminders-shown'

/** Reminders already shown today on this device, shared by every open tab so none repeats. */
function readShown(today: string): Set<string> {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(SHOWN_KEY) ?? 'null')
    if (typeof raw === 'object' && raw !== null && 'day' in raw && raw.day === today && 'keys' in raw && Array.isArray(raw.keys))
      return new Set(raw.keys.filter((k): k is string => typeof k === 'string'))
  } catch (e) {
    // Unreadable (edited by hand, or an old format): start the day afresh; at worst a reminder shows twice.
    console.warn('Resetting the shown-reminders list', e)
  }
  return new Set()
}

const writeShown = (today: string, keys: Set<string>) => window.localStorage.setItem(SHOWN_KEY, JSON.stringify({ day: today, keys: Array.from(keys) }))

type Permission = NotificationPermission | 'unsupported'

const currentPermission = (): Permission => (typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported')

/**
 * Asks once for desktop notifications, from a click (browsers ignore the request otherwise).
 * Does nothing when the person already answered or the browser has no notifications.
 */
export async function askForReminders(): Promise<Permission> {
  const now = currentPermission()
  if (now !== 'default') return now
  try {
    return await Notification.requestPermission()
  } catch (e) {
    console.warn('The browser refused to ask about notifications', e)
    return currentPermission()
  }
}

/** Mounted in the shell for every signed-in page; renders nothing itself. */
export function FollowUpReminders() {
  const { data, ix } = useSales()
  const viewer = useViewer()
  const router = useRouter()
  // The router's identity changes on every navigation; reading it through a ref keeps that
  // from re-running the check below, which only needs the current one when a toast is clicked.
  const routerRef = useRef(router)
  routerRef.current = router
  const nowMs = useNow()
  const today = todayOn()

  useEffect(() => {
    const due = dueReminders(data.followUps, viewer.id, nowMs, today)
    if (due.length === 0) return
    const shown = readShown(today)
    let changed = false
    for (const r of due) {
      if (shown.has(r.key)) continue
      shown.add(r.key)
      changed = true
      const lead = ix.leadById.get(r.followUp.leadId)
      if (!lead || lead.loss) continue
      const minutes = Math.max(1, Math.round((r.dueMs - nowMs) / 60_000))
      const title =
        r.kind === 'soon'
          ? `Follow up with ${lead.name} in ${minutes} min (${r.followUp.dueTime})`
          : nowMs - r.dueMs < 5 * 60_000
            ? `Follow up with ${lead.name} now`
            : `Follow-up with ${lead.name} was due at ${r.followUp.dueTime}`
      const description = r.followUp.note || lead.phone
      const href = `/sales/leads/${lead.id}`
      const open = () => void routerRef.current.push(href)
      // Stays until dismissed: a reminder that vanishes while someone is on another call is no reminder.
      const show = r.kind === 'soon' ? toast.info : toast.warning
      show(title, { id: r.key, description, duration: Infinity, action: { label: 'Open the lead', onClick: open } })
      if (currentPermission() === 'granted' && (document.visibilityState !== 'visible' || !document.hasFocus())) {
        try {
          const n = new Notification(title, { body: description, tag: r.key })
          n.onclick = () => {
            window.focus()
            open()
            n.close()
          }
        } catch (e) {
          // Chrome on Android only allows notifications from a service worker; the toast above still shows.
          console.warn('Desktop notification not shown', e)
        }
      }
    }
    if (changed) writeShown(today, shown)
  }, [data.followUps, ix, viewer.id, nowMs, today])

  return null
}

/** Turns desktop reminders on, or says why they cannot be. */
export function ReminderSwitch() {
  const [permission, setPermission] = useState<Permission>('unsupported')
  // Read after mounting: the permission exists only in the browser.
  useEffect(() => setPermission(currentPermission()), [])

  if (permission === 'unsupported') return null
  if (permission === 'granted')
    return (
      <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
        <BellRingIcon className="size-4" aria-hidden="true" />
        Desktop reminders are on while the CRM is open
      </span>
    )
  if (permission === 'denied')
    return (
      <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
        <BellOffIcon className="size-4" aria-hidden="true" />
        Desktop reminders are blocked in this browser&apos;s site settings
      </span>
    )
  return (
    <Button
      type="button"
      variant="outline"
      onClick={() =>
        void askForReminders().then((p) => {
          setPermission(p)
          if (p === 'granted') toast.success('Desktop reminders are on', { description: 'They show while the CRM is open in a tab, 15 minutes before and at the follow-up time.' })
          else if (p === 'denied') toast.warning('Desktop reminders stay off', { description: 'Reminders still show on the page while the CRM is open.' })
        })
      }
    >
      <BellRingIcon data-icon="inline-start" />
      Turn on desktop reminders
    </Button>
  )
}
