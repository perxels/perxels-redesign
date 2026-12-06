-- Two questions with answer lists admins edit, and cancelling a wrongly recorded payment
-- (2026-12-06). Paste into the Supabase SQL editor after 20261206000000_sales_classes_avatars.sql.
-- Runs as one transaction: if any step fails, nothing changes.
-- lib/sales/remote.ts loads answer_options and new leads carry the two answer columns, so until
-- this is applied the CRM fails to load and new leads are refused.

begin;

-- Answer lists -------------------------------------------------------------------------------
-- "Why hasn't this lead joined yet?" (asked when a call is logged) and "Why did this person
-- choose Perxels?" (asked when they join a WhatsApp group). The lists live here rather than in
-- the code so they can be reworded, added to or hidden in the table editor without a release.
-- Answers are hidden, never deleted: leads that already gave one keep it, and charts still count it.

create table public.answer_options (
  id text primary key,
  question text not null check (question in ('objection', 'join_reason')),
  label text not null check (btrim(label) <> '' and char_length(label) <= 80),
  -- false for answers that are not reasons ("No objection", "Didn't say"): the charts list
  -- them under the bars instead of as bars, where they would crowd out the real reasons.
  is_reason boolean not null default true,
  hidden boolean not null default false,
  position integer not null
);

revoke all on public.answer_options from anon, authenticated;
grant all on public.answer_options to service_role;
grant select, insert on public.answer_options to authenticated;
grant update (label, hidden) on public.answer_options to authenticated;

alter table public.answer_options enable row level security;
create policy "staff read answers" on public.answer_options for select to authenticated using (public.crm_role() is not null);
create policy "admin adds answers" on public.answer_options for insert to authenticated with check (public.crm_role() = 'admin');
create policy "admin edits answers" on public.answer_options for update to authenticated using (public.crm_role() = 'admin');

-- The latest answer to each question, kept on the lead like its temperature. Which question an
-- answer belongs to is checked by the app (lib/sales/actions.ts); a mix-up here misfiles one
-- answer and exposes nothing.
alter table public.leads add column objection_id text references public.answer_options (id);
alter table public.leads add column join_reason_id text references public.answer_options (id);
grant update (objection_id, join_reason_id) on public.leads to authenticated;

-- The client's lists, with duplicates merged. "No response / Unreachable" is left out because the
-- call outcome already records it, and "Not yet established" is simply no answer yet.
insert into public.answer_options (id, question, label, is_reason, position) values
  ('objection-financial', 'objection', 'Financial constraints', true, 1),
  ('objection-location', 'objection', 'Training location / proximity', true, 2),
  ('objection-comparing', 'objection', 'Still comparing other schools', true, 3),
  ('objection-more-info', 'objection', 'Needs more information', true, 4),
  ('objection-visit', 'objection', 'Wants to visit the physical office', true, 5),
  ('objection-salary', 'objection', 'Waiting for salary or money', true, 6),
  ('objection-approval', 'objection', 'Needs approval from someone', true, 7),
  ('objection-not-ready', 'objection', 'Not ready to start', true, 8),
  ('objection-other', 'objection', 'Other', true, 9),
  ('objection-none', 'objection', 'No objection', false, 10),
  ('join-internship', 'join_reason', 'Internship', true, 1),
  ('join-quality', 'join_reason', 'Quality training', true, 2),
  ('join-referral', 'join_reason', 'Referred by someone', true, 3),
  ('join-physical', 'join_reason', 'Physical class / proximity', true, 4),
  ('join-career-support', 'join_reason', 'Career / CV support', true, 5),
  ('join-international', 'join_reason', 'International student privilege', true, 6),
  ('join-private', 'join_reason', 'Private student privilege', true, 7),
  ('join-income', 'join_reason', 'Career opportunity in tech (income potential)', true, 8),
  ('join-fee', 'join_reason', 'Affordable fee', true, 9),
  ('join-instalments', 'join_reason', 'Instalment payment', true, 10),
  ('join-follow-up', 'join_reason', 'Consistent follow-up', true, 11),
  ('join-unknown', 'join_reason', 'Didn''t say', false, 12);

-- Cancelling a payment ---------------------------------------------------------------------
-- 20261205000000 made payments unchangeable once recorded, which left no way out of a payment
-- logged on the wrong lead or for the wrong amount. A cancelled payment keeps its row (as
-- 'rejected', which every total already skips) with who cancelled it, when, and why. Its bank
-- reference is freed by payments_reference_uidx, so it can be recorded again correctly.
-- Only admins and finance cancel, and a cancelled payment cannot be brought back.

create policy "cancel payments" on public.payments for update to authenticated
  using (public.crm_role() in ('admin', 'finance') and status = 'verified')
  with check (status = 'rejected' and reviewed_by = auth.uid() and reviewed_at is not null and btrim(reject_reason) <> '');
grant update (status, reviewed_by, reviewed_at, reject_reason) on public.payments to authenticated;

commit;
