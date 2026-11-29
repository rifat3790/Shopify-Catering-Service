import type { AppNotification } from '@/context/NotificationContext';

type Lang = 'bn' | 'en' | string;

/** Title + body for a notification in the viewer's language (built from fields, so Bangla works too). */
export function formatNotification(n: AppNotification, lang: Lang): { title: string; body: string } {
  const bn = lang === 'bn';
  const who = n.actorName || (bn ? 'একজন মেম্বার' : 'A member');
  const items = n.itemsText || (bn ? 'ক্যাটারিং অর্ডার' : 'a catering order');
  switch (n.type) {
    case 'order_new':
      return {
        title: bn ? 'নতুন অর্ডার' : 'New order',
        body: bn ? `${who} অর্ডার করেছেন: ${items}` : `${who} ordered ${items}`,
      };
    case 'order_updated': {
      const cancelled = /cancel/i.test(n.title);
      return {
        title: bn ? (cancelled ? 'অর্ডার বাতিল' : 'অর্ডার আপডেট') : cancelled ? 'Order cancelled' : 'Order updated',
        body: bn
          ? cancelled
            ? `${who}-এর অর্ডার ${n.orderNumber} বাতিল হয়েছে`
            : `${who}-এর অর্ডার আপডেট হয়েছে: ${items}`
          : n.message,
      };
    }
    case 'order_deleted':
      return {
        title: bn ? 'অর্ডার মুছে ফেলা হয়েছে' : 'Order removed',
        body: bn ? `${who}-এর অর্ডার ${n.orderNumber} মুছে ফেলা হয়েছে` : n.message,
      };
    case 'duty':
      return {
        title: bn ? 'ক্যাটারিং দায়িত্ব' : 'Catering duty assigned',
        body: bn ? n.message.replace(/ is on catering duty for /, ' — দায়িত্বের তারিখ: ') : n.message,
      };
    case 'menu':
      return { title: bn ? 'মেনুতে নতুন খাবার' : 'New dish on the menu', body: n.message };
    case 'orders_open':
      return { title: bn ? 'অর্ডার চালু হয়েছে' : 'Ordering is open', body: bn ? 'এখন অর্ডার দেওয়া যাবে।' : n.message };
    case 'orders_closed':
      return { title: bn ? 'অর্ডার বন্ধ' : 'Ordering is closed', body: bn ? 'আজকের জন্য অর্ডার বন্ধ করা হয়েছে।' : n.message };
    default:
      return { title: n.title, body: n.message };
  }
}

export function timeAgo(iso: string, lang: Lang, now = Date.now()): string {
  const bn = lang === 'bn';
  const diff = Math.max(0, now - new Date(iso).getTime());
  const s = Math.floor(diff / 1000);
  if (!Number.isFinite(s)) return '';
  if (s < 45) return bn ? 'এইমাত্র' : 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return bn ? `${Math.max(1, m)} মিনিট আগে` : `${Math.max(1, m)}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return bn ? `${h} ঘণ্টা আগে` : `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return bn ? `${d} দিন আগে` : `${d}d ago`;
  return new Date(iso).toLocaleDateString();
}

export function avatarFor(n: AppNotification): string {
  return (
    n.actorAvatar ||
    `https://ui-avatars.com/api/?name=${encodeURIComponent(n.actorName || 'User')}&background=047857&color=fff`
  );
}
