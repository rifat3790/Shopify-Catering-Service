export type DateFilterType = 'today' | 'yesterday' | '7days' | '30days' | '1year' | 'lifetime';

/**
 * Returns today's exact calendar date (YYYY-MM-DD) in Bangladesh Time (Asia/Dhaka, GMT+6).
 * Prevents UTC midnight-to-6AM off-by-one-day drift.
 */
export function getBangladeshTodayDateString(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    const nowUtc = new Date();
    const bdTime = new Date(nowUtc.getTime() + (6 * 60 + nowUtc.getTimezoneOffset()) * 60 * 1000);
    const y = bdTime.getFullYear();
    const m = String(bdTime.getMonth() + 1).padStart(2, '0');
    const d = String(bdTime.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
}

/** Returns the Bangladesh-timezone [start, end] Date window for a filter, or null for 'lifetime'. */
export function getDateFilterRange(filter: DateFilterType): { start: Date; end: Date } | null {
  if (filter === 'lifetime') return null;

  const DAY_MS = 24 * 60 * 60 * 1000;
  const bdToday = getBangladeshTodayDateString();
  const [bdY, bdM, bdD] = bdToday.split('-').map(Number);

  const startOfToday = new Date(`${bdToday}T00:00:00+06:00`);
  const endOfToday = new Date(startOfToday.getTime() + DAY_MS - 1);
  const startOfYesterday = new Date(startOfToday.getTime() - DAY_MS);
  const endOfYesterday = new Date(endOfToday.getTime() - DAY_MS);
  const sevenDaysAgo = new Date(startOfToday.getTime() - 6 * DAY_MS);
  const thirtyDaysAgo = new Date(startOfToday.getTime() - 29 * DAY_MS);
  const oneYearAgo = new Date(
    `${bdY - 1}-${String(bdM).padStart(2, '0')}-${String(bdD).padStart(2, '0')}T00:00:00+06:00`
  );

  switch (filter) {
    case 'today':
      return { start: startOfToday, end: endOfToday };
    case 'yesterday':
      return { start: startOfYesterday, end: endOfYesterday };
    case '7days':
      return { start: sevenDaysAgo, end: endOfToday };
    case '30days':
      return { start: thirtyDaysAgo, end: endOfToday };
    case '1year':
      return { start: oneYearAgo, end: endOfToday };
    default:
      return null;
  }
}

export function filterOrdersByDate<T extends { orderDate?: string | Date; createdAt?: string | Date }>(
  items: T[],
  filter: DateFilterType
): T[] {
  const range = getDateFilterRange(filter);
  if (!range) return items;

  const startMs = range.start.getTime();
  const endMs = range.end.getTime();

  return items.filter((item) => {
    const rawDate = item.orderDate || item.createdAt;
    if (!rawDate) return false;
    const itemTime = new Date(rawDate).getTime();
    if (isNaN(itemTime)) return false;
    return itemTime >= startMs && itemTime <= endMs;
  });
}

/** Amount actually collected for an order: tendered cash minus change handed back (never above the bill). */
export function collectedAmount(o: any): number {
  return Math.min(Number(o?.paidAmount) || 0, Number(o?.totalBill) || 0);
}

export function calculateStatsFromOrders(allOrders: any[], totalMemberBalance?: number) {
  // Cancelled orders don't count towards billed / collected / due figures
  const orders = allOrders.filter(o => o.status !== 'Cancelled');
  const completedOrders = orders.filter(o => o.status === 'Paid');
  const activeOrdersCount = orders.filter(o => Number(o.totalBill) > 0).length;
  
  const totalBill = orders.reduce((acc, curr) => acc + (Number(curr.totalBill) || 0), 0);
  const totalPaid = orders.reduce((acc, curr) => acc + collectedAmount(curr), 0);
  
  const totalRefundChange = orders.reduce((acc, curr) => {
    const diff = (Number(curr.paidAmount) || 0) - (Number(curr.totalBill) || 0);
    return diff > 0 ? acc + diff : acc;
  }, 0);

  const totalDue = orders.reduce((acc, curr) => {
    const diff = (Number(curr.totalBill) || 0) - (Number(curr.paidAmount) || 0);
    return diff > 0 ? acc + diff : acc;
  }, 0);

  const collectionRate = totalBill > 0 ? ((totalPaid / totalBill) * 100).toFixed(1) : "0.0";

  return {
    ordersCount: activeOrdersCount,
    completedOrdersCount: completedOrders.length,
    totalOrders: allOrders.length,
    totalBill,
    totalPaid,
    totalRefundChange,
    totalDue,
    totalMemberBalance,
    collectionRate: `${collectionRate}%`,
    rawCollectionRate: parseFloat(collectionRate) || 0
  };
}
