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
  | 'verify_payment'
  | 'manage_marketing'
  | 'manage_events'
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
    'verify_payment',
    'manage_marketing',
    'manage_events',
    'manage_groups',
    'manage_staff',
    'manage_settings',
    'view_audit',
  ],
  // Telemarketers set up the groups they invite leads into; the database allows the same roles.
  sales: ['record_payment', 'manage_groups'],
  branch_manager: ['import_leads', 'assign_leads', 'record_payment', 'manage_events', 'manage_groups'],
  marketing: ['import_leads', 'manage_marketing', 'manage_events'],
  finance: ['record_payment', 'verify_payment'],
}

export const canSee = (role: Role, section: Section) => SECTIONS[role].includes(section)
export const can = (role: Role, cap: Capability) => CAPABILITIES[role].includes(cap)
