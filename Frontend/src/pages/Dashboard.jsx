import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import { useOfflineControl } from '../context/OfflineContext.jsx';
import { useLanguage } from '../context/LanguageContext.jsx';
import NavIcon from '../components/layout/NavIcons.jsx';
import {
  SalesOrdersChart,
  StockDistributionChart,
  ExpiryOverviewChart,
  RepeatBuyerChart,
} from '../components/dashboard/DashboardCharts.jsx';
import { listProducts, listExpiringProducts } from '../services/productService.js';
import { listOrders, listUdhaar } from '../services/orderService.js';
import { fetchStoreProfile } from '../services/authService.js';
import { getRetentionSummary } from '../services/customerService.js';
import { isAuthError } from '../services/api.js';
import { getCacheItems, putCacheItems } from '../database/localDatabase.js';
import { formatINR } from '../utils/formatCurrency.js';
import { daysUntil, formatDisplayDate } from '../utils/dateUtils.js';

export default function Dashboard({ sync }) {
  const { user, storeId, storeProfile, setStoreProfile, isAuthenticated } = useAuth();
  const { isOffline, browserOnline, forceOffline, setForceOffline, setApiUnreachable } = useOfflineControl();
  const { t } = useLanguage();
  const [loading, setLoading] = useState(true);
  const [fetchState, setFetchState] = useState('ok'); // 'ok' | 'signed_out' | 'offline' | 'unreachable'
  const [data, setData] = useState({
    products: [],
    expiring: [],
    orders: [],
    udhaar: [],
    retention: {
      attributedRetainedRevenue: 0,
      baselineRevenue: 0,
      totalRevenue: 0,
      attributedOrderCount: 0,
      baselineOrderCount: 0,
      atRiskCount: 0,
      repeatBuyerCount: 0,
      totalCustomers: 0,
      nudgesSent: 0,
      conversionRatePct: 0,
      windowDays: 7,
    },
  });

  const formatLocalizedDays = (days) => {
    if (days === null || days === undefined) return t('expiry.noDate');
    if (days < 0) return t('expiry.expiredDays', { days: Math.abs(days) });
    if (days === 0) return t('expiry.expiresToday');
    if (days === 1) return t('expiry.oneDayLeft');
    return t('expiry.daysLeft', { days });
  };

  const loadFromCache = useCallback(async () => {
    const [cachedProducts, cachedOrders, cachedUdhaar] = await Promise.all([
      getCacheItems('products_cache', storeId).catch(() => []),
      getCacheItems('orders_cache', storeId).catch(() => []),
      getCacheItems('udhaar_cache', storeId).catch(() => []),
    ]);

    const localExpiring = cachedProducts
      .filter((p) => p.expiryDate)
      .map((p) => ({ ...p, daysRemaining: daysUntil(p.expiryDate) }))
      .filter((p) => p.daysRemaining !== null && p.daysRemaining <= 14)
      .sort((a, b) => a.daysRemaining - b.daysRemaining);

    const activeCachedOrders = cachedOrders.filter(
      (o) => String(o?.orderStatus || '').toUpperCase() !== 'CANCELLED'
    );
    const baseline = activeCachedOrders.reduce((s, o) => s + Number(o.totalAmount || 0), 0);
    setData({
      products: cachedProducts,
      expiring: localExpiring,
      orders: cachedOrders,
      udhaar: cachedUdhaar,
      retention: {
        attributedRetainedRevenue: 0,
        baselineRevenue: baseline,
        totalRevenue: baseline,
        attributedOrderCount: 0,
        baselineOrderCount: activeCachedOrders.length,
        atRiskCount: 0,
        repeatBuyerCount: 0,
        totalCustomers: 0,
        nudgesSent: 0,
        conversionRatePct: 0,
        windowDays: 7,
      },
    });
  }, [storeId]);

  const loadDashboard = useCallback(async () => {
    setLoading(true);

    if (isOffline) {
      await loadFromCache();
      setFetchState('offline');
      setApiUnreachable(false);
      setLoading(false);
      return;
    }

    if (!isAuthenticated) {
      await loadFromCache();
      setFetchState('signed_out');
      setApiUnreachable(false);
      setLoading(false);
      return;
    }

    try {
      const [products, expiring, orders, udhaar, retention, profile] = await Promise.all([
        listProducts(storeId),
        listExpiringProducts(storeId, 14),
        listOrders(storeId),
        listUdhaar(storeId),
        getRetentionSummary(storeId, 7),
        fetchStoreProfile(storeId).catch(() => null),
      ]);

      await Promise.all([
        putCacheItems('products_cache', products),
        putCacheItems('orders_cache', orders),
        putCacheItems('udhaar_cache', udhaar),
      ]).catch(() => {});

      if (profile) setStoreProfile(profile);
      setData({ products, expiring, orders, udhaar, retention });
      setFetchState('ok');
      setApiUnreachable(false);
    } catch (err) {
      await loadFromCache();
      if (isAuthError(err)) {
        // An unauthenticated 401/403 must never be displayed as a backend outage.
        setFetchState('signed_out');
        setApiUnreachable(false);
      } else {
        setFetchState('unreachable');
        setApiUnreachable(true);
      }
    } finally {
      setLoading(false);
    }
  }, [storeId, isOffline, isAuthenticated, loadFromCache, setApiUnreachable, setStoreProfile]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard, sync?.lastSyncTs]);

  const pendingUdhaar = data.udhaar.filter((u) => {
    const bal = u.balanceAmount !== null && u.balanceAmount !== undefined ? Number(u.balanceAmount) : Number(u.amount || 0);
    return (u.status === 'PENDING' || u.status === 'PARTIAL') && bal > 0;
  });
  const pendingUdhaarTotal = pendingUdhaar.reduce((s, u) => {
    const bal = u.balanceAmount !== null && u.balanceAmount !== undefined ? Number(u.balanceAmount) : Number(u.amount || 0);
    return s + bal;
  }, 0);

  const lowStockItems = data.products
    .filter((p) => Number(p.stockQty || 0) <= Number(p.lowStockThreshold ?? 5))
    .sort((a, b) => Number(a.stockQty || 0) - Number(b.stockQty || 0));

  const activeOrders = data.orders.filter(
    (o) => String(o?.orderStatus || '').toUpperCase() !== 'CANCELLED'
  );
  const nowDate = new Date();
  const todayLocal = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, '0')}-${String(nowDate.getDate()).padStart(2, '0')}`;
  const todayOrders = activeOrders.filter((o) => {
    if (!o?.orderedAt) return false;
    const d = new Date(o.orderedAt);
    if (!Number.isFinite(d.getTime())) return false;
    const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return ymd === todayLocal;
  });
  const todaySales = todayOrders.reduce((s, o) => s + Number(o.totalAmount || 0), 0);
  const totalSales = activeOrders.reduce((s, o) => s + Number(o.totalAmount || 0), 0);
  const pendingOrdersCount = activeOrders.filter((o) => {
    const st = String(o?.orderStatus || 'NEW').toUpperCase();
    return st !== 'COMPLETED' || o?.reconciliationStatus === 'PENDING_MANUAL';
  }).length;
  const confirmedOrders = activeOrders.filter((o) => o.reconciliationStatus === 'CONFIRMED');
  const pendingReconOrders = activeOrders.filter((o) => o.reconciliationStatus === 'PENDING_MANUAL');
  const confirmedCollected = confirmedOrders.reduce((s, o) => s + Number(o.totalAmount || 0), 0);

  const expiredOnlyCount = data.expiring.filter((i) => {
    const d = i.daysRemaining ?? daysUntil(i.expiryDate);
    return d !== null && d < 0;
  }).length;
  const upcomingExpiryCount = Math.max(0, data.expiring.length - expiredOnlyCount);

  const recentOrders = [...data.orders]
    .sort((a, b) => new Date(b.orderedAt || 0) - new Date(a.orderedAt || 0))
    .slice(0, 6);

  const syncStatusLabel =
    sync?.syncState === 'syncing'
      ? t('sync.stateSyncing')
      : sync?.syncState === 'failed'
        ? 'Synchronization failed'
        : sync?.syncState === 'auth_required'
          ? 'Sign in to sync'
          : sync?.pendingCount > 0
            ? 'Synchronization pending'
            : sync?.lastSyncTs
              ? 'Up to date'
              : 'Idle';

  const connectionLabel = !browserOnline
    ? 'Browser offline'
    : forceOffline
      ? 'Manual offline mode'
      : fetchState === 'unreachable'
        ? 'Backend unavailable'
        : !isAuthenticated || fetchState === 'signed_out'
          ? 'Online · Signed out'
          : sync?.syncState === 'failed'
            ? 'Sync failed'
            : sync?.pendingCount > 0
              ? `Sync pending (${sync.pendingCount})`
              : 'Online & authenticated';

  const isEmptyOnline =
    !loading &&
    fetchState === 'ok' &&
    data.products.length === 0 &&
    data.orders.length === 0 &&
    data.udhaar.length === 0;

  const showUnreachableBanner =
    fetchState === 'unreachable' || (isAuthenticated && Boolean(sync?.syncErrorNotice));

  const handleRetryAll = () => {
    loadDashboard();
    if (!isOffline && isAuthenticated) sync?.syncNow(storeId);
  };

  const heroShopName = storeProfile?.name || t('brand.name');
  const heroShopLocation = storeProfile?.location || '';

  return (
    <div className="page">
      {/* 1. Dark Navy Welcome Section with Live Store Snapshot */}
      <section className="hero-wrap hero-dark-welcome" aria-label={heroShopName}>
        <div className="hero-unified-content">
          <div className="hero-eyebrow-dark">
            <span className="hero-eyebrow-dot" aria-hidden="true" />
            <span>
              StoreSnap — Snap. Speak. Sell.
              {heroShopLocation ? ` · ${heroShopLocation}` : ''}
            </span>
          </div>

          <h1 className="hero-title-dark">Daily store ledger &amp; expiry desk</h1>
          <p className="hero-copy-dark">
            Track shelf expiry with OCR and manual confirmation, queue stock and Udhaar changes offline, reconcile UPI references, and measure 7-day repeat-buyer retention.
          </p>

          <div className="hero-meta-strip">
            <span className="hero-meta-pill-dark tabular-nums">
              {data.products.length} products
            </span>
            <span className="hero-meta-pill-dark tabular-nums">
              {activeOrders.length} active orders
            </span>
            <span className="hero-meta-pill-dark">{syncStatusLabel}</span>
          </div>

          <div className="hero-actions spacer-sm">
            <Link to="/add-product" className="btn btn-primary">
              <NavIcon name="plus" size={16} />
              <span>{t('dashboard.ctaAddProduct')}</span>
            </Link>
            <Link to="/scan" className="btn hero-dark-outline-btn">
              <NavIcon name="scan" size={16} />
              <span>{t('dashboard.ctaScan')}</span>
            </Link>
            <Link to="/scan?mode=voice" className="btn hero-dark-outline-btn">
              <NavIcon name="mic" size={16} />
              <span>{t('dashboard.ctaVoiceEntry')}</span>
            </Link>
            {isAuthenticated && (
              <button
                type="button"
                className="btn hero-dark-outline-btn tabular-nums"
                onClick={() => sync?.syncNow(storeId)}
                disabled={sync?.syncing || isOffline}
              >
                <NavIcon name="sync" size={16} />
                <span>
                  {sync?.syncing
                    ? t('sync.stateSyncing')
                    : sync?.pendingCount > 0
                      ? `${t('dashboard.syncNow')} (${sync.pendingCount})`
                      : t('dashboard.syncNow')}
                </span>
              </button>
            )}
          </div>
        </div>

        <aside className="hero-snapshot-panel" aria-label="Live store status">
          <div className="hero-snapshot-title">Live store status</div>
          <div className="hero-snapshot-rows">
            <div className="hero-snapshot-row">
              <span className="hero-snapshot-key">Backend &amp; auth</span>
              <span
                className={`pill ${
                  fetchState === 'unreachable' || sync?.syncState === 'failed'
                    ? 'pill-red'
                    : isOffline || fetchState === 'signed_out' || sync?.pendingCount > 0
                      ? 'pill-amber'
                      : 'pill-emerald'
                }`}
              >
                {connectionLabel}
              </span>
            </div>
            <div className="hero-snapshot-row">
              <span className="hero-snapshot-key">Browser</span>
              <span className="hero-snapshot-val">
                {browserOnline ? 'Online' : 'Offline'}
              </span>
            </div>
            <div className="hero-snapshot-row">
              <span className="hero-snapshot-key">Queued offline ops</span>
              <span className="hero-snapshot-val tabular-nums">
                {sync?.pendingCount || 0}
              </span>
            </div>
            <div className="hero-snapshot-row">
              <span className="hero-snapshot-key">Last sync</span>
              <span className="hero-snapshot-val tabular-nums">
                {sync?.lastSyncTs ? formatDisplayDate(sync.lastSyncTs) : t('dashboard.notSynced')}
              </span>
            </div>
          </div>
        </aside>
      </section>

      {sync?.syncNotice && !showUnreachableBanner && (
        <div className="alert alert-success">{t(sync.syncNotice.key, sync.syncNotice.vars)}</div>
      )}

      {fetchState === 'signed_out' && (
        <div className="alert alert-info alert-with-action" role="status">
          <span>
            Online and connected to the StoreSnap API. Sign in to load your live shop records, orders, and Udhaar ledger.
          </span>
          <Link to="/login" className="btn btn-primary btn-sm">
            {t('nav.login')}
          </Link>
        </div>
      )}

      {fetchState === 'offline' && (
        <div className="alert alert-info alert-with-action">
          <span>
            {forceOffline
              ? 'Manual offline mode enabled: showing cached device data. Changes queue safely for sync.'
              : data.products.length + data.orders.length + data.udhaar.length > 0
                ? t('dashboard.offlineBrowserBanner')
                : 'You are offline and no store data is cached on this device yet. Connect to load your store.'}
          </span>
          {forceOffline && (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => setForceOffline(false)}
            >
              Go Online
            </button>
          )}
        </div>
      )}

      {showUnreachableBanner && (
        <div className="alert alert-error alert-with-action" role="alert">
          <span>{t('dashboard.apiUnreachableBanner')}</span>
          <button type="button" className="btn btn-outline btn-sm" onClick={handleRetryAll}>
            {t('dashboard.retry')}
          </button>
        </div>
      )}

      {isEmptyOnline && (
        <div className="alert alert-info alert-with-action">
          <div>
            <strong>{t('dashboard.emptyStoreTitle')}</strong>
            <div className="spacer-xs">{t('dashboard.emptyStoreCopy')}</div>
          </div>
          <Link to="/add-product" className="btn btn-primary btn-sm">
            {t('dashboard.ctaAddProduct')}
          </Link>
        </div>
      )}

      {loading ? (
        <div className="card loading-card">{t('dashboard.loading')}</div>
      ) : (
        <div className="dashboard-stack">
          {/* 2. KPI Statistics Strip */}
          <div className="kpi-grid">
            <Link to="/orders" className="kpi-card">
              <div className="kpi-label">{t('kpi.todaySalesLabel')}</div>
              <div className="kpi-value tabular-nums">{formatINR(todaySales)}</div>
              <div className="kpi-meta tabular-nums">
                {t('kpi.todaySalesMeta', {
                  count: todayOrders.length,
                  total: formatINR(totalSales),
                })}
              </div>
            </Link>

            <Link to="/orders" className="kpi-card">
              <div className="kpi-label">{t('kpi.totalOrdersLabel')}</div>
              <div className="kpi-value tabular-nums">{activeOrders.length}</div>
              <div className="kpi-meta tabular-nums">
                {t('kpi.pendingOrdersMeta', {
                  pending: pendingOrdersCount,
                  confirmed: formatINR(confirmedCollected),
                })}
              </div>
            </Link>

            <Link to="/udhaar" className="kpi-card">
              <div className="kpi-label">{t('kpi.udhaarLabel')}</div>
              <div className="kpi-value kpi-value-amber tabular-nums">{formatINR(pendingUdhaarTotal)}</div>
              <div className="kpi-meta tabular-nums">
                {t('kpi.udhaarMeta', { count: pendingUdhaar.length })}
              </div>
            </Link>

            <Link to="/expiry" className="kpi-card">
              <div className="kpi-label">{t('kpi.expiryLabel')}</div>
              <div className={`kpi-value tabular-nums ${data.expiring.length ? 'kpi-value-red' : ''}`}>
                {data.expiring.length}
              </div>
              <div className="kpi-meta tabular-nums">
                {expiredOnlyCount} expired · {upcomingExpiryCount} soon · {lowStockItems.length} low stock
              </div>
            </Link>
          </div>

          {/* 3. Sales and Order Performance Chart */}
          <SalesOrdersChart orders={data.orders} />

          {/* 4. Inventory and Expiry Overview Charts */}
          <div className="dashboard-columns-even">
            <StockDistributionChart products={data.products} />
            <ExpiryOverviewChart products={data.products} />
          </div>

          {/* 5. Low-Stock and Urgent Expiry Alerts */}
          <div className="dashboard-columns-even">
            <section className="card">
              <div className="card-title-row">
                <h2 className="card-title">{t('expiry.watchTitle')}</h2>
                <Link to="/expiry" className="section-link">
                  <span>{t('expiry.viewAll')}</span>
                  <NavIcon name="chevronRight" size={14} />
                </Link>
              </div>
              <p className="field-hint tabular-nums spacer-xs">
                {expiredOnlyCount} expired · {upcomingExpiryCount} expiring in ≤ 14 days
              </p>

              {data.expiring.length === 0 ? (
                <div className="empty-state spacer-xs">
                  <strong>{t('expiry.emptyTitle')}</strong>
                  {t('expiry.emptyCopy')}
                </div>
              ) : (
                <div className="list-stack spacer-xs">
                  {data.expiring.slice(0, 5).map((item) => {
                    const days = item.daysRemaining ?? daysUntil(item.expiryDate);
                    return (
                      <div key={item.productId} className="item-card">
                        <div className="item-top">
                          <div>
                            <div className="item-name">{item.name}</div>
                            <div className="item-meta tabular-nums">
                              {t('expiry.metaRow', {
                                date: formatDisplayDate(item.expiryDate),
                                qty: item.stockQty,
                              })}
                            </div>
                          </div>
                          <span className={`pill tabular-nums ${days < 0 ? 'pill-red' : 'pill-amber'}`}>
                            {formatLocalizedDays(days)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="card">
              <div className="card-title-row">
                <h2 className="card-title">Low-stock alerts</h2>
                <Link to="/products" className="section-link">
                  <span>{t('expiry.viewAll')}</span>
                  <NavIcon name="chevronRight" size={14} />
                </Link>
              </div>
              <p className="field-hint tabular-nums spacer-xs">
                {lowStockItems.length} {lowStockItems.length === 1 ? 'SKU' : 'SKUs'} at or below alert threshold
              </p>

              {lowStockItems.length === 0 ? (
                <div className="empty-state spacer-xs">
                  <strong>All products are sufficiently stocked</strong>
                  Items reaching their low-stock threshold will appear here.
                </div>
              ) : (
                <div className="list-stack spacer-xs">
                  {lowStockItems.slice(0, 5).map((item) => {
                    const qty = Number(item.stockQty || 0);
                    return (
                      <div key={item.productId} className="item-card">
                        <div className="item-top">
                          <div>
                            <div className="item-name">{item.name}</div>
                            <div className="item-meta tabular-nums">
                              {item.category || 'Groceries'} · Alert at {item.lowStockThreshold ?? 5}
                            </div>
                          </div>
                          <span className={`pill tabular-nums ${qty === 0 ? 'pill-red' : 'pill-amber'}`}>
                            {qty === 0 ? 'Out of stock' : `${qty} left`}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* 6. Recent Orders & 7. Repeat Buyer Retention Analytics */}
          <div className="dashboard-columns-even">
            <section className="card">
              <div className="card-title-row">
                <h2 className="card-title">{t('dashboard.recentOrdersTitle')}</h2>
                <Link to="/orders" className="section-link">
                  <span>{t('expiry.viewAll')}</span>
                  <NavIcon name="chevronRight" size={14} />
                </Link>
              </div>

              {recentOrders.length === 0 ? (
                <div className="empty-state spacer-xs">
                  <strong>{t('dashboard.recentOrdersEmpty')}</strong>
                  {t('orders.emptyCopy')}
                </div>
              ) : (
                <div className="recent-orders-wrap spacer-xs">
                  {recentOrders.map((ord) => (
                    <div key={ord.orderId} className="recent-order-row">
                      <div className="recent-order-main">
                        <div className="item-name">{ord.customerName || ord.customerId}</div>
                        <div className="item-meta tabular-nums">
                          {formatDisplayDate(ord.orderedAt)} · {ord.orderId}
                          {ord.orderStatus ? ` · ${t(`orders.status.${ord.orderStatus}`)}` : ''}
                        </div>
                      </div>
                      <div className="item-price tabular-nums">{formatINR(ord.totalAmount)}</div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="card">
              <div className="card-title-row">
                <h2 className="card-title">Repeat buyers &amp; retention</h2>
                <Link to="/repeat-customers" className="section-link">
                  <span>{t('expiry.viewAll')}</span>
                  <NavIcon name="chevronRight" size={14} />
                </Link>
              </div>
              <div className="spacer-xs">
                <RepeatBuyerChart retention={data.retention} />
              </div>
            </section>
          </div>

          {/* 8. Offline Synchronization and Payment Reconciliation Summary */}
          <section className="card card-amber">
            <div className="card-title-row">
              <div>
                <h2 className="card-title">{t('sync.cardTitle')}</h2>
                <p className="field-hint">
                  Assisted UPI reconciliation and offline-safe operation queue status.
                </p>
              </div>
              <div className="btn-row">
                {isAuthenticated && (
                  <button
                    type="button"
                    className="btn btn-dark btn-sm"
                    onClick={() => sync?.syncNow(storeId)}
                    disabled={sync?.syncing || isOffline}
                  >
                    {sync?.syncing ? t('sync.stateSyncing') : t('dashboard.syncNow')}
                  </button>
                )}
                <Link to="/settings" className="btn btn-outline btn-sm">
                  {t('dashboard.openSettings')}
                </Link>
              </div>
            </div>

            <div className="sync-recon-grid spacer-sm">
              <div className="sync-recon-stat">
                <span className="sync-recon-label">Connection</span>
                <strong className="sync-recon-value">{connectionLabel}</strong>
              </div>
              <div className="sync-recon-stat">
                <span className="sync-recon-label">Pending offline ops</span>
                <strong className="sync-recon-value tabular-nums">{sync?.pendingCount || 0}</strong>
              </div>
              <div className="sync-recon-stat">
                <span className="sync-recon-label">Sync conflicts</span>
                <strong className="sync-recon-value tabular-nums">{sync?.conflicts?.length || 0}</strong>
              </div>
              <div className="sync-recon-stat">
                <span className="sync-recon-label">Payments confirmed</span>
                <strong className="sync-recon-value tabular-nums">
                  {confirmedOrders.length} ({formatINR(confirmedCollected)})
                </strong>
              </div>
              <div className="sync-recon-stat">
                <span className="sync-recon-label">Pending reconciliation</span>
                <strong className="sync-recon-value tabular-nums">{pendingReconOrders.length} orders</strong>
              </div>
              <div className="sync-recon-stat">
                <span className="sync-recon-label">Last sync</span>
                <strong className="sync-recon-value tabular-nums">
                  {sync?.lastSyncTs ? formatDisplayDate(sync.lastSyncTs) : t('dashboard.notSynced')}
                </strong>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
