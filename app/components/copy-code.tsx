'use client';

import { useState } from 'react';

/** A code in a monospace box with a copy button. Falls back to selecting the text when the clipboard is blocked. */
export function CopyCode({ code, label, copyLabel = 'نسخ', copiedLabel = 'تم النسخ' }: { code: string; label: string; copyLabel?: string; copiedLabel?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      const range = document.createRange();
      const node = document.getElementById('copy-code-' + code);
      if (node) {
        range.selectNodeContents(node);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-sky-100 bg-sky-50 px-4 py-3">
      <span className="text-sm font-bold text-slate-600">{label}</span>
      <code id={'copy-code-' + code} dir="ltr" className="select-all break-all font-mono text-base font-black tracking-wide text-brand-deep">{code}</code>
      <button type="button" onClick={() => void copy()} aria-live="polite"
        className="focus-ring min-h-9 rounded-full border border-sky-200 bg-white px-4 text-sm font-bold text-brand-dark">
        {copied ? copiedLabel : copyLabel}
      </button>
    </div>
  );
}
