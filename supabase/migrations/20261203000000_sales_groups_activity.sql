-- WhatsApp groups, course start dates on payments, and team activity.
-- Paste into the Supabase SQL editor after the two earlier sales migrations.
-- Same rules as before: columns are the snake_case of lib/sales/types.ts, and
-- row-level security, not the UI, decides who reads and writes what.

-- Payments: the course start date replaces the free-text cohort ------------------
-- The cohort column stays for payments recorded before this change; the app no longer writes it.

alter table public.payments add column course_starts_on date;

-- WhatsApp groups ----------------------------------------------------------------

create table public.whatsapp_groups (
  id uuid primary key,
  name text not null check (btrim(name) <> ''),
  course_id text references public.courses (id),
  branch_id text references public.branches (id),
  invite_link text,
  archived boolean not null default false,
  created_by uuid not null references public.staff (id),
  created_at timestamptz not null
);

-- A lead's phone, location and payments live on the lead and its payments; a
-- membership only records the group, when they joined, and what was said.
create table public.group_members (
  id uuid primary key,
  group_id uuid not null references public.whatsapp_groups (id),
  lead_id uuid not null references public.leads (id),
  -- The 24-hour slot-fee window runs from here; editable because joins are often logged after the fact.
  joined_at timestamptz not null,
  left_at timestamptz,
  added_by uuid not null references public.staff (id),
  lead_comment text not null default '',
  staff_note text not null default '',
  unique (group_id, lead_id)
);
create index group_members_lead_id_idx on public.group_members (lead_id);

-- Group membership is lead history, so it is written to the activity feed.
alter table public.activities drop constraint activities_kind_check;
alter table public.activities add constraint activities_kind_check
  check (kind in ('created','note','stage','temperature','assigned','lost','recovered','touchpoint','group'));

-- Team activity ------------------------------------------------------------------
-- One row per person per working day (Lagos time). The browser reports in about
-- once a minute while someone is actually using the CRM, so active_seconds is
-- time spent working, not time a tab sat open.

create table public.staff_days (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.staff (id) on delete cascade,
  day date not null,
  first_seen_at timestamptz not null,
  last_seen_at timestamptz not null,
  active_seconds integer not null default 0 check (active_seconds >= 0),
  sign_ins integer not null default 0 check (sign_ins >= 0),
  unique (staff_id, day)
);

-- Gaps longer than this are breaks, not work, and add nothing to active time.
create function public.crm_heartbeat(p_sign_in boolean default false) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  d date := (now() at time zone 'Africa/Lagos')::date;
begin
  if public.crm_role() is null then
    return;
  end if;
  insert into public.staff_days as s (staff_id, day, first_seen_at, last_seen_at, active_seconds, sign_ins)
  values (auth.uid(), d, now(), now(), 0, case when p_sign_in then 1 else 0 end)
  on conflict (staff_id, day) do update set
    active_seconds = s.active_seconds + case
      when now() - s.last_seen_at <= interval '3 minutes'
        then greatest(0, extract(epoch from now() - s.last_seen_at))::integer
      else 0
    end,
    last_seen_at = now(),
    sign_ins = s.sign_ins + case when p_sign_in then 1 else 0 end;
end
$$;

revoke execute on function public.crm_heartbeat(boolean) from public, anon;
grant execute on function public.crm_heartbeat(boolean) to authenticated;

-- Privileges ---------------------------------------------------------------------

revoke all on public.whatsapp_groups, public.group_members, public.staff_days from anon, authenticated;
grant all on public.whatsapp_groups, public.group_members, public.staff_days to service_role;

grant select, insert on public.whatsapp_groups, public.group_members to authenticated;
grant update (name, course_id, branch_id, invite_link, archived) on public.whatsapp_groups to authenticated;
grant update (joined_at, left_at, lead_comment, staff_note) on public.group_members to authenticated;
-- Written only through crm_heartbeat, so the numbers cannot be typed in.
grant select on public.staff_days to authenticated;

alter table public.whatsapp_groups enable row level security;
alter table public.group_members enable row level security;
alter table public.staff_days enable row level security;

-- Same roles as the manage_groups capability in lib/sales/access.ts.
create policy "staff read groups" on public.whatsapp_groups for select to authenticated
  using (public.crm_role() is not null);
create policy "lead handlers add groups" on public.whatsapp_groups for insert to authenticated
  with check (public.crm_role() in ('admin', 'branch_manager', 'sales') and created_by = auth.uid());
create policy "lead handlers edit groups" on public.whatsapp_groups for update to authenticated
  using (public.crm_role() in ('admin', 'branch_manager', 'sales'));

create policy "read members on visible leads" on public.group_members for select to authenticated
  using (public.crm_lead_visible(lead_id));
create policy "add visible leads to groups" on public.group_members for insert to authenticated
  with check (public.crm_lead_visible(lead_id) and added_by = auth.uid());
create policy "edit members on visible leads" on public.group_members for update to authenticated
  using (public.crm_lead_visible(lead_id));

-- Admins see everyone's working time; everyone else sees only their own.
create policy "read activity days" on public.staff_days for select to authenticated
  using (public.crm_role() = 'admin' or (public.crm_role() is not null and staff_id = auth.uid()));
