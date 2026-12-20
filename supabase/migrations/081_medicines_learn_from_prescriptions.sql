-- The medicines catalogue learns from what doctors prescribe: every doctor prescription adds
-- the medicine NAME (never dosage, patient or prescription data) to the catalogue.
-- A learned name is suggested to doctors only after two different doctors used it, so a single
-- typing mistake never reaches the suggestions. Imported rows are always suggested.

alter table public.medicines
  add column source text not null default 'import' check (source in ('import', 'learned')),
  add column uses integer not null default 0 check (uses >= 0),
  add column doctors_count integer not null default 0 check (doctors_count >= 0),
  add column last_used_at timestamptz;

create table public.medicine_usage (
  medicine_id uuid not null references public.medicines(id) on delete cascade,
  doctor_id text not null,
  uses integer not null default 1 check (uses >= 1),
  last_used_at timestamptz not null default now(),
  primary key (medicine_id, doctor_id)
);
alter table public.medicine_usage enable row level security;
revoke all on public.medicine_usage from public, anon, authenticated;
grant all on public.medicine_usage to service_role;

drop policy "Signed-in users can read active medicines" on public.medicines;
create policy "Signed-in users can read suggestable medicines"
  on public.medicines for select
  to authenticated
  using (active and (source = 'import' or doctors_count >= 2));

create or replace function public.learn_medicine(p_name text, p_doctor text, p_times integer default 1)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  found_id uuid;
begin
  if p_doctor is null or coalesce(p_times, 0) < 1
     or length(clean) not between 2 and 100
     or clean !~ '[[:alpha:]]'
     or clean ~ '[<>@/\\]' then
    return;
  end if;

  select m.id into found_id
  from public.medicines m
  where lower(m.name) = lower(clean)
  order by (m.source = 'import') desc, m.created_at
  limit 1;

  if found_id is null then
    insert into public.medicines (name, source) values (clean, 'learned')
    on conflict do nothing
    returning id into found_id;
    if found_id is null then
      select m.id into found_id from public.medicines m where lower(m.name) = lower(clean) limit 1;
    end if;
  end if;
  if found_id is null then return; end if;

  insert into public.medicine_usage (medicine_id, doctor_id, uses, last_used_at)
  values (found_id, p_doctor, p_times, now())
  on conflict (medicine_id, doctor_id)
  do update set uses = public.medicine_usage.uses + excluded.uses, last_used_at = now();

  update public.medicines m
  set uses = m.uses + p_times,
      last_used_at = now(),
      doctors_count = (select count(*) from public.medicine_usage u where u.medicine_id = m.id)
  where m.id = found_id;
end;
$$;
revoke all on function public.learn_medicine(text, text, integer) from public, anon, authenticated;
grant execute on function public.learn_medicine(text, text, integer) to service_role;

-- Learning must never get in the way of writing a prescription: any failure here is swallowed.
create or replace function public.learn_medicine_from_prescription()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform public.learn_medicine(new.name, new.prescribed_by, 1);
  exception when others then
    null;
  end;
  return new;
end;
$$;
revoke all on function public.learn_medicine_from_prescription() from public, anon, authenticated;

drop trigger if exists patient_medications_learn_medicine on public.patient_medications;
create trigger patient_medications_learn_medicine
  after insert on public.patient_medications
  for each row
  when (new.source = 'doctor')
  execute function public.learn_medicine_from_prescription();

-- Learn from the prescriptions already written (names and prescriber ids only).
do $$
declare
  item record;
begin
  for item in
    select min(name) as name, prescribed_by, count(*)::integer as times
    from public.patient_medications
    where source = 'doctor'
    group by lower(trim(name)), prescribed_by
  loop
    perform public.learn_medicine(item.name, item.prescribed_by, item.times);
  end loop;
end;
$$;

create or replace function public.search_medicines(p_query text, p_limit integer default 8)
returns table (id uuid, name text, inn text, form text, strength text, laboratory text)
language sql
stable
security invoker
set search_path = ''
as $$
  with q as (
    select lower(trim(coalesce(p_query, ''))) as term
  ), escaped as (
    select term, replace(replace(replace(term, '\', '\\'), '%', '\%'), '_', '\_') as pattern from q
  )
  select m.id, m.name, m.inn, m.form, m.strength, m.laboratory
  from public.medicines m, escaped e
  where m.active
    and length(e.term) between 2 and 80
    and m.search_text like '%' || e.pattern || '%' escape '\'
  order by (m.search_text like e.pattern || '%' escape '\') desc, m.uses desc, length(m.name), m.name
  limit least(greatest(coalesce(p_limit, 8), 1), 15);
$$;
revoke all on function public.search_medicines(text, integer) from public, anon;
grant execute on function public.search_medicines(text, integer) to authenticated, service_role;
