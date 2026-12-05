-- "Log a call" reworked (2026-12-05): "Answered" splits into "Conversation held" (kept as
-- 'answered', so past calls read that way) and "Unable to talk"; "Have they moved on?" becomes
-- "Lead Status Update", a status kept on the lead and written to its history.
--
-- Safe to run more than once. Until it runs, saving a call as "Unable to talk", saving a status,
-- and adding new leads (their rows carry the status column) are refused by the database.

-- Call outcomes: lead calls and masterclass attendee calls share the list -----------------

alter table public.calls drop constraint if exists calls_outcome_check;
alter table public.calls add constraint calls_outcome_check check (
  outcome in ('answered','unable_to_talk','no_answer','busy','switched_off','voicemail','callback_requested','wrong_number','other')
);

alter table public.event_calls drop constraint if exists event_calls_outcome_check;
alter table public.event_calls add constraint event_calls_outcome_check check (
  outcome in ('answered','unable_to_talk','no_answer','busy','switched_off','voicemail','callback_requested','wrong_number','other')
);

-- Lead status ------------------------------------------------------------------------
-- "Not interested" and "Lost" are not statuses: they mark the lead lost (leads.loss).

alter table public.leads add column if not exists status text;
alter table public.leads drop constraint if exists leads_status_check;
alter table public.leads add constraint leads_status_check check (
  status is null or status in ('interested','considering','waiting_payment','not_ready','next_batch')
);
grant update (status) on public.leads to authenticated;

-- A status change is lead history, like a stage or temperature change.
alter table public.activities drop constraint if exists activities_kind_check;
alter table public.activities add constraint activities_kind_check
  check (kind in ('created','note','stage','temperature','assigned','lost','recovered','touchpoint','group','status'));
