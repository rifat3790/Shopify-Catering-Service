import { OrderData } from './types';

export interface ItemSummaryRow {
  key: string;        // normalized grouping key (lowercase English name)
  name: string;       // display name, e.g. "Singara"
  nameBn?: string;    // Bangla name from "Singara (সিঙ্গারা)", when present
  quantity: number;   // total pieces across all orders
  amount: number;     // total ৳ for this item (0 when unknown, e.g. legacy text-only orders)
  orders: number;     // number of orders containing this item
}

export interface ItemSummary {
  rows: ItemSummaryRow[];
  totalPieces: number;
  totalAmount: number;
  orderCount: number; // non-cancelled orders that were counted
}

/** "Singara (সিঙ্গারা)" -> { name: "Singara", nameBn: "সিঙ্গারা" } */
function splitName(raw: string): { name: string; nameBn?: string } {
  const str = String(raw || '').replace(/\s+/g, ' ').trim();
  const paren = str.indexOf('(');
  if (paren > 0) {
    const name = str.slice(0, paren).trim();
    const inner = str.slice(paren + 1).replace(/\)\s*$/, '').trim();
    // Ignore price hints such as "(৳5)" / "(Tk 5)"
    const nameBn = inner && !/^(৳|tk)?\s*\d/i.test(inner) ? inner : undefined;
    return { name: name || str, nameBn };
  }
  return { name: str };
}

/** Parses legacy text such as "1x Singara + 2 ta Somocha, Porota" */
function parseItemsText(text: string): Array<{ name: string; quantity: number }> {
  return String(text || '')
    .split(/[+,]/)
    .map((seg) => seg.trim())
    .filter(Boolean)
    .map((seg) => {
      const m = seg.match(/^(\d+)\s*(?:[x×]|ta|টা|টি|pcs?)?\s*(.+)$/i);
      if (m && m[2].trim()) return { name: m[2].trim(), quantity: Math.max(1, Number(m[1]) || 1) };
      return { name: seg, quantity: 1 };
    });
}

const PLACEHOLDER_KEYS = new Set(['catering order', 'quick order', 'ক্যাটারিং খাবার অর্ডার']);

/**
 * Item-wise totals (e.g. Singara x12, Somocha x8) for a set of orders.
 * Cancelled orders are excluded so the numbers match what actually needs to be bought/delivered.
 */
export function summarizeOrderItems(orders: OrderData[]): ItemSummary {
  const map = new Map<string, ItemSummaryRow>();
  const unpriced = new Set<string>(); // items with at least one line of unknown price
  let orderCount = 0;

  for (const o of orders || []) {
    if (!o || o.status === 'Cancelled') continue;
    orderCount++;

    const structured = Array.isArray(o.items) && o.items.length > 0;
    const lines: Array<{ name: string; quantity: number; amount: number; priced: boolean }> = structured
      ? (o.items || []).map((i) => {
          const qty = Math.max(0, Number(i.quantity) || 0);
          const sub = Number(i.subtotal);
          const amount = Number.isFinite(sub) && sub > 0 ? sub : qty * (Number(i.unitPrice) || 0);
          return { name: i.name, quantity: qty, amount, priced: amount > 0 };
        })
      : parseItemsText(o.itemsText).map((l) => ({ ...l, amount: 0, priced: false }));

    const seenInOrder = new Set<string>();
    for (const line of lines) {
      if (!line.name || line.quantity <= 0) continue;
      const { name, nameBn } = splitName(line.name);
      const key = name.toLowerCase();
      if (!key || PLACEHOLDER_KEYS.has(key)) continue;

      const row = map.get(key) || { key, name, nameBn, quantity: 0, amount: 0, orders: 0 };
      row.quantity += line.quantity;
      row.amount += line.amount;
      if (!line.priced) unpriced.add(key);
      if (!row.nameBn && nameBn) row.nameBn = nameBn;
      if (!seenInOrder.has(key)) {
        row.orders++;
        seenInOrder.add(key);
      }
      map.set(key, row);
    }
  }

  // A partial amount would be misleading — show ৳ only when every piece of that item is priced
  unpriced.forEach((key) => {
    const row = map.get(key);
    if (row) row.amount = 0;
  });

  const rows = Array.from(map.values()).sort(
    (a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name)
  );
  return {
    rows,
    totalPieces: rows.reduce((s, r) => s + r.quantity, 0),
    totalAmount: rows.reduce((s, r) => s + r.amount, 0),
    orderCount,
  };
}
