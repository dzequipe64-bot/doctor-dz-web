import { authorizeRequest, handleOptions, jsonResponse } from '../_shared/platform.ts';

declare const Deno: {
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const BUCKET = 'facility-documents';
const MAX_BYTES = 10 * 1024 * 1024;
const facilityTypeByRole: Record<string, string> = { clinic: 'clinic_private', hospital: 'hospital_private' };
const editableStatuses = ['DRAFT', 'DOCUMENTS_REQUIRED'];

function detectFile(bytes: Uint8Array) {
  const startsWith = (signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
  if (startsWith([0x25, 0x50, 0x44, 0x46])) return { extension: 'pdf', contentType: 'application/pdf' };
  if (startsWith([0xff, 0xd8, 0xff])) return { extension: 'jpg', contentType: 'image/jpeg' };
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { extension: 'png', contentType: 'image/png' };
  return null;
}

function text(value: unknown, max: number) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function pick(source: unknown, limits: Record<string, number>) {
  const input = source && typeof source === 'object' ? source as Record<string, unknown> : {};
  return Object.fromEntries(Object.entries(limits).map(([key, max]) => [key, text(input[key], max)]));
}

function cleanDraft(raw: unknown) {
  const data = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const draft: Record<string, unknown> = {};
  if (data.general) {
    draft.general = pick(data.general, {
      official_name: 200, commercial_name: 200, description: 1500, facility_kind: 120, address: 300,
      wilaya: 80, commune: 100, postal_code: 16, latitude: 20, longitude: 20, phone: 32,
      phone_secondary: 32, contact_email: 160, website: 200, working_hours: 500,
    });
  }
  if (data.legal) {
    draft.legal = pick(data.legal, {
      legal_form: 120, company_name: 200, owner_name: 160, legal_representative: 160, general_director: 160,
      headquarters_address: 300, commercial_register: 60, nif: 40, nis: 40, other_identifiers: 300,
    });
  }
  if (data.director) {
    draft.director = pick(data.director, {
      full_name: 160, specialty: 120, order_number: 60, phone: 32, email: 160, diploma: 200,
    });
  }
  if (data.public) {
    draft.public = pick(data.public, {
      supervising_authority: 200, director_name: 160, administrative_manager: 160, it_manager: 160,
      requester_name: 160, requester_title: 120, requester_phone: 32, requester_email: 160,
    });
  }
  if (data.hospital) {
    const hospital = data.hospital as Record<string, unknown>;
    draft.hospital = {
      ...pick(hospital, { bed_capacity: 6, room_count: 6, building_count: 5, technical_platform: 500 }),
      has_emergency: hospital.has_emergency === true,
      has_operating_theatre: hospital.has_operating_theatre === true,
    };
  }
  if (data.services && typeof data.services === 'object') {
    const services = data.services as Record<string, unknown>;
    draft.services = {
      codes: Array.isArray(services.codes) ? services.codes.filter((code) => typeof code === 'string').slice(0, 60) : [],
      other: text(services.other, 500),
    };
  }
  return draft;
}

function validateDraft(draft: Record<string, unknown>) {
  const general = draft.general as Record<string, string> | undefined;
  if (general) {
    if (general.contact_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(general.contact_email)) return 'البريد المهني غير صالح.';
    for (const key of ['phone', 'phone_secondary']) {
      if (general[key] && !/^[+0-9 ()-]{6,32}$/.test(general[key])) return 'رقم الهاتف غير صالح.';
    }
    if (general.latitude && !(Number(general.latitude) >= -90 && Number(general.latitude) <= 90)) return 'خط العرض غير صالح.';
    if (general.longitude && !(Number(general.longitude) >= -180 && Number(general.longitude) <= 180)) return 'خط الطول غير صالح.';
    if (general.website && !/^https?:\/\//i.test(general.website)) return 'عنوان الموقع يجب أن يبدأ بـ http:// أو https://.';
  }
  const hospital = draft.hospital as Record<string, string> | undefined;
  if (hospital) {
    for (const key of ['bed_capacity', 'room_count', 'building_count']) {
      if (hospital[key] && !/^\d{1,6}$/.test(hospital[key])) return 'أدخل أعدادًا صحيحة في بيانات السعة (أرقام فقط).';
    }
  }
  const publicProfile = draft.public as Record<string, string> | undefined;
  if (publicProfile) {
    if (publicProfile.requester_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(publicProfile.requester_email)) return 'بريد طالب إنشاء الحساب غير صالح.';
    if (publicProfile.requester_phone && !/^[+0-9 ()-]{6,32}$/.test(publicProfile.requester_phone)) return 'هاتف طالب إنشاء الحساب غير صالح.';
  }
  const director = draft.director as Record<string, string> | undefined;
  if (director?.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(director.email)) return 'بريد المدير التقني غير صالح.';
  return null;
}

function rpcFailure(error: { code?: string; message?: string }) {
  if (error.code === '42501') return jsonResponse({ error: 'هذه العملية متاحة لحساب العيادة أو المستشفى فقط.' }, 403);
  if (error.code === 'P0001') return jsonResponse({ error: 'الملف قيد المراجعة أو معتمد ولا يمكن تعديله الآن.' }, 409);
  if (error.code === 'P0002') return jsonResponse({ error: 'احفظ بيانات المؤسسة أولاً.' }, 409);
  if (error.code === '23503') return jsonResponse({ error: 'اختر ولاية من القائمة المعتمدة.' }, 400);
  if (error.code === '23514' || error.code === '22023' || error.code === '22P02') {
    return jsonResponse({ error: 'إحدى القيم المدخلة غير صالحة. راجع الحقول وأعد المحاولة.' }, 400);
  }
  console.error('facility-registration RPC failed', { code: error.code });
  return jsonResponse({ error: 'تعذر تنفيذ العملية.' }, 500);
}

async function uploadFile(form: FormData, ownerId: string, supabase: Awaited<ReturnType<typeof authorizeRequest>>['supabase']) {
  const kind = text(form.get('doc_type'), 60);
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0 || file.size > MAX_BYTES) {
    return jsonResponse({ error: 'اختر ملفاً لا يتجاوز حجمه 10 ميغابايت.' }, 400);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const detected = detectFile(bytes);
  if (!detected || (kind === 'facility_logo' && detected.contentType === 'application/pdf')) {
    return jsonResponse({ error: kind === 'facility_logo' ? 'الشعار: JPG أو PNG فقط.' : 'الصيغ المقبولة: PDF أو JPG أو PNG.' }, 400);
  }
  const path = `${crypto.randomUUID()}.${detected.extension}`;
  const { error: uploadError } = await supabase.storage.from(BUCKET).upload(path, bytes, { contentType: detected.contentType });
  if (uploadError) throw uploadError;

  if (kind === 'facility_logo') {
    const { data: facility } = await supabase.from('healthcare_facilities')
      .select('id, logo_path, verification_status').eq('owner_id', ownerId).maybeSingle();
    if (!facility || !editableStatuses.includes(facility.verification_status)) {
      await supabase.storage.from(BUCKET).remove([path]);
      return jsonResponse({ error: 'احفظ بيانات المؤسسة أولاً، ولا يمكن تغيير الشعار أثناء المراجعة.' }, 409);
    }
    const { error } = await supabase.from('healthcare_facilities')
      .update({ logo_path: path, updated_at: new Date().toISOString() }).eq('id', facility.id);
    if (error) {
      await supabase.storage.from(BUCKET).remove([path]);
      throw error;
    }
    if (facility.logo_path) await supabase.storage.from(BUCKET).remove([facility.logo_path]);
    return jsonResponse({ ok: true });
  }

  const { data: documentId, error } = await supabase.rpc('add_facility_document', {
    p_owner_id: ownerId,
    p_doc_type: kind,
    p_path: path,
    p_name: file.name.slice(0, 200) || 'document',
    p_mime: detected.contentType,
    p_size: file.size,
  });
  if (error) {
    await supabase.storage.from(BUCKET).remove([path]);
    return rpcFailure(error);
  }
  return jsonResponse({ ok: true, id: documentId });
}

Deno.serve(async (request: Request) => {
  const optionsResponse = await handleOptions(request);
  if (optionsResponse) return optionsResponse;

  try {
    const { decoded, supabase } = await authorizeRequest(request);
    const ownerAccount = typeof decoded.app_role === 'string' && decoded.app_role in facilityTypeByRole;
    let baseType = ownerAccount ? facilityTypeByRole[decoded.app_role as string] : undefined;
    let ownerId = decoded.uid;
    // Facility staff act on their facility's owner record with the permissions of their role.
    let permissions: string[] = ['portal.view', 'profile.edit', 'services.edit', 'staff.manage', 'billing.view', 'registration', 'notice.send'];
    if (ownerAccount) {
      const { data: account, error: accountError } = await supabase
        .from('profiles').select('category, status').eq('user_id', ownerId).maybeSingle();
      if (accountError) throw accountError;
      if (!account || account.category !== decoded.app_role || account.status === 'blocked') {
        return jsonResponse({ error: 'حساب المؤسسة غير متاح.' }, 403);
      }
    } else {
      const { data: actor, error: actorError } = await supabase.rpc('facility_resolve_actor', { p_user_id: decoded.uid });
      if (actorError) throw actorError;
      if (!actor || actor.is_owner) {
        return jsonResponse({ error: 'هذا الحساب غير مرتبط بمؤسسة صحية فعّالة.' }, 403);
      }
      ownerId = actor.owner_id as string;
      baseType = actor.facility_type as string;
      permissions = actor.permissions as string[];
    }
    const allow = (permission: string) => permissions.includes(permission);
    const forbidden = () => jsonResponse({ error: 'دورك الحالي لا يتيح هذه العملية.' }, 403);
    if (!baseType) {
      return jsonResponse({ error: 'تسجيل المؤسسة متاح لحساب عيادة خاصة أو مستشفى فقط.' }, 403);
    }

    if ((request.headers.get('content-type') ?? '').includes('multipart/form-data')) {
      let form: FormData;
      try {
        form = await request.formData();
      } catch {
        return jsonResponse({ error: 'بيانات الطلب غير صالحة.' }, 400);
      }
      if (!allow('registration')) return forbidden();
      return await uploadFile(form, ownerId, supabase);
    }

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: 'بيانات الطلب غير صالحة.' }, 400);
    }

    // A hospital account chooses private or public at its first save; the type is then fixed by the database.
    const facilityType = baseType === 'hospital_private' && body.facility_type === 'hospital_public' ? 'hospital_public' : baseType;

    if (['save-draft', 'remove-document', 'submit', 'mark-notifications-read'].includes(String(body.action)) && !allow('registration')) {
      return forbidden();
    }
    if (body.action === 'send-notice' && !allow('notice.send')) return forbidden();
    if (['set-visibility', 'set-location', 'publish-logo'].includes(String(body.action)) && !allow('profile.edit')) return forbidden();
    if (body.action === 'billing' && !allow('billing.view')) return forbidden();
    if (body.action === 'update-profile' && !allow('profile.edit')) return forbidden();
    if (body.action === 'set-services' && !allow('services.edit')) return forbidden();

    if (['hospital-structure', 'hospital-save-ward', 'hospital-save-room', 'hospital-add-beds', 'hospital-bed-status'].includes(String(body.action))) {
      const uuid = (value: unknown) => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text(value, 40)) ? text(value, 40) : null);
      // Role and approval checks live in hospital_context inside the database.
      const actor = decoded.uid;
      const rpc = body.action === 'hospital-structure'
        ? await supabase.rpc('hospital_get_structure', { p_actor_id: actor })
        : body.action === 'hospital-save-ward'
          ? await supabase.rpc('hospital_save_ward', {
            p_actor_id: actor, p_id: uuid(body.id), p_name: text(body.name, 100), p_kind: text(body.kind, 20),
            p_description: text(body.description, 500), p_active: body.active !== false,
          })
          : body.action === 'hospital-save-room'
            ? await supabase.rpc('hospital_save_room', {
              p_actor_id: actor, p_id: uuid(body.id), p_ward_id: uuid(body.ward_id), p_name: text(body.name, 60),
              p_floor: text(body.floor, 30), p_active: body.active !== false,
            })
            : body.action === 'hospital-add-beds'
              ? await supabase.rpc('hospital_add_beds', {
                p_actor_id: actor, p_room_id: uuid(body.room_id), p_count: Number(body.count), p_prefix: text(body.prefix, 30),
              })
              : await supabase.rpc('hospital_set_bed_status', { p_actor_id: actor, p_bed_id: uuid(body.bed_id), p_status: text(body.status, 20) });
      if (rpc.error) {
        const code = rpc.error.code;
        if (code === '42501') return forbidden();
        if (code === '23505') return jsonResponse({ error: 'يوجد عنصر بهذا الاسم.' }, 409);
        if (code === 'CL009') return jsonResponse({ error: 'هذا السرير يشغله مريض مُستشفى. أنهِ الاستشفاء أو انقله أولاً.' }, 409);
        if (code === 'P0002') return jsonResponse({ error: 'العنصر غير موجود في مستشفاك.' }, 404);
        if (code === '54000') return jsonResponse({ error: 'تم بلوغ الحد الأقصى للأسرّة.' }, 429);
        if (['22023', '23514', '22P02'].includes(String(code))) {
          return jsonResponse({ error: 'إحدى القيم المدخلة غير صالحة. تأكد من الاسم والعدد.' }, 400);
        }
        return rpcFailure(rpc.error);
      }
      return jsonResponse({ ok: true, ...(body.action === 'hospital-structure' ? { structure: rpc.data } : {}) });
    }

    if (['hospital-admissions', 'hospital-admit', 'hospital-transfer', 'hospital-discharge'].includes(String(body.action))) {
      const uuid = (value: unknown) => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text(value, 40)) ? text(value, 40) : null);
      // Role and approval checks live in hospital_admission_context inside the database.
      const actor = decoded.uid;
      const rpc = body.action === 'hospital-admissions'
        ? await supabase.rpc('hospital_list_admissions', { p_actor_id: actor, p_status: body.status === 'discharged' ? 'discharged' : 'admitted' })
        : body.action === 'hospital-admit'
          ? await supabase.rpc('hospital_admit', {
            p_actor_id: actor,
            p_data: {
              patient_name: text(body.patient_name, 120), birth_date: /^\d{4}-\d{2}-\d{2}$/.test(text(body.birth_date, 10)) ? text(body.birth_date, 10) : '',
              sex: ['male', 'female'].includes(text(body.sex, 10)) ? text(body.sex, 10) : '', phone: text(body.phone, 32),
              reason: text(body.reason, 500), diagnosis: text(body.diagnosis, 500), attending_doctor: text(body.attending_doctor, 120),
              bed_id: uuid(body.bed_id) ?? '',
            },
          })
          : body.action === 'hospital-transfer'
            ? await supabase.rpc('hospital_transfer_admission', { p_actor_id: actor, p_id: uuid(body.id), p_bed_id: uuid(body.bed_id) })
            : await supabase.rpc('hospital_discharge_admission', { p_actor_id: actor, p_id: uuid(body.id), p_summary: text(body.summary, 2000) });
      if (rpc.error) {
        const code = rpc.error.code;
        if (code === '42501') return forbidden();
        if (code === 'P0002') return jsonResponse({ error: 'ملف الاستشفاء غير موجود أو أُغلق.' }, 404);
        if (code === 'CL008') return jsonResponse({ error: 'السرير غير شاغر. اختر سريراً شاغراً في جناح مفعّل.' }, 409);
        if (code === '23505') return jsonResponse({ error: 'السرير مشغول بمريض آخر.' }, 409);
        if (code === '54000') return jsonResponse({ error: 'تم بلوغ حد التسجيل. حاول لاحقاً.' }, 429);
        if (['22023', '23514', '22P02', '22007', '22008'].includes(String(code))) {
          return jsonResponse({ error: 'إحدى القيم المدخلة غير صالحة. تأكد من اسم المريض والسرير.' }, 400);
        }
        return rpcFailure(rpc.error);
      }
      return jsonResponse({ ok: true, ...(body.action === 'hospital-admissions' ? { admissions: rpc.data } : {}) });
    }

    if (['hospital-er-list', 'hospital-er-register', 'hospital-er-update', 'hospital-er-admit'].includes(String(body.action))) {
      const uuid = (value: unknown) => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text(value, 40)) ? text(value, 40) : null);
      // Role and approval checks live in hospital_er_context inside the database.
      const actor = decoded.uid;
      const level = Number(body.triage_level ?? body.level);
      const rpc = body.action === 'hospital-er-list'
        ? await supabase.rpc('hospital_er_list', { p_actor_id: actor, p_view: body.view === 'closed' ? 'closed' : 'active' })
        : body.action === 'hospital-er-register'
          ? await supabase.rpc('hospital_er_register', {
            p_actor_id: actor,
            p_data: {
              patient_name: text(body.patient_name, 120), age_years: Number.isInteger(Number(body.age_years)) && text(body.age_years, 4) !== '' ? String(Number(body.age_years)) : '',
              sex: ['male', 'female'].includes(text(body.sex, 10)) ? text(body.sex, 10) : '', phone: text(body.phone, 32),
              complaint: text(body.complaint, 500), triage_level: Number.isInteger(level) ? String(level) : '3',
            },
          })
          : body.action === 'hospital-er-update'
            ? await supabase.rpc('hospital_er_update', {
              p_actor_id: actor, p_id: uuid(body.id), p_action: text(body.operation, 10), p_level: Number.isInteger(level) ? level : null,
              p_text: text(body.value, 120), p_note: text(body.note, 1000),
            })
            : await supabase.rpc('hospital_er_admit', { p_actor_id: actor, p_id: uuid(body.id), p_bed_id: uuid(body.bed_id) });
      if (rpc.error) {
        const code = rpc.error.code;
        if (code === '42501') return forbidden();
        if (code === 'P0002') return jsonResponse({ error: 'الحالة غير موجودة أو أُغلقت.' }, 404);
        if (code === 'CL008') return jsonResponse({ error: 'السرير غير شاغر. اختر سريراً شاغراً في جناح مفعّل.' }, 409);
        if (code === '54000') return jsonResponse({ error: 'تم بلوغ حد التسجيل. حاول لاحقاً.' }, 429);
        if (['22023', '23514', '22P02', '22007', '22008'].includes(String(code))) {
          return jsonResponse({ error: 'إحدى القيم المدخلة غير صالحة. تأكد من الاسم والعمر ودرجة الفرز.' }, 400);
        }
        return rpcFailure(rpc.error);
      }
      return jsonResponse({ ok: true, ...(body.action === 'hospital-er-list' ? { emergency: rpc.data } : {}) });
    }

    if (['hospital-or-list', 'hospital-or-save-theatre', 'hospital-or-schedule', 'hospital-or-status'].includes(String(body.action))) {
      const uuid = (value: unknown) => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text(value, 40)) ? text(value, 40) : null);
      // Role and approval checks live in the database functions.
      const actor = decoded.uid;
      const start = new Date(text(body.scheduled_start, 40));
      const rpc = body.action === 'hospital-or-list'
        ? await supabase.rpc('hospital_or_list', { p_actor_id: actor, p_view: body.view === 'done' ? 'done' : 'upcoming' })
        : body.action === 'hospital-or-save-theatre'
          ? await supabase.rpc('hospital_or_save_theatre', { p_actor_id: actor, p_id: uuid(body.id), p_name: text(body.name, 80), p_active: body.active !== false })
          : body.action === 'hospital-or-schedule'
            ? await supabase.rpc('hospital_or_schedule', {
              p_actor_id: actor,
              p_data: {
                theatre_id: uuid(body.theatre_id) ?? '', admission_id: uuid(body.admission_id) ?? '', patient_name: text(body.patient_name, 120),
                procedure_name: text(body.procedure_name, 200), surgeon: text(body.surgeon, 120), anesthetist: text(body.anesthetist, 120),
                scheduled_start: Number.isNaN(start.getTime()) ? '' : start.toISOString(), duration_minutes: String(Math.trunc(Number(body.duration_minutes) || 0)),
                note: text(body.note, 1000),
              },
            })
            : await supabase.rpc('hospital_or_set_status', { p_actor_id: actor, p_id: uuid(body.id), p_action: text(body.operation, 10) });
      if (rpc.error) {
        const code = rpc.error.code;
        if (code === '42501') return forbidden();
        if (code === 'P0002') return jsonResponse({ error: 'العنصر غير موجود في مستشفاك.' }, 404);
        if (code === '23P01') return jsonResponse({ error: 'قاعة العمليات مشغولة في هذا الوقت. اختر وقتاً أو قاعة أخرى.' }, 409);
        if (code === '23505') return jsonResponse({ error: 'يوجد عنصر بهذا الاسم.' }, 409);
        if (['22023', '23514', '22P02', '22007', '22008'].includes(String(code))) {
          return jsonResponse({ error: 'إحدى القيم المدخلة غير صالحة. تأكد من الموعد والمدة والاسم.' }, 400);
        }
        return rpcFailure(rpc.error);
      }
      return jsonResponse({ ok: true, ...(body.action === 'hospital-or-list' ? { theatre: rpc.data } : {}) });
    }

    if (body.action === 'hospital-report') {
      // Managers only: the database function checks the role and the hospital approval.
      const days = [7, 30, 90].includes(Number(body.days)) ? Number(body.days) : 30;
      const rpc = await supabase.rpc('hospital_report', { p_actor_id: decoded.uid, p_days: days });
      if (rpc.error) {
        if (rpc.error.code === '42501') return forbidden();
        return rpcFailure(rpc.error);
      }
      return jsonResponse({ ok: true, report: rpc.data });
    }

    if (['hospital-roster', 'hospital-shift-save', 'hospital-shift-delete'].includes(String(body.action))) {
      const uuid = (value: unknown) => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text(value, 40)) ? text(value, 40) : null);
      const day = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(text(value, 10)) ? text(value, 10) : null);
      // Role and approval checks live in the database functions: managers write, any hospital staff reads.
      const actor = decoded.uid;
      const rpc = body.action === 'hospital-roster'
        ? await supabase.rpc('hospital_roster', { p_actor_id: actor, p_from: day(body.from), p_days: Number(body.days) || 7 })
        : body.action === 'hospital-shift-save'
          ? await supabase.rpc('hospital_shift_save', {
            p_actor_id: actor, p_member_id: uuid(body.member_id), p_date: day(body.date), p_kind: text(body.kind, 10),
            p_place: text(body.place, 80), p_note: text(body.note, 300),
          })
          : await supabase.rpc('hospital_shift_delete', { p_actor_id: actor, p_id: uuid(body.id) });
      if (rpc.error) {
        const code = rpc.error.code;
        if (code === '42501') return forbidden();
        if (code === 'P0002') return jsonResponse({ error: 'العنصر غير موجود في مستشفاك.' }, 404);
        if (code === '23505') return jsonResponse({ error: 'هذه المناوبة مسجلة لهذا الموظف في هذا اليوم.' }, 409);
        if (code === '54000') return jsonResponse({ error: 'تم بلوغ حد التسجيل. حاول لاحقاً.' }, 429);
        if (['22023', '23514', '22P02', '22007', '22008'].includes(String(code))) {
          return jsonResponse({ error: 'إحدى القيم المدخلة غير صالحة. تأكد من التاريخ ونوع المناوبة.' }, 400);
        }
        return rpcFailure(rpc.error);
      }
      return jsonResponse({ ok: true, ...(body.action === 'hospital-roster' ? { roster: rpc.data } : {}) });
    }

    if (['hospital-stock-list', 'hospital-stock-save', 'hospital-stock-move', 'hospital-stock-history'].includes(String(body.action))) {
      const uuid = (value: unknown) => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text(value, 40)) ? text(value, 40) : null);
      const day = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(text(value, 10)) ? text(value, 10) : null);
      const whole = (value: unknown) => (Number.isInteger(Number(value)) && text(value, 10) !== '' ? Number(value) : null);
      // Role and approval checks live in hospital_stock_context inside the database.
      const actor = decoded.uid;
      const rpc = body.action === 'hospital-stock-list'
        ? await supabase.rpc('hospital_stock_list', { p_actor_id: actor, p_search: text(body.search, 60) })
        : body.action === 'hospital-stock-save'
          ? await supabase.rpc('hospital_stock_save_item', {
            p_actor_id: actor, p_id: uuid(body.id), p_name: text(body.name, 120), p_category: text(body.category, 12) || 'medicine',
            p_unit: text(body.unit, 30), p_min_level: whole(body.min_level) ?? 0, p_expiry: day(body.expiry_date),
            p_location: text(body.location, 80), p_active: body.active !== false,
          })
          : body.action === 'hospital-stock-move'
            ? await supabase.rpc('hospital_stock_move', {
              p_actor_id: actor, p_item_id: uuid(body.item_id), p_kind: text(body.kind, 10), p_quantity: whole(body.quantity),
              p_reason: text(body.reason, 300), p_expiry: day(body.expiry_date),
            })
            : await supabase.rpc('hospital_stock_moves', { p_actor_id: actor, p_item_id: uuid(body.item_id) });
      if (rpc.error) {
        const code = rpc.error.code;
        if (code === '42501') return forbidden();
        if (code === 'P0002') return jsonResponse({ error: 'الصنف غير موجود أو معطّل.' }, 404);
        if (code === 'CL011') return jsonResponse({ error: 'الكمية المتوفرة لا تكفي لهذا الصرف.' }, 409);
        if (code === '23505') return jsonResponse({ error: 'يوجد صنف بهذا الاسم.' }, 409);
        if (code === '54000') return jsonResponse({ error: 'تم بلوغ الحد الأقصى للأصناف.' }, 429);
        if (['22023', '23514', '22P02', '22007', '22008'].includes(String(code))) {
          return jsonResponse({ error: 'إحدى القيم المدخلة غير صالحة. تأكد من الاسم والكمية.' }, 400);
        }
        return rpcFailure(rpc.error);
      }
      return jsonResponse({
        ok: true,
        ...(body.action === 'hospital-stock-list' ? { stock: rpc.data } : {}),
        ...(body.action === 'hospital-stock-history' ? { moves: rpc.data } : {}),
        ...(body.action === 'hospital-stock-move' ? { quantity: rpc.data } : {}),
      });
    }

    if (['hospital-invoice-list', 'hospital-invoice-get', 'hospital-invoice-create', 'hospital-invoice-pay', 'hospital-invoice-cancel'].includes(String(body.action))) {
      const uuid = (value: unknown) => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text(value, 40)) ? text(value, 40) : null);
      const whole = (value: unknown) => (Number.isInteger(Number(value)) && text(value, 12) !== '' ? Number(value) : 0);
      // Role and approval checks live in hospital_invoice_context inside the database.
      const actor = decoded.uid;
      const lines = Array.isArray(body.lines) ? body.lines.slice(0, 51).map((line: Record<string, unknown>) => ({
        description: text(line?.description, 200), quantity: whole(line?.quantity), unit_price: whole(line?.unit_price),
      })) : [];
      const rpc = body.action === 'hospital-invoice-list'
        ? await supabase.rpc('hospital_invoice_list', {
          p_actor_id: actor, p_status: ['paid', 'canceled'].includes(text(body.status, 10)) ? text(body.status, 10) : 'open', p_search: text(body.search, 60),
        })
        : body.action === 'hospital-invoice-get'
          ? await supabase.rpc('hospital_invoice_get', { p_actor_id: actor, p_id: uuid(body.id) })
          : body.action === 'hospital-invoice-create'
            ? await supabase.rpc('hospital_invoice_create', {
              p_actor_id: actor,
              p_data: { patient_name: text(body.patient_name, 120), admission_id: uuid(body.admission_id) ?? '', note: text(body.note, 500), lines },
            })
            : body.action === 'hospital-invoice-pay'
              ? await supabase.rpc('hospital_invoice_pay', {
                p_actor_id: actor, p_id: uuid(body.id), p_amount: whole(body.amount),
                p_method: text(body.method, 12), p_note: text(body.note, 300),
              })
              : await supabase.rpc('hospital_invoice_cancel', { p_actor_id: actor, p_id: uuid(body.id) });
      if (rpc.error) {
        const code = rpc.error.code;
        if (code === '42501') return forbidden();
        if (code === 'P0002') return jsonResponse({ error: 'الفاتورة أو ملف الاستشفاء غير موجود.' }, 404);
        if (code === 'CL012') return jsonResponse({ error: 'المبلغ أكبر من المتبقي على الفاتورة.' }, 409);
        if (code === 'CL013') return jsonResponse({ error: 'لا يمكن تنفيذ ذلك على هذه الفاتورة: إما أنها مسددة أو ملغاة أو عليها دفعات.' }, 409);
        if (code === '54000') return jsonResponse({ error: 'تم بلوغ حد إصدار الفواتير. حاول لاحقاً.' }, 429);
        if (['22023', '23514', '22P02', '22003'].includes(String(code))) {
          return jsonResponse({ error: 'إحدى القيم المدخلة غير صالحة. تأكد من البنود والكميات والأسعار.' }, 400);
        }
        return rpcFailure(rpc.error);
      }
      return jsonResponse({
        ok: true,
        ...(body.action === 'hospital-invoice-list' ? { invoices: rpc.data } : {}),
        ...(body.action === 'hospital-invoice-get' ? { detail: rpc.data } : {}),
        ...(body.action === 'hospital-invoice-pay' ? { balance: rpc.data } : {}),
      });
    }

    if (['clinic-structure', 'clinic-save-department', 'clinic-save-doctor'].includes(String(body.action))) {
      const uuid = (value: unknown) => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text(value, 40)) ? text(value, 40) : null);
      // Role, approval and subscription checks live in clinic_context inside the database.
      const rpc = body.action === 'clinic-structure'
        ? await supabase.rpc('clinic_get_structure', { p_actor_id: decoded.uid })
        : body.action === 'clinic-save-department'
          ? await supabase.rpc('clinic_save_department', {
            p_actor_id: decoded.uid, p_id: uuid(body.id), p_name: text(body.name, 100),
            p_description: text(body.description, 500), p_working_hours: text(body.working_hours, 300), p_active: body.active !== false,
          })
          : await supabase.rpc('clinic_save_doctor', {
            p_actor_id: decoded.uid, p_member_id: uuid(body.member_id), p_department_id: uuid(body.department_id),
            p_specialty: text(body.specialty, 100), p_minutes: Number(body.consultation_minutes),
            p_schedule: Array.isArray(body.schedule) ? body.schedule.slice(0, 7) : [], p_active: body.active !== false,
          });
      if (rpc.error) {
        const code = rpc.error.code;
        if (code === '42501') return forbidden();
        if (code === 'P0001') return jsonResponse({ error: 'التجربة أو الاشتراك غير ساريين.' }, 402);
        if (code === '23505') return jsonResponse({ error: 'يوجد قسم بهذا الاسم.' }, 409);
        if (code === 'P0002') return jsonResponse({ error: 'العنصر غير موجود في عيادتك.' }, 404);
        if (['22023', '23514', '22007', '22008', '22P02'].includes(String(code))) {
          return jsonResponse({ error: 'إحدى القيم المدخلة غير صالحة. تأكد من الاسم وأوقات العمل.' }, 400);
        }
        return rpcFailure(rpc.error);
      }
      return jsonResponse({ ok: true, ...(body.action === 'clinic-structure' ? { structure: rpc.data } : {}) });
    }

    if (['clinic-patients', 'clinic-patient', 'clinic-save-patient', 'clinic-appointments', 'clinic-save-appointment', 'clinic-appointment-status', 'clinic-stats', 'clinic-consultations', 'clinic-consultation', 'clinic-save-consultation'].includes(String(body.action))) {
      const uuid = (value: unknown) => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text(value, 40)) ? text(value, 40) : null);
      const date = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(text(value, 10)) ? text(value, 10) : null);
      const actor = { p_actor_id: decoded.uid };
      // Every permission, approval and subscription check lives in the database functions.
      const calls: Record<string, () => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>> = {
        'clinic-patients': () => supabase.rpc('clinic_list_patients', { ...actor, p_search: text(body.search, 120) }),
        'clinic-patient': () => supabase.rpc('clinic_get_patient', { ...actor, p_patient_id: uuid(body.patient_id) }),
        'clinic-save-patient': () => supabase.rpc('clinic_save_patient', {
          ...actor, p_patient_id: uuid(body.patient_id),
          p_data: pick(body.data, { full_name: 120, birth_date: 10, sex: 6, phone: 32, email: 160, address: 300, allergies: 1000, chronic_conditions: 1000, medical_history: 3000 }),
        }),
        'clinic-appointments': () => supabase.rpc('clinic_list_appointments', { ...actor, p_from: date(body.from), p_to: date(body.to) }),
        'clinic-save-appointment': () => supabase.rpc('clinic_save_appointment', {
          ...actor, p_id: uuid(body.id), p_patient_id: uuid(body.patient_id), p_member_id: uuid(body.member_id),
          p_date: date(body.date), p_time: /^\d{2}:\d{2}$/.test(text(body.time, 5)) ? text(body.time, 5) : null, p_reason: text(body.reason, 300),
        }),
        'clinic-appointment-status': () => supabase.rpc('clinic_set_appointment_status', { ...actor, p_id: uuid(body.id), p_status: text(body.status, 12) }),
        'clinic-stats': () => supabase.rpc('clinic_get_stats', actor),
        'clinic-consultations': () => supabase.rpc('clinic_list_consultations', actor),
        'clinic-consultation': () => supabase.rpc('clinic_get_consultation', { ...actor, p_id: uuid(body.id) }),
        'clinic-save-consultation': () => {
          const data = body.data && typeof body.data === 'object' ? body.data as Record<string, unknown> : {};
          return supabase.rpc('clinic_save_consultation', {
            ...actor, p_id: uuid(body.id), p_patient_id: uuid(body.patient_id), p_appointment_id: uuid(body.appointment_id),
            p_close: body.close === true,
            p_data: {
              ...pick(data, { symptoms: 3000, examination: 3000, observations: 3000, diagnosis: 2000, report: 5000, lab_requests: 1500, radiology_requests: 1500 }),
              prescription: (Array.isArray(data.prescription) ? data.prescription.slice(0, 30) : [])
                .map((line) => pick(line, { medicine: 120, dosage: 120, frequency: 120, duration: 120 })),
            },
          });
        },
      };
      const rpc = await calls[String(body.action)]();
      if (rpc.error) {
        const code = String(rpc.error.code);
        if (code === '42501' && String(body.action).includes('consultation')) {
          return jsonResponse({ error: 'الاستشارات والوصفات متاحة للأطباء والمدير التقني فقط. حساب مالك العيادة لا يطّلع على السجلات الطبية حفاظاً على سرية المرضى.' }, 403);
        }
        if (code === '42501') return forbidden();
        if (code === 'P0001') return jsonResponse({ error: 'التجربة أو الاشتراك غير ساريين.' }, 402);
        if (code === 'P0002') return jsonResponse({ error: 'العنصر غير موجود في عيادتك.' }, 404);
        if (code === '23P01') return jsonResponse({ error: 'للطبيب موعد آخر في هذا الوقت.' }, 409);
        if (code === 'CL001') return jsonResponse({ error: 'الوقت خارج ساعات عمل الطبيب.' }, 409);
        if (['22023', '23514', '22007', '22008', '22P02'].includes(code)) {
          return jsonResponse({ error: 'إحدى القيم غير صالحة. تأكد من الاسم والتاريخ والوقت.' }, 400);
        }
        return rpcFailure(rpc.error);
      }
      return jsonResponse({ ok: true, result: rpc.data ?? null });
    }

    if (['clinic-finance', 'clinic-finance-action', 'clinic-inventory', 'clinic-inventory-action'].includes(String(body.action))) {
      const action = String(body.action);
      const data = body.data && typeof body.data === 'object' ? body.data : {};
      if (JSON.stringify(data).length > 12000) return jsonResponse({ error: 'بيانات الطلب كبيرة جداً.' }, 400);
      const actor = { p_actor_id: decoded.uid };
      const change = { ...actor, p_action: text(body.operation, 30), p_data: data };
      // Roles, subscription, amounts and quantities are all checked inside the database functions.
      const rpc = action === 'clinic-finance'
        ? await supabase.rpc('clinic_get_finance', { ...actor, p_month: /^\d{4}-\d{2}$/.test(text(body.month, 7)) ? `${text(body.month, 7)}-01` : null })
        : action === 'clinic-inventory'
          ? await supabase.rpc('clinic_get_inventory', actor)
          : await supabase.rpc(action === 'clinic-finance-action' ? 'clinic_finance_action' : 'clinic_inventory_action', change);
      if (rpc.error) {
        const code = String(rpc.error.code);
        if (code === '42501') return forbidden();
        if (code === 'P0001') return jsonResponse({ error: 'التجربة أو الاشتراك غير ساريين.' }, 402);
        if (code === 'P0002') return jsonResponse({ error: 'العنصر غير موجود في عيادتك.' }, 404);
        if (code === '23505') return jsonResponse({ error: 'يوجد عنصر بهذا الاسم.' }, 409);
        if (code === 'CL002') return jsonResponse({ error: 'المبلغ يتجاوز المتبقي على الفاتورة.' }, 409);
        if (code === 'CL003') return jsonResponse({ error: 'ألغِ دفعات الفاتورة أولاً.' }, 409);
        if (code === 'CL004') return jsonResponse({ error: 'الكمية المتوفرة غير كافية.' }, 409);
        if (['22023', '23514', '23502', '22003', '22007', '22008', '22P02'].includes(code)) {
          return jsonResponse({ error: 'إحدى القيم غير صالحة. راجع الحقول وأعد المحاولة.' }, 400);
        }
        return rpcFailure(rpc.error);
      }
      return jsonResponse({ ok: true, result: rpc.data ?? null });
    }

    if (body.action === 'clinic-patient-link') {
      const patientId = text(body.patient_id, 40);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(patientId)) return jsonResponse({ error: 'إحدى القيم غير صالحة.' }, 400);
      // Role, ownership, consent cooldown and daily limit are all checked inside the database function.
      const { data, error } = await supabase.rpc('clinic_patient_link', {
        p_actor_id: decoded.uid, p_patient_id: patientId, p_action: text(body.operation, 10), p_code: text(body.code, 40),
      });
      if (error) {
        const code = String(error.code);
        if (code === '42501') return forbidden();
        if (code === 'P0001') return jsonResponse({ error: 'التجربة أو الاشتراك غير ساريين.' }, 402);
        if (code === 'P0002') return jsonResponse({ error: 'العنصر غير موجود في عيادتك.' }, 404);
        if (code === 'CL006') return jsonResponse({ error: 'لا يوجد حساب مريض بهذا الكود.' }, 404);
        if (code === 'CL005') return jsonResponse({ error: 'رفض المريض الربط مؤخراً. أعد المحاولة بعد أسبوع.' }, 409);
        if (code === '23505') return jsonResponse({ error: 'هذا الملف أو هذا الحساب مرتبط أو بانتظار الموافقة.' }, 409);
        if (code === '54000') return jsonResponse({ error: 'بلغت العيادة الحد اليومي لطلبات الربط.' }, 429);
        if (code === '22023') return jsonResponse({ error: 'كود المريض غير صالح.' }, 400);
        return rpcFailure(error);
      }
      return jsonResponse({ ok: true, result: data });
    }

    if (body.action === 'clinic-exam-requests') {
      const consultationId = text(body.consultation_id, 40);
      const data = body.data && typeof body.data === 'object' ? body.data : {};
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(consultationId) || JSON.stringify(data).length > 6000) {
        return jsonResponse({ error: 'إحدى القيم غير صالحة.' }, 400);
      }
      // Who may read or send, the patient link and the provider are all checked inside the database function.
      const { data: result, error } = await supabase.rpc('clinic_exam_requests_action', {
        p_actor_id: decoded.uid, p_consultation_id: consultationId, p_action: text(body.operation, 10), p_data: data,
      });
      if (error) {
        const code = String(error.code);
        if (code === '42501') return forbidden();
        if (code === 'P0001') return jsonResponse({ error: 'التجربة أو الاشتراك غير ساريين.' }, 402);
        if (code === 'P0002') return jsonResponse({ error: 'العنصر غير موجود في عيادتك.' }, 404);
        if (code === 'CL007') return jsonResponse({ error: 'حساب المريض غير مرتبط.' }, 409);
        if (code === '54000') return jsonResponse({ error: 'بلغت العيادة الحد اليومي للطلبات.' }, 429);
        if (['22023', '23514', '22P02'].includes(code)) return jsonResponse({ error: 'إحدى القيم غير صالحة. اختر المنفّذ واكتب الفحوصات.' }, 400);
        return rpcFailure(error);
      }
      return jsonResponse({ ok: true, result });
    }

    if (body.action === 'clinic-bookings') {
      const data = body.data && typeof body.data === 'object' ? body.data : {};
      if (JSON.stringify(data).length > 2000) return jsonResponse({ error: 'إحدى القيم غير صالحة.' }, 400);
      // Front desk role, subscription, working hours and overlaps are all checked inside the database.
      const { data: result, error } = await supabase.rpc('clinic_booking_action', {
        p_actor_id: decoded.uid, p_action: text(body.operation, 10), p_data: data,
      });
      if (error) {
        const code = String(error.code);
        if (code === '42501') return forbidden();
        if (code === 'P0001') return jsonResponse({ error: 'التجربة أو الاشتراك غير ساريين.' }, 402);
        if (code === 'P0002') return jsonResponse({ error: 'العنصر غير موجود في عيادتك.' }, 404);
        if (code === '23P01') return jsonResponse({ error: 'للطبيب موعد آخر في هذا الوقت.' }, 409);
        if (code === 'CL001') return jsonResponse({ error: 'الوقت خارج ساعات عمل الطبيب.' }, 409);
        if (code === '23505') return jsonResponse({ error: 'هذا الملف مرتبط بحساب آخر.' }, 409);
        if (['22023', '23514', '22007', '22008', '22P02', '23502'].includes(code)) {
          return jsonResponse({ error: 'إحدى القيم غير صالحة. اختر الطبيب والتاريخ والساعة.' }, 400);
        }
        return rpcFailure(error);
      }
      return jsonResponse({ ok: true, result });
    }

    if (body.action === 'send-notice') {
      const { error } = await supabase.rpc('facility_send_notice', {
        p_actor_id: decoded.uid, p_recipient_code: text(body.recipient_code, 40),
        p_title: text(body.title, 120), p_message: text(body.message, 500),
      });
      if (error) {
        if (error.code === 'P0002') return jsonResponse({ error: 'الكود غير مسجّل في Doctor DZ أو الحساب غير مفعّل.' }, 404);
        if (error.code === '54000') return jsonResponse({ error: 'بلغت الحد اليومي لإرسال الإشعارات (20).' }, 429);
        if (error.code === '22023') return jsonResponse({ error: 'تحقق من الكود وعنوان الرسالة ونصها.' }, 400);
        return rpcFailure(error);
      }
      return jsonResponse({ ok: true });
    }
    if (body.action === 'set-visibility') {
      const { error } = await supabase.rpc('facility_set_directory_visibility', { p_owner_id: ownerId, p_visible: body.visible === true });
      if (error) return rpcFailure(error);
      return jsonResponse({ ok: true });
    }
    if (body.action === 'set-location') {
      const latitude = Number(body.latitude);
      const longitude = Number(body.longitude);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return jsonResponse({ error: 'إحداثيات غير صالحة.' }, 400);
      const { error } = await supabase.rpc('facility_set_location', { p_owner_id: ownerId, p_latitude: latitude, p_longitude: longitude });
      if (error) {
        if (error.code === '22023') return jsonResponse({ error: 'الإحداثيات خارج الجزائر.' }, 400);
        return rpcFailure(error);
      }
      return jsonResponse({ ok: true });
    }
    if (body.action === 'publish-logo') {
      const { data: prepared, error: prepareError } = await supabase.rpc('facility_prepare_public_logo', { p_owner_id: ownerId });
      if (prepareError) return rpcFailure(prepareError);
      const { data: blob, error: downloadError } = await supabase.storage.from(BUCKET).download(prepared.logo_path as string);
      if (downloadError || !blob) return jsonResponse({ error: 'تعذر قراءة الشعار.' }, 500);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const detected = detectFile(bytes);
      if (!detected || detected.extension === 'pdf') return jsonResponse({ error: 'الشعار: JPG أو PNG فقط.' }, 400);
      const extension = detected.extension === 'png' ? 'png' : 'jpg';
      const publicPath = `${prepared.facility_id}/logo.${extension}`;
      const stale = `${prepared.facility_id}/logo.${extension === 'png' ? 'jpg' : 'png'}`;
      const { error: uploadError } = await supabase.storage.from('facility-media')
        .upload(publicPath, bytes, { contentType: detected.contentType, upsert: true, cacheControl: '300' });
      if (uploadError) return jsonResponse({ error: 'تعذر نشر الشعار.' }, 500);
      await supabase.storage.from('facility-media').remove([stale]);
      const { error } = await supabase.rpc('facility_set_public_logo', { p_owner_id: ownerId, p_path: publicPath });
      if (error) return rpcFailure(error);
      return jsonResponse({ ok: true });
    }

    if (body.action === 'staff-list' || body.action === 'staff-invite' || body.action === 'staff-revoke') {
      if (!allow('staff.manage')) return forbidden();
      const rpc = body.action === 'staff-list'
        ? await supabase.rpc('facility_list_staff', { p_actor_id: decoded.uid })
        : body.action === 'staff-invite'
          ? await supabase.rpc('facility_create_staff_invite', { p_actor_id: decoded.uid, p_email: text(body.email, 254), p_role: text(body.role, 40) })
          : await supabase.rpc('facility_revoke_staff', {
            p_actor_id: decoded.uid,
            p_member_id: /^[0-9a-f-]{36}$/i.test(text(body.member_id, 40)) ? text(body.member_id, 40) : null,
            p_invite_id: /^[0-9a-f-]{36}$/i.test(text(body.invite_id, 40)) ? text(body.invite_id, 40) : null,
          });
      if (rpc.error) {
        if (rpc.error.code === '23505') return jsonResponse({ error: 'هذا الموظف مرتبط بالمؤسسة بالفعل.' }, 409);
        return rpcFailure(rpc.error);
      }
      return jsonResponse({ ok: true, ...(body.action === 'staff-list' ? { staff: rpc.data } : {}), ...(body.action === 'staff-invite' ? { invite: rpc.data } : {}) });
    }

    if (body.action === 'get') {
      const { data, error } = await supabase.rpc('get_my_facility', { p_owner_id: ownerId, p_facility_type: facilityType });
      if (error) return rpcFailure(error);
      const { data: codeRow } = await supabase.from('profiles').select('professional_code').eq('user_id', ownerId).maybeSingle();
      return jsonResponse({ ok: true, ...data, account_code: codeRow?.professional_code ?? null, my_role: ownerAccount ? 'institution_owner' : null, my_permissions: permissions });
    }
    if (body.action === 'billing') {
      const { data, error } = await supabase.rpc('get_facility_billing', { p_owner_id: ownerId });
      if (error) return rpcFailure(error);
      return jsonResponse({ ok: true, billing: data });
    }
    if (body.action === 'update-profile' || body.action === 'set-services') {
      const isClinic = facilityType === 'clinic_private';
      const profileLimits: Record<string, number> = {
        description: 1500, phone: 32, phone_secondary: 32, contact_email: 160,
        website: 200, working_hours: 500, other_services: 500,
      };
      let profile: Record<string, unknown> = pick(body.data, profileLimits);
      if (!isClinic && body.action === 'update-profile') {
        const input = body.data && typeof body.data === 'object' ? body.data as Record<string, unknown> : {};
        const counts = pick(input, { bed_capacity: 6, room_count: 6, building_count: 5 });
        profile = {
          ...profile, ...counts, technical_platform: text(input.technical_platform, 500),
          has_emergency: input.has_emergency === true, has_operating_theatre: input.has_operating_theatre === true,
        };
      }
      const codes = Array.isArray(body.codes)
        ? body.codes.filter((code): code is string => typeof code === 'string' && /^[a-z0-9_]{2,60}$/.test(code)).slice(0, 40)
        : [];
      const prefix = isClinic ? 'clinic' : 'hospital';
      const result = body.action === 'update-profile'
        ? await supabase.rpc(isClinic ? 'clinic_update_operational_profile' : 'hospital_update_operational_profile', { p_owner_id: ownerId, p_data: profile })
        : await supabase.rpc(`${prefix}_set_services`, { p_owner_id: ownerId, p_codes: codes });
      if (result.error) {
        if (result.error.message === 'SUBSCRIPTION_REQUIRED') {
          return jsonResponse({ error: 'انتهت التجربة أو الاشتراك. جدّد الاشتراك لتعديل بيانات العيادة.' }, 402);
        }
        return rpcFailure(result.error);
      }
      return jsonResponse({ ok: true });
    }
    if (body.action === 'save-draft') {
      const draft = cleanDraft(body.data);
      const invalid = validateDraft(draft);
      if (invalid) return jsonResponse({ error: invalid }, 400);
      const { error } = await supabase.rpc('save_facility_draft', {
        p_owner_id: ownerId, p_facility_type: facilityType, p_data: draft,
      });
      if (error) return rpcFailure(error);
      return jsonResponse({ ok: true });
    }
    if (body.action === 'remove-document') {
      const documentId = text(body.document_id, 40);
      if (!/^[0-9a-f-]{36}$/i.test(documentId)) return jsonResponse({ error: 'معرّف الوثيقة غير صالح.' }, 400);
      const { data: path, error } = await supabase.rpc('remove_facility_document', {
        p_owner_id: ownerId, p_document_id: documentId,
      });
      if (error) return rpcFailure(error);
      if (typeof path === 'string') await supabase.storage.from(BUCKET).remove([path]);
      return jsonResponse({ ok: true });
    }
    if (body.action === 'submit') {
      const { data, error } = await supabase.rpc('submit_facility_for_review', { p_owner_id: ownerId });
      if (error) return rpcFailure(error);
      return jsonResponse({ ok: true, ...data });
    }
    if (body.action === 'mark-notifications-read') {
      const { error } = await supabase.rpc('mark_facility_notifications_read', { p_owner_id: ownerId });
      if (error) return rpcFailure(error);
      return jsonResponse({ ok: true });
    }
    return jsonResponse({ error: 'إجراء غير معروف.' }, 400);
  } catch (error) {
    if (error instanceof Response) return jsonResponse({ error: await error.text() }, error.status);
    console.error('facility-registration failed', error);
    return jsonResponse({ error: 'تعذر تنفيذ العملية.' }, 500);
  }
});
