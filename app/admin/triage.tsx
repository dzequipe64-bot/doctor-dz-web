export type TriageFlag = { severity: 'ok' | 'warn' | 'block'; reasons: string[] };
export type TriageSummary = { total: number; ok: number; warn: number; block: number };

const palette: Record<TriageFlag['severity'], { label: string; color: string; background: string; border: string }> = {
  ok: { label: 'لا ملاحظات آلية', color: '#166534', background: '#f0fdf4', border: '#bbf7d0' },
  warn: { label: 'يحتاج انتباهاً', color: '#92400e', background: '#fffbeb', border: '#fde68a' },
  block: { label: 'لا تعتمده قبل المراجعة', color: '#991b1b', background: '#fef2f2', border: '#fecaca' },
};

// Automatic pre-check result for a request waiting for a human decision. It guides the reviewer
// only: approving or rejecting always stays a manual action.
export function TriageNote({ flag }: { flag: TriageFlag | null | undefined }) {
  if (!flag) return null;
  const tone = palette[flag.severity];
  return (
    <div
      role="note"
      style={{ margin: '10px 0', padding: '10px 12px', borderRadius: 12, border: `1px solid ${tone.border}`, background: tone.background, color: tone.color, fontSize: 13, lineHeight: 1.8 }}
    >
      <strong>فحص آلي: {tone.label}</strong>
      {flag.reasons.length > 0 && <ul style={{ margin: '4px 0 0', paddingInlineStart: 18 }}>{flag.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>}
      <div style={{ opacity: 0.8 }}>الفحص لا يتحقق من صحة الوثيقة نفسها؛ افتحها وراجعها قبل القرار.</div>
    </div>
  );
}
