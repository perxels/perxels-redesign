-- "Something else" as a call outcome, and masterclass attendees kept apart from leads.
-- Paste into the Supabase SQL editor after the three earlier sales migrations.
-- Runs as one transaction: if any step fails, nothing changes.

begin;

-- Calls: a free-text outcome when none of the set ones fit --------------------------

alter table public.calls add column outcome_detail text not null default '';
alter table public.calls drop constraint calls_outcome_check;
alter table public.calls add constraint calls_outcome_check check (
  outcome in ('answered','no_answer','busy','switched_off','voicemail','callback_requested','wrong_number','other')
);
-- "Something else" means nothing unless the caller says what happened.
alter table public.calls add constraint calls_outcome_detail_check check (outcome <> 'other' or btrim(outcome_detail) <> '');

-- Registrations: attendees hold their own details instead of pointing at a lead ----------
-- Masterclasses and webinars are free, and the client wants their sign-ups out of every lead
-- figure. An attendee is matched to a lead by phone only when the screens need to show it.

alter table public.registrations
  add column name text,
  add column phone text,
  add column email text;

-- Copy each existing registration's details from the lead it pointed at.
update public.registrations r
set name = l.name, phone = l.phone, email = l.email
from public.leads l
where l.id = r.lead_id;

alter table public.registrations
  alter column name set not null,
  alter column phone set not null,
  add constraint registrations_name_check check (btrim(name) <> '');

-- The old policies read lead_id, so they go before the column does. Dropping the column also
-- drops its foreign key and the old one-registration-per-lead rule, replaced below by phone.
drop policy "read registrations on visible leads" on public.registrations;
drop policy "register visible leads" on public.registrations;
drop policy "update registrations" on public.registrations;
alter table public.registrations drop column lead_id;
alter table public.registrations add constraint registrations_event_id_phone_key unique (event_id, phone);

-- Everyone who works events (lib/sales/access.ts: the 'events' section) reads, registers and ticks off attendees.
create policy "event staff read attendees" on public.registrations for select to authenticated
  using (public.crm_role() in ('admin','sales','branch_manager','marketing'));
create policy "event staff register attendees" on public.registrations for insert to authenticated
  with check (public.crm_role() in ('admin','sales','branch_manager','marketing'));
create policy "event staff update attendees" on public.registrations for update to authenticated
  using (public.crm_role() in ('admin','sales','branch_manager','marketing'));

commit;

-- Leads created by earlier masterclass imports are left alone, because some may be real
-- prospects by now. To review them (source 'event', never called, never paid):
--
--   select l.id, l.name, l.phone, l.created_at
--   from public.leads l
--   where l.source = 'event'
--     and not exists (select 1 from public.calls c where c.lead_id = l.id)
--     and not exists (select 1 from public.payments p where p.lead_id = l.id)
--   order by l.created_at;
