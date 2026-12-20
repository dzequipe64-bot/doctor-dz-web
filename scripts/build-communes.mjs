#!/usr/bin/env node
// Builds the wilaya -> communes data used by the sign-up forms and the database seed.
//
// Usage: node scripts/build-communes.mjs <algeria_cities.json>
// Source: the public list of Algeria's official administrative division
// (github.com/othmanus/algeria-cities, json/algeria_cities.json: 58 wilayas, 1541 communes).
// Writes: public/data/communes.json and supabase/migrations/082_algerian_communes.sql
import { readFileSync, writeFileSync } from 'node:fs';

const [, , input] = process.argv;
if (!input) {
  console.error('Usage: node scripts/build-communes.mjs <algeria_cities.json>');
  process.exit(1);
}

const wilayaSource = readFileSync('lib/wilayas.ts', 'utf8');
const canonical = [...wilayaSource.matchAll(/'([^']+)'/g)].map((match) => match[1]);
// The source list spells two wilayas differently from the platform's canonical list.
const aliases = { 'عين الدفلة': 'عين الدفلى', 'عين تيموشنت': 'عين تموشنت' };

const rows = JSON.parse(readFileSync(input, 'utf8'));
const byWilaya = new Map(canonical.map((name) => [name, new Set()]));
for (const row of rows) {
  const spelled = String(row.wilaya_name ?? '').trim();
  const wilaya = aliases[spelled] ?? spelled;
  const commune = String(row.commune_name ?? '').replace(/\s+/g, ' ').trim();
  if (!byWilaya.has(wilaya)) throw new Error(`Unknown wilaya in source: "${spelled}"`);
  if (commune.length < 2 || commune.length > 100) throw new Error(`Unusable commune name: "${commune}"`);
  byWilaya.get(wilaya).add(commune);
}
const empty = [...byWilaya].filter(([, communes]) => communes.size === 0).map(([name]) => name);
if (empty.length) throw new Error(`Wilayas without communes: ${empty.join(', ')}`);

const result = {};
let total = 0;
for (const name of canonical) {
  result[name] = [...byWilaya.get(name)].sort((a, b) => a.localeCompare(b, 'ar'));
  total += result[name].length;
}
writeFileSync('public/data/communes.json', `${JSON.stringify(result)}\n`, 'utf8');

const quote = (value) => `'${value.replace(/'/g, "''")}'`;
const tuples = canonical.flatMap((wilaya) => result[wilaya].map((commune) => `(${quote(wilaya)}, ${quote(commune)})`));
const sql = `-- Communes of Algeria grouped by wilaya (official administrative division).
-- Used to validate the commune chosen while creating an account. Service-role only.

create table public.algerian_communes (
  wilaya text not null references public.algerian_wilayas(name) on update cascade,
  name text not null check (length(name) between 2 and 100),
  primary key (wilaya, name)
);
alter table public.algerian_communes enable row level security;
revoke all on public.algerian_communes from public, anon, authenticated;
grant all on public.algerian_communes to service_role;

insert into public.algerian_communes (wilaya, name) values
${tuples.join(',\n')};

alter table public.profiles
  add column commune text check (commune is null or length(commune) between 2 and 100);

-- A commune only makes sense inside its wilaya: changing the wilaya alone clears the commune.
create or replace function public.clear_commune_when_wilaya_changes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.wilaya is distinct from old.wilaya and new.commune is not distinct from old.commune then
    new.commune := null;
  end if;
  return new;
end;
$$;
create trigger profiles_clear_commune_when_wilaya_changes
  before update of wilaya on public.profiles
  for each row execute function public.clear_commune_when_wilaya_changes();
`;
writeFileSync('supabase/migrations/082_algerian_communes.sql', sql, 'utf8');
console.log(`${canonical.length} wilayas, ${total} communes written.`);
