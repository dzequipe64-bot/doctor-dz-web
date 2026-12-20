-- Runs the reminder dispatcher (medication reminders by Web Push / email and appointment emails)
-- every minute from inside the database, so no outside scheduler is needed.
--
-- The dispatcher URL and its shared secret are NOT in this file: they live in Supabase Vault and
-- are entered by the project owner once, in the SQL editor:
--
--   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/dispatch-medication-reminders', 'reminder_dispatch_url');
--   select vault.create_secret('<the value of the REMINDER_DISPATCH_SECRET function secret>', 'reminder_dispatch_secret');
--
-- Until both exist the scheduled job does nothing.

create extension if not exists pg_net;

create or replace function public.dispatch_reminders()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_url text;
  shared_secret text;
begin
  if auth.role() is distinct from 'service_role' and current_user <> 'postgres' then
    raise exception using errcode = '42501', message = 'Reminder dispatch requires a trusted database role';
  end if;

  select decrypted_secret into target_url
  from vault.decrypted_secrets where name = 'reminder_dispatch_url' limit 1;
  select decrypted_secret into shared_secret
  from vault.decrypted_secrets where name = 'reminder_dispatch_secret' limit 1;
  if target_url is null or shared_secret is null then
    return;
  end if;

  perform net.http_post(
    url := target_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-reminder-secret', shared_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 20000
  );
end;
$$;
revoke all on function public.dispatch_reminders() from public, anon, authenticated;
grant execute on function public.dispatch_reminders() to service_role;

select cron.schedule(
  'doctor-dz-dispatch-reminders',
  '* * * * *',
  $cron$select public.dispatch_reminders();$cron$
);
