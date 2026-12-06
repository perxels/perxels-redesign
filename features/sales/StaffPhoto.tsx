import { useEffect, useRef, useState } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { ERROR_TEXT, type ErrorCode } from '@/lib/sales/actions'
import { useSales } from '@/lib/sales/store'
import type { Staff } from '@/lib/sales/types'
import { saved } from './feedback'
import { initials } from './format'

/** A staff member's photo, or their initials in the brand colour until they add one. */
export function StaffAvatar({ person, className }: { person: Pick<Staff, 'name' | 'avatar'>; className?: string }) {
  return (
    <Avatar className={cn('size-9 rounded-full', className)}>
      {person.avatar && <AvatarImage src={person.avatar} alt="" className="object-cover" />}
      <AvatarFallback className="rounded-full bg-brand text-brand-foreground">{initials(person.name)}</AvatarFallback>
    </Avatar>
  )
}

const SIZE = 256
/** Phone photos run to several MB; anything larger than this is almost certainly not a photo. */
const MAX_FILE_BYTES = 15 * 1024 * 1024

type PhotoError = 'not_image' | 'too_big' | 'unreadable'
const PHOTO_ERRORS: Record<PhotoError, string> = {
  not_image: 'That file is not a photo. Choose a JPG, PNG or WebP image.',
  too_big: 'That file is over 15 MB. Choose a smaller photo.',
  unreadable: 'That photo could not be opened. Try another one, or save it as JPG first.',
}

/**
 * The photo cropped to its centre square and shrunk to 256px JPEG: a few tens of KB, which
 * the staff row holds directly (crm_set_avatar checks the size again).
 */
async function toAvatar(file: File): Promise<string | PhotoError> {
  if (!file.type.startsWith('image/')) return 'not_image'
  if (file.size > MAX_FILE_BYTES) return 'too_big'
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch (e) {
    console.warn('A staff photo could not be decoded', e)
    return 'unreadable'
  }
  const side = Math.min(bitmap.width, bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = SIZE
  canvas.height = SIZE
  const g = canvas.getContext('2d')
  if (!g) return 'unreadable'
  // JPEG has no transparency: a transparent PNG would otherwise turn black.
  g.fillStyle = '#ffffff'
  g.fillRect(0, 0, SIZE, SIZE)
  g.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, SIZE, SIZE)
  bitmap.close()
  return canvas.toDataURL('image/jpeg', 0.85)
}

/** Choose, preview and save a photo for `person`: the viewer's own, or anyone's for an admin. */
export function PhotoDialog({ person, onClose }: { person: Staff; onClose: () => void }) {
  const { session, setAvatar } = useSales()
  const own = session?.id === person.id
  const input = useRef<HTMLInputElement>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [error, setError] = useState<{ kind: 'photo'; code: PhotoError } | { kind: 'save'; code: ErrorCode } | null>(null)
  const [busy, setBusy] = useState(false)
  // A photo picked after the dialog closed must not land on a gone component.
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])

  const choose = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    const r = await toAvatar(file)
    if (!live.current) return
    if (r === 'not_image' || r === 'too_big' || r === 'unreadable') setError({ kind: 'photo', code: r })
    else setPicked(r)
  }

  const save = async (avatar: string | null) => {
    setBusy(true)
    const r = await setAvatar(person.id, avatar)
    if (!live.current) return
    setBusy(false)
    if (!r.ok) return setError({ kind: 'save', code: r.code })
    saved(avatar ? (own ? 'Your photo is saved' : `Photo saved for ${person.name}`) : own ? 'Your photo is removed' : `Photo removed for ${person.name}`)
    onClose()
  }

  const shown = { name: person.name, avatar: picked ?? person.avatar }
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{own ? 'Your photo' : `Photo for ${person.name}`}</DialogTitle>
          <DialogDescription>Shown beside the name across the CRM, to signed-in staff only. A square crop from the middle of the photo is kept.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col items-center gap-4">
          <StaffAvatar person={shown} className="size-28 text-2xl" />
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              void choose(e.target.files?.[0])
              // Picking the same file again after an error should still fire.
              e.target.value = ''
            }}
          />
          <div className="flex flex-wrap justify-center gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
              {shown.avatar ? 'Choose another photo' : 'Choose a photo'}
            </Button>
            {person.avatar && !picked && (
              <Button type="button" variant="ghost" disabled={busy} onClick={() => void save(null)}>
                Remove photo
              </Button>
            )}
          </div>
          {error && (
            <Alert variant="destructive" role="alert">
              <AlertDescription>{error.kind === 'photo' ? PHOTO_ERRORS[error.code] : ERROR_TEXT[error.code]}</AlertDescription>
            </Alert>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={!picked || busy} onClick={() => picked && void save(picked)}>
            {busy ? 'Saving…' : 'Save photo'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
