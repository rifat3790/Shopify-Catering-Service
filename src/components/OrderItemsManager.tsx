'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Pencil, Trash2, Check, X, Loader2, UtensilsCrossed, Eye, EyeOff, PackagePlus, Search } from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { useToast } from '@/context/ToastContext';
import { useLiveRefresh, notifyLiveChange } from '@/lib/liveSync';
import { setClientCache, clearClientCache } from '@/lib/clientCache';
import type { MenuItemData } from '@/lib/types';

type Category = MenuItemData['category'];
const CATEGORIES: Category[] = ['Refreshments', 'Breakfast', 'Lunch', 'Beverages', 'Dessert', 'Executive Catering'];
const CATEGORY_BN: Record<Category, string> = {
  Refreshments: 'নাস্তা',
  Breakfast: 'সকালের নাস্তা',
  Lunch: 'দুপুরের খাবার',
  Beverages: 'পানীয়',
  Dessert: 'মিষ্টি',
  'Executive Catering': 'এক্সিকিউটিভ',
};

/** The same dishes the order form shows when the menu is empty, so they can be made editable. */
const STARTER_ITEMS: Array<{ en: string; bn: string; price: number }> = [
  { en: 'Singara', bn: 'সিঙ্গারা', price: 10 },
  { en: 'Small Singara', bn: 'ছোট সিঙ্গারা', price: 5 },
  { en: 'Somocha', bn: 'সমুচা', price: 10 },
  { en: 'Dal Sobji', bn: 'ডাল সবজি', price: 10 },
  { en: 'Porota', bn: 'পরোটা', price: 10 },
  { en: 'Alu Vaji', bn: 'আলু ভাজি', price: 20 },
  { en: 'Dim Vaji', bn: 'ডিম ভাজি', price: 20 },
];

interface Draft {
  en: string;
  bn: string;
  price: string;
  category: Category;
}

const enName = (item: MenuItemData) => (item.name || '').split('(')[0].trim();
const bnName = (item: MenuItemData) => item.nameBn || ((item.name || '').match(/\(([^)]+)\)/)?.[1] || '').trim();
const composeName = (en: string, bn: string) => (bn ? `${en.trim()} (${bn.trim()})` : en.trim());
const idOf = (item: MenuItemData) => item._id || item.name;

/**
 * Super admin: the food items members pick in the order form.
 * Add, edit (names, price, category), hide/show in the order form, or remove.
 * Every change reaches open order forms live.
 */
export default function OrderItemsManager() {
  const { language } = useLanguage();
  const bn = language === 'bn';
  const { toast } = useToast();
  const [items, setItems] = useState<MenuItemData[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>({ en: '', bn: '', price: '', category: 'Refreshments' });
  const [adding, setAdding] = useState(false);
  const [newItem, setNewItem] = useState<Draft>({ en: '', bn: '', price: '', category: 'Refreshments' });
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/menu?t=${Date.now()}`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (json.success && Array.isArray(json.data)) {
        setItems(json.data);
        setClientCache('menu_items', json.data);
      } else setItems((prev) => prev || []);
    } catch {
      setItems((prev) => prev || []);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  useLiveRefresh(['menu'], load);

  const changed = async () => {
    clearClientCache('menu_items');
    notifyLiveChange('menu');
    await load();
  };

  const call = async (method: 'POST' | 'PUT' | 'DELETE', body?: any, query = '') => {
    const res = await fetch(`/api/menu${query}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.success) throw new Error(json.error || 'Request failed');
    return json;
  };

  const validate = (d: Draft, exceptId?: string): string | null => {
    const price = Number(d.price);
    if (!d.en.trim()) return bn ? 'ইংরেজি নাম দিন' : 'Enter the English name';
    if (!Number.isFinite(price) || price <= 0) return bn ? 'সঠিক দাম দিন (০-এর বেশি)' : 'Enter a valid price (above 0)';
    const clash = (items || []).find(
      (it) => idOf(it) !== exceptId && enName(it).toLowerCase() === d.en.trim().toLowerCase()
    );
    if (clash) return bn ? 'এই নামে আইটেম আগেই আছে' : 'An item with this name already exists';
    return null;
  };

  const startEdit = (item: MenuItemData) => {
    setEditingId(idOf(item));
    setConfirmDelete(null);
    setDraft({ en: enName(item), bn: bnName(item), price: String(item.price), category: item.category || 'Refreshments' });
  };

  const saveEdit = async (item: MenuItemData) => {
    const err = validate(draft, idOf(item));
    if (err) return toast.warning(err);
    setBusy(`edit:${idOf(item)}`);
    try {
      await call('PUT', {
        id: item._id,
        name: composeName(draft.en, draft.bn),
        nameBn: draft.bn.trim(),
        price: Number(draft.price),
        category: draft.category,
      });
      toast.success(bn ? 'আইটেম আপডেট হয়েছে' : 'Item updated');
      setEditingId(null);
      await changed();
    } catch (e: any) {
      toast.error(e?.message || 'Failed');
    } finally {
      setBusy(null);
    }
  };

  const toggleAvailable = async (item: MenuItemData) => {
    setBusy(`toggle:${idOf(item)}`);
    try {
      await call('PUT', { id: item._id, isAvailable: item.isAvailable === false });
      toast.success(
        item.isAvailable === false
          ? bn ? 'অর্ডার ফর্মে দেখানো হচ্ছে' : 'Now shown in the order form'
          : bn ? 'অর্ডার ফর্ম থেকে লুকানো হয়েছে' : 'Hidden from the order form'
      );
      await changed();
    } catch (e: any) {
      toast.error(e?.message || 'Failed');
    } finally {
      setBusy(null);
    }
  };

  const remove = async (item: MenuItemData) => {
    setBusy(`delete:${idOf(item)}`);
    try {
      await call('DELETE', undefined, `?id=${encodeURIComponent(item._id || '')}`);
      toast.success(bn ? 'আইটেম মুছে ফেলা হয়েছে' : 'Item removed');
      setConfirmDelete(null);
      await changed();
    } catch (e: any) {
      toast.error(e?.message || 'Failed');
    } finally {
      setBusy(null);
    }
  };

  const create = async (d: Draft) => {
    await call('POST', {
      name: composeName(d.en, d.bn),
      nameBn: d.bn.trim() || d.en.trim(),
      price: Number(d.price),
      category: d.category,
      description: '',
      descriptionBn: '',
      imageUrl: '',
      isAvailable: true,
      popular: false,
    });
  };

  const add = async () => {
    const err = validate(newItem);
    if (err) return toast.warning(err);
    setBusy('add');
    try {
      await create(newItem);
      toast.success(bn ? 'নতুন আইটেম যোগ হয়েছে' : 'New item added');
      setNewItem({ en: '', bn: '', price: '', category: newItem.category });
      setAdding(false);
      await changed();
    } catch (e: any) {
      toast.error(e?.message || 'Failed');
    } finally {
      setBusy(null);
    }
  };

  const importStarters = async () => {
    setBusy('starters');
    try {
      for (const s of STARTER_ITEMS) await create({ en: s.en, bn: s.bn, price: String(s.price), category: 'Refreshments' });
      toast.success(bn ? 'ডিফল্ট আইটেমগুলো যোগ হয়েছে, এখন এডিট করতে পারবেন' : 'Default items added, you can edit them now');
      await changed();
    } catch (e: any) {
      toast.error(e?.message || 'Failed');
    } finally {
      setBusy(null);
    }
  };

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (items || [])
      .filter((it) => !q || it.name.toLowerCase().includes(q) || (it.nameBn || '').toLowerCase().includes(q))
      .sort((a, b) => Number(b.isAvailable !== false) - Number(a.isAvailable !== false) || enName(a).localeCompare(enName(b)));
  }, [items, query]);
  const visibleCount = (items || []).filter((it) => it.isAvailable !== false).length;

  const input =
    'w-full px-3 py-2 rounded-xl text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white outline-none focus:border-emerald-500';
  const iconBtn = 'p-2 rounded-lg border transition-colors disabled:opacity-50';

  // A plain render helper (not a nested component), so inputs keep focus while typing
  const draftFields = (value: Draft, onChange: (d: Draft) => void) => (
    <div className="grid grid-cols-2 sm:grid-cols-[1.3fr_1.3fr_0.8fr_1.2fr] gap-2 w-full">
      <input className={input} placeholder={bn ? 'নাম (ইংরেজি) *' : 'Name (English) *'} value={value.en} maxLength={60}
        onChange={(e) => onChange({ ...value, en: e.target.value })} autoFocus />
      <input className={input} placeholder={bn ? 'নাম (বাংলা)' : 'Name (Bangla)'} value={value.bn} maxLength={60}
        onChange={(e) => onChange({ ...value, bn: e.target.value })} />
      <div className="relative">
        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">৳</span>
        <input className={`${input} pl-7 font-mono`} inputMode="decimal" placeholder="0" value={value.price}
          onChange={(e) => onChange({ ...value, price: e.target.value.replace(/[^\d.]/g, '') })} />
      </div>
      <select className={input} value={value.category} onChange={(e) => onChange({ ...value, category: e.target.value as Category })}>
        {CATEGORIES.map((c) => (
          <option key={c} value={c}>{bn ? CATEGORY_BN[c] : c}</option>
        ))}
      </select>
    </div>
  );

  return (
    <section className="rounded-3xl bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-emerald-900/60 shadow-xl overflow-hidden">
      {/* Header */}
      <div className="px-5 sm:px-6 py-4 flex items-center justify-between gap-3 flex-wrap border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center">
            <UtensilsCrossed className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
          </span>
          <div>
            <h3 className="font-serif text-base sm:text-lg font-bold text-slate-900 dark:text-white">
              {bn ? 'অর্ডার ফর্মের খাবার' : 'Order form food items'}
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {items
                ? bn
                  ? `${visibleCount}টি অর্ডার ফর্মে দেখানো হচ্ছে · মোট ${items.length}টি`
                  : `${visibleCount} shown in the order form · ${items.length} total`
                : bn ? 'লোড হচ্ছে…' : 'Loading…'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={bn ? 'খুঁজুন' : 'Search'}
              className="pl-8 pr-3 py-2 w-36 rounded-xl text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white outline-none" />
          </div>
          <button
            onClick={() => { setAdding((v) => !v); setEditingId(null); }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-gradient-to-r from-emerald-500 to-amber-500 text-white shadow-sm"
          >
            {adding ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            {adding ? (bn ? 'বন্ধ করুন' : 'Close') : (bn ? 'নতুন আইটেম' : 'Add item')}
          </button>
        </div>
      </div>

      {/* Add form */}
      {adding && (
        <div className="px-5 sm:px-6 py-4 bg-emerald-500/5 border-b border-slate-200 dark:border-slate-800 space-y-3 sc-fade-in">
          {draftFields(newItem, setNewItem)}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {bn ? 'যোগ করার সাথে সাথে সবার অর্ডার ফর্মে দেখাবে।' : 'It appears in everyone’s order form right away.'}
            </p>
            <button onClick={add} disabled={busy === 'add'}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 text-white disabled:opacity-60">
              {busy === 'add' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              {bn ? 'যোগ করুন' : 'Add'}
            </button>
          </div>
        </div>
      )}

      {/* List */}
      {items === null ? (
        <div className="p-6 space-y-2">
          {[0, 1, 2].map((i) => <div key={i} className="sc-skeleton h-14 rounded-2xl" />)}
        </div>
      ) : items.length === 0 ? (
        <div className="px-6 py-10 text-center space-y-3">
          <PackagePlus className="w-10 h-10 mx-auto text-slate-400" />
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {bn
              ? 'ডাটাবেসে এখনো কোনো আইটেম নেই, তাই অর্ডার ফর্ম ডিফল্ট ৭টি আইটেম দেখাচ্ছে।'
              : 'No items saved yet, so the order form shows the 7 built-in defaults.'}
          </p>
          <button onClick={importStarters} disabled={busy === 'starters'}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 text-white disabled:opacity-60">
            {busy === 'starters' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PackagePlus className="w-3.5 h-3.5" />}
            {bn ? 'ডিফল্ট ৭টি আইটেম যোগ করে এডিট করুন' : 'Add the 7 defaults to edit them'}
          </button>
        </div>
      ) : (
        <ul className="divide-y divide-slate-200 dark:divide-slate-800">
          {shown.map((item) => {
            const id = idOf(item);
            const hidden = item.isAvailable === false;
            const isEditing = editingId === id;
            return (
              <li key={id} className={`px-5 sm:px-6 py-3 transition-colors ${hidden ? 'opacity-60' : ''} ${isEditing ? 'bg-slate-50 dark:bg-slate-950/50' : ''}`}>
                {isEditing ? (
                  <div className="space-y-2.5">
                    {draftFields(draft, setDraft)}
                    <div className="flex justify-end gap-2">
                      <button onClick={() => setEditingId(null)}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300">
                        {bn ? 'বাতিল' : 'Cancel'}
                      </button>
                      <button onClick={() => saveEdit(item)} disabled={busy === `edit:${id}`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 text-white disabled:opacity-60">
                        {busy === `edit:${id}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                        {bn ? 'সেভ করুন' : 'Save'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {enName(item)}
                        {bnName(item) && <span className="ml-1.5 font-normal text-slate-500 dark:text-slate-400">{bnName(item)}</span>}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-2">
                        <span>{bn ? CATEGORY_BN[item.category] || item.category : item.category}</span>
                        {hidden && (
                          <span className="px-1.5 py-0.5 rounded-md bg-slate-500/10 border border-slate-500/20 text-[10px] font-semibold">
                            {bn ? 'অর্ডার ফর্মে লুকানো' : 'Hidden from order form'}
                          </span>
                        )}
                      </p>
                    </div>
                    <span className="font-mono font-bold text-sm text-amber-600 dark:text-amber-400 shrink-0">৳{item.price}</span>
                    {confirmDelete === id ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[11px] text-rose-600 dark:text-rose-400 font-semibold hidden sm:inline">{bn ? 'মুছবেন?' : 'Remove?'}</span>
                        <button onClick={() => setConfirmDelete(null)} className={`${iconBtn} border-slate-300 dark:border-slate-700 text-slate-500`} aria-label="Cancel">
                          <X className="w-3.5 h-3.5" />
                        </button>
                        <button onClick={() => remove(item)} disabled={busy === `delete:${id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg text-[11px] font-bold bg-rose-600 text-white disabled:opacity-60">
                          {busy === `delete:${id}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                          {bn ? 'হ্যাঁ, মুছুন' : 'Yes, remove'}
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => toggleAvailable(item)}
                          disabled={busy === `toggle:${id}`}
                          title={hidden ? (bn ? 'অর্ডার ফর্মে দেখান' : 'Show in order form') : (bn ? 'অর্ডার ফর্ম থেকে লুকান' : 'Hide from order form')}
                          className={`${iconBtn} ${hidden ? 'border-slate-300 dark:border-slate-700 text-slate-400' : 'border-emerald-500/40 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10'}`}
                        >
                          {busy === `toggle:${id}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : hidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                        <button onClick={() => startEdit(item)} title={bn ? 'এডিট' : 'Edit'}
                          className={`${iconBtn} border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-emerald-500/50`}>
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button onClick={() => { setConfirmDelete(id); setEditingId(null); }} title={bn ? 'মুছুন' : 'Remove'}
                          className={`${iconBtn} border-slate-300 dark:border-slate-700 text-rose-500 hover:border-rose-500/50`}>
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
          {shown.length === 0 && (
            <li className="px-6 py-6 text-center text-xs text-slate-500">{bn ? 'কিছু পাওয়া যায়নি' : 'Nothing found'}</li>
          )}
        </ul>
      )}
    </section>
  );
}
