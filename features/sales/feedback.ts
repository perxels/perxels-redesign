import { toast, type ExternalToast } from 'sonner'
import { ERROR_TEXT, type Result } from '@/lib/sales/actions'

// One way to report outcomes. Errors in an open form stay inline beside its fields
// (FormError), where they can be fixed; everything else goes through Sonner.

/** A confirmation after a form closes or a one-click change lands. */
export const saved = (title: string, options?: ExternalToast) => toast.success(title, options)

/** For buttons, switches and menu items: they have no form to show an error in, so a refused change would otherwise vanish. */
export function notSaved(r: Result<unknown>, title = 'That change was not saved') {
  if (!r.ok) toast.error(title, { description: ERROR_TEXT[r.code] })
}

/** A one-click action: confirms with `title` when it lands, reports why when it is refused. */
export function report<T>(r: Result<T>, title?: string, options?: ExternalToast): Result<T> {
  if (!r.ok) notSaved(r)
  else if (title) saved(title, options)
  return r
}
