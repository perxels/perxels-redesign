-- Masterclass flow: editable events, fixable attendees, logged attendee calls, and the lead
-- links telemarketers could not see. Paste into the Supabase SQL editor after the five
-- earlier sales migrations. Runs as one transaction: if any step fails, nothing changes.

begin;

-- Events: a start time and a venue or joining link; organisers can edit, and delete while empty

alter table public.events
  add column start_time text check (start_time is null or start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  add column venue text not null default '';

-- Same roles as the manage_events capability in lib/sales/access.ts. Deleting an event that
-- still has attendees is refused by registrations_event_id_fkey, so nobody's sign-up is lost.
grant update (title, kind, date, start_time, mode, venue, branch_id, course_id) on public.events to authenticated;
grant delete on public.events to authenticated;
create policy "organisers edit events" on public.events for update to authenticated
  using (public.crm_role() in ('admin', 'branch_manager', 'marketing'));
create policy "organisers delete events" on public.events for delete to authenticated
  using (public.crm_role() in ('admin', 'branch_manager', 'marketing'));

-- Registrations: the sign-up form's other answers, and fixing or removing a wrong entry

alter table public.registrations
  add column answers jsonb not null default '{}'::jsonb check (jsonb_typeof(answers) = 'object');

grant update (name, phone, email) on public.registrations to authenticated;
grant delete on public.registrations to authenticated;
create policy "event staff remove attendees" on public.registrations for delete to authenticated
  using (public.crm_role() in ('admin', 'sales', 'branch_manager', 'marketing'));

-- Attendee calls: logged like lead calls, kept in their own table so lead call figures stay
-- about leads. Removing a wrongly entered attendee takes their calls with them.

create table public.event_calls (
  id uuid primary key,
  registration_id uuid not null references public.registrations (id) on delete cascade,
  "by" uuid not null references public.staff (id),
  at timestamptz not null,
  outcome text not null check (
    outcome in ('answered','no_answer','busy','switched_off','voicemail','callback_requested','wrong_number','other')
  ),
  outcome_detail text not null default '',
  note text not null default '',
  constraint event_calls_outcome_detail_check check (outcome <> 'other' or btrim(outcome_detail) <> '')
);
create index event_calls_registration_id_idx on public.event_calls (registration_id);

revoke all on public.event_calls from anon, authenticated;
grant all on public.event_calls to service_role;
-- No update or delete: a logged call is a record of work done.
grant select, insert on public.event_calls to authenticated;

alter table public.event_calls enable row level security;
create policy "event staff read attendee calls" on public.event_calls for select to authenticated
  using (public.crm_role() in ('admin', 'sales', 'branch_manager', 'marketing'));
create policy "event staff log own attendee calls" on public.event_calls for insert to authenticated
  with check (public.crm_role() in ('admin', 'sales', 'branch_manager', 'marketing') and "by" = auth.uid());

-- Lead links for event staff -------------------------------------------------------------
-- A telemarketer sees only their own leads, so an attendee who is a colleague's lead looked
-- like nobody's. These return just enough about leads that share a phone or email with an
-- attendee to show whose lead it is, its stage, and what it paid after an event: no name,
-- notes or call history. lib/sales/selectors.ts does the actual matching.

create function public.crm_attendee_leads()
returns table (
  id uuid,
  phone text,
  email text,
  assigned_to uuid,
  manual_stage text,
  course_id text,
  source text,
  created_at timestamptz,
  lost boolean
)
language sql stable security definer set search_path = ''
as $$
  select l.id, l.phone, l.email, l.assigned_to, l.manual_stage, l.course_id, l.source, l.created_at, l.loss is not null
  from public.leads l
  where public.crm_role() in ('admin', 'sales', 'branch_manager', 'marketing')
    and exists (
      select 1 from public.registrations r
      where r.phone = l.phone
         or (r.email is not null and l.email is not null and lower(btrim(r.email)) = lower(btrim(l.email)))
    )
$$;

create function public.crm_attendee_payments()
returns table (id uuid, lead_id uuid, kind text, amount bigint, paid_on date)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.lead_id, p.kind, p.amount, p.paid_on
  from public.payments p
  join public.crm_attendee_leads() l on l.id = p.lead_id
  where p.status = 'verified'
$$;

revoke execute on function public.crm_attendee_leads() from public, anon;
grant execute on function public.crm_attendee_leads() to authenticated;
revoke execute on function public.crm_attendee_payments() from public, anon;
grant execute on function public.crm_attendee_payments() to authenticated;

commit;
