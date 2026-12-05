-- Logged calls take the database's clock, like Call / WhatsApp taps already do. The call checks
-- (lib/sales/checks.ts) compare call times with tap times and with each other; with the
-- browser's time, a wrong device clock flagged honest calls, and anyone sending their own
-- request could place a call next to a real tap or space fake calls out past the 30-second check.
--
-- Every call is logged as it happens (lib/sales/actions.ts: logCall, logAttendeeCall), so nothing
-- legitimate sends an older time. Calls cannot be updated, so stamping on insert is enough.
-- The app keeps its own clock's time until the next load, the same as taps.
--
-- Paste into the Supabase SQL editor after the earlier sales migrations. Safe to run more than once.

begin;

create or replace function public.crm_stamp_now() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.at := now();
  return new;
end
$$;

drop trigger if exists calls_time on public.calls;
create trigger calls_time before insert on public.calls
for each row execute function public.crm_stamp_now();

drop trigger if exists event_calls_time on public.event_calls;
create trigger event_calls_time before insert on public.event_calls
for each row execute function public.crm_stamp_now();

commit;
