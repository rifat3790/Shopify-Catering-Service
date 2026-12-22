/**
 * Lazy entry points for receipt images: the generator (and JSZip) load only when someone downloads,
 * keeping them out of the Orders / My Hub page bundles.
 */
import type { OrderData } from './types';

type Gen = typeof import('./receiptGenerator');
let mod: Promise<Gen> | null = null;
const load = () => (mod ||= import('./receiptGenerator'));

export async function downloadReceiptPng(order: OrderData): Promise<void> {
  return (await load()).downloadReceiptPng(order);
}

export async function downloadFullOrdersTableAsImage(
  ...args: Parameters<Gen['downloadFullOrdersTableAsImage']>
): Promise<Awaited<ReturnType<Gen['downloadFullOrdersTableAsImage']>>> {
  return (await load()).downloadFullOrdersTableAsImage(...args);
}

/** Warm the module in the background (e.g. when a download button is hovered). */
export function preloadReceipts() {
  load().catch(() => {});
}
