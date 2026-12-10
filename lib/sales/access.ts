import type { Role } from './types'

// Client-side gate for what each role sees and does. It shapes the UI only;
// the Supabase backend must enforce the same rules with row-level security.

export type Section =
  | 'overview'
  | 'leads'
  | 'whatsapp'
  | 'follow-ups'
  | 'calls'
  | 'campaigns'
  | 'events'
  | 'loss'
  | 'payments'
  | 'reports'
  | 'team'
  | 'settings'

export type Capability =
  | 'import_leads'
  | 'assign_leads'
  | 'record_payment'
  | 'cancel_payment'
  | 'manage_marketing'
  | 'change_campaign'
  | 'manage_events'
  | 'manage_attendees'
  | 'send_event_emails'
  | 'manage_email_templates'
  | 'manage_groups'
  | 'manage_staff'
  | 'manage_settings'
  | 'view_audit'

const SECTIONS: Record<Role, readonly Section[]> = {
  admin: ['overview', 'leads', 'whatsapp', 'follow-ups', 'calls', 'campaigns', 'events', 'loss', 'payments', 'reports', 'team', 'settings'],
  sales: ['overview', 'leads', 'whatsapp', 'follow-ups', 'calls', 'events'],
  branch_manager: ['overview', 'leads', 'whatsapp', 'follow-ups', 'calls', 'events', 'loss', 'payments', 'reports'],
  marketing: ['overview', 'leads', 'campaigns', 'events', 'loss', 'reports'],
  finance: ['overview', 'payments', 'reports'],
}

const CAPABILITIES: Record<Role, readonly Capability[]> = {
  admin: [
    'import_leads',
    'assign_leads',
    'record_payment',
    'cancel_payment',
    'manage_marketing',
    'change_campaign',
    'manage_events',
    'manage_attendees',
    'send_event_emails',
    'manage_email_templates',
    'manage_groups',
    'manage_staff',
    'manage_settings',
    'view_audit',
  ],
  // Telemarketers set up the groups they invite leads into; the database allows the same roles.
  // Attendees (registering, importing sign-up and attendance sheets, calls, fixes) are worked by
  // everyone who sees the events section; the database allows the same roles.
  // Masterclass emails go out through pages/api/sales/event-emails.ts, which allows the same
  // two roles; templates are admin-only there and in the database.
  // Telemarketers import lead sheets themselves rather than wait for an admin (client, 2026-12-07);
  // every lead they bring in is theirs (addLead), as the database insists.
  sales: ['import_leads', 'record_payment', 'manage_groups', 'manage_attendees', 'send_event_emails'],
  branch_manager: ['import_leads', 'assign_leads', 'record_payment', 'manage_events', 'manage_attendees', 'manage_groups'],
  // Marketers are paid on the leads credited to their campaigns, so moving a lead between
  // campaigns afterwards is admin-only (change_campaign); the database allows only admins too.
  marketing: ['import_leads', 'manage_marketing', 'manage_events', 'manage_attendees'],
  // Cancelling a payment takes money out of the figures, so it is kept to the two roles that
  // answer for them; the database allows the same two.
  finance: ['record_payment', 'cancel_payment'],
}

export const canSee = (role: Role, section: Section) => SECTIONS[role].includes(section)
export const can = (role: Role, cap: Capability) => CAPABILITIES[role].includes(cap)
