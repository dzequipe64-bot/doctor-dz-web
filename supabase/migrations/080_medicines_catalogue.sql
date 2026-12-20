-- Medicines reference catalogue used by the doctor prescription form (suggestions while typing).
-- The table ships empty: rows come from a real source list imported with scripts/medicines-to-sql.mjs.

create table public.medicines (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 160),
  inn text check (inn is null or length(inn) <= 160),
  form text check (form is null or length(form) <= 80),
  strength text check (strength is null or length(strength) <= 80),
  laboratory text check (laboratory is null or length(laboratory) <= 120),
  active boolean not null default true,
  search_text text generated always as (
    lower(name || ' ' || coalesce(inn, '') || ' ' || coalesce(laboratory, ''))
  ) stored,
  created_at timestamptz not null default now()
);
create unique index medicines_identity_idx
  on public.medicines (lower(name), coalesce(lower(strength), ''), coalesce(lower(form), ''));
create index medicines_search_idx on public.medicines (search_text text_pattern_ops) where active;

alter table public.medicines enable row level security;
revoke all on public.medicines from public, anon, authenticated;
grant select on public.medicines to authenticated;
grant all on public.medicines to service_role;
create policy "Signed-in users can read active medicines"
  on public.medicines for select
  to authenticated
  using (active);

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
  order by (m.search_text like e.pattern || '%' escape '\') desc, length(m.name), m.name
  limit least(greatest(coalesce(p_limit, 8), 1), 15);
$$;
revoke all on function public.search_medicines(text, integer) from public, anon;
grant execute on function public.search_medicines(text, integer) to authenticated, service_role;
