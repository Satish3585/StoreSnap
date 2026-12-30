import React, { useState, useEffect, useCallback } from 'react';
import useAuth from '../hooks/useAuth.js';
import { useOfflineControl } from '../context/OfflineContext.jsx';
import { useLanguage } from '../context/LanguageContext.jsx';
import NavIcon from '../components/layout/NavIcons.jsx';
import {
  getRetentionSummary,
  logRetentionNudge,
  createCustomer,
  updateCustomer,
  getCustomerHistory,
} from '../services/customerService.js';
import { getCacheItems, upsertCacheItem } from '../database/localDatabase.js';
import { enqueueSyncOp } from '../sync/syncQueue.js';
import { formatINR } from '../utils/formatCurrency.js';
import { formatDisplayDate } from '../utils/dateUtils.js';

function computeOfflineRetention(customers = [], orders = [], windowDays = 7) {
  const nowMs = Date.now();
  const dayMs = 86400000;
  const scored = customers.map((cust) => {
    const custOrders = orders
      .filter((o) => o.customerId === cust.customerId)
      .sort((a, b) => new Date(a.orderedAt) - new Date(b.orderedAt));
    let avgIntervalDays = 14;
    if (custOrders.length >= 2) {
      let gap = 0;
      for (let i = 1; i < custOrders.length; i += 1) {
        gap += Math.max(0, (new Date(custOrders[i].orderedAt) - new Date(custOrders[i - 1].orderedAt)) / dayMs);
      }
      avgIntervalDays = Math.max(3, gap / (custOrders.length - 1));
    }
    const last = custOrders[custOrders.length - 1];
    const daysSinceLastOrder = last ? Math.max(0, (nowMs - new Date(last.orderedAt)) / dayMs) : 999;
    const totalSpend = custOrders.reduce((s, o) => s + Number(o.totalAmount || 0), 0);
    const avgOrderValue = custOrders.length ? Math.round(totalSpend / custOrders.length) : 0;
    const isLapseRisk = daysSinceLastOrder > avgIntervalDays * 1.25;
    const digits = String(cust.phone || '').replace(/\D/g, '');
    const normalized = digits.length === 10 ? `91${digits}` : digits;
    const suggestedOfferAmount = isLapseRisk ? Math.min(50, Math.max(10, Math.round((avgOrderValue * 0.08) / 5) * 5 || 15)) : 0;
    const suggestedMessage = isLapseRisk
      ? `Namaste ${cust.name}, restock ${cust.usualItem || 'your weekly essentials'} today and enjoy ₹${suggestedOfferAmount} off.`
      : `Namaste ${cust.name}, reply anytime to reorder ${cust.usualItem || 'your weekly essentials'}.`;
    return {
      customerId: cust.customerId,
      name: cust.name,
      phone: cust.phone || '',
      usualItem: cust.usualItem || '',
      notes: cust.notes || '',
      orderCount: custOrders.length,
      avgOrderValue,
      avgIntervalDays: Number(avgIntervalDays.toFixed(1)),
      daysSinceLastOrder: Number(daysSinceLastOrder.toFixed(1)),
      isLapseRisk,
      suggestedOfferAmount,
      suggestedMessage,
      waUrl: normalized ? `https://wa.me/${normalized}?text=${encodeURIComponent(suggestedMessage)}` : '',
    };
  });
  const totalRevenue = orders.reduce((s, o) => s + Number(o.totalAmount || 0), 0);
  return {
    windowDays,
    attributedRetainedRevenue: 0,
    baselineRevenue: totalRevenue,
    attributedOrderCount: 0,
    baselineOrderCount: orders.length,
    atRiskCount: scored.filter((c) => c.isLapseRisk).length,
    conversionRatePct: 0,
    convertedNudgeCount: 0,
    nudgeCount: 0,
    customers: scored,
    attributedOrders: [],
  };
}

export default function RepeatCustomers({ sync }) {
  const { storeId } = useAuth();
  const { isOffline, forceOffline, setApiUnreachable } = useOfflineControl();
  const { t } = useLanguage();
  const [windowDays, setWindowDays] = useState(7);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [showAddCust, setShowAddCust] = useState(false);
  const [newCust, setNewCust] = useState({ name: '', phone: '', usualItem: '' });
  const [editingCust, setEditingCust] = useState(null);
  const [historyData, setHistoryData] = useState(null);
  const [sendingId, setSendingId] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [fetchState, setFetchState] = useState('ok');

  const loadOffline = useCallback(async () => {
    const [cCust, cOrd] = await Promise.all([
      getCacheItems('customers_cache', storeId).catch(() => []),
      getCacheItems('orders_cache', storeId).catch(() => []),
    ]);
    setSummary(computeOfflineRetention(cCust, cOrd, windowDays));
  }, [storeId, windowDays]);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError('');
    if (isOffline) {
      await loadOffline();
      setFetchState('offline');
      setApiUnreachable(false);
      setLoading(false);
      return;
    }
    try {
      const data = await getRetentionSummary(storeId, windowDays);
      setSummary(data);
      setFetchState('ok');
      setApiUnreachable(false);
    } catch {
      await loadOffline();
      setFetchState('unreachable');
      setApiUnreachable(true);
      setError(t('dashboard.apiUnreachableBanner'));
    } finally {
      setLoading(false);
    }
  }, [storeId, windowDays, isOffline, loadOffline, setApiUnreachable, t]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  const handleLogNudge = async (cust) => {
    setSendingId(cust.customerId);
    setMessage('');
    setError('');
    const payload = {
      nudgeId: `ndg_${Date.now().toString(36)}`,
      storeId,
      customerId: cust.customerId,
      channel: 'WHATSAPP',
      offerAmount: cust.suggestedOfferAmount,
      message: cust.suggestedMessage,
      sentAt: new Date().toISOString(),
    };

    let targetUrl = cust.waUrl;
    try {
      if (isOffline) throw new Error('offline');
      const res = await logRetentionNudge(payload);
      targetUrl = res.waUrl || targetUrl;
      setMessage(`${cust.name} nudged (${formatINR(cust.suggestedOfferAmount)}).`);
      await loadSummary();
    } catch (err) {
      if (err?.status >= 400 && err?.status < 500) {
        setError(err.message);
        return;
      }
      await enqueueSyncOp({ storeId, entity: 'nudge', action: 'CREATE', payload });
      await sync?.refreshCount(storeId);
      setMessage(`${t('sync.stateSavedDevice')} — ${t('sync.stateWaiting')}`);
    } finally {
      setSendingId('');
      if (targetUrl) {
        window.open(targetUrl, '_blank', 'noopener,noreferrer');
      }
    }
  };

  const handleAddCustomer = async (e) => {
    e.preventDefault();
    if (!newCust.name.trim() || !newCust.phone.trim()) {
      return setError(t('repeat.errCustomerFields'));
    }
    const payload = {
      customerId: `cust_${Date.now().toString(36)}`,
      storeId,
      name: newCust.name.trim(),
      phone: newCust.phone.trim(),
      usualItem: newCust.usualItem.trim(),
    };
    setError('');
    await upsertCacheItem('customers_cache', payload).catch(() => {});
    try {
      if (isOffline) throw new Error('offline');
      await createCustomer(payload);
      setMessage(`${payload.name} saved.`);
      setNewCust({ name: '', phone: '', usualItem: '' });
      setShowAddCust(false);
      await loadSummary();
    } catch (err) {
      if (err?.status >= 400 && err?.status < 500) {
        setError(err.message);
        return;
      }
      await enqueueSyncOp({ storeId, entity: 'customer', action: 'CREATE', payload });
      await sync?.refreshCount(storeId);
      setMessage(`${t('sync.stateSavedDevice')} — ${t('sync.stateWaiting')}`);
      setShowAddCust(false);
      await loadOffline();
    }
  };

  const handleSaveCustomerEdit = async (e) => {
    e.preventDefault();
    if (!editingCust) return;
    if (!editingCust.name.trim() || !editingCust.phone.trim()) {
      return setError(t('repeat.errCustomerFields'));
    }
    const payload = {
      storeId,
      customerId: editingCust.customerId,
      name: editingCust.name.trim(),
      phone: editingCust.phone.trim(),
      usualItem: (editingCust.usualItem || '').trim(),
      notes: (editingCust.notes || '').trim(),
    };
    const existingCached = (await getCacheItems('customers_cache', storeId).catch(() => []))
      .find((c) => c.customerId === editingCust.customerId);
    const cachePayload = existingCached ? { ...existingCached, ...payload } : payload;
    await upsertCacheItem('customers_cache', cachePayload).catch(() => {});
    try {
      if (isOffline) throw new Error('offline');
      await updateCustomer(editingCust.customerId, payload);
      setMessage(`${payload.name} updated.`);
      setEditingCust(null);
      await loadSummary();
    } catch (err) {
      if (err?.status >= 400 && err?.status < 500) {
        setError(err.message);
        return;
      }
      await enqueueSyncOp({ storeId, entity: 'customer', action: 'UPDATE', payload });
      await sync?.refreshCount(storeId);
      setMessage(`${t('sync.stateSavedDevice')} — ${t('sync.stateWaiting')}`);
      setEditingCust(null);
      await loadOffline();
    }
  };

  const handleOpenHistory = async (cust) => {
    setError('');
    if (isOffline) {
      const [cOrd, cUdh] = await Promise.all([
        getCacheItems('orders_cache', storeId).catch(() => []),
        getCacheItems('udhaar_cache', storeId).catch(() => []),
      ]);
      const orders = cOrd.filter((o) => o.customerId === cust.customerId);
      const udhaar = cUdh.filter((u) => u.customerId === cust.customerId);
      const outstandingBalance = udhaar.reduce((s, u) => s + Number(u.balanceAmount ?? u.amount ?? 0), 0);
      setHistoryData({ customer: cust, orders, udhaar, outstandingBalance });
      return;
    }
    try {
      const res = await getCustomerHistory(storeId, cust.customerId);
      setHistoryData(res);
    } catch (err) {
      setError(err.message);
    }
  };

  const customers = summary?.customers || [];
  const q = search.trim().toLowerCase();
  const visibleCustomers = customers.filter((c) => {
    if (filter === 'RISK' && !c.isLapseRisk) return false;
    if (!q) return true;
    return (
      String(c.name || '').toLowerCase().includes(q) ||
      String(c.phone || '').toLowerCase().includes(q) ||
      String(c.usualItem || '').toLowerCase().includes(q)
    );
  });
  const attributed = Number(summary?.attributedRetainedRevenue || 0);
  const baseline = Number(summary?.baselineRevenue || 0);
  const total = attributed + baseline;
  const attrPct = total > 0 ? Math.round((attributed / total) * 100) : 0;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('repeat.title')}</h1>
          <p className="page-subtitle tabular-nums">
            {t('repeat.subtitle', { days: windowDays })}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => setShowAddCust((prev) => !prev)}
        >
          {showAddCust ? t('common.close') : t('repeat.addBuyer')}
        </button>
      </div>

      {fetchState === 'offline' && (
        <div className="alert alert-info">
          {forceOffline ? t('dashboard.offlineBanner') : t('dashboard.offlineBrowserBanner')} — {t('repeat.offlineComputed')}
        </div>
      )}
      {error && (
        <div className="alert alert-error alert-with-action">
          <span>{error}</span>
          <button type="button" className="btn btn-outline btn-sm" onClick={loadSummary}>
            {t('dashboard.retry')}
          </button>
        </div>
      )}
      {message && <div className="alert alert-success">{message}</div>}

      {showAddCust && (
        <form className="card" onSubmit={handleAddCustomer}>
          <h2 className="card-title">{t('repeat.newBuyer')}</h2>
          <div className="field spacer-xs">
            <label className="field-label" htmlFor="cust-name">
              {t('orders.customer')}
            </label>
            <input
              id="cust-name"
              type="text"
              value={newCust.name}
              onChange={(e) => setNewCust((p) => ({ ...p, name: e.target.value }))}
              required
            />
          </div>
          <div className="form-row-2">
            <div className="field">
              <label className="field-label" htmlFor="cust-phone">
                {t('repeat.phone')}
              </label>
              <input
                id="cust-phone"
                type="tel"
                value={newCust.phone}
                onChange={(e) => setNewCust((p) => ({ ...p, phone: e.target.value }))}
                required
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="cust-item">
                {t('repeat.usualItem')}
              </label>
              <input
                id="cust-item"
                type="text"
                value={newCust.usualItem}
                onChange={(e) => setNewCust((p) => ({ ...p, usualItem: e.target.value }))}
              />
            </div>
          </div>
          <button type="submit" className="btn btn-primary btn-full">
            {t('repeat.saveBuyer')}
          </button>
        </form>
      )}

      {loading ? (
        <div className="card loading-card">{t('common.loading')}</div>
      ) : summary ? (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-label">{t('repeat.kpiAttributed')}</div>
              <div className="kpi-value kpi-value-emerald">{formatINR(attributed)}</div>
              <div className="kpi-meta tabular-nums">
                {t('attribution.ordersCount', { count: summary.attributedOrderCount })}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">{t('repeat.kpiBaseline')}</div>
              <div className="kpi-value">{formatINR(baseline)}</div>
              <div className="kpi-meta tabular-nums">
                {t('attribution.ordersCount', { count: summary.baselineOrderCount })}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">{t('repeat.kpiRisk')}</div>
              <div className={`kpi-value ${summary.atRiskCount > 0 ? 'kpi-value-red' : ''}`}>
                {summary.atRiskCount}
              </div>
              <div className="kpi-meta tabular-nums">days &gt; 1.25× cycle</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">{t('repeat.kpiConversion')}</div>
              <div className="kpi-value kpi-value-amber">{summary.conversionRatePct}%</div>
              <div className="kpi-meta tabular-nums">
                {summary.convertedNudgeCount}/{summary.nudgeCount} nudges
              </div>
            </div>
          </div>

          <section className="card">
            <div className="card-title-row">
              <h2 className="card-title">{t('attribution.title')}</h2>
              <div className="chip-row" style={{ marginBottom: 0 }}>
                {[7, 14].map((d) => (
                  <button
                    key={d}
                    type="button"
                    className={`chip ${windowDays === d ? 'chip-active' : ''}`}
                    onClick={() => setWindowDays(d)}
                  >
                    {d}d
                  </button>
                ))}
              </div>
            </div>
            <div className="revenue-bar">
              <div className="revenue-bar-attributed" style={{ width: `${attrPct}%` }} />
              <div className="revenue-bar-baseline" style={{ width: `${100 - attrPct}%` }} />
            </div>
            <div className="legend-row">
              <span>
                <strong>{t('attribution.attributedLabel')}:</strong> {formatINR(attributed)} ({attrPct}%)
              </span>
              <span>
                <strong>{t('attribution.baselineLabel')}:</strong> {formatINR(baseline)}
              </span>
            </div>
            <p className="field-hint spacer-xs">{t('attribution.ruleNote', { days: windowDays })}</p>
          </section>

          <div className="field">
            <input
              type="search"
              placeholder={t('shop.searchPlaceholder')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="chip-row">
            <button
              type="button"
              className={`chip ${filter === 'ALL' ? 'chip-active' : ''}`}
              onClick={() => setFilter('ALL')}
            >
              {t('repeat.allBuyers', { count: customers.length })}
            </button>
            <button
              type="button"
              className={`chip ${filter === 'RISK' ? 'chip-active' : ''}`}
              onClick={() => setFilter('RISK')}
            >
              {t('repeat.riskOnly', { count: summary.atRiskCount })}
            </button>
          </div>

          {visibleCustomers.length === 0 ? (
            <div className="empty-state">
              <strong>{t('repeat.emptyTitle')}</strong>
              {t('repeat.emptyCopy')}
            </div>
          ) : (
            <div className="list-stack">
              {visibleCustomers.map((cust) => (
                <div
                  key={cust.customerId}
                  className={`card card-tight ${cust.isLapseRisk ? 'card-red' : ''}`}
                >
                  <div className="item-top">
                    <div>
                      <div className="item-name">{cust.name}</div>
                      <div className="item-meta">
                        {cust.usualItem || 'Essentials'} · {cust.orderCount} orders ·{' '}
                        {formatINR(cust.avgOrderValue)}
                      </div>
                    </div>
                    <span className={`pill ${cust.isLapseRisk ? 'pill-red' : 'pill-emerald'}`}>
                      {cust.isLapseRisk ? 'Lapse risk' : 'Active'}
                    </span>
                  </div>

                  <div className="chip-row spacer-xs">
                    <span className="pill pill-navy">Cycle {cust.avgIntervalDays}d</span>
                    <span className="pill pill-amber">Idle {cust.daysSinceLastOrder}d</span>
                    {cust.isLapseRisk && (
                      <span className="pill pill-emerald">
                        {formatINR(cust.suggestedOfferAmount)}
                      </span>
                    )}
                    {cust.lastNudgeAt && (
                      <span className="pill pill-blue">{formatDisplayDate(cust.lastNudgeAt)}</span>
                    )}
                  </div>

                  <div className="btn-row spacer-xs">
                    <button
                      type="button"
                      className="btn btn-whatsapp btn-sm"
                      disabled={sendingId === cust.customerId}
                      onClick={() => handleLogNudge(cust)}
                    >
                      {sendingId === cust.customerId ? t('common.saving') : t('repeat.sendWa')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => setEditingCust({ ...cust })}
                    >
                      <NavIcon name="edit" size={14} />
                      <span>{t('products.edit')}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => handleOpenHistory(cust)}
                    >
                      <NavIcon name="history" size={14} />
                      <span>{t('repeat.viewHistory')}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {summary.attributedOrders?.length > 0 && (
            <section className="card spacer-md">
              <h2 className="card-title">{t('repeat.attributedOrders', { days: windowDays })}</h2>
              <div className="dashboard-col spacer-xs">
                {summary.attributedOrders.map((ord) => (
                  <div key={ord.orderId} className="item-top">
                    <div className="item-meta">
                      <strong>{ord.orderId}</strong> · {ord.customerId} · +{ord.hoursAfterNudge}h
                    </div>
                    <strong className="tabular-nums">{formatINR(ord.totalAmount)}</strong>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      ) : null}

      {editingCust && (
        <div className="modal-overlay" role="dialog" aria-modal="true" onClick={() => setEditingCust(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="card-title">{t('repeat.editBuyer')}</h2>
              <button type="button" className="modal-close-btn" onClick={() => setEditingCust(null)} aria-label={t('common.close')}>
                <NavIcon name="close" size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveCustomerEdit}>
              <div className="field">
                <label className="field-label" htmlFor="ec-name">{t('orders.customer')}</label>
                <input
                  id="ec-name"
                  type="text"
                  value={editingCust.name || ''}
                  onChange={(e) => setEditingCust((p) => ({ ...p, name: e.target.value }))}
                  required
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="ec-phone">{t('repeat.phone')}</label>
                <input
                  id="ec-phone"
                  type="tel"
                  value={editingCust.phone || ''}
                  onChange={(e) => setEditingCust((p) => ({ ...p, phone: e.target.value }))}
                  required
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="ec-item">{t('repeat.usualItem')}</label>
                <input
                  id="ec-item"
                  type="text"
                  value={editingCust.usualItem || ''}
                  onChange={(e) => setEditingCust((p) => ({ ...p, usualItem: e.target.value }))}
                />
              </div>
              <div className="btn-row">
                <button type="button" className="btn btn-outline" onClick={() => setEditingCust(null)}>
                  {t('common.cancel')}
                </button>
                <button type="submit" className="btn btn-primary">
                  {t('products.saveChanges')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {historyData && (
        <div className="modal-overlay" role="dialog" aria-modal="true" onClick={() => setHistoryData(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="card-title">{t('repeat.historyTitle')} — {historyData.customer?.name}</h2>
              <button type="button" className="modal-close-btn" onClick={() => setHistoryData(null)} aria-label={t('common.close')}>
                <NavIcon name="close" size={16} />
              </button>
            </div>
            <p className="muted-note tabular-nums">
              {t('udhaar.balanceLabel')}: <strong>{formatINR(historyData.outstandingBalance || 0)}</strong>
            </p>
            <h3 className="card-title spacer-sm">{t('nav.orders')} ({historyData.orders?.length || 0})</h3>
            <div className="ledger-list">
              {(historyData.orders || []).length === 0 ? (
                <div className="field-hint">{t('dashboard.recentOrdersEmpty')}</div>
              ) : (
                historyData.orders.map((o) => (
                  <div key={o.orderId} className="ledger-row tabular-nums">
                    <span>{o.orderId} · {formatDisplayDate(o.orderedAt)}</span>
                    <strong>{formatINR(o.totalAmount)}</strong>
                  </div>
                ))
              )}
            </div>
            <h3 className="card-title spacer-sm">{t('nav.udhaar')} ({historyData.udhaar?.length || 0})</h3>
            <div className="ledger-list">
              {(historyData.udhaar || []).length === 0 ? (
                <div className="field-hint">{t('udhaar.emptyOpen')}</div>
              ) : (
                historyData.udhaar.map((u) => (
                  <div key={u.udhaarId} className="ledger-row tabular-nums">
                    <span>{u.udhaarId} · {u.status}</span>
                    <strong>{formatINR(u.balanceAmount ?? u.amount ?? 0)}</strong>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
