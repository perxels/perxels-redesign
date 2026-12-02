import { useState, type FormEvent } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { ERROR_TEXT, MIN_PASSWORD, type Result } from '@/lib/sales/actions'
import { useSales } from '@/lib/sales/store'

/** The signed-in person replaces their own password, such as the temporary one an admin gave them. */
export function ChangePasswordDialog({ onClose }: { onClose: () => void }) {
  const { changePassword } = useSales()
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [touched, setTouched] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const mismatch = password !== again

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (mismatch) return
    setBusy(true)
    const r = await changePassword(password)
    setBusy(false)
    setResult(r)
  }

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent>
        <form onSubmit={submit} noValidate className="flex flex-col gap-6">
          <DialogHeader>
            <DialogTitle>Change your password</DialogTitle>
            <DialogDescription>You stay signed in here. Use the new password next time you sign in.</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="new-password">New password</FieldLabel>
              <Input id="new-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} aria-describedby="new-password-help" />
              <FieldDescription id="new-password-help">{`At least ${MIN_PASSWORD} characters.`}</FieldDescription>
            </Field>
            <Field data-invalid={touched && mismatch}>
              <FieldLabel htmlFor="new-password-again">Type it again</FieldLabel>
              <Input id="new-password-again" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} aria-invalid={touched && mismatch} aria-describedby="new-password-again-help" />
              <FieldDescription id="new-password-again-help">{touched && mismatch ? 'The two passwords differ.' : ' '}</FieldDescription>
            </Field>
            {result && (
              <Alert variant={result.ok ? 'default' : 'destructive'} role={result.ok ? 'status' : 'alert'}>
                <AlertDescription>
                  {result.ok ? 'Password changed.' : result.code === 'invalid' ? 'Choose a password different from your current one.' : ERROR_TEXT[result.code]}
                </AlertDescription>
              </Alert>
            )}
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {result?.ok ? 'Done' : 'Cancel'}
            </Button>
            {!result?.ok && (
              <Button type="submit" disabled={busy}>
                {busy ? 'Saving…' : 'Change password'}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
