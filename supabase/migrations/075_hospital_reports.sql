-- Hospital reports (Phase 2e): read-only statistics over beds, admissions, emergency and surgeries.
-- Managers only. No new tables.

create or replace function public.hospital_report(p_actor_id text, p_days integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  facility uuid := (public.hospital_context(p_actor_id, true)->>'facility_id')::uuid;
  since timestamptz;
begin
  if p_days is null or p_days not in (7, 30, 90) then
    raise exception using errcode = '22023', message = 'Invalid period';
  end if;
  since := date_trunc('day', now()) - make_interval(days => p_days - 1);
  return jsonb_build_object(
    'days', p_days,
    'beds', (
      select jsonb_build_object('total', count(*), 'occupied', count(*) filter (where b.status = 'occupied'),
        'available', count(*) filter (where b.status = 'available'))
      from public.hospital_beds b
      join public.hospital_rooms r on r.id = b.room_id and r.status = 'active'
      join public.hospital_wards w on w.id = r.ward_id and w.status = 'active'
      where b.facility_id = facility),
    'wards', coalesce((
      select jsonb_agg(jsonb_build_object('name', x.name, 'beds', x.beds, 'occupied', x.occupied) order by x.name) from (
        select w.name, count(b.id) as beds, count(b.id) filter (where b.status = 'occupied') as occupied
        from public.hospital_wards w
        join public.hospital_rooms r on r.ward_id = w.id and r.status = 'active'
        join public.hospital_beds b on b.room_id = r.id
        where w.facility_id = facility and w.status = 'active' group by w.id, w.name) x), '[]'::jsonb),
    'admissions', (
      select jsonb_build_object(
        'current', count(*) filter (where status = 'admitted'),
        'admitted', count(*) filter (where admitted_at >= since),
        'discharged', count(*) filter (where discharged_at >= since),
        'avg_stay_days', coalesce(round((avg(extract(epoch from (discharged_at - admitted_at)) / 86400)
          filter (where discharged_at >= since))::numeric, 1), 0))
      from public.hospital_admissions where facility_id = facility),
    'emergency', (
      select jsonb_build_object(
        'cases', count(*) filter (where arrived_at >= since),
        'waiting', count(*) filter (where status = 'waiting'),
        'avg_wait_minutes', coalesce(round((avg(extract(epoch from (started_at - arrived_at)) / 60)
          filter (where arrived_at >= since and started_at is not null))::numeric, 0), 0),
        'critical', count(*) filter (where arrived_at >= since and triage_level <= 2),
        'outcomes', jsonb_build_object(
          'discharged', count(*) filter (where arrived_at >= since and outcome = 'discharged'),
          'admitted', count(*) filter (where arrived_at >= since and outcome = 'admitted'),
          'referred', count(*) filter (where arrived_at >= since and outcome = 'referred'),
          'left', count(*) filter (where arrived_at >= since and outcome = 'left')))
      from public.hospital_emergency_cases where facility_id = facility),
    'surgeries', (
      select jsonb_build_object(
        'completed', count(*) filter (where status = 'completed' and scheduled_start >= since),
        'canceled', count(*) filter (where status = 'canceled' and scheduled_start >= since),
        'upcoming', count(*) filter (where status in ('scheduled', 'in_progress')),
        'hours', coalesce(round((sum(duration_minutes) filter (where status = 'completed' and scheduled_start >= since) / 60.0)::numeric, 1), 0))
      from public.hospital_surgeries where facility_id = facility),
    'daily', (
      select coalesce(jsonb_agg(jsonb_build_object('day', d.day::date,
        'admissions', (select count(*) from public.hospital_admissions a where a.facility_id = facility and a.admitted_at >= d.day and a.admitted_at < d.day + interval '1 day'),
        'emergency', (select count(*) from public.hospital_emergency_cases e where e.facility_id = facility and e.arrived_at >= d.day and e.arrived_at < d.day + interval '1 day'))
        order by d.day), '[]'::jsonb)
      from generate_series(date_trunc('day', now()) - interval '13 days', date_trunc('day', now()), interval '1 day') as d(day))
  );
end;
$$;

revoke all on function public.hospital_report(text, integer) from public, anon, authenticated;
grant execute on function public.hospital_report(text, integer) to service_role;
