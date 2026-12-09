'use client';

import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { OrderData } from '@/lib/types';

function fallbackAvatarUrl(name?: string) {
  return `https://ui-avatars.com/api/?name=${encodeURIComponent(name || 'User')}&background=047857&color=fff`;
}

/**
 * Wraps a target element and reveals the last editor's name (and avatar/timestamp)
 * ONLY while hovered or focused, using a body portal so parent table overflow never clips it.
 */
export function EditedByTooltip({
  order,
  children,
  className = '',
}: {
  order: Pick<OrderData, 'lastEditedByName' | 'lastEditedByEmail' | 'lastEditedByAvatar' | 'lastEditedAt'>;
  children: React.ReactNode;
  className?: string;
}) {
  const editorName = (order.lastEditedByName || '').trim();
  const triggerRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ left: number; top: number; placeBelow: boolean } | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!editorName) {
    return <div className={className}>{children}</div>;
  }

  const editedTime = order.lastEditedAt
    ? new Date(order.lastEditedAt).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '';

  const showTooltip = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const placeBelow = rect.top < 72;
    const left = Math.min(Math.max(12, rect.left + Math.min(rect.width / 2, 24)), window.innerWidth - 220);
    const top = placeBelow ? rect.bottom + 8 : rect.top - 8;
    setCoords({ left, top, placeBelow });
  };

  const hideTooltip = () => setCoords(null);

  const editorAvatar = order.lastEditedByAvatar || fallbackAvatarUrl(editorName);
  const nativeTitle = editedTime ? `Edited by ${editorName} (${editedTime})` : `Edited by ${editorName}`;

  return (
    <div
      ref={triggerRef}
      title={nativeTitle}
      onMouseEnter={showTooltip}
      onMouseLeave={hideTooltip}
      onFocus={showTooltip}
      onBlur={hideTooltip}
      className={className}
    >
      {children}
      {mounted && coords &&
        createPortal(
          <div
            style={{
              position: 'fixed',
              left: coords.left,
              top: coords.top,
              transform: coords.placeBelow ? 'translateY(0)' : 'translateY(-100%)',
            }}
            className="z-[150] pointer-events-none px-2.5 py-1.5 rounded-xl bg-slate-900/95 dark:bg-slate-950/95 text-white border border-emerald-500/40 shadow-xl backdrop-blur-md flex items-center gap-2 max-w-[260px]"
          >
            <img
              src={editorAvatar}
              alt={editorName}
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).src = fallbackAvatarUrl(editorName);
              }}
              className="w-5 h-5 rounded-full object-cover ring-1 ring-emerald-400/50 shrink-0"
            />
            <div className="min-w-0 leading-tight">
              <p className="text-[11px] font-semibold text-emerald-300 truncate">
                Edited by <span className="text-white">{editorName}</span>
              </p>
              {editedTime && (
                <p className="text-[9px] text-slate-400 font-mono truncate">{editedTime}</p>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

/**
 * Displays the order owner's own avatar, name, and subtitle cleanly;
 * if the order was edited, hovering reveals who edited it without replacing the owner's image.
 */
export function OrderCustomerCell({
  order,
  subtitle,
  avatarSize = 'sm',
  ringClass = 'ring-1 ring-emerald-500/40',
  truncate = false,
  nameClassName = 'font-bold text-slate-900 dark:text-white text-xs',
  subtitleClassName = 'text-[10px] text-slate-500 dark:text-slate-400 font-mono',
}: {
  order: OrderData;
  subtitle: string;
  avatarSize?: 'sm' | 'md';
  ringClass?: string;
  truncate?: boolean;
  nameClassName?: string;
  subtitleClassName?: string;
}) {
  const sizeCls = avatarSize === 'md' ? 'w-9 h-9' : 'w-8 h-8';
  const avatarSrc = order.customerAvatar || fallbackAvatarUrl(order.customerName);

  return (
    <EditedByTooltip order={order} className="inline-flex max-w-full">
      <div className={`flex items-center gap-2.5 ${truncate ? 'min-w-0 w-full' : ''}`}>
        <img
          src={avatarSrc}
          alt={order.customerName}
          onError={(e) => {
            (e.currentTarget as HTMLImageElement).src = fallbackAvatarUrl(order.customerName);
          }}
          className={`${sizeCls} rounded-full object-cover ${ringClass} shrink-0`}
        />
        <div className={truncate ? 'min-w-0 flex-1' : undefined}>
          <p className={`${nameClassName} ${truncate ? 'truncate' : ''}`}>{order.customerName}</p>
          <p className={`${subtitleClassName} ${truncate ? 'truncate' : ''}`}>{subtitle}</p>
        </div>
      </div>
    </EditedByTooltip>
  );
}
