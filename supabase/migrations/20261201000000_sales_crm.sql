-- Perxels Sales CRM (/sales). Mirrors lib/sales/types.ts: columns are the
-- snake_case of the TypeScript fields, and lib/sales/remote.ts maps between them.
--
-- The browser writes these tables directly with the signed-in user's token, so
-- everything a role may not do is refused here, not in the UI: row-level
-- security for who sees and writes which rows, column grants for which fields
-- can ever change, and unique indexes for the duplicate rules.
-- Staff rows are created only by the server (pages/api/sales/*) with the secret
-- key, because each one needs a Supabase Auth user beside it.

-- Tables ----------------------------------------------------------------------

create table public.branches (
  id text primary key,
  name text not null check (btrim(name) <> '')
);

create table public.courses (
  id text primary key,
  name text not null check (btrim(name) <> ''),
  slot_fee bigint check (slot_fee >= 0),
  school_fee bigint check (school_fee >= 0)
);

create table public.staff (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null check (btrim(name) <> ''),
  email text not null unique,
  role text not null check (role in ('admin', 'marketing', 'sales', 'branch_manager', 'finance')),
  branch_id text references public.branches (id),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check (role <> 'branch_manager' or branch_id is not null)
);

create table public.campaigns (
  id uuid primary key,
  name text not null check (btrim(name) <> ''),
  platform text not null check (platform in ('instagram','facebook','google','tiktok','website','referral','whatsapp','event','walk_in','other')),
  course_id text references public.courses (id),
  branch_id text references public.branches (id),
  starts_on date not null
);

create table public.events (
  id uuid primary key,
  title text not null check (btrim(title) <> ''),
  kind text not null check (kind in ('masterclass', 'webinar')),
  date date not null,
  mode text not null check (mode in ('online', 'physical')),
  branch_id text references public.branches (id),
  course_id text references public.courses (id)
);

create table public.leads (
  id uuid primary key,
  name text not null check (btrim(name) <> ''),
  -- One person, one profile: the app refuses a second lead with the same number.
  phone text not null unique,
  email text,
  course_id text references public.courses (id),
  branch_id text references public.branches (id),
  source text not null check (source in ('instagram','facebook','google','tiktok','website','referral','whatsapp','event','walk_in','other')),
  campaign_id uuid references public.campaigns (id),
  touchpoints jsonb not null default '[]' check (jsonb_typeof(touchpoints) = 'array'),
  assigned_to uuid references public.staff (id),
  manual_stage text not null check (manual_stage in ('enquiry', 'contacted', 'whatsapp')),
  temperature text check (temperature in ('hot', 'warm', 'cold')),
  readiness text check (readiness in ('immediately', 'two_weeks', 'one_month')),
  affordability text check (affordability in ('fits', 'short')),
  payment_plan text check (payment_plan in ('full', 'two', 'three')),
  occupation text,
  cohort text,
  enquired_at timestamptz not null,
  created_at timestamptz not null,
  loss jsonb check (loss is null or jsonb_typeof(loss) = 'object'),
  loss_history jsonb not null default '[]' check (jsonb_typeof(loss_history) = 'array'),
  notes text not null default ''
);
create index leads_assigned_to_idx on public.leads (assigned_to);
create index leads_branch_id_idx on public.leads (branch_id);

create table public.calls (
  id uuid primary key,
  lead_id uuid not null references public.leads (id),
  "by" uuid not null references public.staff (id),
  at timestamptz not null,
  outcome text not null check (outcome in ('answered','no_answer','busy','switched_off','voicemail','callback_requested','wrong_number')),
  note text not null default ''
);
create index calls_lead_id_idx on public.calls (lead_id);

create table public.follow_ups (
  id uuid primary key,
  lead_id uuid not null references public.leads (id),
  assigned_to uuid references public.staff (id),
  due_on date not null,
  note text not null default '',
  done_at timestamptz,
  created_by uuid not null references public.staff (id),
  created_at timestamptz not null
);
create index follow_ups_lead_id_idx on public.follow_ups (lead_id);

create table public.payments (
  id uuid primary key,
  lead_id uuid not null references public.leads (id),
  kind text not null check (kind in ('slot_fee', 'school_fee')),
  amount bigint not null check (amount > 0),
  paid_on date not null,
  reference text not null check (btrim(reference) <> ''),
  cohort text,
  status text not null check (status in ('pending', 'verified', 'rejected')),
  recorded_by uuid not null references public.staff (id),
  recorded_at timestamptz not null,
  reviewed_by uuid references public.staff (id),
  reviewed_at timestamptz,
  reject_reason text not null default ''
);
create index payments_lead_id_idx on public.payments (lead_id);
-- A bank reference is used once. Checked here as well as in the app because a
-- telemarketer cannot see other people's payments to spot the clash.
create unique index payments_reference_uidx on public.payments (lower(btrim(reference))) where status <> 'rejected';

create table public.expenses (
  id uuid primary key,
  campaign_id uuid references public.campaigns (id),
  platform text not null check (platform in ('instagram','facebook','google','tiktok','website','referral','whatsapp','event','walk_in','other')),
  amount bigint not null check (amount > 0),
  spent_on date not null,
  course_id text references public.courses (id),
  branch_id text references public.branches (id),
  note text not null default '',
  recorded_by uuid not null references public.staff (id),
  recorded_at timestamptz not null
);

create table public.registrations (
  id uuid primary key,
  event_id uuid not null references public.events (id),
  lead_id uuid not null references public.leads (id),
  registered_at timestamptz not null,
  called boolean not null default false,
  attended boolean not null default false,
  unique (event_id, lead_id)
);

create table public.activities (
  id uuid primary key,
  lead_id uuid not null references public.leads (id),
  at timestamptz not null,
  "by" uuid not null references public.staff (id),
  kind text not null check (kind in ('created','note','stage','temperature','assigned','lost','recovered','touchpoint')),
  text text not null
);
create index activities_lead_id_idx on public.activities (lead_id);

create table public.audit (
  id uuid primary key,
  at timestamptz not null,
  "by" uuid not null references public.staff (id),
  entity text not null check (entity in ('lead', 'payment', 'expense', 'staff', 'settings')),
  entity_id text not null,
  action text not null,
  detail text not null default ''
);

-- Who is asking -----------------------------------------------------------------
-- Security definer so policies can read staff without recursing into its own
-- policies. A deactivated or unknown user gets a null role, which every policy refuses.

create function public.crm_role() returns text
language sql stable security definer set search_path = ''
as $$ select role from public.staff where id = auth.uid() and active $$;

create function public.crm_branch() returns text
language sql stable security definer set search_path = ''
as $$ select branch_id from public.staff where id = auth.uid() and active $$;

-- Same rule as canSeeLead in lib/sales/selectors.ts.
create function public.crm_can_see_lead(p_assigned_to uuid, p_branch_id text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    case public.crm_role()
      when 'admin' then true
      when 'marketing' then true
      when 'finance' then true
      when 'sales' then p_assigned_to = auth.uid()
      when 'branch_manager' then p_branch_id = public.crm_branch()
      else false
    end,
    false)
$$;

create function public.crm_lead_visible(p_lead_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.leads l
    where l.id = p_lead_id and public.crm_can_see_lead(l.assigned_to, l.branch_id)
  )
$$;

-- Lets the sign-in screen offer first-time setup without exposing any rows.
create function public.crm_needs_setup() returns boolean
language sql stable security definer set search_path = ''
as $$ select not exists (select 1 from public.staff) $$;

-- The very first account becomes admin. The lock makes two simultaneous setups
-- impossible: the second sees a staff row and gets false.
create function public.crm_bootstrap_admin(p_id uuid, p_name text, p_email text) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  lock table public.staff in exclusive mode;
  if exists (select 1 from public.staff) then
    return false;
  end if;
  insert into public.staff (id, name, email, role) values (p_id, p_name, p_email, 'admin');
  return true;
end
$$;

revoke execute on function public.crm_bootstrap_admin(uuid, text, text) from public, anon, authenticated;
grant execute on function public.crm_bootstrap_admin(uuid, text, text) to service_role;
grant execute on function public.crm_needs_setup() to anon, authenticated;

-- Reassigning is a capability (assign_leads), but marketing may still edit other
-- lead fields, so the column cannot simply be withheld; this checks the change itself.
create function public.crm_guard_lead_update() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is not null
     and new.assigned_to is distinct from old.assigned_to
     and coalesce(public.crm_role(), '') not in ('admin', 'branch_manager') then
    raise exception 'only admins and branch managers reassign leads' using errcode = '42501';
  end if;
  return new;
end
$$;
create trigger leads_guard_update before update on public.leads
for each row execute function public.crm_guard_lead_update();

-- Privileges ---------------------------------------------------------------------
-- Start from nothing, then grant exactly what the app does. Columns missing
-- from an update grant (ids, authors, timestamps, a lead's original source) can never change.

revoke all on public.branches, public.courses, public.staff, public.campaigns, public.events,
  public.leads, public.calls, public.follow_ups, public.payments, public.expenses,
  public.registrations, public.activities, public.audit
from anon, authenticated;

-- The API routes (secret key) create staff rows and audit lines; stated outright
-- rather than relying on the project's default grants.
grant all on public.branches, public.courses, public.staff, public.campaigns, public.events,
  public.leads, public.calls, public.follow_ups, public.payments, public.expenses,
  public.registrations, public.activities, public.audit
to service_role;

grant select, insert on public.branches, public.courses, public.campaigns, public.events,
  public.leads, public.calls, public.follow_ups, public.payments, public.expenses,
  public.registrations, public.activities, public.audit
to authenticated;
grant select on public.staff to authenticated;

grant update (name) on public.branches to authenticated;
grant update (name, slot_fee, school_fee) on public.courses to authenticated;
grant update (role, branch_id, active) on public.staff to authenticated;
grant update (name, email, course_id, branch_id, touchpoints, assigned_to, manual_stage, temperature,
  readiness, affordability, payment_plan, occupation, cohort, loss, loss_history, notes)
  on public.leads to authenticated;
grant update (done_at) on public.follow_ups to authenticated;
grant update (status, reviewed_by, reviewed_at, reject_reason) on public.payments to authenticated;
grant update (called, attended) on public.registrations to authenticated;
-- Marking a lead lost drops its open follow-ups.
grant delete on public.follow_ups to authenticated;

-- Row-level security ----------------------------------------------------------------

alter table public.branches enable row level security;
alter table public.courses enable row level security;
alter table public.staff enable row level security;
alter table public.campaigns enable row level security;
alter table public.events enable row level security;
alter table public.leads enable row level security;
alter table public.calls enable row level security;
alter table public.follow_ups enable row level security;
alter table public.payments enable row level security;
alter table public.expenses enable row level security;
alter table public.registrations enable row level security;
alter table public.activities enable row level security;
alter table public.audit enable row level security;

create policy "staff read branches" on public.branches for select to authenticated using (public.crm_role() is not null);
create policy "admin adds branches" on public.branches for insert to authenticated with check (public.crm_role() = 'admin');
create policy "admin edits branches" on public.branches for update to authenticated using (public.crm_role() = 'admin');

create policy "staff read courses" on public.courses for select to authenticated using (public.crm_role() is not null);
create policy "admin adds courses" on public.courses for insert to authenticated with check (public.crm_role() = 'admin');
create policy "admin edits courses" on public.courses for update to authenticated using (public.crm_role() = 'admin');

-- Everyone sees their own row, even when deactivated, so sign-in can say why it failed.
create policy "staff read staff" on public.staff for select to authenticated
  using (public.crm_role() is not null or id = auth.uid());
create policy "admin edits staff" on public.staff for update to authenticated using (public.crm_role() = 'admin');

create policy "staff read campaigns" on public.campaigns for select to authenticated using (public.crm_role() is not null);
create policy "marketing adds campaigns" on public.campaigns for insert to authenticated
  with check (public.crm_role() in ('admin', 'marketing'));

create policy "staff read events" on public.events for select to authenticated using (public.crm_role() is not null);
create policy "organisers add events" on public.events for insert to authenticated
  with check (public.crm_role() in ('admin', 'branch_manager', 'marketing'));

create policy "read visible leads" on public.leads for select to authenticated
  using (public.crm_can_see_lead(assigned_to, branch_id));
-- A telemarketer's new lead is theirs, or they could never see it again.
create policy "staff add leads" on public.leads for insert to authenticated
  with check (public.crm_role() is not null and (public.crm_role() <> 'sales' or assigned_to = auth.uid()));
create policy "edit visible leads" on public.leads for update to authenticated
  using (public.crm_can_see_lead(assigned_to, branch_id))
  with check (public.crm_role() <> 'sales' or assigned_to = auth.uid());

create policy "read calls on visible leads" on public.calls for select to authenticated using (public.crm_lead_visible(lead_id));
create policy "log own calls" on public.calls for insert to authenticated
  with check (public.crm_lead_visible(lead_id) and "by" = auth.uid());

create policy "read follow-ups on visible leads" on public.follow_ups for select to authenticated using (public.crm_lead_visible(lead_id));
create policy "add follow-ups" on public.follow_ups for insert to authenticated
  with check (public.crm_lead_visible(lead_id) and created_by = auth.uid());
create policy "close follow-ups" on public.follow_ups for update to authenticated using (public.crm_lead_visible(lead_id));
create policy "drop follow-ups" on public.follow_ups for delete to authenticated using (public.crm_lead_visible(lead_id));

create policy "read payments on visible leads" on public.payments for select to authenticated using (public.crm_lead_visible(lead_id));
-- Every payment starts pending; only a verifier can make it count as revenue.
create policy "record payments" on public.payments for insert to authenticated
  with check (
    public.crm_role() in ('admin', 'sales', 'branch_manager', 'finance')
    and public.crm_lead_visible(lead_id)
    and status = 'pending' and recorded_by = auth.uid()
    and reviewed_by is null and reviewed_at is null
  );
-- One review per payment: only a pending payment can be decided, and it is signed by the reviewer.
create policy "review payments" on public.payments for update to authenticated
  using (public.crm_role() in ('admin', 'finance') and status = 'pending')
  with check (status in ('verified', 'rejected') and reviewed_by = auth.uid());

create policy "staff read expenses" on public.expenses for select to authenticated using (public.crm_role() is not null);
create policy "marketing records expenses" on public.expenses for insert to authenticated
  with check (public.crm_role() in ('admin', 'marketing') and recorded_by = auth.uid());

create policy "read registrations on visible leads" on public.registrations for select to authenticated using (public.crm_lead_visible(lead_id));
create policy "register visible leads" on public.registrations for insert to authenticated with check (public.crm_lead_visible(lead_id));
create policy "update registrations" on public.registrations for update to authenticated using (public.crm_lead_visible(lead_id));

create policy "read activity on visible leads" on public.activities for select to authenticated using (public.crm_lead_visible(lead_id));
create policy "write own activity" on public.activities for insert to authenticated
  with check (public.crm_lead_visible(lead_id) and "by" = auth.uid());

create policy "admin reads audit" on public.audit for select to authenticated using (public.crm_role() = 'admin');
create policy "write own audit" on public.audit for insert to authenticated
  with check (public.crm_role() is not null and "by" = auth.uid());

-- Starting branches and courses, from the Perxels admissions deck; admins edit them in Settings.
insert into public.branches (id, name) values
  ('yaba', 'Yaba'), ('lekki', 'Lekki'), ('ibadan', 'Ibadan'), ('abuja', 'Abuja'), ('online', 'Online');
insert into public.courses (id, name) values
  ('uiux', 'UI/UX Design'), ('data', 'Data Analysis'), ('cyber', 'Cybersecurity');
