import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { AppShell, signedIn } from '@/features/sales/Shell'
import { TemplateDialog } from '@/features/sales/emails'
import { dayShort } from '@/features/sales/format'
import { EmptyState, Section, useNames } from '@/features/sales/parts'
import { can } from '@/lib/sales/access'
import { MAX_TEMPLATES } from '@/lib/sales/email'
import { useSales, useViewer } from '@/lib/sales/store'
import type { EmailTemplate } from '@/lib/sales/types'

function Templates() {
  const { data } = useSales()
  const viewer = useViewer()
  const names = useNames()
  const [editing, setEditing] = useState<EmailTemplate | 'new' | null>(null)
  const manages = can(viewer.role, 'manage_email_templates')
  const full = data.emailTemplates.length >= MAX_TEMPLATES

  const add = manages && (
    <Button type="button" onClick={() => setEditing('new')} disabled={full}>
      New template
    </Button>
  )

  return (
    <AppShell
      section="events"
      title="Email templates"
      description={`Up to ${MAX_TEMPLATES} ready-made emails for masterclass and webinar attendees. Pick one when emailing from an event page, then edit it before sending if needed.`}
      actions={add || undefined}
    >
      {manages && full && <p className="text-sm text-muted-foreground">{`All ${MAX_TEMPLATES} are in use. Edit one, or delete one to add another.`}</p>}
      {data.emailTemplates.length === 0 ? (
        <EmptyState
          title="No templates yet"
          description={manages ? 'Add the emails you send most, such as a day-before reminder and a thank-you with next steps.' : 'An admin can add ready-made emails here. You can still write one from scratch on an event page.'}
          action={add || undefined}
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          {data.emailTemplates.map((t) => (
            <Section key={t.id} title={t.name} description={`Updated ${dayShort(t.updatedAt)} · added by ${names.staff(t.createdBy)}`}>
              <p className="text-sm font-medium">{t.subject}</p>
              <p className="line-clamp-6 text-sm whitespace-pre-wrap text-muted-foreground">{t.body}</p>
              {manages && (
                <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => setEditing(t)}>
                  Edit or delete
                </Button>
              )}
            </Section>
          ))}
        </div>
      )}
      {editing && (
        <TemplateDialog key={editing === 'new' ? 'new' : editing.id} template={editing === 'new' ? null : editing} open onOpenChange={(o) => !o && setEditing(null)} />
      )}
    </AppShell>
  )
}

export default signedIn(Templates)
