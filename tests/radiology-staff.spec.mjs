import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (...path) => readFileSync(join(process.cwd(), ...path), 'utf8');

test('Phase 8 radiology staff migration has bounded staff tables and RPC privacy', () => {
  const sql = read('supabase', 'migrations', '036_radiology_staff.sql');

  assert.match(sql, /add value if not exists 'radiology_staff'/);
  assert.match(sql, /create table public\.radiology_staff_invites/);
  assert.match(sql, /create table public\.radiology_staff_memberships/);
  assert.match(sql, /create table public\.radiology_staff_events/);
  assert.match(sql, /one_pending_idx[\s\S]*where redeemed_at is null and revoked_at is null/i);
  assert.match(sql, /now\(\) \+ interval '48 hours'/);
  assert.match(sql, /permissions <@ array\['appointments', 'orders'\]::text\[\]/);
  assert.match(sql, /encode\(extensions\.digest\(invitation_token, 'sha256'\), 'hex'\)/);
  assert.match(sql, /create or replace function public\.create_radiology_staff_invitation/);
  assert.match(sql, /create or replace function public\.get_radiology_staff_members/);
  assert.match(sql, /create or replace function public\.revoke_radiology_staff_membership/);
  assert.match(sql, /create or replace function public\.accept_radiology_staff_invitation/);
  assert.match(sql, /create or replace function public\.get_radiology_staff_orders/);
  assert.match(sql, /create or replace function public\.update_radiology_staff_order/);
  assert.match(sql, /scheduled' and p_status in \('in_progress', 'canceled'\)/);
  assert.match(sql, /in_progress' and p_status = 'completed'/);
  assert.match(sql, /coalesce\(length\(trim\(p_report\)\), 0\) < 2/);
  assert.match(sql, /revoke all on public\.radiology_staff_invites[\s\S]*from public, anon, authenticated/);
  assert.match(sql, /grant execute on function[\s\S]*public\.get_radiology_staff_orders[\s\S]*to authenticated/);
  assert.match(sql, /grant execute on function[\s\S]*public\.accept_radiology_staff_invitation[\s\S]*to service_role/);
  assert.match(sql, /i\.redeemed_at is not null[\s\S]*m\.status = 'active'/);
  assert.match(sql, /current_status = p_status[\s\S]*p_status in \('in_progress', 'completed', 'canceled'\)/);
});

test('Phase 8 Edge Function verifies Firebase identity and never accepts another role', () => {
  const edge = read('supabase', 'functions', 'accept-radiology-staff-invitation', 'index.ts');
  const config = read('supabase', 'config.toml');
  const sync = read('supabase', 'functions', 'sync-profile-claims', 'index.ts');
  const assign = read('supabase', 'functions', 'assign-role', 'index.ts');

  assert.match(edge, /verifyIdToken\(token, true\)/);
  assert.match(edge, /emailVerified/);
  assert.match(edge, /decoded\.auth_time/);
  assert.match(edge, /assignedRole && assignedRole !== 'radiology_staff'/);
  assert.match(edge, /accept_radiology_staff_invitation/);
  assert.match(edge, /app_role:\s*'radiology_staff'/);
  assert.match(config, /\[functions\.accept-radiology-staff-invitation\]\s*\nverify_jwt = false/);
  assert.match(sync, /'radiology_staff'/);
  assert.doesNotMatch(assign, /allowedRoles[\s\S]*radiology_staff/);
});

test('Phase 8 team and staff UI use RPC-only operations and exact routes', () => {
  const team = read('app', 'radiology', 'team', 'page.tsx');
  const staff = read('app', 'staff', 'radiology', 'page.tsx');
  const accept = read('app', 'staff', 'accept-radiology', 'page.tsx');
  const layout = read('app', 'radiology', 'layout.tsx');
  const phase2 = read('app', 'phase2-ui.tsx');
  const clientClaims = read('lib', 'sync-profile-claims.ts');

  assert.match(team, /get_radiology_staff_members/);
  assert.match(team, /create_radiology_staff_invitation/);
  assert.match(team, /revoke_radiology_staff_membership/);
  assert.match(team, /\/staff\/accept-radiology\?token=/);
  assert.doesNotMatch(team, /\.from\(/);
  assert.match(layout, /href: '\/radiology\/team'/);
  assert.match(layout, /aria-current=\{current \? 'page' : undefined\}/);

  assert.match(staff, /useVerifiedProfile\('radiology_staff'\)/);
  assert.match(staff, /get_radiology_staff_orders/);
  assert.match(staff, /update_radiology_staff_order/);
  assert.match(staff, /name="report"/);
  assert.match(staff, /aria-pressed=\{locale === 'fr'\}/);
  assert.match(staff, /Démarrer l’examen/);
  assert.doesNotMatch(staff, /\.from\(/);

  assert.match(accept, /accept-radiology-staff-invitation/);
  assert.match(accept, /syncProfileClaims\(user, 'radiology_staff'\)/);
  assert.match(accept, /\/staff\/radiology/);
  assert.match(accept, /aria-pressed=\{locale === 'fr'\}/);
  assert.match(accept, /Activer le compte du collaborateur radiologie/);
  assert.match(phase2, /radiology_staff/);
  assert.match(clientClaims, /radiology_staff/);
});
