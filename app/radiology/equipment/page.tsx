'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { requireSupabaseClient } from '@/lib/supabase';
import { tx, useRadiologyWorkspace } from '../workspace';

type Room = {
  id: string;
  name: string;
  status: 'active' | 'inactive';
};

type Equipment = {
  id: string;
  room_id: string | null;
  room_name: string | null;
  name: string;
  modality: string;
  serial_number: string | null;
  status: 'active' | 'maintenance' | 'inactive';
};

const modalities: Record<string, [string, string]> = {
  radiography: ['Radiographie', 'أشعة سينية'],
  ultrasound: ['Échographie', 'إيكوغرافي'],
  ct: ['Scanner', 'سكانير'],
  mri: ['IRM', 'رنين مغناطيسي'],
  mammography: ['Mammographie', 'تصوير الثدي'],
  other: ['Autre', 'أخرى'],
};

export default function RadiologyEquipmentPage() {
  const workspace = useRadiologyWorkspace();
  const { locale } = workspace;
  const [rooms, setRooms] = useState<Room[]>([]);
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [roomName, setRoomName] = useState('');
  const [editingRoom, setEditingRoom] = useState<Room | null>(null);
  const [editingEquipment, setEditingEquipment] = useState<Equipment | null>(null);
  const [equipmentEditorOpen, setEquipmentEditorOpen] = useState(false);
  const [equipmentRoom, setEquipmentRoom] = useState('');
  const [equipmentName, setEquipmentName] = useState('');
  const [equipmentModality, setEquipmentModality] = useState('radiography');
  const [equipmentSerial, setEquipmentSerial] = useState('');
  const [equipmentStatus, setEquipmentStatus] = useState<'active' | 'maintenance' | 'inactive'>('active');

  async function loadResources() {
    setLoading(true);
    setError('');
    try {
      const supabase = requireSupabaseClient();
      const [roomResult, equipmentResult] = await Promise.all([
        supabase.rpc('get_radiology_rooms'),
        supabase.rpc('get_radiology_equipment'),
      ]);
      if (roomResult.error) throw new Error(roomResult.error.message);
      if (equipmentResult.error) throw new Error(equipmentResult.error.message);
      setRooms(Array.isArray(roomResult.data) ? roomResult.data as Room[] : []);
      setEquipment(Array.isArray(equipmentResult.data) ? equipmentResult.data as Equipment[] : []);
    } catch (caught) {
      setRooms([]);
      setEquipment([]);
      setError(caught instanceof Error
        ? caught.message
        : tx(locale, 'Impossible de charger les ressources.', 'تعذر تحميل الغرف والأجهزة.'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (workspace.profile) void loadResources();
  }, [workspace.profile]);

  function beginEquipmentEdit(item?: Equipment) {
    setEquipmentEditorOpen(true);
    setEditingEquipment(item ?? null);
    setEquipmentRoom(item?.room_id ?? '');
    setEquipmentName(item?.name ?? '');
    setEquipmentModality(item?.modality ?? 'radiography');
    setEquipmentSerial(item?.serial_number ?? '');
    setEquipmentStatus(item?.status ?? 'active');
  }

  async function submitRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const supabase = requireSupabaseClient();
      const result = editingRoom
        ? await supabase.rpc('update_radiology_room', {
            p_room_id: editingRoom.id,
            p_name: roomName.trim(),
            p_status: editingRoom.status,
          })
        : await supabase.rpc('create_radiology_room', { p_name: roomName.trim() });
      if (result.error) throw new Error(result.error.message);
      setEditingRoom(null);
      setRoomName('');
      setMessage(tx(locale, 'Salle enregistrée.', 'تم حفظ الغرفة.'));
      await loadResources();
    } catch (caught) {
      setError(caught instanceof Error
        ? caught.message
        : tx(locale, 'Impossible d’enregistrer la salle.', 'تعذر حفظ الغرفة.'));
    } finally {
      setBusy(false);
    }
  }

  async function changeRoomStatus(room: Room) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { error: requestError } = await requireSupabaseClient().rpc('update_radiology_room', {
        p_room_id: room.id,
        p_name: room.name,
        p_status: room.status === 'active' ? 'inactive' : 'active',
      });
      if (requestError) throw new Error(requestError.message);
      setMessage(tx(locale, 'Statut de salle mis à jour.', 'تم تحديث حالة الغرفة.'));
      await loadResources();
    } catch (caught) {
      setError(caught instanceof Error
        ? caught.message
        : tx(locale, 'Impossible de mettre à jour la salle.', 'تعذر تحديث الغرفة.'));
    } finally {
      setBusy(false);
    }
  }

  async function submitEquipment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const supabase = requireSupabaseClient();
      const params = {
        p_room_id: equipmentRoom || null,
        p_name: equipmentName.trim(),
        p_modality: equipmentModality,
        p_serial_number: equipmentSerial.trim() || null,
        p_status: equipmentStatus,
      };
      const result = editingEquipment
        ? await supabase.rpc('update_radiology_equipment', {
            p_equipment_id: editingEquipment.id,
            ...params,
          })
        : await supabase.rpc('create_radiology_equipment', params);
      if (result.error) throw new Error(result.error.message);
      setEditingEquipment(null);
      setEquipmentEditorOpen(false);
      setEquipmentName('');
      setEquipmentSerial('');
      setEquipmentRoom('');
      setEquipmentModality('radiography');
      setEquipmentStatus('active');
      setMessage(tx(locale, 'Équipement enregistré.', 'تم حفظ الجهاز.'));
      await loadResources();
    } catch (caught) {
      setError(caught instanceof Error
        ? caught.message
        : tx(locale, 'Impossible d’enregistrer l’équipement.', 'تعذر حفظ الجهاز.'));
    } finally {
      setBusy(false);
    }
  }

  function modalityLabel(modality: string) {
    const pair = modalities[modality];
    return pair ? tx(locale, pair[0], pair[1]) : modality;
  }

  return (
    <div dir={locale === 'ar' ? 'rtl' : 'ltr'} lang={locale} className="space-y-6">
      <header>
        <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-sky-800">
          {tx(locale, 'Gestion des ressources', 'إدارة الموارد')}
        </p>
        <h1 className="mt-2 text-3xl font-black tracking-tight text-brand-deep">
          {tx(locale, 'Équipements et salles', 'الأجهزة والغرف')}
        </h1>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
          {tx(
            locale,
            'Inventaire réel du centre uniquement. Ces statuts ne créent ni réservation ni disponibilité automatique.',
            'سجل حقيقي لموارد المركز فقط. هذه الحالات لا تنشئ حجوزات ولا توفرًا آليًا.',
          )}
        </p>
      </header>

      {(error || message) && (
        <div role={error ? 'alert' : 'status'} className={`rounded-2xl border p-4 text-sm font-semibold ${error ? 'border-rose-200 bg-rose-50 text-rose-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>
          <p>{error || message}</p>
          {error && (
            <button type="button" onClick={() => void loadResources()} className="focus-ring mt-3 min-h-9 rounded-lg border border-rose-300 bg-white px-3 text-xs font-bold">
              {tx(locale, 'Réessayer', 'إعادة المحاولة')}
            </button>
          )}
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-[minmax(260px,0.7fr)_minmax(0,1.3fr)]">
        <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_4px_18px_rgba(16,54,84,0.035)]">
          <h2 className="text-lg font-extrabold text-brand-deep">{tx(locale, 'Salles', 'الغرف')}</h2>
          <form onSubmit={submitRoom} className="mt-4 grid gap-3">
            <label className="grid gap-2 text-sm font-bold text-slate-700">
              {tx(locale, 'Nom de la salle', 'اسم الغرفة')}
              <input
                required
                minLength={2}
                maxLength={120}
                value={editingRoom ? roomName : roomName}
                onChange={(event) => setRoomName(event.target.value)}
                placeholder={tx(locale, 'Ex. Salle d’imagerie 1', 'مثال: غرفة التصوير 1')}
                className="focus-ring min-h-11 rounded-xl border border-slate-200 px-3"
              />
            </label>
            <div className="flex gap-2">
              <button type="submit" disabled={busy} className="focus-ring min-h-11 flex-1 rounded-xl bg-brand-dark px-4 text-sm font-bold text-white disabled:opacity-50">
                {editingRoom ? tx(locale, 'Mettre à jour', 'تحديث') : tx(locale, 'Ajouter une salle', 'إضافة غرفة')}
              </button>
              {editingRoom && (
                <button type="button" onClick={() => { setEditingRoom(null); setRoomName(''); }} className="focus-ring min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-bold text-slate-600">
                  {tx(locale, 'Annuler', 'إلغاء')}
                </button>
              )}
            </div>
          </form>

          {loading ? (
            <p role="status" className="mt-5 text-sm text-slate-500">{tx(locale, 'Chargement…', 'جارٍ التحميل…')}</p>
          ) : rooms.length === 0 ? (
            <div className="mt-5 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5 text-center">
              <p className="font-bold text-slate-700">{tx(locale, 'Aucune salle enregistrée', 'لا توجد غرف مسجلة')}</p>
            </div>
          ) : (
            <ul className="mt-5 divide-y divide-slate-100">
              {rooms.map((room) => (
                <li key={room.id} className="py-3">
                  <p className="font-bold text-slate-900">{room.name}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <span className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${room.status === 'active' ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
                      {room.status === 'active' ? tx(locale, 'Active', 'نشطة') : tx(locale, 'Inactive', 'غير نشطة')}
                    </span>
                    <button type="button" disabled={busy} onClick={() => { setEditingRoom(room); setRoomName(room.name); }} className="focus-ring min-h-8 rounded-lg border border-sky-200 px-2.5 text-xs font-bold text-sky-900">
                      {tx(locale, 'Modifier', 'تعديل')}
                    </button>
                    <button type="button" disabled={busy} onClick={() => void changeRoomStatus(room)} className="focus-ring min-h-8 rounded-lg border border-slate-200 px-2.5 text-xs font-bold text-slate-700">
                      {room.status === 'active' ? tx(locale, 'Désactiver', 'تعطيل') : tx(locale, 'Activer', 'تفعيل')}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_4px_18px_rgba(16,54,84,0.035)]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-extrabold text-brand-deep">{tx(locale, 'Équipements', 'الأجهزة')}</h2>
            <button type="button" onClick={() => beginEquipmentEdit()} className="focus-ring min-h-10 rounded-xl bg-brand-dark px-4 text-xs font-extrabold text-white">
              {tx(locale, 'Ajouter un équipement', 'إضافة جهاز')}
            </button>
          </div>

          {equipmentEditorOpen ? (
            <form onSubmit={submitEquipment} className="mt-5 grid gap-3 rounded-2xl border border-sky-100 bg-sky-50/40 p-4 md:grid-cols-2">
              <label className="grid gap-2 text-sm font-bold text-slate-700">
                {tx(locale, 'Nom', 'الاسم')}
                <input required minLength={2} maxLength={160} value={equipmentName} onChange={(event) => setEquipmentName(event.target.value)} className="focus-ring min-h-11 rounded-xl border border-slate-200 bg-white px-3" />
              </label>
              <label className="grid gap-2 text-sm font-bold text-slate-700">
                {tx(locale, 'Modalité', 'النمط')}
                <select value={equipmentModality} onChange={(event) => setEquipmentModality(event.target.value)} className="focus-ring min-h-11 rounded-xl border border-slate-200 bg-white px-3">
                  {Object.entries(modalities).map(([value, pair]) => <option key={value} value={value}>{tx(locale, pair[0], pair[1])}</option>)}
                </select>
              </label>
              <label className="grid gap-2 text-sm font-bold text-slate-700">
                {tx(locale, 'Salle (optionnelle)', 'الغرفة (اختياري)')}
                <select value={equipmentRoom} onChange={(event) => setEquipmentRoom(event.target.value)} className="focus-ring min-h-11 rounded-xl border border-slate-200 bg-white px-3">
                  <option value="">— {tx(locale, 'Aucune salle', 'بدون غرفة')} —</option>
                  {rooms.map((room) => (
                    <option key={room.id} value={room.id}>
                      {room.name} — {room.status === 'active'
                        ? tx(locale, 'Active', 'نشطة')
                        : tx(locale, 'Inactive', 'غير نشطة')}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-2 text-sm font-bold text-slate-700">
                {tx(locale, 'N° de série (optionnel)', 'الرقم التسلسلي (اختياري)')}
                <input maxLength={160} value={equipmentSerial} onChange={(event) => setEquipmentSerial(event.target.value)} dir="ltr" className="focus-ring min-h-11 rounded-xl border border-slate-200 bg-white px-3" />
              </label>
              <fieldset className="grid gap-2 md:col-span-2">
                <legend className="text-sm font-bold text-slate-700">{tx(locale, 'Statut', 'الحالة')}</legend>
                <div className="flex flex-wrap gap-2">
                  {(['active', 'maintenance', 'inactive'] as const).map((status) => (
                    <button key={status} type="button" aria-pressed={equipmentStatus === status} onClick={() => setEquipmentStatus(status)} className={`focus-ring min-h-9 rounded-lg border px-3 text-xs font-extrabold ${equipmentStatus === status ? 'border-brand-deep bg-brand-deep text-white' : 'border-slate-200 bg-white text-slate-700'}`}>
                      {status === 'active' ? tx(locale, 'Actif', 'نشط') : status === 'maintenance' ? tx(locale, 'Maintenance', 'صيانة') : tx(locale, 'Inactif', 'غير نشط')}
                    </button>
                  ))}
                </div>
              </fieldset>
              <div className="flex gap-2 md:col-span-2">
                <button type="submit" disabled={busy} className="focus-ring min-h-11 rounded-xl bg-brand-dark px-5 text-sm font-bold text-white disabled:opacity-50">
                  {editingEquipment ? tx(locale, 'Mettre à jour', 'تحديث') : tx(locale, 'Enregistrer', 'حفظ')}
                </button>
                <button type="button" onClick={() => { setEditingEquipment(null); setEquipmentEditorOpen(false); }} className="focus-ring min-h-11 rounded-xl border border-slate-200 px-4 text-sm font-bold text-slate-600">
                  {tx(locale, 'Annuler', 'إلغاء')}
                </button>
              </div>
            </form>
          ) : null}

          {loading ? (
            <p role="status" className="mt-5 text-sm text-slate-500">{tx(locale, 'Chargement…', 'جارٍ التحميل…')}</p>
          ) : equipment.length === 0 ? (
            <div className="mt-5 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-7 text-center">
              <p className="font-bold text-slate-700">{tx(locale, 'Aucun équipement enregistré', 'لا توجد أجهزة مسجلة')}</p>
              <p className="mt-1 text-sm text-slate-500">{tx(locale, 'Ajoutez uniquement les appareils réellement disponibles au centre.', 'أضف فقط الأجهزة الموجودة فعليًا في المركز.')}</p>
            </div>
          ) : (
            <ul className="mt-5 divide-y divide-slate-100">
              {equipment.map((item) => (
                <li key={item.id} className="grid gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                  <div>
                    <p className="font-extrabold text-slate-900">{item.name}</p>
                    <p className="mt-1 text-xs text-slate-500">
                      {modalityLabel(item.modality)} · {item.room_name ?? tx(locale, 'Sans salle', 'بدون غرفة')}
                    </p>
                    {item.serial_number && <p className="mt-1 text-xs text-slate-500" dir="ltr">SN: {item.serial_number}</p>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${item.status === 'active' ? 'bg-emerald-50 text-emerald-800' : item.status === 'maintenance' ? 'bg-amber-50 text-amber-900' : 'bg-slate-100 text-slate-600'}`}>
                      {item.status === 'active' ? tx(locale, 'Actif', 'نشط') : item.status === 'maintenance' ? tx(locale, 'Maintenance', 'صيانة') : tx(locale, 'Inactif', 'غير نشط')}
                    </span>
                    <button type="button" onClick={() => beginEquipmentEdit(item)} className="focus-ring min-h-9 rounded-lg border border-sky-200 px-3 text-xs font-extrabold text-sky-900">
                      {tx(locale, 'Modifier', 'تعديل')}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
