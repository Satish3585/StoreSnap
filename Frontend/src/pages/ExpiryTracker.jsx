import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import { useOfflineControl } from '../context/OfflineContext.jsx';
import { useLanguage } from '../context/LanguageContext.jsx';
import { listExpiringProducts, updateProduct } from '../services/productService.js';
import { getCacheItems, upsertCacheItem } from '../database/localDatabase.js';
import { enqueueSyncOp } from '../sync/syncQueue.js';
import { formatINR } from '../utils/formatCurrency.js';
import { daysUntil, formatDisplayDate } from '../utils/dateUtils.js';

export default function ExpiryTracker({ sync }) {
  const { storeId } = useAuth();
  const { isOffline, forceOffline, setApiUnreachable } = useOfflineControl();
  const { t } = useLanguage();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('14');
  const [editingId, setEditingId] = useState('');
  const [draftDate, setDraftDate] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [fetchState, setFetchState] = useState('ok');

  const windows = [
    { key: 'EXPIRED', label: t('expiry.filterExpired') },
    { key: '7', label: '≤ 7d' },
    { key: '14', label: '≤ 14d' },
    { key: '30', label: '≤ 30d' },
    { key: 'ALL', label: t('expiry.filterAll') },
  ];

  const formatDays = (days) => {
    if (days < 0) return t('expiry.expiredDays', { days: Math.abs(days) });
    if (days === 0) return t('expiry.expiresToday');
    if (days === 1) return t('expiry.oneDayLeft');
    return t('expiry.daysLeft', { days });
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      if (isOffline) {
        const cached = await getCacheItems('products_cache', storeId).catch(() => []);
        const dated = cached
          .filter((p) => p.expiryDate)
          .map((p) => {
            const daysRemaining = daysUntil(p.expiryDate);
            const pct = daysRemaining < 0 ? 0 : daysRemaining <= 3 ? 25 : daysRemaining <= 7 ? 20 : daysRemaining <= 14 ? 10 : 0;
            return {
              ...p,
              daysRemaining,
              suggestedDiscountPct: pct,
              clearancePrice: pct ? Math.max(1, Math.round(Number(p.price) * (1 - pct / 100))) : Number(p.price),
            };
          })
          .sort((a, b) => a.daysRemaining - b.daysRemaining);
        setItems(dated);
        setFetchState('offline');
        setApiUnreachable(false);
        return;
      }
      const data = await listExpiringProducts(storeId, 3650);
      setItems(data);
      setFetchState('ok');
      setApiUnreachable(false);
    } catch {
      const cached = await getCacheItems('products_cache', storeId).catch(() => []);
      const dated = cached
        .filter((p) => p.expiryDate)
        .map((p) => {
          const daysRemaining = daysUntil(p.expiryDate);
          const pct = daysRemaining < 0 ? 0 : daysRemaining <= 3 ? 25 : daysRemaining <= 7 ? 20 : daysRemaining <= 14 ? 10 : 0;
          return {
            ...p,
            daysRemaining,
            suggestedDiscountPct: pct,
            clearancePrice: pct ? Math.max(1, Math.round(Number(p.price) * (1 - pct / 100))) : Number(p.price),
          };
        })
        .sort((a, b) => a.daysRemaining - b.daysRemaining);
      setItems(dated);
      setFetchState('unreachable');
      setApiUnreachable(true);
      setError(t('dashboard.apiUnreachableBanner'));
    } finally {
      setLoading(false);
    }
  }, [storeId, isOffline, setApiUnreachable, t]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filtered = useMemo(() => {
    if (filter === 'EXPIRED') return items.filter((i) => i.daysRemaining < 0);
    if (filter === 'ALL') return items;
    const limit = Number(filter);
    return items.filter((i) => i.daysRemaining <= limit);
  }, [items, filter]);

  const expiredCount = items.filter((i) => i.daysRemaining < 0).length;
  const urgentCount = items.filter((i) => i.daysRemaining >= 0 && i.daysRemaining <= 7).length;

  const saveDateChange = async (product) => {
    if (!draftDate) return;
    const updatedDays = daysUntil(draftDate);
    const updated = { ...product, expiryDate: draftDate, expiryConfirmed: true, daysRemaining: updatedDays };
    setItems((prev) =>
      prev.map((i) => (i.productId === product.productId ? updated : i)).sort((a, b) => a.daysRemaining - b.daysRemaining)
    );
    setEditingId('');
    await upsertCacheItem('products_cache', updated).catch(() => {});

    try {
      if (isOffline) throw new Error('offline');
      await updateProduct(product.productId, { storeId, expiryDate: draftDate, expiryConfirmed: true });
      setMessage(`${product.name}: ${formatDisplayDate(draftDate)}`);
    } catch (err) {
      if (err?.status >= 400 && err?.status < 500) {
        setError(err.message);
        loadData();
        return;
      }
      await enqueueSyncOp({
        storeId,
        entity: 'product',
        action: 'UPSERT',
        payload: { ...product, expiryDate: draftDate, expiryConfirmed: true },
      });
      await sync?.refreshCount(storeId);
      setMessage(`${t('sync.stateSavedDevice')} — ${t('sync.stateWaiting')}`);
    }
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('expiry.title')}</h1>
          <p className="page-subtitle tabular-nums">
            {t('expiry.subtitle', { expired: expiredCount, urgent: urgentCount })}
          </p>
        </div>
        <Link to="/scan" className="btn btn-primary btn-sm">
          {t('nav.snap')}
        </Link>
      </div>

      {message && <div className="alert alert-success">{message}</div>}
      {fetchState === 'offline' && (
        <div className="alert alert-info">
          {forceOffline ? t('dashboard.offlineBanner') : t('dashboard.offlineBrowserBanner')}
        </div>
      )}
      {error && (
        <div className="alert alert-error alert-with-action">
          <span>{error}</span>
          <button type="button" className="btn btn-outline btn-sm" onClick={loadData}>
            {t('dashboard.retry')}
          </button>
        </div>
      )}

      <div className="chip-row">
        {windows.map((w) => (
          <button
            key={w.key}
            type="button"
            className={`chip ${filter === w.key ? 'chip-active' : ''}`}
            onClick={() => setFilter(w.key)}
          >
            {w.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="card loading-card">{t('common.loading')}</div>
      ) : filtered.length === 0 ? (
        <div className="empty-state">
          <strong>{t('expiry.emptyTitle')}</strong>
          {t('expiry.emptyWindow')}
        </div>
      ) : (
        <div className="list-stack">
          {filtered.map((item) => {
            const isExpired = item.daysRemaining < 0;
            const shareText = `Clearance deal: ${item.name} now ${formatINR(
              item.clearancePrice
            )} (${item.suggestedDiscountPct}% off MRP ${formatINR(item.price)}).`;
            const waUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`;

            return (
              <div
                key={item.productId}
                className={`card card-tight ${isExpired ? 'card-red' : item.daysRemaining <= 7 ? 'card-amber' : ''}`}
              >
                <div className="item-top">
                  <div>
                    <div className="item-name">{item.name}</div>
                    <div className="item-meta">
                      {t('expiry.metaRow', {
                        date: formatDisplayDate(item.expiryDate),
                        qty: item.stockQty,
                      })}{' '}
                      · MRP {formatINR(item.price)}
                    </div>
                  </div>
                  <span className={`pill ${isExpired ? 'pill-red' : item.daysRemaining <= 7 ? 'pill-amber' : 'pill-emerald'}`}>
                    {formatDays(item.daysRemaining)}
                  </span>
                </div>

                {item.suggestedDiscountPct > 0 && !isExpired && (
                  <p className="item-meta spacer-xs">
                    {item.suggestedDiscountPct}% off → <strong>{formatINR(item.clearancePrice)}</strong>
                  </p>
                )}

                {editingId === item.productId ? (
                  <div className="spacer-sm">
                    <input
                      type="date"
                      value={draftDate}
                      onChange={(e) => setDraftDate(e.target.value)}
                      aria-label={t('expiry.editDate')}
                    />
                    <div className="btn-row spacer-xs">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => saveDateChange(item)}
                      >
                        {t('expiry.confirmDate')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => setEditingId('')}
                      >
                        {t('common.cancel')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="btn-row spacer-sm">
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => {
                        setEditingId(item.productId);
                        setDraftDate(item.expiryDate);
                      }}
                    >
                      {t('expiry.editDate')}
                    </button>
                    {!isExpired && item.suggestedDiscountPct > 0 && (
                      <a href={waUrl} target="_blank" rel="noreferrer" className="btn btn-whatsapp btn-sm">
                        {t('expiry.whatsappDeal')}
                      </a>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
