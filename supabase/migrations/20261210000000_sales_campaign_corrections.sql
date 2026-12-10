-- Correcting the campaign a lead is credited to (2026-12-10). Paste into the Supabase SQL editor
-- after 20261207000000_sales_telemarketer_import.sql. Runs as one transaction: if any step fails,
-- nothing changes.
-- Until this is applied, an admin's campaign change in Edit fails to save and the edit is undone;
-- everything else works as before.

begin;

-- Leads were imported with the wrong campaign, or none, and could not be fixed. Marketers are paid
-- on these counts, so only admins may move a lead between campaigns; the app writes each change to
-- the lead's history and the audit log.
grant update (campaign_id) on public.leads to authenticated;

-- Same trigger as before, with the campaign check added beside the reassignment one. Marketing may
-- edit other lead fields, so the column cannot simply be withheld from them.
create or replace function public.crm_guard_lead_update() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is not null
     and new.assigned_to is distinct from old.assigned_to
     and coalesce(public.crm_role(), '') not in ('admin', 'branch_manager') then
    raise exception 'only admins and branch managers reassign leads' using errcode = '42501';
  end if;
  if auth.uid() is not null
     and new.campaign_id is distinct from old.campaign_id
     and coalesce(public.crm_role(), '') <> 'admin' then
    raise exception 'only admins change a lead''s campaign' using errcode = '42501';
  end if;
  return new;
end
$$;

-- The history line the change leaves on the lead ("Campaign changed from ... to ...").
alter table public.activities drop constraint if exists activities_kind_check;
alter table public.activities add constraint activities_kind_check
  check (kind in ('created','note','stage','temperature','assigned','lost','recovered','touchpoint','group','status','campaign'));

commit;
