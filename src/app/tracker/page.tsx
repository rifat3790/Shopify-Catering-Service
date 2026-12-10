'use client';

import React, { useState, useEffect, useMemo } from 'react';
import Sidebar from '@/components/Sidebar';
import AuthGuard from '@/components/AuthGuard';
import MetricsOverview from '@/components/MetricsOverview';
import LiveTrackerTable from '@/components/LiveTrackerTable';
import QuickOrderModal from '@/components/QuickOrderModal';
import InvoiceModal from '@/components/InvoiceModal';
import DateFilterPills from '@/components/DateFilterPills';
import DailyDutyScheduleCard from '@/components/DailyDutyScheduleCard';
import LoadErrorBanner from '@/components/LoadErrorBanner';
import { useLanguage } from '@/context/LanguageContext';
import { useToast } from '@/context/ToastContext';
import { OrderData } from '@/lib/types';
import { getClientCache, setClientCache, clearClientCache } from '@/lib/clientCache';
import { filterOrdersByDate, calculateStatsFromOrders, DateFilterType } from '@/lib/dateFilterUtils';
import { TableProperties, RefreshCw } from 'lucide-react';
import { useLiveRefresh } from '@/lib/liveSync';

function TrackerContent() {
  const { language } = useLanguage();
  const { toast } = useToast();
  
  // Instant 0ms cache initialize
  const [orders, setOrders] = useState<OrderData[]>(() => {
    return getClientCache<OrderData[]>('orders_list') || [];
  });
  const [totalBalance, setTotalBalance] = useState<number>(() => {
    return getClientCache<number>('total_balance') || 0;
  });
  const [dateFilter, setDateFilter] = useState<DateFilterType>('today');
  const [loading, setLoading] = useState<boolean>(() => {
    const cached = getClientCache<OrderData[]>('orders_list');
    return !cached || cached.length === 0;
  });
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isOrderModalOpen, setIsOrderModalOpen] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<OrderData | null>(null);

  const fetchTrackerData = async () => {
    try {
      const [ordersRes, usersRes] = await Promise.all([
        fetch(`/api/orders?t=${Date.now()}`, { cache: 'no-store' }),
        fetch(`/api/users?t=${Date.now()}`, { cache: 'no-store' })
      ]);
      const oData = await ordersRes.json().catch(() => null);
      if (ordersRes.ok && oData?.success && Array.isArray(oData.data)) {
        if (!oData.degraded) {
          setOrders(oData.data);
          setClientCache('orders_list', oData.data);
        }
        setLoadError(null);
      } else {
        setLoadError(oData?.error || `Failed to load tracker orders (${ordersRes.status})`);
      }
      if (usersRes.ok) {
        const uData = await usersRes.json().catch(() => null);
        if (uData?.success && Array.isArray(uData.data) && !uData.degraded) {
          const sum = uData.data.reduce((acc: number, curr: any) => acc + (Number(curr.balance) || 0), 0);
          setTotalBalance(sum);
          setClientCache('total_balance', sum);
        }
      }
    } catch (err: any) {
      console.warn("Using live data", err);
      setLoadError(err?.message || 'Unable to load tracker data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTrackerData();
    // Safety net only — live updates arrive through useLiveRefresh below
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      fetchTrackerData();
    }, 60000);
    return () => clearInterval(interval);
  }, []);

  // Live: new / edited / deleted orders and wallet changes from any user appear without refresh
  useLiveRefresh(['orders', 'users'], fetchTrackerData);

  // Filter orders by date
  const filteredOrders = useMemo(() => {
    return filterOrdersByDate(orders, dateFilter);
  }, [orders, dateFilter]);

  // Dynamic calculated stats for the selected date range
  const dynamicStats = useMemo(() => {
    return calculateStatsFromOrders(filteredOrders, totalBalance);
  }, [filteredOrders, totalBalance]);

  // Counts for date filter pills
  const dateCounts = useMemo(() => {
    return {
      today: filterOrdersByDate(orders, 'today').length,
      yesterday: filterOrdersByDate(orders, 'yesterday').length,
      '7days': filterOrdersByDate(orders, '7days').length,
      '30days': filterOrdersByDate(orders, '30days').length,
      '1year': filterOrdersByDate(orders, '1year').length,
      lifetime: orders.length,
    };
  }, [orders]);

  const handleCreateOrder = async (orderData: Partial<OrderData>) => {
    const res = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(orderData),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      throw new Error(data.error || `Failed to create order (${res.status})`);
    }
    clearClientCache('orders_list');
    clearClientCache('members_list');
    fetchTrackerData();
  };

  const handleUpdateStatus = async (id: string, newStatus: OrderData['status']) => {
    const prevSnapshot = orders;
    setOrders(prev => prev.map(o => (o._id === id || o.orderNumber === id) ? { ...o, status: newStatus } : o));
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success !== false) {
        toast.success(`Order status updated to ${newStatus}`, 'Status Updated');
        clearClientCache('orders_list');
        fetchTrackerData();
      } else {
        setOrders(prevSnapshot);
        toast.error(json.error || 'Failed to update status', 'Error');
      }
    } catch (e: any) {
      setOrders(prevSnapshot);
      toast.error(e.message || 'Error updating status', 'Failed');
    }
  };

  const handleDeleteOrder = async (id: string) => {
    const prevSnapshot = orders;
    setOrders(prev => prev.filter(o => o._id !== id && o.orderNumber !== id));
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success !== false) {
        toast.success('Order removed from tracker', 'Order Deleted');
        clearClientCache('orders_list');
        clearClientCache('members_list');
        fetchTrackerData();
      } else {
        setOrders(prevSnapshot);
        toast.error(json.error || 'Failed to delete order', 'Error');
      }
    } catch (err: any) {
      setOrders(prevSnapshot);
      toast.error(err.message || 'Error deleting order', 'Failed');
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 flex flex-col lg:flex-row text-slate-100">
      <Sidebar onOpenNewOrder={() => setIsOrderModalOpen(true)} />

      <div className="flex-1 flex flex-col min-w-0 overflow-y-auto">
        <main className="p-4 sm:p-6 lg:p-10 space-y-6 max-w-[1720px] w-full mx-auto">
          {/* Top Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-emerald-900/40">
            <div>
              <div className="flex items-center gap-2 mb-1 flex-wrap">
                <TableProperties className="w-5 h-5 text-amber-400" />
                <h1 className="text-xl sm:text-2xl font-bold font-serif text-white">
                  {language === 'bn' ? 'দৈনিক অর্ডার ও পেমেন্ট ট্র্যাকার লেজার' : 'Daily Order & Payment Tracker Ledger'}
                </h1>
              </div>
              <p className="text-xs text-slate-400">
                {language === 'bn' 
                  ? 'রিয়েল-টাইম বিল কালেকশন, কাস্টমার ব্যালেন্স ও ক্যাটারিং সেলস রেকর্ড'
                  : 'Real-time billing, collection status, customer cash balance, and refreshment records'}
              </p>
            </div>

            <div className="flex items-center gap-2 self-start sm:self-auto">
              <button
                onClick={() => fetchTrackerData()}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-800 transition-all hover:scale-105 shadow-sm"
              >
                <RefreshCw className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>{language === 'bn' ? 'রিফ্রেশ' : 'Refresh'}</span>
              </button>
              <button
                onClick={() => setIsOrderModalOpen(true)}
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-amber-600 hover:from-emerald-500 hover:to-amber-500 text-white font-bold text-xs shadow-md shadow-emerald-950/30 transition-all hover:scale-105"
              >
                + {language === 'bn' ? 'নতুন এন্ট্রি' : 'New Entry'}
              </button>
            </div>
          </div>

          {/* Date Range Filter Pills (Defaults to Today) */}
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <DateFilterPills
              selected={dateFilter}
              onChange={setDateFilter}
              counts={dateCounts}
            />
          </div>

          {/* Daily Duty Schedule Card */}
          <DailyDutyScheduleCard compact />

          {/* Top 5 Metrics Filtered Dynamically */}
          <MetricsOverview stats={dynamicStats} isLoading={loading} />

          {loadError && (
            <LoadErrorBanner
              compact={orders.length > 0}
              message={loadError}
              onRetry={() => {
                if (orders.length === 0) setLoading(true);
                fetchTrackerData();
              }}
              retrying={loading}
            />
          )}

          {/* Live Dynamic Table Filtered by Date */}
          {(!loadError || orders.length > 0) && (
            <LiveTrackerTable
              orders={filteredOrders}
              onOpenNewOrder={() => setIsOrderModalOpen(true)}
              onSelectInvoice={(order) => setSelectedInvoice(order)}
              onUpdateStatus={handleUpdateStatus}
              onDeleteOrder={handleDeleteOrder}
              isLoading={loading}
            />
          )}
        </main>
      </div>

      <QuickOrderModal
        isOpen={isOrderModalOpen}
        onClose={() => setIsOrderModalOpen(false)}
        onSubmit={handleCreateOrder}
      />

      <InvoiceModal
        order={selectedInvoice}
        onClose={() => setSelectedInvoice(null)}
      />
    </div>
  );
}

export default function TrackerPage() {
  return (
    <AuthGuard>
      <TrackerContent />
    </AuthGuard>
  );
}
