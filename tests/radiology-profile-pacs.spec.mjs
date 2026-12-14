import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (...path) => readFileSync(join(process.cwd(), ...path), 'utf8');

test('Phase 12 radiology center profile migration is narrow, validated, and RPC-only', () => {
  const sql = read('supabase', 'migrations', '040_radiology_center_profile_pacs.sql');

  assert.match(sql, /add column if not exists center_phone text/);
  assert.match(sql, /add column if not exists center_public_description text/);
  assert.match(sql, /add column if not exists center_website text/);
  assert.match(sql, /profiles_center_website_https[\s\S]*\^https:\/\//);
  assert.match(sql, /create or replace function public\.get_radiology_center_profile/);
  assert.match(sql, /create or replace function public\.update_radiology_center_profile/);
  assert.match(sql, /p_center_phone text,\s*p_center_public_description text,\s*p_center_website text/);
  assert.match(sql, /app_role' is distinct from 'radiology'/);
  assert.match(sql, /and status = 'ready'/);
  assert.match(sql, /revoke insert, update, delete on table public\.profiles/);
  assert.match(sql, /grant execute on function public\.get_radiology_center_profile/);
  assert.match(sql, /grant execute on function public\.update_radiology_center_profile/);
  assert.doesNotMatch(sql, /license_number|document_path|equipment_summary/);
});

test('Phase 12 profile and PACS UI are honest, localized, RPC-only, and linked', () => {
  const profile = read('app', 'radiology', 'profile', 'page.tsx');
  const pacs = read('app', 'radiology', 'pacs-status', 'page.tsx');
  const layout = read('app', 'radiology', 'layout.tsx');

  assert.match(profile, /get_radiology_center_profile/);
  assert.match(profile, /update_radiology_center_profile/);
  assert.match(profile, /center_phone/);
  assert.match(profile, /center_public_description/);
  assert.match(profile, /center_website/);
  assert.match(profile, /https:\/\/.+/);
  assert.doesNotMatch(profile, /\.from\(/);
  assert.match(profile, /Aucune donnée vérifiée|لا توجد بيانات موثقة/);

  assert.match(pacs, /Configuration PACS|إعداد PACS/);
  assert.match(pacs, /get_radiology_pacs_configuration/);
  assert.match(pacs, /save_radiology_pacs_configuration/);
  assert.match(pacs, /test-radiology-pacs/);
  assert.doesNotMatch(pacs, /\.from\(/);

  assert.match(layout, /href: '\/radiology\/profile'/);
  assert.match(layout, /href: '\/radiology\/pacs-status'/);
  assert.match(layout, /aria-current=\{current \? 'page' : undefined\}/);
});
