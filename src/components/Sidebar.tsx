'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { useToast } from '@/context/ToastContext';
import ProfileModal from './ProfileModal';
import QuickOrderModal from './QuickOrderModal';
import { RoutePermissions, DEFAULT_ROUTE_PERMISSIONS } from '@/lib/types';
import { getClientCache, setClientCache, clearClientCache } from '@/lib/clientCache';
import { notifyLiveChange } from '@/lib/liveSync';
import { 
  UtensilsCrossed, 
  LayoutDashboard, 
  TableProperties, 
  MenuSquare, 
  Users, 
  Calculator, 
  Crown, 
  User, 
  Wallet, 
  PlusCircle, 
  Languages, 
  LogOut, 
  ChevronRight,
  Menu,
  X,
  ShieldCheck,
  LogIn,
  MessageSquare,
  Edit3,
  Receipt,
  Lock,
  Palette,
  CalendarClock,
  Loader2,
  Send,
  Plus,
  LayoutGrid
} from 'lucide-react';
import { useTheme } from '@/context/ThemeContext';
import { useLiveRefresh } from '@/lib/liveSync';
import { useOrderAccess } from '@/lib/useOrderAccess';
import NotificationBell from './NotificationBell';

interface SidebarProps {
  onOpenNewOrder?: () => void;
}

export default function Sidebar({ onOpenNewOrder }: SidebarProps) {
  const pathname = usePathname();
  const { user, logout, refreshUser } = useAuth();
  const { language, toggleLanguage } = useLanguage();
  const { toast } = useToast();
  const { setIsThemeModalOpen } = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [internalOrderOpen, setInternalOrderOpen] = useState(false);
  const [closedPromptOpen, setClosedPromptOpen] = useState(false);
  const [routePerms, setRoutePerms] = useState<RoutePermissions>(() => {
    return getClientCache<RoutePermissions>('route_perms') || DEFAULT_ROUTE_PERMISSIONS;
  });

  const fetchRoutePerms = () =>
    fetch(`/api/admin/permissions?t=${Date.now()}`, { cache: 'no-store' })
      .then(r => r.json())
      .then(data => {
        if (data.success && data.data) {
          setRoutePerms(data.data);
          setClientCache('route_perms', data.data);
        }
      })
      .catch(() => {});


  // Live: menu visibility and order open/closed state follow admin changes without refresh
  useLiveRefresh(['permissions'], fetchRoutePerms);

  useEffect(() => {
    fetchRoutePerms();
  }, []);

  const isSuper = user?.role === 'super_admin';
  const isAdmin = user?.role === 'admin' || isSuper;

  // Check if a specific route is allowed for the user's role
  const isRouteAllowed = (path: string): boolean => {
    if (!user) return path === '/menu'; // unauthenticated can view menu
    if (isSuper) return true; // Super admin can access everything
    const role = user.role || 'user';
    const allowedList = role === 'admin' ? (routePerms.admin || []) : (routePerms.user || []);
    return allowedList.includes(path);
  };

  const navItems = [
    {
      href: '/menu',
      labelEn: 'Digital Menu',
      labelBn: 'ক্যাটারিং মেনু',
      icon: MenuSquare,
      badge: '',
      show: !user || isSuper || isRouteAllowed('/menu'),
    },
    {
      href: '/orders',
      labelEn: 'Order Details',
      labelBn: 'অর্ডার ডিটেইলস',
      icon: Receipt,
      badge: 'All',
      show: !!user && (isSuper || isRouteAllowed('/orders')),
    },
    {
      href: '/chat',
      labelEn: 'Team & Voice Chat',
      labelBn: 'টিম চ্যাট ও কল',
      icon: MessageSquare,
      badge: 'Live',
      show: !!user && (isSuper || isRouteAllowed('/chat')),
    },
    {
      href: '/tracker',
      labelEn: 'Live Ledger Tracker',
      labelBn: 'অর্ডার ট্র্যাকার',
      icon: TableProperties,
      badge: 'Live',
      show: !!user && (isSuper || isRouteAllowed('/tracker')),
    },
    {
      href: '/roster',
      labelEn: 'Duty Roster',
      labelBn: 'ডিউটি রোস্টার',
      icon: CalendarClock,
      badge: 'New',
      show: !!user,
    },
    {
      href: '/members',
      labelEn: 'Team Directory',
      labelBn: 'মেম্বার তালিকা',
      icon: Users,
      badge: '',
      show: !!user && (isSuper || isRouteAllowed('/members')),
    },
    {
      href: '/pos',
      labelEn: 'Express POS',
      labelBn: 'কাউন্টার পিওএস',
      icon: Calculator,
      badge: 'Fast',
      show: !!user && (isSuper || isRouteAllowed('/pos')),
    },
  ];

  // Dynamic role-based portal links
  const rolePortals = [
    {
      href: '/super-admin',
      labelEn: 'Super Admin',
      labelBn: 'সুপার অ্যাডমিন',
      icon: Crown,
      color: 'text-amber-400',
      show: isSuper, // ONLY SUPER ADMIN
    },
    {
      href: '/admin',
      labelEn: 'Admin Kitchen',
      labelBn: 'অ্যাডমিন কিচেন',
      icon: ShieldCheck,
      color: 'text-emerald-400',
      show: isAdmin, // Super Admin & Admin
    },
    {
      href: '/user',
      labelEn: 'My Catering Hub',
      labelBn: 'আমার খাবার ও ব্যালেন্স',
      icon: User,
      color: 'text-sky-400',
      show: !!user, // Available to all logged-in users
    },
  ].filter(p => p.show);

  // Decided from cached settings + live clock: never shows "open" for a moment after a refresh
  const orderAccess = useOrderAccess();
  const isOrderAllowedForMe = orderAccess.ready && orderAccess.allowed;

  // Bottom nav (mobile): hidden in chat, where the message box sits at the bottom
  const showBottomNav = !(pathname || '').startsWith('/chat');
  const bnActive = (href: string) => pathname === href || (pathname || '').startsWith(`${href}/`);
  type BottomItem = { href: string; label: string; icon: React.ComponentType<{ className?: string }>; active: boolean };
  const bottomItems: BottomItem[] = [];
  if (isSuper || isRouteAllowed('/menu')) {
    bottomItems.push({ href: '/menu', label: language === 'bn' ? 'মেনু' : 'Menu', icon: MenuSquare, active: bnActive('/menu') });
  }
  if (isSuper || isRouteAllowed('/orders')) {
    bottomItems.push({ href: '/orders', label: language === 'bn' ? 'অর্ডার' : 'Orders', icon: Receipt, active: bnActive('/orders') });
  }
  if (bottomItems.length < 2) {
    bottomItems.push({ href: '/user', label: language === 'bn' ? 'আমার হাব' : 'My Hub', icon: User, active: bnActive('/user') });
  }
  if (bottomItems.length < 2) {
    bottomItems.push({ href: '/chat', label: language === 'bn' ? 'চ্যাট' : 'Chat', icon: MessageSquare, active: bnActive('/chat') });
  }
  bottomItems.push({ href: '/roster', label: language === 'bn' ? 'ডিউটি' : 'Duty', icon: CalendarClock, active: bnActive('/roster') });

  // Lets the page reserve room at the bottom for the nav on phones
  useEffect(() => {
    const on = Boolean(user) && showBottomNav;
    document.body.classList.toggle('sc-has-bottom-nav', on);
    return () => document.body.classList.remove('sc-has-bottom-nav');
  }, [user, showBottomNav]);

  const handleOrderClick = () => {
    if (!orderAccess.ready) return;
    if (!orderAccess.allowed && !orderAccess.canRequest) {
      toast.warning(
        (language === 'bn' ? orderAccess.evaluation?.messageBn : orderAccess.evaluation?.messageEn) ||
          (language === 'bn' ? 'আজ অর্ডার বন্ধ।' : 'Ordering is closed today.'),
        language === 'bn' ? 'অর্ডার গ্রহণ বন্ধ' : 'Orders Closed'
      );
      return;
    }
    // Closed for me, but a request is possible: explain first, then open the order form in request mode
    if (!orderAccess.allowed) {
      setMobileOpen(false);
      setClosedPromptOpen(true);
      return;
    }
    openOrderForm();
  };

  const openOrderForm = () => {
    if (onOpenNewOrder) {
      onOpenNewOrder();
    } else {
      setInternalOrderOpen(true);
    }
  };

  const content = (
    <div className="flex flex-col h-full bg-slate-950 border-r border-emerald-900/40 text-slate-100 select-none">
      
      {/* Brand Header */}
      <div className="p-6 border-b border-emerald-900/40">
        <Link 
          href="/" 
          prefetch={true} 
          onClick={() => setMobileOpen(false)}
          className="flex items-center gap-3 group"
        >
          <div className="brand-mark w-11 h-11 rounded-2xl p-[1.5px] group-hover:scale-105 transition-transform duration-300">
            <div className="brand-mark-inner w-full h-full rounded-[14.5px] flex items-center justify-center">
              <UtensilsCrossed className="brand-mark-icon w-5 h-5 group-hover:rotate-12 transition-transform duration-300" />
            </div>
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="brand-title font-serif text-lg font-bold tracking-tight">
                Shopify Catering
              </span>
            </div>
            <p className="brand-subtitle text-[10px] font-semibold uppercase tracking-[0.14em]">
              {language === 'bn' ? 'এক্সিকিউটিভ ফুড পোর্টাল' : 'Executive Enterprise Portal'}
            </p>
          </div>
        </Link>
      </div>

      {/* Dynamic User Balance Card */}
      <div className="px-5 py-4">
        {user ? (
          <div className="p-3.5 rounded-2xl bg-slate-100 dark:bg-slate-900/90 dark:bg-gradient-to-br dark:from-emerald-950/60 dark:via-slate-900 dark:to-slate-950 border border-slate-200 dark:border-emerald-700/50 shadow-md transition-all group space-y-2.5">
            {/* User Profile Header with @username and Edit Profile */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <img
                  src={user.photoURL || user.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(user.displayName || 'User')}&background=047857&color=fff`}
                  alt="Profile"
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).src = `https://ui-avatars.com/api/?name=${encodeURIComponent(user.displayName || 'User')}&background=047857&color=fff`;
                  }}
                  className="w-8 h-8 rounded-full object-cover ring-2 ring-emerald-500/40 shrink-0"
                />
                <div className="min-w-0">
                  <p className="font-bold text-xs text-slate-900 dark:text-white truncate leading-tight">
                    {user.displayName || 'Member'}
                  </p>
                  <p className="text-[10px] text-amber-600 dark:text-amber-400 font-mono truncate leading-tight font-semibold">
                    {user.username || `@${user.email?.split('@')[0] || 'user'}`}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <NotificationBell variant="compact" />
                <button
                  type="button"
                  onClick={() => setIsThemeModalOpen(true)}
                  title={language === 'bn' ? 'থিম কালার কাস্টমাইজ করুন' : 'Change Theme & Colors'}
                  className="p-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-amber-900/60 text-slate-700 dark:text-slate-300 hover:text-amber-600 dark:hover:text-amber-300 border border-slate-300 dark:border-slate-700 transition-all hover:scale-105 shadow-sm"
                >
                  <Palette className="w-3 h-3 text-amber-500 dark:text-amber-400" />
                </button>

                <button
                  type="button"
                  onClick={() => setIsProfileModalOpen(true)}
                  title={language === 'bn' ? 'প্রোফাইল এডিট করুন' : 'Edit Profile'}
                  className="p-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-emerald-900/60 text-slate-700 dark:text-slate-300 hover:text-emerald-600 dark:hover:text-amber-300 border border-slate-300 dark:border-slate-700 transition-all hover:scale-105 shadow-sm"
                >
                  <Edit3 className="w-3 h-3" />
                </button>
              </div>
            </div>

            {/* Wallet Balance Link */}
            <Link
              href="/user"
              onClick={() => setMobileOpen(false)}
              className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800/80 hover:opacity-90 transition-opacity"
            >
              <div>
                <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 uppercase tracking-wider flex items-center gap-1">
                  <Wallet className="w-3 h-3 text-amber-500 dark:text-amber-400" />
                  <span>{language === 'bn' ? 'ব্যালেন্স' : 'Balance'}</span>
                </span>
                <span className="text-lg font-extrabold font-mono text-emerald-700 dark:text-emerald-400 group-hover:text-amber-600 dark:group-hover:text-amber-300 transition-colors">
                  ৳{(user.balance || 0).toFixed(2)}
                </span>
              </div>

              <div className="flex items-center gap-1">
                <span className="text-[9px] uppercase font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/30">
                  {user.role}
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" />
              </div>
            </Link>
          </div>
        ) : (
          <Link
            href="/login"
            className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-900 border border-amber-500/30 text-amber-300 text-xs font-bold hover:bg-slate-800 transition-all"
          >
            <div className="flex items-center gap-2">
              <LogIn className="w-4 h-4 text-amber-400" />
              <span>লগইন করুন (Sign In)</span>
            </div>
            <ChevronRight className="w-3.5 h-3.5" />
          </Link>
        )}

        {/* Quick Add Order CTA */}
        {user && (
          <button
            onClick={handleOrderClick}
            disabled={!orderAccess.ready}
            aria-busy={!orderAccess.ready}
            className={`w-full mt-3 py-2.5 px-4 rounded-xl font-bold text-xs shadow-lg transition-all duration-300 flex items-center justify-center gap-2 ${
              !orderAccess.ready
                ? 'bg-slate-900 border border-slate-700 text-slate-400 cursor-wait'
                : isOrderAllowedForMe
                ? 'bg-gradient-to-r from-emerald-500 via-emerald-400 to-amber-500 hover:from-emerald-400 hover:to-amber-400 text-slate-950 font-bold shadow-emerald-950/40 hover:scale-[1.02] active:scale-[0.98]'
                : 'bg-slate-900 border border-rose-500/40 text-rose-300 hover:bg-slate-850 hover:border-rose-400'
            }`}
          >
            {!orderAccess.ready ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{language === 'bn' ? 'যাচাই করা হচ্ছে…' : 'Checking…'}</span>
              </>
            ) : isOrderAllowedForMe ? (
              <>
                <PlusCircle className="w-4 h-4 text-slate-950" />
                <span className="text-slate-950 font-bold">{language === 'bn' ? 'নতুন খাবার অর্ডার' : 'New Quick Order'}</span>
              </>
            ) : (
              <>
                <Lock className="w-4 h-4 text-rose-400" />
                <span>{orderAccess.holiday ? (language === 'bn' ? 'আজ ছুটি — অর্ডার বন্ধ' : 'Holiday — Orders Closed') : language === 'bn' ? 'অর্ডার সময় শেষ (বন্ধ)' : 'Orders Closed'}</span>
              </>
            )}
          </button>
        )}
      </div>

      {/* Main Navigation Tabs */}
      <div className="flex-1 overflow-y-auto px-4 py-2 space-y-1.5">
        <p className="px-3 py-1.5 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
          {language === 'bn' ? 'মডিউল ও মেনু' : 'Navigation'}
        </p>

        {navItems.filter(item => item.show).map((item) => {
          const Icon = item.icon;
          const isActive = pathname === item.href;

          return (
            <Link
              key={item.href}
              href={item.href}
              prefetch={true}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-all ${
                isActive
                  ? 'bg-gradient-to-r from-emerald-500 to-amber-500 text-slate-950 font-bold shadow-md shadow-emerald-950/30'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-900'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <Icon className={`w-4 h-4 ${isActive ? 'text-slate-950' : 'text-slate-500 dark:text-slate-400'}`} />
                <span className={isActive ? 'text-slate-950 font-bold' : ''}>{language === 'bn' ? item.labelBn : item.labelEn}</span>
              </div>
              <div className="flex items-center gap-1.5">
                {item.badge && (
                  <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold font-mono leading-none ${
                    isActive
                      ? 'bg-black/20 text-slate-950 border border-black/10'
                      : 'bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/30'
                  }`}>
                    {item.badge}
                  </span>
                )}
              </div>
            </Link>
          );
        })}

        {/* Role Portals Section */}
        {rolePortals.length > 0 && (
          <div className="pt-4">
            <p className="px-3 py-1.5 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              {language === 'bn' ? 'অনুমোদিত ড্যাশবোর্ড' : 'Your Portals'}
            </p>

            <div className="mt-1.5 flex flex-col gap-2">
              {rolePortals.map((item) => {
                const Icon = item.icon;
                const isActive = pathname === item.href;

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    prefetch={true}
                    onClick={() => setMobileOpen(false)}
                    className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-all border ${
                      isActive
                        ? 'bg-gradient-to-r from-emerald-500 to-amber-500 text-slate-950 font-bold shadow-md border-transparent'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white bg-slate-50/70 dark:bg-slate-900/50 hover:bg-slate-100 dark:hover:bg-slate-900 border-slate-200/70 dark:border-slate-800/80'
                    }`}
                  >
                    <Icon className={`w-4 h-4 ${isActive ? 'text-slate-950' : item.color}`} />
                    <span className={isActive ? 'text-slate-950 font-bold' : ''}>{language === 'bn' ? item.labelBn : item.labelEn}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Sidebar Footer Controls */}
      <div className="p-4 border-t border-slate-900 bg-slate-950/80 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            {/* Language Toggle */}
            <button
              onClick={toggleLanguage}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-xs font-semibold text-emerald-300 border border-slate-800 transition-colors"
            >
              <Languages className="w-3.5 h-3.5 text-amber-400" />
              <span>{language === 'bn' ? 'বাংলা ➔ EN' : 'EN ➔ বাং'}</span>
            </button>

            {/* Theme Palette Button */}
            <button
              onClick={() => setIsThemeModalOpen(true)}
              title={language === 'bn' ? 'থিম কালার কাস্টমাইজেশন' : 'Theme Palette'}
              className="p-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-amber-400 border border-slate-800 transition-colors hover:scale-105"
            >
              <Palette className="w-4 h-4" />
            </button>
          </div>

          {/* Logout / Switch */}
          {user ? (
            <button
              onClick={() => logout()}
              title="Sign Out"
              className="p-2 rounded-xl bg-slate-900 hover:bg-rose-950/50 text-slate-400 hover:text-rose-400 border border-slate-800 transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          ) : (
            <Link
              href="/login"
              prefetch={true}
              className="text-xs font-bold text-amber-300 hover:underline"
            >
              লগইন
            </Link>
          )}
        </div>
      </div>

    </div>
  );

  return (
    <>
      {/* Orders closed: offer to send a request to the super admin */}
      {closedPromptOpen && (
        <div
          className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 sc-fade-in"
          onClick={() => setClosedPromptOpen(false)}
          onKeyDown={(e) => e.key === 'Escape' && setClosedPromptOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="orders-closed-title"
        >
          <div
            className="sc-pop-in w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-rose-500/30 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="relative px-6 pt-7 pb-5 text-center bg-gradient-to-b from-rose-500/10 to-transparent">
              <div className="mx-auto w-14 h-14 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center">
                <Lock className="w-7 h-7 text-rose-500" />
              </div>
              <h2 id="orders-closed-title" className="mt-4 text-lg font-extrabold text-slate-900 dark:text-white">
                {language === 'bn' ? 'আজকের অর্ডার বন্ধ হয়ে গেছে' : "Today's ordering is closed"}
              </h2>
              <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {(language === 'bn' ? orderAccess.evaluation?.messageBn : orderAccess.evaluation?.messageEn) ||
                  (language === 'bn' ? 'অর্ডারের নির্ধারিত সময় শেষ হয়ে গেছে।' : 'The daily order cutoff has passed.')}
              </p>
            </div>
            <div className="px-6 pb-2">
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/[0.07] p-4 flex gap-3">
                <Send className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {language === 'bn'
                    ? 'এখনও অর্ডার করতে চাইলে সুপার অ্যাডমিনের কাছে একটি রিকোয়েস্ট পাঠাতে পারেন। অনুমোদন হলে অর্ডারটি তৈরি হবে এবং আপনাকে জানানো হবে।'
                    : 'If you still need to order, you can send a request to the super admin. Your order is placed once it is approved, and you will be notified either way.'}
                </p>
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row gap-2 px-6 py-5">
              <button
                type="button"
                onClick={() => setClosedPromptOpen(false)}
                className="flex-1 px-4 py-2.5 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                {language === 'bn' ? 'ঠিক আছে' : 'Not now'}
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => {
                  setClosedPromptOpen(false);
                  openOrderForm();
                }}
                className="flex-1 px-4 py-2.5 rounded-xl text-xs font-bold bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 flex items-center justify-center gap-2 shadow-lg shadow-amber-900/20 transition-all hover:scale-[1.02] active:scale-[0.98]"
              >
                <Send className="w-4 h-4" />
                {language === 'bn' ? 'সুপার অ্যাডমিনকে রিকোয়েস্ট পাঠান' : 'Request from super admin'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Desktop Persistent Sidebar */}
      <aside className="sidebar-aside hidden lg:block w-72 shrink-0 h-dvh sticky top-0 z-40">
        {content}
      </aside>

      {/* Mobile Top Navbar with Hamburger */}
      <div className="lg:hidden sticky top-0 z-50 bg-slate-950/95 backdrop-blur-md border-b border-emerald-900/40 px-3 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-2 shrink-0">
        <Link href="/" className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-emerald-900/80 border border-amber-500/40 flex items-center justify-center text-amber-400 shrink-0">
            <UtensilsCrossed className="w-4 h-4" />
          </div>
          <span className="font-serif font-bold text-white text-sm sm:text-base truncate">Shopify Catering</span>
        </Link>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Notifications for Mobile */}
          <NotificationBell />
          {/* Theme Palette Button for Mobile */}
          <button
            onClick={() => setIsThemeModalOpen(true)}
            title={language === 'bn' ? 'থিম পরিবর্তন' : 'Change Theme'}
            className="p-1.5 sm:p-2 rounded-xl bg-slate-900 border border-slate-800 text-amber-400 hover:text-amber-300 transition-colors"
          >
            <Palette className="w-4 h-4" />
          </button>

          {user && (
            <Link
              href="/user"
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-950 border border-emerald-600/60 font-mono font-bold text-xs text-emerald-300"
            >
              <Wallet className="w-3 h-3 text-amber-400" />
              <span>৳{(user.balance || 0).toFixed(0)}</span>
            </Link>
          )}

          <button
            onClick={() => setMobileOpen(!mobileOpen)}
            className="p-1.5 sm:p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Slide-Out Drawer */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div className="w-72 max-w-[85vw] h-full bg-slate-950 shadow-2xl relative animate-in slide-in-from-left">
            {content}
          </div>
          <div
            className="flex-1 bg-black/75 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
          />
        </div>
      )}

      {/* Mobile bottom navigation: the most used pages one tap away */}
      {user && showBottomNav && (
        <nav
          aria-label={language === 'bn' ? 'প্রধান নেভিগেশন' : 'Main navigation'}
          className="sc-bottom-nav lg:hidden fixed bottom-0 inset-x-0 z-40"
        >
          <div className="mx-auto max-w-lg grid grid-cols-5 items-end px-2 pt-1.5">
            {bottomItems.slice(0, 2).map((it) => (
              <Link
                key={it.href}
                href={it.href}
                prefetch={true}
                aria-current={it.active ? 'page' : undefined}
                className={`sc-bn-item ${it.active ? 'is-active' : ''}`}
              >
                <it.icon className="w-[22px] h-[22px]" />
                <span>{it.label}</span>
              </Link>
            ))}
            <button
              type="button"
              onClick={handleOrderClick}
              disabled={!orderAccess.ready}
              aria-label={isOrderAllowedForMe ? (language === 'bn' ? 'নতুন অর্ডার' : 'New order') : (language === 'bn' ? 'অর্ডার বন্ধ' : 'Orders closed')}
              className="sc-bn-fab-wrap"
            >
              <span className={`sc-bn-fab ${isOrderAllowedForMe ? '' : 'is-closed'}`}>
                {!orderAccess.ready ? <Loader2 className="w-6 h-6 animate-spin" /> : isOrderAllowedForMe ? <Plus className="w-7 h-7" /> : <Lock className="w-6 h-6" />}
              </span>
              <span className="sc-bn-fab-label">
                {isOrderAllowedForMe ? (language === 'bn' ? 'অর্ডার' : 'Order') : (language === 'bn' ? 'বন্ধ' : 'Closed')}
              </span>
            </button>
            {bottomItems.slice(2, 3).map((it) => (
              <Link
                key={it.href}
                href={it.href}
                prefetch={true}
                aria-current={it.active ? 'page' : undefined}
                className={`sc-bn-item ${it.active ? 'is-active' : ''}`}
              >
                <it.icon className="w-[22px] h-[22px]" />
                <span>{it.label}</span>
              </Link>
            ))}
            <button type="button" onClick={() => setMobileOpen(true)} className={`sc-bn-item ${mobileOpen ? 'is-active' : ''}`}>
              <LayoutGrid className="w-[22px] h-[22px]" />
              <span>{language === 'bn' ? 'আরও' : 'More'}</span>
            </button>
          </div>
        </nav>
      )}

      {/* User Profile Settings Modal */}
      <ProfileModal
        isOpen={isProfileModalOpen}
        onClose={() => setIsProfileModalOpen(false)}
      />

      {/* Internal Quick Order Modal for anywhere on any page */}
      <QuickOrderModal
        isOpen={internalOrderOpen}
        onClose={() => setInternalOrderOpen(false)}
        onSubmit={async (data) => {
          const res = await fetch('/api/orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data),
          });
          const json = await res.json().catch(() => ({}));
          if (!res.ok || !json.success) {
            throw new Error(json.error || `Failed to create order (${res.status})`);
          }
          clearClientCache('orders_list');
          clearClientCache('members_list');
          notifyLiveChange('orders', 'users');
        }}
      />
    </>
  );
}
