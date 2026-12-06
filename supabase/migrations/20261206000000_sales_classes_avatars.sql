-- Branch classes and staff photos (2026-12-06). Paste into the Supabase SQL editor after the
-- earlier sales migrations. Runs as one transaction: if any step fails, nothing changes.
-- lib/sales/remote.ts loads branch_classes, so until this is applied the CRM fails to load.

begin;

-- Classes ----------------------------------------------------------------------------------
-- The enquiry form only asks for a location (Abuja, Ibadan, Online…). Which class the lead
-- joins there (weekday, weekend, premium…) is settled on the phone later, so it is a second,
-- optional choice under the branch rather than more branches: branch figures stay whole.

create table public.branch_classes (
  id text primary key,
  branch_id text not null references public.branches (id),
  name text not null check (btrim(name) <> '' and char_length(name) <= 80),
  -- Target of the leads foreign key below, which ties a lead's class to the lead's own branch.
  unique (branch_id, id)
);

revoke all on public.branch_classes from anon, authenticated;
grant all on public.branch_classes to service_role;
grant select, insert on public.branch_classes to authenticated;
grant update (name) on public.branch_classes to authenticated;

alter table public.branch_classes enable row level security;
create policy "staff read classes" on public.branch_classes for select to authenticated using (public.crm_role() is not null);
create policy "admin adds classes" on public.branch_classes for insert to authenticated with check (public.crm_role() = 'admin');
create policy "admin edits classes" on public.branch_classes for update to authenticated using (public.crm_role() = 'admin');

alter table public.leads add column class_id text;
-- A composite key is skipped when any column is null, so a class without a branch is refused here.
alter table public.leads add constraint leads_class_needs_branch check (class_id is null or branch_id is not null);
alter table public.leads add constraint leads_class_fkey
  foreign key (branch_id, class_id) references public.branch_classes (branch_id, id);
grant update (class_id) on public.leads to authenticated;

-- Staff photos -----------------------------------------------------------------------------
-- A small square JPEG kept on the row as a data URL (the app shrinks it to 256px first), so
-- it loads with the staff list and is only visible to signed-in staff. No storage bucket.

alter table public.staff add column avatar text check (
  avatar is null or (avatar like 'data:image/jpeg;base64,%' and char_length(avatar) <= 150000)
);

-- Everyone sets their own photo; admins set anyone's. A function rather than an update
-- grant, because the staff update policy is admin-only and also covers role and active.
create function public.crm_set_avatar(p_staff uuid, p_avatar text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if public.crm_role() is null or (p_staff <> auth.uid() and public.crm_role() <> 'admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.staff set avatar = p_avatar where id = p_staff;
  if not found then
    raise exception 'not found' using errcode = '23503';
  end if;
end
$$;
revoke all on function public.crm_set_avatar(uuid, text) from public, anon;
grant execute on function public.crm_set_avatar(uuid, text) to authenticated;

commit;
