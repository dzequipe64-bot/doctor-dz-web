import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (...path) => readFileSync(join(process.cwd(), ...path), 'utf8');

test('Phase 10 finance migration is center-owned, RPC-only, and void-based', () => {
  const sql = read('supabase', 'migrations', '038_radiology_finance.sql');

  assert.match(sql, /create table public\.radiology_finance_entries/);
  assert.match(sql, /center_id text not null/);
  assert.match(sql, /entry_type text not null check \(entry_type in \('income', 'expense'\)\)/);
  assert.match(sql, /amount_minor integer not null check \(amount_minor between 1 and 100000000\)/);
  assert.match(sql, /entry_date date not null/);
  assert.match(sql, /order_id uuid references public\.doctor_radiology_orders/);
  assert.match(sql, /voided_at timestamptz/);
  assert.match(sql, /void_reason text/);
  assert.match(sql, /revoke all on public\.radiology_finance_entries[\s\S]*from public, anon, authenticated/);
  assert.match(sql, /create or replace function public\.create_radiology_finance_entry/);
  assert.match(sql, /create or replace function public\.get_radiology_finance_summary/);
  assert.match(sql, /create or replace function public\.void_radiology_finance_entry/);
  assert.match(sql, /p_end_date - p_start_date > 365/);
  assert.match(sql, /o\.center_id = requesting_center/);
  assert.match(sql, /e\.voided_at is null/);
  assert.match(sql, /set voided_at = now\(\), void_reason = normalized_reason/);
  assert.doesNotMatch(sql, /delete\s+from public\.radiology_finance_entries/i);
  assert.match(sql, /grant execute on function public\.create_radiology_finance_entry[\s\S]*to authenticated/);
});

test('Phase 10 radiology finance UI uses RPCs and has honest real states', () => {
  const page = read('app', 'radiology', 'finance', 'page.tsx');
  const layout = read('app', 'radiology', 'layout.tsx');

  assert.match(page, /get_radiology_finance_summary/);
  assert.match(page, /create_radiology_finance_entry/);
  assert.match(page, /void_radiology_finance_entry/);
  assert.match(page, /get_radiology_center_orders/);
  assert.doesNotMatch(page, /\.from\(/);
  assert.match(page, /ne prouvent ni paiement Chargily, ni paiement Firebase, ni paiement patient/);
  assert.match(page, /ولا تثبت دفع Chargily أو Firebase أو دفعات المرضى/);
  assert.match(page, /Aucune écriture comptable|لا توجد قيود محاسبية/);
  assert.match(page, /role="status"|role="alert"/);
  assert.match(page, /Synthèse indisponible|الإجماليات غير متاحة/);

  assert.match(layout, /href: '\/radiology\/finance'/);
  assert.doesNotMatch(layout, /\[\s*\['Finances', 'المالية'\]/);
  assert.match(layout, /isFinancePage/);
});
