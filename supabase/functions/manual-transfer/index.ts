import { authorizeRequest, handleOptions, jsonResponse } from '../_shared/platform.ts';

declare const Deno: {
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const maxProofBytes = 5 * 1024 * 1024;
const acceptedTypes = new Set(['application/pdf', 'image/jpeg', 'image/png']);

function isValidProof(file: File) {
  return file.size > 0 && file.size <= maxProofBytes && acceptedTypes.has(file.type);
}

async function hasExpectedSignature(file: File) {
  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (file.type === 'application/pdf') return new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-';
  if (file.type === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
}

async function getStatus(userId: string, supabase: Awaited<ReturnType<typeof authorizeRequest>>['supabase']) {
  const { data: submission, error } = await supabase
    .from('manual_payment_submissions')
    .select('id, payment_attempt_id, status, review_reason, submitted_at')
    .eq('user_id', userId)
    .order('submitted_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return jsonResponse({ error: 'تعذر تحميل حالة طلب الدفع.' }, 500);
  if (!submission) return jsonResponse({ submission: null, active_subscription: null });

  const { data: attempt, error: attemptError } = await supabase
    .from('payment_attempts')
    .select('plan_id, amount_dzd')
    .eq('id', submission.payment_attempt_id)
    .eq('user_id', userId)
    .maybeSingle();
  if (attemptError || !attempt) return jsonResponse({ error: 'تعذر تحميل تفاصيل طلب الدفع.' }, 500);
  const { data: plan, error: planError } = await supabase
    .from('subscription_plans')
    .select('name')
    .eq('id', attempt.plan_id)
    .maybeSingle();
  if (planError || !plan) return jsonResponse({ error: 'تعذر تحميل بيانات الخطة.' }, 500);

  let activeSubscription = null;
  if (submission.status === 'approved') {
    const { data, error: subscriptionError } = await supabase
      .from('subscriptions')
      .select('status, ends_at')
      .eq('payment_attempt_id', submission.payment_attempt_id)
      .maybeSingle();
    if (subscriptionError) return jsonResponse({ error: 'تعذر تحميل حالة الاشتراك.' }, 500);
    activeSubscription = data;
  }
  return jsonResponse({
    submission: { ...submission, amount_dzd: attempt.amount_dzd, plan_name: plan.name },
    active_subscription: activeSubscription,
  });
}

async function submit(request: Request, userId: string, supabase: Awaited<ReturnType<typeof authorizeRequest>>['supabase']) {
  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(contentLength) && contentLength > maxProofBytes + 64 * 1024) {
    return jsonResponse({ error: 'حجم الطلب يتجاوز الحد الأقصى البالغ ٥ ميغابايت.' }, 413);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonResponse({ error: 'أرسل بيانات الطلب بصيغة النموذج المدعومة.' }, 400);
  }
  const planId = form.get('plan_id');
  const proof = form.get('proof');
  if (typeof planId !== 'string' || !/^[0-9a-f-]{36}$/i.test(planId) || !(proof instanceof File)) {
    return jsonResponse({ error: 'اختر خطة وأرفق إثبات التحويل.' }, 400);
  }
  if (!isValidProof(proof)) {
    return jsonResponse({ error: 'يُقبل إثبات PDF أو صورة JPG/PNG بحجم لا يتجاوز ٥ ميغابايت.' }, 400);
  }
  if (!(await hasExpectedSignature(proof))) {
    return jsonResponse({ error: 'محتوى الملف لا يطابق نوعه المعلن.' }, 400);
  }

  const extension = proof.type === 'application/pdf' ? 'pdf' : proof.type === 'image/jpeg' ? 'jpg' : 'png';
  const path = `${userId}/${crypto.randomUUID()}.${extension}`;
  const { error: uploadError } = await supabase.storage
    .from('manual-payment-proofs')
    .upload(path, proof, { contentType: proof.type, upsert: false });
  if (uploadError) return jsonResponse({ error: 'تعذر حفظ إثبات التحويل بأمان. حاول مجدداً.' }, 500);

  const { data: submissionId, error: submitError } = await supabase.rpc('submit_manual_payment', {
    p_user_id: userId,
    p_plan_id: planId,
    p_proof_path: path,
  });
  if (submitError || !submissionId) {
    const { error: cleanupError } = await supabase.storage.from('manual-payment-proofs').remove([path]);
    if (cleanupError) console.error('Unable to remove orphaned manual payment proof', cleanupError.message);
    const duplicate = submitError?.code === '23505';
    const unavailable = submitError?.code === 'P0002';
    return jsonResponse({
      error: duplicate
        ? 'لديك طلب دفع قيد المراجعة بالفعل.'
        : unavailable
          ? 'الخطة غير متاحة حالياً.'
          : submitError?.message?.includes('فئة حسابك')
            ? 'هذه الخطة غير متاحة لفئة حسابك.'
            : submitError?.message?.includes('نشطاً')
              ? 'يجب أن يكون الحساب نشطاً لإرسال طلب الاشتراك.'
              : 'تعذر تسجيل طلب الدفع.',
    }, duplicate ? 409 : unavailable ? 404 : 400);
  }
  return jsonResponse({ ok: true, submission_id: submissionId, status: 'pending' }, 201);
}

Deno.serve(async (request) => {
  const preflight = await handleOptions(request);
  if (preflight) return preflight;

  try {
    const context = await authorizeRequest(request);
    if (!['patient', 'doctor', 'lab', 'pharmacy', 'radiology'].includes(context.decoded.app_role)) {
      return jsonResponse({ error: 'نوع الحساب غير مؤهل لاستخدام هذه الخدمة.' }, 403);
    }

    const contentType = request.headers.get('content-type') ?? '';
    if (contentType.includes('multipart/form-data')) {
      return await submit(request, context.decoded.uid, context.supabase);
    }
    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: 'بيانات الطلب غير صالحة.' }, 400);
    }
    if (body.action === 'status') return await getStatus(context.decoded.uid, context.supabase);
    return jsonResponse({ error: 'العملية المطلوبة غير معروفة.' }, 400);
  } catch (error) {
    if (error instanceof Response) return jsonResponse({ error: await error.text() }, error.status);
    console.error('Manual transfer request failed', error);
    return jsonResponse({ error: 'تعذر إكمال طلب التحويل اليدوي.' }, 500);
  }
});
