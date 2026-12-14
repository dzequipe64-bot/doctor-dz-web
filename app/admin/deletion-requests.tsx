'use client';

import { useCallback, useEffect, useState } from 'react';

type DeletionRequest = {
  user_id: string;
  reason: string;
  requested_at: string;
  profile: { full_name: string; email: string | null; category: string } | null;
};

export default function DeletionRequests({ invoke }: { invoke: (body: Record<string, unknown>) => Promise<unknown> }) {
  const [requests, setRequests] = useState<DeletionRequest[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const data = await invoke({ action: 'deletion-requests' }) as { requests: DeletionRequest[] };
      setRequests(data.requests);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحميل طلبات الحذف.');
    }
  }, [invoke]);

  useEffect(() => {
    void load();
  }, [load]);

  const complete = async (request: DeletionRequest) => {
    const name = request.profile?.full_name ?? request.user_id;
    if (!window.confirm(`حذف حساب «${name}» نهائياً؟ لا يمكن التراجع.`)) return;
    setBusy(request.user_id);
    setError('');
    try {
      await invoke({ action: 'complete-deletion', user_id: request.user_id });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر حذف الحساب.');
    }
    await load();
    setBusy('');
  };

  return (
    <section className="admin-panel admin-full-panel">
      <div className="admin-panel-heading"><div><span className="admin-section-index">حقوق المستخدمين</span><h2>طلبات حذف الحسابات</h2></div><span className="admin-quiet-chip">{requests.length}</span></div>
      {error && <p role="alert" className="admin-monitor-note">{error}</p>}
      {requests.length ? (
        <div className="admin-user-list">
          {requests.map((request) => (
            <article className="admin-user-row" key={request.user_id}>
              <div className="admin-user-main">
                <strong>{request.profile?.full_name ?? 'حساب'}</strong>
                <span>{request.profile?.email ?? 'لا يوجد بريد'} · {new Date(request.requested_at).toLocaleDateString('ar-DZ-u-nu-latn')}{request.reason ? ` · ${request.reason}` : ''}</span>
              </div>
              <button type="button" className="admin-reject small" disabled={busy !== ''} onClick={() => void complete(request)}>{busy === request.user_id ? 'جارٍ الحذف…' : 'تنفيذ الحذف'}</button>
            </article>
          ))}
        </div>
      ) : <p className="admin-monitor-note">لا توجد طلبات حذف معلّقة.</p>}
    </section>
  );
}
