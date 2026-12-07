-- Telemarketers import lead sheets (2026-12-07). Paste into the Supabase SQL editor after the
-- earlier sales migrations. Runs as one transaction: if any step fails, nothing changes.
-- Until it is applied, telemarketers and branch managers cannot import lead sheets (the import
-- screen says the check failed); admins and marketing import as before.

begin;

-- A telemarketer sees only their own leads and a branch manager only their branch, so the import
-- screen cannot tell that a row is already someone else's lead, and inserting it would hit the
-- unique phone and stop the save partway. This answers only which of the caller's own sheet values
-- are already on file: never whose lead it is or anything else about it.
-- Emails are matched lower-cased and trimmed, the way the app compares them.
create function public.crm_leads_on_file(p_phones text[], p_emails text[]) returns text[]
language plpgsql stable security definer set search_path = ''
as $$
begin
  if coalesce(public.crm_role(), '') not in ('admin', 'sales', 'branch_manager', 'marketing') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return (
    select coalesce(array_agg(distinct v), '{}')
    from (
      select l.phone as v
      from public.leads l
      join unnest(coalesce(p_phones, '{}')) p on l.phone = p
      union all
      select lower(btrim(l.email))
      from public.leads l
      join unnest(coalesce(p_emails, '{}')) e on lower(btrim(l.email)) = lower(btrim(e))
    ) found
  );
end
$$;
revoke all on function public.crm_leads_on_file(text[], text[]) from public, anon;
grant execute on function public.crm_leads_on_file(text[], text[]) to authenticated;

commit;
