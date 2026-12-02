-- First-time setup is done (the admin exists), so the setup functions behind
-- the old sign-in screen's "create the admin" form go. Admins add everyone else
-- from Team and access.
--
-- On a brand-new project, make the first admin by hand instead:
--   1. Dashboard → Authentication → Users → Add user (tick "Auto Confirm User").
--   2. SQL editor:
--        insert into public.staff (id, name, email, role)
--        select id, 'Their name', email, 'admin' from auth.users where email = 'them@perxels.com';

drop function if exists public.crm_bootstrap_admin(uuid, text, text);
drop function if exists public.crm_needs_setup();
