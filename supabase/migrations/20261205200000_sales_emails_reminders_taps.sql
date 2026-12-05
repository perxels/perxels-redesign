-- Masterclass emails, follow-up times, and Call / WhatsApp taps. Paste into the Supabase SQL
-- editor after the six earlier sales migrations. Runs as one transaction: if any step fails,
-- nothing changes. lib/sales/remote.ts loads the three new tables, so until this is applied
-- the CRM fails to load for everyone.

begin;

-- Follow-ups: an optional time of day ------------------------------------------------------
-- Reminders fire from it while the CRM is open. Null keeps the old meaning: any time that day.

alter table public.follow_ups
  add column due_time text check (due_time is null or due_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');

-- Email templates ----------------------------------------------------------------------------
-- Admins keep a few reusable masterclass and webinar emails; senders pick one and edit it.

create table public.email_templates (
  id uuid primary key,
  name text not null check (btrim(name) <> '' and char_length(name) <= 80),
  subject text not null check (btrim(subject) <> '' and char_length(subject) <= 200),
  body text not null check (btrim(body) <> '' and char_length(body) <= 5000),
  created_by uuid not null references public.staff (id),
  created_at timestamptz not null,
  updated_at timestamptz not null
);

-- Same limit as MAX_TEMPLATES in lib/sales/email.ts. The lock makes two admins adding the
-- third template at the same moment impossible: the second waits, then sees three.
create function public.crm_email_templates_limit() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  lock table public.email_templates in share row exclusive mode;
  if (select count(*) from public.email_templates) >= 3 then
    raise exception 'email_templates_limit' using errcode = 'P0001';
  end if;
  return new;
end
$$;
create trigger email_templates_limit before insert on public.email_templates
for each row execute function public.crm_email_templates_limit();

revoke all on public.email_templates from anon, authenticated;
grant all on public.email_templates to service_role;
grant select, insert, delete on public.email_templates to authenticated;
grant update (name, subject, body, updated_at) on public.email_templates to authenticated;

alter table public.email_templates enable row level security;
-- Same roles as the send_event_emails and manage_email_templates capabilities in lib/sales/access.ts.
create policy "senders read templates" on public.email_templates for select to authenticated
  using (public.crm_role() in ('admin', 'sales'));
create policy "admin adds templates" on public.email_templates for insert to authenticated
  with check (public.crm_role() = 'admin' and created_by = auth.uid());
create policy "admin edits templates" on public.email_templates for update to authenticated
  using (public.crm_role() = 'admin');
create policy "admin deletes templates" on public.email_templates for delete to authenticated
  using (public.crm_role() = 'admin');

-- Sent emails ----------------------------------------------------------------------------------
-- One row per person emailed. Only the API route (secret key) writes here, after Resend has
-- accepted the send, so every row is an email that went out. The route also counts the last
-- 24 hours from it to stay inside the plan's daily limit.

create table public.event_emails (
  id uuid primary key,
  event_id uuid not null references public.events (id) on delete cascade,
  -- Kept when the attendee is later removed, so the record of what was sent survives.
  registration_id uuid references public.registrations (id) on delete set null,
  to_name text not null,
  to_email text not null,
  subject text not null,
  template_id uuid references public.email_templates (id) on delete set null,
  sent_by uuid not null references public.staff (id),
  sent_at timestamptz not null,
  provider_id text
);
create index event_emails_event_id_idx on public.event_emails (event_id);
create index event_emails_sent_at_idx on public.event_emails (sent_at);

revoke all on public.event_emails from anon, authenticated;
grant all on public.event_emails to service_role;
grant select on public.event_emails to authenticated;

alter table public.event_emails enable row level security;
create policy "event staff read sent emails" on public.event_emails for select to authenticated
  using (public.crm_role() in ('admin', 'sales', 'branch_manager', 'marketing'));

-- Call and WhatsApp taps -------------------------------------------------------------------------
-- A tap on the CRM's Call or WhatsApp link for a lead or an attendee. Admins compare logged calls
-- against them (lib/sales/checks.ts). A tap shows intent, not that a call connected.

create table public.contact_taps (
  id uuid primary key,
  "by" uuid not null references public.staff (id),
  at timestamptz not null,
  channel text not null check (channel in ('call', 'whatsapp')),
  lead_id uuid references public.leads (id) on delete cascade,
  registration_id uuid references public.registrations (id) on delete cascade,
  constraint contact_taps_one_target check ((lead_id is null) <> (registration_id is null))
);
create index contact_taps_by_at_idx on public.contact_taps ("by", at);

-- The database's clock, not the browser's: a device set to the wrong time cannot place a tap
-- before the call it is meant to back.
create function public.crm_contact_tap_time() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.at := now();
  return new;
end
$$;
create trigger contact_taps_time before insert on public.contact_taps
for each row execute function public.crm_contact_tap_time();

revoke all on public.contact_taps from anon, authenticated;
grant all on public.contact_taps to service_role;
-- No update or delete: a tap is a record of work started.
grant select, insert on public.contact_taps to authenticated;

alter table public.contact_taps enable row level security;
-- Admins check everyone; everyone else sees only their own.
create policy "read taps" on public.contact_taps for select to authenticated
  using (public.crm_role() = 'admin' or (public.crm_role() is not null and "by" = auth.uid()));
create policy "record own taps" on public.contact_taps for insert to authenticated
  with check (
    public.crm_role() is not null and "by" = auth.uid()
    and (lead_id is null or public.crm_lead_visible(lead_id))
    and (registration_id is null or public.crm_role() in ('admin', 'sales', 'branch_manager', 'marketing'))
  );

commit;
