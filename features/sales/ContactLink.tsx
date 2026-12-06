import { forwardRef, type ComponentPropsWithoutRef, type MouseEvent } from 'react'
import { toast } from 'sonner'
import { ERROR_TEXT } from '@/lib/sales/actions'
import { whatsappLink } from '@/lib/sales/phone'
import { useSales } from '@/lib/sales/store'
import type { ContactChannel } from '@/lib/sales/types'

// `target` is left out too: WhatsApp always opens a new tab, and a call never does.
type Props = Omit<ComponentPropsWithoutRef<'a'>, 'href' | 'target'> & {
  channel: ContactChannel
  phone: string
  /** Who is being contacted: a lead, or a masterclass attendee. */
  contact: { leadId: string } | { registrationId: string }
}

/**
 * Every Call and WhatsApp link to a lead or attendee. Following it records a tap, which admins
 * compare with logged calls (lib/sales/checks.ts), so a call made from the CRM counts as backed.
 * Forwards its ref and props, so it works inside <Button asChild>.
 */
export const ContactLink = forwardRef<HTMLAnchorElement, Props>(function ContactLink({ channel, phone, contact, onClick, ...rest }, ref) {
  const { recordContact } = useSales()
  const click = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e)
    void recordContact(channel, contact).then((r) => {
      // The person's call goes ahead either way; they only need to know it will look unbacked.
      if (!r.ok) toast.warning('This press was not recorded', { description: `${ERROR_TEXT[r.code]} The call may show as "Not called from CRM".` })
    })
  }
  return channel === 'call' ? (
    <a ref={ref} href={`tel:${phone}`} onClick={click} {...rest} />
  ) : (
    <a ref={ref} href={whatsappLink(phone)} target="_blank" rel="noreferrer" onClick={click} {...rest} />
  )
})
