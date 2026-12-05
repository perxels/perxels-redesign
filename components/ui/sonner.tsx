import { CircleCheckIcon, InfoIcon, LoaderCircleIcon, OctagonXIcon, TriangleAlertIcon } from 'lucide-react'
import type { CSSProperties } from 'react'
import { Toaster as Sonner, type ToasterProps } from 'sonner'

// shadcn's Sonner wrapper, without next-themes: the Sales CRM has one light theme.
// Rich colours are mapped onto the CRM's own state tokens (styles/sales.css), so a toast
// means what a badge of the same hue means: green done, red failed, amber needs you, blue news.
function Toaster(props: ToasterProps) {
  return (
    <Sonner
      theme="light"
      richColors
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <LoaderCircleIcon className="size-4 animate-spin" />,
      }}
      toastOptions={{
        classNames: {
          // Sonner's default action button is near-black; actions are purple everywhere else.
          actionButton: 'bg-primary! text-primary-foreground! font-medium!',
          // Each state's text colour is contrast-checked on its own tint; Sonner would grey the description.
          description: 'text-current!',
        },
      }}
      // Sonner reads these custom properties; React's style type does not list them.
      style={
        {
          '--normal-bg': 'var(--popover)',
          '--normal-text': 'var(--popover-foreground)',
          '--normal-border': 'var(--border)',
          '--success-bg': 'var(--success-soft)',
          '--success-text': 'var(--success)',
          '--success-border': 'color-mix(in oklch, var(--success) 30%, transparent)',
          '--error-bg': 'var(--destructive-soft)',
          '--error-text': 'var(--destructive)',
          '--error-border': 'color-mix(in oklch, var(--destructive) 30%, transparent)',
          '--warning-bg': 'var(--warning-soft)',
          '--warning-text': 'var(--warning)',
          '--warning-border': 'color-mix(in oklch, var(--warning) 30%, transparent)',
          '--info-bg': 'var(--info-soft)',
          '--info-text': 'var(--info)',
          '--info-border': 'color-mix(in oklch, var(--info) 30%, transparent)',
          '--border-radius': 'var(--radius)',
        } as CSSProperties
      }
      {...props}
    />
  )
}

export { Toaster }
