import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (...path) => readFileSync(join(process.cwd(), ...path), 'utf8');

test('Phase 9 equipment migration defines privacy, resources, and resource assignment', () => {
  const sql = read('supabase', 'migrations', '037_radiology_equipment_rooms.sql');

  assert.match(sql, /create table public\.radiology_rooms/);
  assert.match(sql, /create table public\.radiology_equipment/);
  assert.match(sql, /status text not null default 'active' check \(status in \('active', 'inactive'\)\)/);
  assert.match(sql, /status text not null default 'active' check \(status in \('active', 'maintenance', 'inactive'\)\)/);
  assert.match(sql, /modality text not null check \(modality in \('radiography', 'ultrasound', 'ct', 'mri', 'mammography', 'other'\)\)/);
  assert.match(sql, /foreign key \(room_id, center_id\)[\s\S]*references public\.radiology_rooms\(id, center_id\)/);
  assert.match(sql, /revoke all on public\.radiology_rooms, public\.radiology_equipment[\s\S]*from public, anon, authenticated/);
  assert.match(sql, /create or replace function public\.create_radiology_room/);
  assert.match(sql, /create or replace function public\.update_radiology_room/);
  assert.match(sql, /create or replace function public\.get_radiology_rooms/);
  assert.match(sql, /create or replace function public\.create_radiology_equipment/);
  assert.match(sql, /create or replace function public\.update_radiology_equipment/);
  assert.match(sql, /create or replace function public\.get_radiology_equipment/);
  assert.match(sql, /create or replace function public\.assign_radiology_resources/);
  assert.match(sql, /create or replace function public\.schedule_radiology_appointment_with_resources/);
  assert.match(sql, /radiology-center:/);
  assert.match(sql, /Africa\/Algiers.*::date[\s\S]*Africa\/Algiers.*::date/s);
  assert.match(sql, /revoke all on function public\.schedule_radiology_appointment/);
  assert.match(sql, /o\.status in \('scheduled', 'in_progress'\)[\s\S]*o\.room_id = p_room_id/);
  assert.match(sql, /p_duration_minutes is null[\s\S]*p_duration_minutes not in/);
  assert.match(sql, /e\.room_id is null[\s\S]*r\.status = 'active'/);
  assert.match(sql, /order_status not in \('scheduled', 'in_progress'\)/);
  assert.match(sql, /e\.modality = order_modality/);
  assert.match(sql, /نمط الجهاز يجب أن يطابق نمط طلب الأشعة/);
  assert.match(sql, /'room_name', room\.name/);
  assert.match(sql, /'equipment_name', equipment\.name/);
  assert.match(sql, /grant execute on function public\.create_radiology_room[\s\S]*to authenticated/);
});

test('Phase 9 radiology UI is RPC-only and exposes real equipment resources', () => {
  const equipment = read('app', 'radiology', 'equipment', 'page.tsx');
  const appointments = read('app', 'radiology', 'appointments', 'page.tsx');
  const layout = read('app', 'radiology', 'layout.tsx');

  assert.match(equipment, /get_radiology_rooms/);
  assert.match(equipment, /get_radiology_equipment/);
  assert.match(equipment, /create_radiology_room/);
  assert.match(equipment, /update_radiology_room/);
  assert.match(equipment, /create_radiology_equipment/);
  assert.match(equipment, /update_radiology_equipment/);
  assert.doesNotMatch(equipment, /\.from\(/);
  assert.match(equipment, /Aucune salle enregistrée|لا توجد غرف مسجلة/);
  assert.match(equipment, /Aucun équipement enregistré|لا توجد أجهزة مسجلة/);

  assert.match(appointments, /schedule_radiology_appointment_with_resources/);
  assert.match(appointments, /Ressources optionnelles|موارد اختيارية/);
  assert.match(appointments, /item\.status === 'active' && item\.modality === selected\.modality/);
  assert.doesNotMatch(appointments, /supabase\.from\(/);
  assert.match(appointments, /jamais une capacité fabriquée|وليست طاقة مفبركة/);

  assert.match(layout, /href: '\/radiology\/equipment'/);
  assert.doesNotMatch(layout, /\[\s*\['Équipements', 'الأجهزة'\]/);
});
