import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (...path) => readFileSync(join(process.cwd(), ...path), 'utf8');

test('Phase 13 PACS migration is center-owned, HTTPS-only, and RPC-only', () => {
  const sql = read('supabase', 'migrations', '041_radiology_pacs_configuration.sql');

  assert.match(sql, /create table if not exists public\.radiology_pacs_configurations/);
  assert.match(sql, /center_id text primary key/);
  assert.match(sql, /dicomweb_base_url text/);
  assert.match(sql, /ae_title text/);
  assert.match(sql, /not_configured.*configured.*test_failed.*connected/s);
  assert.match(sql, /last_test_at timestamptz/);
  assert.match(sql, /last_test_status integer/);
  assert.match(sql, /last_test_message text/);
  assert.match(sql, /get_radiology_pacs_configuration/);
  assert.match(sql, /save_radiology_pacs_configuration\s*\(/);
  assert.match(sql, /mark_radiology_pacs_test\s*\(/);
  assert.match(sql, /p_dicomweb_base_url text/);
  assert.match(sql, /p_ae_title text/);
  assert.match(sql, /dicomweb_base_url ~\* '\^https:\/\//);
  assert.match(sql, /!~\* '@'/);
  assert.match(sql, /revoke all on table public\.radiology_pacs_configurations/);
  assert.match(sql, /app_role' is distinct from 'radiology'/);
  assert.match(sql, /p\.status = 'ready'/);
  assert.doesNotMatch(sql, /secret\s+(text|json)|password\s+text|dicom_bytes|study_metadata/i);
});

test('Phase 13 PACS Edge test is secure and performs no DICOM operations', () => {
  const edge = read('supabase', 'functions', 'test-radiology-pacs', 'index.ts');

  assert.match(edge, /authorizeRequest\(request\)/);
  assert.match(edge, /decoded\.app_role !== 'radiology'/);
  assert.match(edge, /p_dicomweb_base_url/);
  assert.match(edge, /Object\.keys\(body\)/);
  assert.match(edge, /redirect: 'manual'/);
  assert.match(edge, /AbortController/);
  assert.match(edge, /8_000/);
  assert.match(edge, /mark_radiology_pacs_test/);
  assert.match(edge, /http_status/);
  assert.match(edge, /reason/);
  assert.doesNotMatch(edge, /response\.text|response\.json|response\.body|WADO|QIDO|STOW|multipart|study/i);
});

test('Phase 13 PACS UI is honest, localized, RPC-only, and operable', () => {
  const page = read('app', 'radiology', 'pacs-status', 'page.tsx');

  assert.match(page, /get_radiology_pacs_configuration/);
  assert.match(page, /save_radiology_pacs_configuration/);
  assert.match(page, /test-radiology-pacs/);
  assert.match(page, /Configurer|Configuration PACS|إعداد PACS/);
  assert.match(page, /Test échoué|فشل الاختبار/);
  assert.match(page, /Point HTTPS accessible|نقطة HTTPS متاحة/);
  assert.match(page, /Dernier test|آخر اختبار/);
  assert.match(page, /Recherche d’études|البحث عن الدراسات/);
  assert.match(page, /Téléversement d’études|رفع الدراسات/);
  assert.match(page, /Lecture DICOM|قراءة DICOM/);
  assert.match(page, /Synchronisation automatique|المزامنة التلقائية/);
  assert.match(page, /dir=|direction/);
  assert.doesNotMatch(page, /\.from\(|fake|mock|simulated|étude simulée|دراسة محاكاة/i);
  assert.match(page, /configurationLoaded/);
  assert.match(page, /baseUrl\.trim\(\) !== \(configuration\?\.dicomweb_base_url/);
  assert.match(page, /Statut indisponible|الحالة غير متاحة/);
});
