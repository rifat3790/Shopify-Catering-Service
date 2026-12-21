'use client';

import { useLayoutEffect, useRef } from 'react';

/**
 * Smoothly animates list items to their new position when the order changes (FLIP technique), like the
 * Messenger chat list. Give each item `data-flip-key="<stable id>"` inside the container; pass a value
 * that changes when the order changes.
 */
export function useFlipList<T extends HTMLElement>(orderKey: string) {
  const ref = useRef<T | null>(null);
  const positions = useRef(new Map<string, number>());

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const items = Array.from(el.querySelectorAll<HTMLElement>('[data-flip-key]'));
    const next = new Map<string, number>();
    for (const item of items) {
      const key = item.dataset.flipKey!;
      const top = item.offsetTop;
      next.set(key, top);
      const prev = positions.current.get(key);
      if (reduce || prev === undefined || prev === top) continue;
      item.animate(
        [{ transform: `translateY(${prev - top}px)` }, { transform: 'translateY(0)' }],
        { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
    }
    positions.current = next;
  }, [orderKey]);

  return ref;
}
