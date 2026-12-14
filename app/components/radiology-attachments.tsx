'use client';

import { useCallback, useEffect, useState } from 'react';
import { getAuth } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { invokeFirebaseFunction, requireSupabaseClient } from '@/lib/supabase';

export type RadiologyAttachment = {
  id: string;
  order_id: string;
  file_name: string;
  content_type: string;
  size_bytes: number;
  created_at: string;
};

type Translate = (french: string, arabic: string) => string;
const arabicOnly: Translate = (_french, arabic) => arabic;

export function useRadiologyAttachments(enabled: boolean) {
  const [attachments, setAttachments] = useState<RadiologyAttachment[]>([]);
  const reload = useCallback(async () => {
    const { data, error } = await requireSupabaseClient().rpc('get_radiology_order_attachments');
    // Without migration 044 the orders still work, only without files.
    if (!error && Array.isArray(data)) setAttachments(data as RadiologyAttachment[]);
  }, []);
  useEffect(() => {
    if (enabled) void reload();
  }, [enabled, reload]);
  return { attachments, reload };
}

async function callFunction(body: FormData | { action: string; attachment_id: string }) {
  const app = getFirebaseApp();
  const { data, error } = await invokeFirebaseFunction(app ? getAuth(app).currentUser : null, 'radiology-attachments', { body });
  if (error) {
    const details = error.context instanceof Response
      ? await error.context.json().catch(() => null) as { error?: string } | null
      : null;
    throw new Error(details?.error ?? error.message);
  }
  return data as { signed_url?: string };
}

export function RadiologyAttachments({
  orderId,
  files,
  canEdit = false,
  onChange,
  translate = arabicOnly,
}: {
  orderId: string;
  files: RadiologyAttachment[];
  canEdit?: boolean;
  onChange?: () => void | Promise<void>;
  translate?: Translate;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const own = files.filter((file) => file.order_id === orderId);
  if (!canEdit && own.length === 0) return null;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : translate('Action impossible.', 'تعذر تنفيذ العملية.'));
    } finally {
      setBusy(false);
    }
  };

  const open = (file: RadiologyAttachment) => run(async () => {
    const { signed_url: url } = await callFunction({ action: 'download', attachment_id: file.id });
    if (url) window.location.assign(url);
  });

  const remove = (file: RadiologyAttachment) => run(async () => {
    await callFunction({ action: 'remove', attachment_id: file.id });
    await onChange?.();
  });

  const upload = (file: File) => run(async () => {
    if (file.size > 10 * 1024 * 1024) throw new Error(translate('Le fichier dépasse 10 Mo.', 'حجم الملف أكبر من 10 ميغابايت.'));
    const body = new FormData();
    body.set('order_id', orderId);
    body.set('file', file);
    await callFunction(body);
    await onChange?.();
  });

  return (
    <div className="mt-3 rounded-xl border border-sky-100 bg-sky-50/60 p-4">
      <strong className="text-sm text-brand-deep">{translate('Pièces jointes', 'المرفقات')}</strong>
      {own.length > 0 && (
        <ul className="mt-2 space-y-2">
          {own.map((file) => (
            <li key={file.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="min-w-0 break-all text-slate-700" dir="auto">
                {file.file_name} <span className="text-xs text-slate-500" dir="ltr">({Math.max(1, Math.round(file.size_bytes / 1024))} KB)</span>
              </span>
              <span className="flex gap-3">
                <button type="button" onClick={() => void open(file)} disabled={busy} className="focus-ring text-xs font-bold text-brand-dark underline disabled:opacity-50">{translate('Télécharger', 'تنزيل')}</button>
                {canEdit && <button type="button" onClick={() => { if (window.confirm(translate('Supprimer ce fichier ?', 'حذف هذا الملف؟'))) void remove(file); }} disabled={busy} className="focus-ring text-xs font-bold text-rose-700 underline disabled:opacity-50">{translate('Supprimer', 'حذف')}</button>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <label className="mt-3 block text-xs text-slate-600">
          <span className="mb-1 block font-bold">{busy ? translate('Envoi…', 'جارٍ المعالجة…') : translate('Ajouter un PDF ou une image (10 Mo max.)', 'أضف ملف PDF أو صورة (حتى 10 ميغابايت)')}</span>
          <input
            type="file"
            accept="application/pdf,image/jpeg,image/png"
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void upload(file);
            }}
            className="block w-full text-xs"
          />
        </label>
      )}
      {error && <p role="alert" className="mt-2 text-xs font-bold text-rose-700">{error}</p>}
    </div>
  );
}
