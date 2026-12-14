'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { requireSupabaseClient } from '@/lib/supabase';
import { tx, useRadiologyWorkspace } from '../workspace';

type Supply = {
  id: string;
  name: string;
  category: string;
  unit: string;
  stock_quantity: number;
  minimum_quantity: number;
  status: 'active' | 'inactive';
  low_stock: boolean;
};

type MovementType = 'in' | 'out' | 'adjustment';

export default function RadiologySuppliesPage() {
  const workspace = useRadiologyWorkspace();
  const { locale } = workspace;
  const [supplies, setSupplies] = useState<Supply[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<Supply | null>(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [unit, setUnit] = useState('');
  const [stock, setStock] = useState('0');
  const [minimum, setMinimum] = useState('0');
  const [status, setStatus] = useState<'active' | 'inactive'>('active');
  const [movementSupply, setMovementSupply] = useState<Supply | null>(null);
  const [movementType, setMovementType] = useState<MovementType>('in');
  const [movementQuantity, setMovementQuantity] = useState('');
  const [movementReason, setMovementReason] = useState('');

  async function loadSupplies() {
    setLoading(true);
    setError('');
    try {
      const { data, error: requestError } = await requireSupabaseClient().rpc('get_radiology_supplies');
      if (requestError) throw new Error(requestError.message);
      setSupplies(Array.isArray(data) ? data as Supply[] : []);
    } catch (caught) {
      setSupplies([]);
      setError(caught instanceof Error
        ? caught.message
        : tx(locale, 'Impossible de charger les stocks.', 'تعذر تحميل المخزون.'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (workspace.profile) void loadSupplies();
  }, [workspace.profile]);

  function beginEdit(supply?: Supply) {
    setEditing(supply ?? null);
    setName(supply?.name ?? '');
    setCategory(supply?.category ?? '');
    setUnit(supply?.unit ?? '');
    setStock(String(supply?.stock_quantity ?? 0));
    setMinimum(String(supply?.minimum_quantity ?? 0));
    setStatus(supply?.status ?? 'active');
    setEditorOpen(true);
  }

  async function submitSupply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const stockNumber = Number(stock);
      const minimumNumber = Number(minimum);
      if (!Number.isFinite(stockNumber) || stockNumber < 0 || !Number.isFinite(minimumNumber) || minimumNumber < 0) {
        throw new Error(tx(locale, 'Les quantités doivent être positives.', 'يجب أن تكون الكميات موجبة.'));
      }
      const supabase = requireSupabaseClient();
      const result = editing
        ? await supabase.rpc('update_radiology_supply', {
            p_supply_id: editing.id,
            p_name: name.trim(),
            p_category: category.trim(),
            p_unit: unit.trim(),
            p_minimum_quantity: minimumNumber,
            p_status: status,
          })
        : await supabase.rpc('create_radiology_supply', {
            p_name: name.trim(),
            p_category: category.trim(),
            p_unit: unit.trim(),
            p_stock_quantity: stockNumber,
            p_minimum_quantity: minimumNumber,
            p_status: status,
          });
      if (result.error) throw new Error(result.error.message);
      setEditorOpen(false);
      setEditing(null);
      setName('');
      setCategory('');
      setUnit('');
      setStock('0');
      setMinimum('0');
      setStatus('active');
      setMessage(tx(locale, 'Mouvement enregistré.', 'تم تسجيل المستلزم.'));
      await loadSupplies();
    } catch (caught) {
      setError(caught instanceof Error
        ? caught.message
        : tx(locale, 'Impossible d’enregistrer le stock.', 'تعذر حفظ المخزون.'));
    } finally {
      setBusy(false);
    }
  }

  function openMovement(supply: Supply, type: MovementType) {
    setMovementSupply(supply);
    setMovementType(type);
    setMovementQuantity(type === 'adjustment' ? String(supply.stock_quantity) : '');
    setMovementReason('');
  }

  async function submitMovement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!movementSupply) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const quantity = Number(movementQuantity);
      if (!Number.isFinite(quantity) || quantity < 0 || (movementType !== 'adjustment' && quantity <= 0)) {
        throw new Error(tx(locale, 'Quantité invalide.', 'كمية غير صالحة.'));
      }
      if (movementType === 'out' && quantity > movementSupply.stock_quantity) {
        throw new Error(tx(locale, 'Stock insuffisant pour cette sortie.', 'المخزون غير كافٍ لهذه الكمية الصادرة.'));
      }
      const { error: requestError } = await requireSupabaseClient().rpc('record_radiology_supply_movement', {
        p_supply_id: movementSupply.id,
        p_movement_type: movementType,
        p_quantity: quantity,
        p_reason: movementReason.trim() || null,
      });
      if (requestError) throw new Error(requestError.message);
      setMovementSupply(null);
      setMovementQuantity('');
      setMovementReason('');
      setMessage(tx(locale, 'Mouvement enregistré.', 'تم تسجيل حركة المخزون.'));
      await loadSupplies();
    } catch (caught) {
      setError(caught instanceof Error
        ? caught.message
        : tx(locale, 'Impossible d’enregistrer le mouvement.', 'تعذر تسجيل الحركة.'));
    } finally {
      setBusy(false);
    }
  }

  const lowCount = supplies.filter((supply) => supply.low_stock).length;
  const totalUnits = supplies.reduce((sum, supply) => sum + (Number.isFinite(supply.stock_quantity) ? supply.stock_quantity : 0), 0);

  return (
    <div dir={locale === 'ar' ? 'rtl' : 'ltr'} lang={locale} className="space-y-6">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-sky-800">
            {tx(locale, 'Gestion du stock', 'إدارة المخزون')}
          </p>
          <h1 className="mt-2 text-3xl font-black tracking-tight text-brand-deep">
            {tx(locale, 'Moulages et consommables', 'المستلزمات والمواد')}
          </h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
            {tx(locale, 'Stock réel du centre uniquement.', 'مخزون حقيقي للمركز فقط.')}
          </p>
        </div>
        <button type="button" onClick={() => beginEdit()} className="focus-ring min-h-11 rounded-xl bg-brand-dark px-5 text-sm font-extrabold text-white">
          {tx(locale, 'Ajouter un produit', 'إضافة مستلزم')}
        </button>
      </header>

      {(error || message) && (
        <div role={error ? 'alert' : 'status'} className={`rounded-2xl border p-4 text-sm font-semibold ${error ? 'border-rose-200 bg-rose-50 text-rose-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>
          <p>{error || message}</p>
          {error && (
            <button type="button" onClick={() => void loadSupplies()} className="focus-ring mt-3 min-h-9 rounded-lg border border-rose-300 bg-white px-3 text-xs font-bold">
              {tx(locale, 'Réessayer', 'إعادة المحاولة')}
            </button>
          )}
        </div>
      )}

      <section className="grid gap-3 sm:grid-cols-3" aria-label={tx(locale, 'Synthèse du stock', 'ملخص المخزون')}>
        <article className="rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_4px_18px_rgba(16,54,84,0.035)]">
          <p className="text-xs font-bold text-slate-500">{tx(locale, 'Produits suivis', 'المستلزمات المتابعة')}</p>
          <p className="mt-2 text-2xl font-black text-brand-deep" dir="ltr">{supplies.length}</p>
        </article>
        <article className="rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_4px_18px_rgba(16,54,84,0.035)]">
          <p className="text-xs font-bold text-slate-500">{tx(locale, 'Stock bas', 'مخزون منخفض')}</p>
          <p className={`mt-2 text-2xl font-black ${lowCount ? 'text-rose-700' : 'text-brand-deep'}`} dir="ltr">{lowCount}</p>
        </article>
        <article className="rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_4px_18px_rgba(16,54,84,0.035)]">
          <p className="text-xs font-bold text-slate-500">{tx(locale, 'Somme des quantités', 'مجموع الكميات')}</p>
          <p className="mt-2 text-2xl font-black text-brand-deep" dir="ltr">{totalUnits}</p>
        </article>
      </section>

      {editorOpen && (
        <section className="rounded-2xl border border-sky-100 bg-sky-50/40 p-5">
          <h2 className="text-lg font-extrabold text-brand-deep">
            {editing ? tx(locale, 'Modifier le produit', 'تعديل المستلزم') : tx(locale, 'Nouveau produit', 'مستلزم جديد')}
          </h2>
          <form onSubmit={submitSupply} className="mt-4 grid gap-3 md:grid-cols-2">
            <label className="grid gap-2 text-sm font-bold text-slate-700">
              {tx(locale, 'Nom', 'الاسم')}
              <input required minLength={2} maxLength={160} value={name} onChange={(event) => setName(event.target.value)} className="focus-ring min-h-11 rounded-xl border border-slate-200 bg-white px-3" />
            </label>
            <label className="grid gap-2 text-sm font-bold text-slate-700">
              {tx(locale, 'Catégorie', 'الفئة')}
              <input required maxLength={80} value={category} onChange={(event) => setCategory(event.target.value)} placeholder={tx(locale, 'Ex. Consommables', 'مثال: مواد استهلاكية')} className="focus-ring min-h-11 rounded-xl border border-slate-200 bg-white px-3" />
            </label>
            <label className="grid gap-2 text-sm font-bold text-slate-700">
              {tx(locale, 'Unité', 'الوحدة')}
              <input required maxLength={40} value={unit} onChange={(event) => setUnit(event.target.value)} placeholder={tx(locale, 'Ex. pièce, boîte', 'مثال: قطعة، علبة')} className="focus-ring min-h-11 rounded-xl border border-slate-200 bg-white px-3" />
            </label>
            <label className="grid gap-2 text-sm font-bold text-slate-700">
              {tx(locale, 'Seuil minimum', 'الحد الأدنى')}
              <input required type="number" min="0" step="0.01" value={minimum} onChange={(event) => setMinimum(event.target.value)} className="focus-ring min-h-11 rounded-xl border border-slate-200 bg-white px-3" dir="ltr" />
            </label>
            {!editing && (
              <label className="grid gap-2 text-sm font-bold text-slate-700">
                {tx(locale, 'Stock initial', 'المخزون الأولي')}
                <input required type="number" min="0" step="0.01" value={stock} onChange={(event) => setStock(event.target.value)} className="focus-ring min-h-11 rounded-xl border border-slate-200 bg-white px-3" dir="ltr" />
              </label>
            )}
            <fieldset className="grid gap-2">
              <legend className="text-sm font-bold text-slate-700">{tx(locale, 'Statut', 'الحالة')}</legend>
              <div className="flex gap-2">
                {(['active', 'inactive'] as const).map((value) => (
                  <button key={value} type="button" aria-pressed={status === value} onClick={() => setStatus(value)} className={`focus-ring min-h-9 rounded-lg border px-3 text-xs font-extrabold ${status === value ? 'border-brand-deep bg-brand-deep text-white' : 'border-slate-200 bg-white text-slate-700'}`}>
                    {value === 'active' ? tx(locale, 'Actif', 'نشط') : tx(locale, 'Inactif', 'غير نشط')}
                  </button>
                ))}
              </div>
            </fieldset>
            <div className="flex gap-2 md:col-span-2">
              <button type="submit" disabled={busy} className="focus-ring min-h-11 rounded-xl bg-brand-dark px-5 text-sm font-bold text-white disabled:opacity-50">
                {editing ? tx(locale, 'Mettre à jour', 'تحديث') : tx(locale, 'Enregistrer', 'حفظ')}
              </button>
              <button type="button" onClick={() => { setEditorOpen(false); setEditing(null); }} className="focus-ring min-h-11 rounded-xl border border-slate-200 px-4 text-sm font-bold text-slate-600">
                {tx(locale, 'Annuler', 'إلغاء')}
              </button>
            </div>
          </form>
        </section>
      )}

      {movementSupply && (
        <section role="dialog" aria-modal="true" className="rounded-2xl border border-sky-200 bg-white p-5 shadow-[0_12px_35px_rgba(16,54,84,0.12)]">
          <h2 className="text-lg font-extrabold text-brand-deep">
            {movementType === 'in'
              ? tx(locale, 'Entrée de stock', 'إدخال مخزون')
              : movementType === 'out'
                ? tx(locale, 'Sortie de stock', 'إخراج مخزون')
                : tx(locale, 'Ajuster le stock', 'تعديل المخزون')} — {movementSupply.name}
          </h2>
          <form onSubmit={submitMovement} className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] sm:items-end">
            <label className="grid gap-2 text-sm font-bold text-slate-700">
              {movementType === 'adjustment' ? tx(locale, 'Nouvelle quantité', 'الكمية الجديدة') : tx(locale, 'Quantité', 'الكمية')}
              <input required type="number" min="0" step="0.01" value={movementQuantity} onChange={(event) => setMovementQuantity(event.target.value)} className="focus-ring min-h-11 rounded-xl border border-slate-200 px-3" dir="ltr" />
            </label>
            <label className="grid gap-2 text-sm font-bold text-slate-700">
              {tx(locale, 'Motif', 'السبب')}
              <input maxLength={500} value={movementReason} onChange={(event) => setMovementReason(event.target.value)} placeholder={tx(locale, 'Ex. Réception, usage, inventaire', 'مثال: استلام، استعمال، جرد')} className="focus-ring min-h-11 rounded-xl border border-slate-200 px-3" />
            </label>
            <div className="flex gap-2">
              <button type="submit" disabled={busy} className="focus-ring min-h-11 rounded-xl bg-brand-dark px-4 text-sm font-bold text-white disabled:opacity-50">
                {tx(locale, 'Valider', 'تأكيد')}
              </button>
              <button type="button" onClick={() => setMovementSupply(null)} className="focus-ring min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-bold text-slate-600">
                {tx(locale, 'Annuler', 'إلغاء')}
              </button>
            </div>
          </form>
        </section>
      )}

      <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_4px_18px_rgba(16,54,84,0.035)]">
        {loading ? (
          <p role="status" className="p-7 text-sm text-slate-500">{tx(locale, 'Chargement…', 'جارٍ التحميل…')}</p>
        ) : supplies.length === 0 ? (
          <div className="m-5 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
            <p className="font-extrabold text-slate-700">{tx(locale, 'Aucun stock enregistré', 'لا يوجد مخزون مسجل')}</p>
            <p className="mt-1 text-sm text-slate-500">{tx(locale, 'Ajoutez uniquement les consommables réellement présents au centre.', 'أضف فقط المواد الموجودة فعليًا في المركز.')}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="bg-slate-50 text-xs font-extrabold text-slate-600">
                <tr>
                  <th className="px-5 py-3 text-start">{tx(locale, 'Produit', 'المستلزم')}</th>
                  <th className="px-5 py-3 text-start">{tx(locale, 'Catégorie', 'الفئة')}</th>
                  <th className="px-5 py-3 text-start">{tx(locale, 'Stock', 'المخزون')}</th>
                  <th className="px-5 py-3 text-start">{tx(locale, 'Seuil', 'الحد')}</th>
                  <th className="px-5 py-3 text-start">{tx(locale, 'Statut', 'الحالة')}</th>
                  <th className="px-5 py-3 text-end">{tx(locale, 'Actions', 'الإجراءات')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {supplies.map((supply) => (
                  <tr key={supply.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-4 font-extrabold text-slate-900">{supply.name}</td>
                    <td className="px-5 py-4 text-slate-600">{supply.category}</td>
                    <td className="px-5 py-4">
                      <span className={`font-black ${supply.low_stock ? 'text-rose-700' : 'text-brand-deep'}`} dir="ltr">
                        {supply.stock_quantity} {supply.unit}
                      </span>
                      {supply.low_stock && (
                        <span className="ms-2 inline-flex rounded-full bg-rose-50 px-2 py-1 text-[10px] font-extrabold text-rose-800 ring-1 ring-inset ring-rose-200">
                          {tx(locale, 'Stock bas', 'مخزون منخفض')}
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-4 text-slate-600" dir="ltr">{supply.minimum_quantity} {supply.unit}</td>
                    <td className="px-5 py-4">
                      <span className={`inline-flex rounded-full px-2.5 py-1 text-[11px] font-extrabold ${supply.status === 'active' ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
                        {supply.status === 'active' ? tx(locale, 'Actif', 'نشط') : tx(locale, 'Inactif', 'غير نشط')}
                      </span>
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex justify-end gap-2">
                        <button type="button" onClick={() => beginEdit(supply)} className="focus-ring min-h-9 rounded-lg border border-sky-200 px-2.5 text-xs font-extrabold text-sky-900">
                          {tx(locale, 'Modifier', 'تعديل')}
                        </button>
                        <button type="button" disabled={busy || supply.status !== 'active'} onClick={() => openMovement(supply, 'in')} className="focus-ring min-h-9 rounded-lg border border-emerald-200 px-2.5 text-xs font-extrabold text-emerald-800 disabled:opacity-40">
                          + {tx(locale, 'Entrée', 'إدخال')}
                        </button>
                        <button type="button" disabled={busy || supply.status !== 'active'} onClick={() => openMovement(supply, 'out')} className="focus-ring min-h-9 rounded-lg border border-amber-200 px-2.5 text-xs font-extrabold text-amber-900 disabled:opacity-40">
                          − {tx(locale, 'Sortie', 'إخراج')}
                        </button>
                        <button type="button" disabled={busy || supply.status !== 'active'} onClick={() => openMovement(supply, 'adjustment')} className="focus-ring min-h-9 rounded-lg border border-slate-200 px-2.5 text-xs font-extrabold text-slate-700 disabled:opacity-40">
                          {tx(locale, 'Ajuster', 'تعديل')}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
