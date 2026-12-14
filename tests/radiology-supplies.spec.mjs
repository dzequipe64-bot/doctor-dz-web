import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (...path) => readFileSync(join(process.cwd(), ...path), 'utf8');

test('Phase 11 supplies migration is center-scoped, auditable, and transactional', () => {
  const sql = read('supabase', 'migrations', '039_radiology_supplies.sql');

  assert.match(sql, /create table public\.radiology_supplies/);
  assert.match(sql, /create table public\.radiology_supply_movements/);
  assert.match(sql, /stock_quantity numeric[\s\S]*minimum_quantity numeric/);
  assert.match(sql, /movement_type text not null check \(movement_type in \('in', 'out', 'adjustment'\)\)/);
  assert.match(sql, /revoke all on public\.radiology_supplies, public\.radiology_supply_movements[\s\S]*from public, anon, authenticated/);
  assert.match(sql, /create or replace function public\.create_radiology_supply/);
  assert.match(sql, /create or replace function public\.update_radiology_supply/);
  assert.match(sql, /create or replace function public\.get_radiology_supplies/);
  assert.match(sql, /create or replace function public\.record_radiology_supply_movement/);
  assert.match(sql, /pg_advisory_xact_lock/);
  assert.match(sql, /stock_quantity < p_quantity/);
  assert.match(sql, /stock_quantity = p_quantity/);
  assert.match(sql, /insert into public\.radiology_supply_movements/);
  assert.match(sql, /nan.*inf/i);
  assert.match(sql, /grant execute on function public\.create_radiology_supply[\s\S]*to authenticated/);
});

test('Phase 11 supplies UI is RPC-only and uses real stock thresholds', () => {
  const page = read('app', 'radiology', 'supplies', 'page.tsx');
  const layout = read('app', 'radiology', 'layout.tsx');

  assert.match(page, /get_radiology_supplies/);
  assert.match(page, /create_radiology_supply/);
  assert.match(page, /update_radiology_supply/);
  assert.match(page, /record_radiology_supply_movement/);
  assert.doesNotMatch(page, /\.from\(/);
  assert.doesNotMatch(page, /fournisseur|supplier|supplier_name|fake/i);
  assert.match(page, /supply\.low_stock/);
  assert.match(page, /Stock bas|مخزون منخفض/);
  assert.match(page, /Aucun stock enregistré|لا يوجد مخزون مسجل/);
  assert.match(layout, /href: '\/radiology\/supplies'/);
  assert.doesNotMatch(layout, /\[\s*'Fournitures', 'المستلزمات'\s*\]/);
});
