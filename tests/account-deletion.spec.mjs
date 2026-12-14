import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (...path) => readFileSync(join(process.cwd(), ...path), 'utf8');

test('account deletion is owner-requested, admin-executed and keeps medical records', () => {
  const sql = read('supabase', 'migrations', '045_account_deletion.sql');
  assert.match(sql, /revoke all on public\.account_deletion_requests from public, anon, authenticated/);
  assert.match(sql, /erase_account_personal_data[\s\S]*?auth\.role\(\) is distinct from 'service_role'/);
  assert.match(sql, /grant execute on function public\.erase_account_personal_data\(text, text\) to service_role/);
  assert.doesNotMatch(sql, /delete from public\.(profiles|doctor_radiology_orders|lab_results|patient_)/);

  const admin = read('supabase', 'functions', 'admin-operations', 'index.ts');
  assert.ok(admin.indexOf('await requireAdmin(context)') < admin.indexOf("action === 'complete-deletion'"));
});
