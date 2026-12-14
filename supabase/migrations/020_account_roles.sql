alter type public.account_category add value if not exists 'doctor_staff';
alter type public.account_category add value if not exists 'radiology';

alter table public.profiles
  drop constraint if exists profiles_app_role_check;

alter table public.profiles
  add constraint profiles_app_role_check
  check (app_role in ('patient', 'doctor', 'lab', 'pharmacy', 'doctor_staff', 'radiology'));
