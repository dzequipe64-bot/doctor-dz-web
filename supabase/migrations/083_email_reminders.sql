-- Email reminders. Medication reminders by email are opt-in (a separate consent from Web Push);
-- appointment reminders are only sent for appointments flagged reminder_requested. Both stay
-- generic: no medicine, doctor, reason or any medical detail is ever written in the email.

create table public.reminder_email_preferences (
  user_id text primary key references public.profiles(user_id) on delete cascade,
  email_enabled boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.reminder_email_preferences enable row level security;
revoke all on public.reminder_email_preferences from public, anon, authenticated;
grant all on public.reminder_email_preferences to service_role;

-- One row per appointment time: a rescheduled appointment gets a new reminder, a repeat run never doubles one.
create table public.appointment_reminder_deliveries (
  appointment_id uuid not null references public.doctor_appointments(id) on delete cascade,
  starts_at timestamptz not null,
  channel text not null check (channel in ('email')),
  status text not null check (status in ('sent', 'failed')),
  created_at timestamptz not null default now(),
  primary key (appointment_id, starts_at, channel)
);
alter table public.appointment_reminder_deliveries enable row level security;
revoke all on public.appointment_reminder_deliveries from public, anon, authenticated;
grant all on public.appointment_reminder_deliveries to service_role;
