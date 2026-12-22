'use client';

import React, { useState, useEffect } from 'react';
import Sidebar from '@/components/Sidebar';
import AuthGuard from '@/components/AuthGuard';
import LuxuryLoader from '@/components/LuxuryLoader';
import QuickOrderModal from '@/components/QuickOrderModal';
import InvoiceModal from '@/components/InvoiceModal';
import LoadErrorBanner from '@/components/LoadErrorBanner';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { useToast } from '@/context/ToastContext';
import { MenuItemData, OrderData } from '@/lib/types';
import { getClientCache, setClientCache } from '@/lib/clientCache';
import {
  MenuSquare,
  Sparkles,
  Plus,
  Flame,
  ShoppingBag,
  Utensils,
  Edit2,
  Trash2,
  Eye,
  EyeOff,
  RefreshCw
} from 'lucide-react';
import { useLiveRefresh } from '@/lib/liveSync';

function MenuPageContent() {
  const { user } = useAuth();
  const { language } = useLanguage();
  const { toast } = useToast();

  // Instant 0ms cache initialize
  const [menuItems, setMenuItems] = useState<MenuItemData[]>(() => {
    return getClientCache<MenuItemData[]>('menu_items') || [];
  });
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [isOrderModalOpen, setIsOrderModalOpen] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<OrderData | null>(null);
  const [loading, setLoading] = useState<boolean>(() => {
    const cached = getClientCache<MenuItemData[]>('menu_items');
    return !cached || cached.length === 0;
  });
  const [loadError, setLoadError] = useState<string | null>(null);

  // Admin CRUD Modal state
  const [isDishModalOpen, setIsDishModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuItemData | null>(null);
  const [dishName, setDishName] = useState('');
  const [dishNameBn, setDishNameBn] = useState('');
  const [dishPrice, setDishPrice] = useState<number>(20);
  const [dishCategory, setDishCategory] = useState<MenuItemData['category']>('Refreshments');
  const [dishImageUrl, setDishImageUrl] = useState('');
  const [dishDescription, setDishDescription] = useState('');
  const [savingDish, setSavingDish] = useState(false);

  const isSuperOrAdmin = user?.role === 'super_admin' || user?.role === 'admin';

  const loadMenu = async (silent = false) => {
    if (!silent && (!menuItems || menuItems.length === 0)) {
      setLoading(true);
    }
    try {
      const res = await fetch(`/api/menu?t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && Array.isArray(data.data)) {
        if (!data.degraded) {
          setMenuItems(data.data);
          setClientCache('menu_items', data.data);
        }
        setLoadError(null);
      } else {
        setLoadError(data?.error || `Failed to load menu (${res.status})`);
      }
    } catch (e: any) {
      console.warn('Error fetching menu items:', e);
      setLoadError(e?.message || 'Error fetching menu items');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMenu(true);
  }, []);

  // Live: dishes added / edited / removed by an admin appear without refresh
  useLiveRefresh(['menu'], () => loadMenu(true));

  const categories = React.useMemo(() => {
    const baseCats = ['Refreshments', 'Lunch', 'Beverages', 'Executive Catering', 'Dessert'];
    const dbCats = menuItems.map(m => m.category).filter(Boolean);
    return ['All', ...Array.from(new Set([...baseCats, ...dbCats]))];
  }, [menuItems]);

  const filteredItems = menuItems.filter((item) =>
    selectedCategory === 'All' ? true : item.category === selectedCategory
  );

  const addToCart = (id: string) => {
    setCart((prev) => ({
      ...prev,
      [id]: (prev[id] || 0) + 1,
    }));
  };

  const removeFromCart = (id: string) => {
    setCart((prev) => {
      const next = { ...prev };
      if (next[id] > 1) {
        next[id] -= 1;
      } else {
        delete next[id];
      }
      return next;
    });
  };

  const totalCartCount = Object.values(cart).reduce((a, b) => a + b, 0);
  const totalCartPrice = Object.entries(cart).reduce((sum, [id, qty]) => {
    const item = menuItems.find((m) => (m._id || m.name) === id);
    return sum + (item ? item.price * qty : 0);
  }, 0);

  // Admin Menu CRUD Actions
  const handleOpenAddDish = () => {
    setEditingItem(null);
    setDishName('');
    setDishNameBn('');
    setDishPrice(20);
    setDishCategory('Refreshments');
    setDishImageUrl('https://images.unsplash.com/photo-1601050690597-df0568f70950?w=600&auto=format&fit=crop&q=80');
    setDishDescription('');
    setIsDishModalOpen(true);
  };

  const handleOpenEditDish = (item: MenuItemData) => {
    setEditingItem(item);
    setDishName(item.name);
    setDishNameBn(item.nameBn);
    setDishPrice(item.price);
    setDishCategory(item.category);
    setDishImageUrl(item.imageUrl);
    setDishDescription(item.description);
    setIsDishModalOpen(true);
  };

  const handleSaveDish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dishName.trim() || dishPrice <= 0 || savingDish) return;

    setSavingDish(true);
    try {
      if (editingItem) {
        const res = await fetch('/api/menu', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: editingItem._id,
            name: dishName,
            nameBn: dishNameBn || dishName,
            price: Number(dishPrice),
            category: dishCategory,
            imageUrl: dishImageUrl,
            description: dishDescription,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
          toast.error(json.error || `Failed to update dish (${res.status})`, 'Save Failed');
          return;
        }
        const savedItem = json.data || {
          ...editingItem,
          name: dishName,
          nameBn: dishNameBn || dishName,
          price: Number(dishPrice),
          category: dishCategory,
          imageUrl: dishImageUrl,
          description: dishDescription,
        };
        setMenuItems(prev => {
          const next = prev.map(m => m._id === editingItem._id ? savedItem : m);
          setClientCache('menu_items', next);
          return next;
        });
        toast.success(language === 'bn' ? 'মেনু আইটেম আপডেট হয়েছে!' : 'Dish updated successfully!', 'Saved');
        setIsDishModalOpen(false);
      } else {
        const res = await fetch('/api/menu', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: dishName,
            nameBn: dishNameBn || dishName,
            price: Number(dishPrice),
            category: dishCategory,
            imageUrl: dishImageUrl,
            description: dishDescription,
            isAvailable: true,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success || !json.data) {
          toast.error(json.error || `Failed to add dish (${res.status})`, 'Save Failed');
          return;
        }
        setMenuItems(prev => {
          const next = [json.data, ...prev];
          setClientCache('menu_items', next);
          return next;
        });
        toast.success(language === 'bn' ? 'নতুন খাবার মেনুতে যুক্ত হয়েছে!' : 'New dish added to menu!', 'Dish Added');
        setIsDishModalOpen(false);
      }
    } catch (e: any) {
      toast.error(e?.message || 'Error saving dish', 'Save Failed');
    } finally {
      setSavingDish(false);
    }
  };

  const handleDeleteDish = async (id?: string) => {
    if (!id) return;
    try {
      const res = await fetch(`/api/menu?id=${id}`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success !== false) {
        setMenuItems(prev => {
          const next = prev.filter(m => m._id !== id);
          setClientCache('menu_items', next);
          return next;
        });
        toast.success(
          language === 'bn' ? 'মেনু আইটেমটি সফলভাবে মুছে ফেলা হয়েছে!' : 'Dish removed from menu successfully!',
          'Dish Removed'
        );
      } else {
        toast.error(json.error || 'Failed to remove dish', 'Error');
      }
    } catch (e: any) {
      toast.error(e?.message || 'Failed to remove dish', 'Error');
    }
  };

  const handleToggleAvailable = async (item: MenuItemData) => {
    const prevSnapshot = menuItems;
    const nextState = !item.isAvailable;
    setMenuItems(prev => {
      const next = prev.map(m => m._id === item._id ? { ...m, isAvailable: nextState } : m);
      setClientCache('menu_items', next);
      return next;
    });
    try {
      const res = await fetch('/api/menu', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item._id, isAvailable: nextState }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        setMenuItems(prevSnapshot);
        setClientCache('menu_items', prevSnapshot);
        toast.error(json.error || 'Could not update availability', 'Update Failed');
      }
    } catch (e: any) {
      setMenuItems(prevSnapshot);
      setClientCache('menu_items', prevSnapshot);
      toast.error(e?.message || 'Could not update availability', 'Update Failed');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col lg:flex-row text-slate-900 dark:text-slate-100">
      <Sidebar onOpenNewOrder={() => setIsOrderModalOpen(true)} />

      <main className="flex-1 w-full min-w-0 px-4 sm:px-6 lg:px-10 py-8 space-y-6">

        {/* Top Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-slate-200 dark:border-emerald-900/40">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 dark:bg-emerald-950/80 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-semibold mb-2">
              <Sparkles className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" />
              <span>{language === 'bn' ? 'এক্সক্লুসিভ ক্যাটারিং মেনু ক্যাটালগ' : 'Curated Catering Menu & Management'}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold font-serif text-slate-900 dark:text-white">
              {language === 'bn' ? 'শপিফাই ক্যাটারিং মেনু' : 'Shopify Catering Menu'}
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              {language === 'bn'
                ? 'রিয়েল-টাইম মেনু ক্যাটালগ — খাবার অর্ডার করুন এবং সরাসরি আপনার ব্যালেন্স থেকে পরিশোধ করুন'
                : 'Dynamic catering menu — order items and pay directly via your wallet balance'}
            </p>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            {/* Add Dish Button (Admin & Super Admin CRUD) */}
            {isSuperOrAdmin && (
              <button
                onClick={handleOpenAddDish}
                className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-amber-600 hover:from-emerald-500 hover:to-amber-500 text-white font-bold text-xs shadow-md transition-all hover:scale-105"
              >
                <Plus className="w-4 h-4 text-white" />
                <span>{language === 'bn' ? 'নতুন খাবার যুক্ত করুন' : 'Add New Dish'}</span>
              </button>
            )}

            {/* Quick Cart Pill */}
            {totalCartCount > 0 && (
              <button
                onClick={() => setIsOrderModalOpen(true)}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs shadow-lg animate-bounce"
              >
                <ShoppingBag className="w-4 h-4" />
                <span>{totalCartCount} items • ৳{totalCartPrice.toFixed(0)}</span>
              </button>
            )}
          </div>
        </div>

        {/* Category Filter Pills */}
        <div className="w-full min-w-0 flex items-center gap-2 overflow-x-auto pb-2 border-b border-slate-200/80 dark:border-slate-800">
          {categories.map((cat) => (
            <button
              key={cat}
              onClick={() => setSelectedCategory(cat)}
              className={`px-4 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-all shadow-xs ${selectedCategory === cat
                ? 'bg-gradient-to-r from-emerald-600 to-amber-600 text-white font-bold shadow-sm scale-[1.02]'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200/80 dark:border-slate-800'
                }`}
            >
              {cat === 'All' ? (language === 'bn' ? 'সকল মেনু' : 'All Items') : cat}
            </button>
          ))}
        </div>

        {/* Menu Grid / Empty State */}
        {loadError && menuItems.length > 0 && (
          <LoadErrorBanner compact message={loadError} onRetry={() => loadMenu(false)} retrying={loading} />
        )}
        {loading ? (
          <LuxuryLoader message="Loading catering dishes..." subMessage="Fetching available menu items" />
        ) : loadError && menuItems.length === 0 ? (
          <LoadErrorBanner message={loadError} onRetry={() => loadMenu(false)} retrying={loading} />
        ) : filteredItems.length === 0 ? (
          <div className="text-center py-20 rounded-3xl bg-white dark:bg-slate-900/40 border border-slate-200/80 dark:border-slate-800/80 p-8 max-w-lg mx-auto space-y-4 shadow-xs">
            <div className="w-16 h-16 rounded-3xl bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 flex items-center justify-center mx-auto text-amber-500 dark:text-amber-400">
              <Utensils className="w-8 h-8" />
            </div>
            <div>
              <h3 className="font-serif font-bold text-slate-900 dark:text-white text-lg">
                {language === 'bn' ? 'মেনুতে কোনো খাবার নেই' : 'No Menu Items Available'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                {isSuperOrAdmin
                  ? (language === 'bn'
                    ? 'মেনু বর্তমানে খালি। নতুন খাবার ও মূল্য নির্ধারণ করতে উপরের "+ নতুন খাবার যুক্ত করুন" বাটনে ক্লিক করুন।'
                    : 'The menu is currently empty. Click "+ Add Dish" above to create dishes and set prices.')
                  : (language === 'bn'
                    ? 'বর্তমানে কোনো খাবার তালিকায় নেই। কিচেন অ্যাডমিন খাবার যুক্ত করলে এখানে দেখতে পাবেন।'
                    : 'No dishes are listed right now. Check back shortly once the kitchen updates the menu.')}
              </p>
            </div>
            {isSuperOrAdmin && (
              <button
                onClick={handleOpenAddDish}
                className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-amber-600 hover:from-emerald-500 hover:to-amber-500 text-white font-bold text-xs shadow-md transition-all hover:scale-105"
              >
                + {language === 'bn' ? 'প্রথম খাবার যুক্ত করুন' : 'Add First Dish'}
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-5 sm:gap-6">
            {filteredItems.map((item) => {
              const countInCart = cart[item._id || item.name] || 0;

              return (
                <div
                  key={item._id || item.name}
                  className={`group rounded-3xl bg-white dark:bg-slate-900/80 border p-4 flex flex-col justify-between transition-all duration-300 hover:shadow-xl relative overflow-hidden ${item.isAvailable === false
                    ? 'opacity-60 border-slate-200 dark:border-slate-800'
                    : 'border-slate-200 dark:border-slate-800 hover:border-emerald-500/80 shadow-md'
                    }`}
                >
                  {/* Popular Badge */}
                  {item.popular && (
                    <div className="absolute top-4 left-4 z-10 px-2.5 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 shadow-md">
                      <Flame className="w-3 h-3 fill-slate-950" />
                      <span>{language === 'bn' ? 'জনপ্রিয়' : 'Popular'}</span>
                    </div>
                  )}

                  {/* Admin Management Floating Toolbar */}
                  {isSuperOrAdmin && (
                    <div className="absolute top-4 right-4 z-10 flex items-center gap-1 bg-white/90 dark:bg-slate-950/90 backdrop-blur-md p-1 rounded-xl border border-slate-200 dark:border-slate-700 shadow-md">
                      <button
                        onClick={() => handleToggleAvailable(item)}
                        title={item.isAvailable ? 'Mark Out of Stock' : 'Mark Available'}
                        className="p-1 rounded text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                      >
                        {item.isAvailable ? <Eye className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> : <EyeOff className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />}
                      </button>
                      <button
                        onClick={() => handleOpenEditDish(item)}
                        title="Edit Dish"
                        className="p-1 rounded text-slate-500 dark:text-slate-400 hover:text-amber-600 dark:hover:text-amber-300"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => handleDeleteDish(item._id)}
                        title="Delete Dish"
                        className="p-1 rounded text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  <div>
                    {/* Food Image */}
                    <div className="relative w-full h-44 rounded-2xl overflow-hidden bg-slate-100 dark:bg-slate-950 mb-3.5">
                      <img
                        src={item.imageUrl}
                        alt={item.name}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-transparent to-transparent opacity-60" />
                      <span className="absolute bottom-2.5 right-2.5 px-3 py-1 rounded-xl bg-slate-950/80 backdrop-blur-md border border-amber-500/40 font-mono font-bold text-amber-300 text-sm">
                        ৳{item.price.toFixed(2)}
                      </span>
                    </div>

                    {/* Title & Desc */}
                    <div>
                      <h3 className="font-serif font-bold text-slate-900 dark:text-white text-base group-hover:text-emerald-700 dark:group-hover:text-amber-200 transition-colors">
                        {language === 'bn' ? item.nameBn : item.name}
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 line-clamp-2 leading-relaxed">
                        {language === 'bn' ? item.descriptionBn : item.description}
                      </p>
                    </div>
                  </div>

                  {/* Footer action */}
                  <div className="mt-4 pt-3 border-t border-slate-200 dark:border-slate-800/80 flex items-center justify-between">
                    <span className="text-[11px] text-slate-500 font-mono">
                      {item.calories ? `${item.calories} kcal` : item.category}
                    </span>

                    {item.isAvailable === false ? (
                      <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400 px-2 py-0.5 rounded bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800">
                        {language === 'bn' ? 'স্টক শেষ' : 'Out of Stock'}
                      </span>
                    ) : countInCart > 0 ? (
                      <div className="flex items-center gap-2 bg-emerald-50 dark:bg-emerald-950 border border-emerald-300 dark:border-emerald-600/60 rounded-xl p-1">
                        <button
                          onClick={() => removeFromCart(item._id || item.name)}
                          className="w-6 h-6 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center text-xs font-bold"
                        >
                          -
                        </button>
                        <span className="text-xs font-bold text-slate-900 dark:text-white px-1">
                          {countInCart}
                        </span>
                        <button
                          onClick={() => addToCart(item._id || item.name)}
                          className="w-6 h-6 rounded-lg bg-emerald-600 text-white flex items-center justify-center text-xs font-bold"
                        >
                          +
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={() => addToCart(item._id || item.name)}
                        className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-100 hover:bg-emerald-600 dark:bg-slate-800 dark:hover:bg-emerald-600 text-slate-700 hover:text-white dark:text-slate-200 dark:hover:text-slate-950 text-xs font-semibold border border-slate-200 dark:border-slate-700 transition-all shadow-xs"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{language === 'bn' ? 'অর্ডার কার্টে নিন' : 'Add to Cart'}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

      </main>

      {/* Admin Add / Edit Dish Modal */}
      {isDishModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-in fade-in">
          <div className="w-full max-w-md bg-slate-900 border border-emerald-700/80 rounded-3xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <h3 className="font-serif font-bold text-white text-base">
                {editingItem ? (language === 'bn' ? 'খাবার এডিট করুন' : 'Edit Dish') : (language === 'bn' ? 'নতুন খাবার যুক্ত করুন' : 'Add New Dish')}
              </h3>
              <button onClick={() => setIsDishModalOpen(false)} className="text-slate-400 hover:text-white">✕</button>
            </div>

            <form onSubmit={handleSaveDish} className="space-y-3.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">{language === 'bn' ? 'খাবারের নাম (ইংরেজি) *' : 'Dish Name (English) *'}</label>
                <input
                  type="text"
                  required
                  value={dishName}
                  onChange={e => setDishName(e.target.value)}
                  placeholder="e.g. Royal Shahi Halwa"
                  className="w-full px-3.5 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">{language === 'bn' ? 'নাম (বাংলা)' : 'Name (Bangla)'}</label>
                <input
                  type="text"
                  value={dishNameBn}
                  onChange={e => setDishNameBn(e.target.value)}
                  placeholder="যেমনঃ শাহী হালুয়া"
                  className="w-full px-3.5 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">{language === 'bn' ? 'মূল্য (৳) *' : 'Price (৳) *'}</label>
                  <input
                    type="number"
                    required
                    min="1"
                    value={dishPrice}
                    onChange={e => setDishPrice(Number(e.target.value))}
                    className="w-full px-3.5 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs font-mono font-bold text-amber-300"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">{language === 'bn' ? 'ক্যাটাগরি' : 'Category'}</label>
                  <select
                    value={dishCategory}
                    onChange={e => setDishCategory(e.target.value as any)}
                    className="w-full px-3.5 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
                  >
                    {dishCategory && !['Refreshments', 'Lunch', 'Beverages', 'Executive Catering', 'Dessert'].includes(dishCategory) && (
                      <option value={dishCategory}>{dishCategory}</option>
                    )}
                    <option value="Refreshments">Refreshments</option>
                    <option value="Lunch">Lunch</option>
                    <option value="Beverages">Beverages</option>
                    <option value="Executive Catering">Executive Catering</option>
                    <option value="Dessert">Dessert</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">{language === 'bn' ? 'ছবির URL' : 'Image URL'}</label>
                <input
                  type="text"
                  value={dishImageUrl}
                  onChange={e => setDishImageUrl(e.target.value)}
                  placeholder="https://images.unsplash.com/..."
                  className="w-full px-3.5 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">{language === 'bn' ? 'বিবরণ' : 'Description'}</label>
                <textarea
                  value={dishDescription}
                  onChange={e => setDishDescription(e.target.value)}
                  rows={2}
                  placeholder="Short description of the food item..."
                  className="w-full px-3.5 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsDishModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-xs text-slate-300"
                >
                  {language === 'bn' ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={savingDish}
                  className="px-5 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-amber-600 text-slate-950 font-bold text-xs disabled:opacity-60"
                >
                  {savingDish ? (language === 'bn' ? 'সেভ হচ্ছে...' : 'Saving...') : (language === 'bn' ? 'সংরক্ষণ করুন' : 'Save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <QuickOrderModal
        isOpen={isOrderModalOpen}
        onClose={() => setIsOrderModalOpen(false)}
        initialQuantities={Object.fromEntries(
          Object.entries(cart).map(([id, qty]) => {
            const item = menuItems.find((m) => (m._id || m.name) === id);
            return [item ? item.name : id, qty];
          })
        )}
        onSubmit={async (data) => {
          const res = await fetch('/api/orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ...data,
              customerName: data.customerName || user?.displayName || user?.name || 'User',
            }),
          });
          const json = await res.json().catch(() => ({}));
          if (!res.ok || !json.success) {
            throw new Error(json.error || 'Could not submit order');
          }
          setCart({});
        }}
      />
    </div>
  );
}

export default function MenuPage() {
  return (
    <AuthGuard>
      <MenuPageContent />
    </AuthGuard>
  );
}
