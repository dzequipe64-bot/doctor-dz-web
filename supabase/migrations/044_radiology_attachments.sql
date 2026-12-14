-- PDF and image attachments on radiology orders. DICOM is not supported.
-- Files live in a private bucket; only the radiology-attachments Edge Function reads or writes them.

create table public.radiology_order_attachments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.doctor_radiology_orders(id) on delete cascade,
  file_path text not null unique,
  file_name text not null check (length(file_name) between 1 and 160),
  content_type text not null check (content_type in ('application/pdf', 'image/jpeg', 'image/png')),
  size_bytes integer not null check (size_bytes between 1 and 10485760),
  created_at timestamptz not null default now()
);
create index radiology_order_attachments_order_idx on public.radiology_order_attachments (order_id, created_at);

create table public.radiology_attachment_views (
  id uuid primary key default gen_random_uuid(),
  attachment_id uuid not null references public.radiology_order_attachments(id) on delete cascade,
  viewer_id text not null references public.profiles(user_id) on delete cascade,
  viewed_at timestamptz not null default now()
);

alter table public.radiology_order_attachments enable row level security;
alter table public.radiology_attachment_views enable row level security;
revoke all on public.radiology_order_attachments, public.radiology_attachment_views from public, anon, authenticated;
grant all on public.radiology_order_attachments, public.radiology_attachment_views to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('radiology-attachments', 'radiology-attachments', false, 10485760,
  array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- The single rule for who may see a file, used for listing and for downloading.
--  * the radiology center: its own orders while the patient's consent is active;
--  * the ordering doctor and the patient: once the order is completed or reviewed.
create or replace function public.get_radiology_order_attachments()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requester text := auth.jwt() ->> 'sub';
  account public.profiles%rowtype;
begin
  if auth.role() is distinct from 'authenticated' or requester is null then
    raise exception using errcode = '42501', message = 'يلزم تسجيل الدخول';
  end if;
  select * into account from public.profiles
  where user_id = requester and status = 'ready' and category::text = auth.jwt() ->> 'app_role';
  if not found or account.category not in ('radiology', 'doctor', 'patient') then
    raise exception using errcode = '42501', message = 'لا تملك صلاحية عرض مرفقات الأشعة';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', a.id, 'order_id', a.order_id, 'file_name', a.file_name,
      'content_type', a.content_type, 'size_bytes', a.size_bytes, 'created_at', a.created_at
    ) order by a.created_at)
    from public.radiology_order_attachments a
    join public.doctor_radiology_orders o on o.id = a.order_id
    where (account.category = 'radiology' and o.center_id = requester and exists (
            select 1 from public.doctor_patient_consents c
            where c.id = o.consent_id and c.revoked_at is null and c.expires_at > now()
          ))
       or (account.category = 'doctor' and o.doctor_id = requester and o.status in ('completed', 'reviewed'))
       or (account.category = 'patient' and o.patient_id = requester and o.status in ('completed', 'reviewed'))
  ), '[]'::jsonb);
end;
$$;

create or replace function public.get_patient_radiology_results()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requester text := auth.jwt() ->> 'sub';
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'patient'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requester and p.category = 'patient' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'نتائج الأشعة متاحة لصاحب الملف فقط';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', o.id, 'center_name', center.full_name, 'doctor_name', doctor.full_name,
      'modality', o.modality, 'body_region', o.body_region, 'report', o.report,
      'created_at', o.created_at
    ) order by o.created_at desc)
    from public.doctor_radiology_orders o
    join public.profiles center on center.user_id = o.center_id
    join public.profiles doctor on doctor.user_id = o.doctor_id
    where o.patient_id = requester and o.status in ('completed', 'reviewed')
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.get_radiology_order_attachments(), public.get_patient_radiology_results()
  from public, anon, authenticated;
grant execute on function public.get_radiology_order_attachments(), public.get_patient_radiology_results()
  to authenticated;
