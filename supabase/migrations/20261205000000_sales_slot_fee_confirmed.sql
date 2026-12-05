-- Payments count as soon as they are recorded; there is no verification step.
-- Paste into the Supabase SQL editor after the four earlier sales migrations. Safe to paste
-- again if an earlier draft of this file (slot fees only) was already run.
-- Runs as one transaction: if any step fails, nothing changes.
--
-- The client's rule: whoever logs a payment has already confirmed the transfer, so it is
-- stored as verified and signed by the person who recorded it.

begin;

drop policy if exists "record payments" on public.payments;
create policy "record payments" on public.payments for insert to authenticated
  with check (
    public.crm_role() in ('admin', 'sales', 'branch_manager', 'finance')
    and public.crm_lead_visible(lead_id)
    and recorded_by = auth.uid()
    and status = 'verified' and reviewed_by = auth.uid() and reviewed_at is not null
  );

-- Nothing reviews a payment any more, so nothing may change one after it is recorded.
drop policy if exists "review payments" on public.payments;
revoke update (status, reviewed_by, reviewed_at, reject_reason) on public.payments from authenticated;

-- Payments still waiting from before this change would otherwise never count, since the
-- screen that verified them is gone. They are confirmed in the name of whoever recorded them.
update public.payments
  set status = 'verified', reviewed_by = recorded_by, reviewed_at = now()
  where status = 'pending';

commit;
