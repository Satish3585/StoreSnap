import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import { useOfflineControl } from '../context/OfflineContext.jsx';
import { useLanguage } from '../context/LanguageContext.jsx';
import NavIcon from '../components/layout/NavIcons.jsx';
import { listProducts, listExpiringProducts } from '../services/productService.js';
import { listOrders, listUdhaar } from '../services/orderService.js';
import { fetchStoreProfile } from '../services/authService.js';
import { getRetentionSummary } from '../services/customerService.js';
import { resolveApiAssetUrl } from '../services/api.js';
import { getCacheItems, putCacheItems } from '../database/localDatabase.js';
import { formatINR } from '../utils/formatCurrency.js';
import { daysUntil, formatDisplayDate } from '../utils/dateUtils.js';

export default function Dashboard({ sync }) {
  const { storeId, storeProfile, setStoreProfile } = useAuth();
  const { isOffline, forceOffline, setForceOffline, setApiUnreachable } = useOfflineControl();
  const { t } = useLanguage();
  const [loading, setLoading] = useState(true);
  const [fetchState, setFetchState] = useState('ok'); // 'ok' | 'offline' | 'unreachable'
  const [bannerImgFailed, setBannerImgFailed] = useState(false);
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
        totalCustomers: 0,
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
    } catch {
      await loadFromCache();
      setFetchState('unreachable');
      setApiUnreachable(true);
    } finally {
      setLoading(false);
    }
  }, [storeId, isOffline, loadFromCache, setApiUnreachable, setStoreProfile]);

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
  const lowStockCount = data.products.filter(
    (p) => Number(p.stockQty || 0) <= Number(p.lowStockThreshold ?? 5)
  ).length;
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
  const confirmedCollected = activeOrders
    .filter((o) => o.reconciliationStatus === 'CONFIRMED')
    .reduce((s, o) => s + Number(o.totalAmount || 0), 0);
  const expiredOnlyCount = data.expiring.filter((i) => {
    const d = i.daysRemaining ?? daysUntil(i.expiryDate);
    return d !== null && d < 0;
  }).length;
  const upcomingExpiryCount = Math.max(0, data.expiring.length - expiredOnlyCount);
  const attributed = Number(data.retention?.attributedRetainedRevenue || 0);
  const baseline = Number(data.retention?.baselineRevenue || 0);
  const windowDays = Number(data.retention?.windowDays || 7);
  const revSum = attributed + baseline;
  const attributedPct = revSum > 0 ? Math.round((attributed / revSum) * 100) : 0;
  const totalRecords = data.products.length + data.orders.length + data.udhaar.length;
  const recentOrders = [...data.orders]
    .sort((a, b) => new Date(b.orderedAt || 0) - new Date(a.orderedAt || 0))
    .slice(0, 5);

  const syncStatusKey =
    sync?.syncState === 'syncing'
      ? 'sync.stateSyncing'
      : sync?.syncState === 'failed'
        ? 'sync.stateFailed'
        : sync?.syncState === 'synced'
          ? 'sync.stateSynced'
          : sync?.pendingCount > 0
            ? isOffline
              ? 'sync.stateSavedDevice'
              : 'sync.stateWaiting'
            : null;

  const isEmptyOnline =
    !loading &&
    fetchState === 'ok' &&
    data.products.length === 0 &&
    data.orders.length === 0 &&
    data.udhaar.length === 0;

  const eyebrowText = [storeProfile?.name, storeProfile?.location]
    .filter(Boolean)
    .join(' · ') || `${t('brand.name')} — ${t('brand.tagline')}`;

  const nextSteps = [
    {
      id: 'product',
      label: t('dashboard.stepAddProduct'),
      done: data.products.length > 0,
      to: '/add-product',
    },
    {
      id: 'upi',
      label: t('dashboard.stepSetUpi'),
      done: Boolean(storeProfile?.upiId),
      to: '/store',
    },
    {
      id: 'expiry',
      label: t('dashboard.stepCheckExpiry'),
      done: data.products.length > 0 && data.expiring.length === 0,
      to: '/expiry',
    },
    {
      id: 'retention',
      label: t('dashboard.stepAddCustomer'),
      done: Number(data.retention?.totalCustomers || 0) > 0,
      to: '/repeat-customers',
    },
    {
      id: 'storefront',
      label: t('dashboard.stepOpenStorefront'),
      done: Boolean(storeProfile?.name && data.products.some((p) => p.isPublished !== false)),
      to: `/shop/${encodeURIComponent(storeId)}`,
    },
  ];

  const showUnreachableBanner =
    fetchState === 'unreachable' || Boolean(sync?.syncErrorNotice);

  useEffect(() => {
    setBannerImgFailed(false);
  }, [storeProfile?.logoUrl]);

  const handleRetryAll = () => {
    loadDashboard();
    if (!isOffline) sync?.syncNow(storeId);
  };

  const uploadedShopPhoto = !bannerImgFailed ? resolveApiAssetUrl(storeProfile?.logoUrl || '') : '';
  const heroPhotoSrc = uploadedShopPhoto || '/images/default-kirana-hero.jpg';
  const heroShopName = storeProfile?.name || t('brand.name');
  const heroShopLocation = storeProfile?.location || '';
  const heroPhotoAlt = heroShopName
    ? `${heroShopName} storefront`
    : 'StoreSnap kirana storefront';

  return (
    <div className="page">
      <section className="hero-wrap hero-unified" aria-label={heroShopName}>
        <div className="hero-unified-content">
          <div className="hero-eyebrow-light">
            <span className="hero-eyebrow-dot" aria-hidden="true" />
            <span className="tabular-nums">
              {heroShopName}
              {heroShopLocation ? ` · ${heroShopLocation}` : ''}
            </span>
            {sync?.pendingCount > 0 && (
              <span className="pill pill-amber tabular-nums">
                {sync.pendingCount} pending sync
              </span>
            )}
          </div>

          <h1 className="hero-title-light">
            {storeProfile?.name || t('dashboard.heroTitle')}
          </h1>
          <p className="hero-copy-light">{t('dashboard.heroCopy')}</p>

          <div className="hero-meta-strip">
            <span className="hero-meta-pill tabular-nums">
              {t('dashboard.recordCount', { count: totalRecords })}
            </span>
            {syncStatusKey && (
              <span className="hero-meta-pill">{t(syncStatusKey)}</span>
            )}
            {heroShopLocation && (
              <span className="hero-meta-pill">{heroShopLocation}</span>
            )}
          </div>

          <div className="hero-actions spacer-sm">
            <Link to="/add-product" className="btn btn-primary">
              <NavIcon name="plus" size={16} />
              <span>{t('dashboard.ctaAddProduct')}</span>
            </Link>
            <Link to="/scan" className="btn hero-outline-blue-btn">
              <NavIcon name="scan" size={16} />
              <span>{t('dashboard.ctaScan')}</span>
            </Link>
            <Link to="/scan?mode=voice" className="btn hero-outline-blue-btn">
              <NavIcon name="mic" size={16} />
              <span>{t('dashboard.ctaVoiceEntry')}</span>
            </Link>
            <button
              type="button"
              className="btn hero-sync-action-btn tabular-nums"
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
          </div>
        </div>

        <aside className="hero-visual-panel" aria-label={heroPhotoAlt}>
          <div className="hero-visual-frame">
            <img
              src={heroPhotoSrc}
              alt={heroPhotoAlt}
              className="hero-visual-img"
              onError={() => {
                if (uploadedShopPhoto) setBannerImgFailed(true);
              }}
            />
          </div>
          <div className="hero-visual-footer">
            <div className="hero-visual-meta">
              <span className="hero-visual-name">{heroShopName}</span>
              <span className="hero-visual-loc">
                {heroShopLocation || t('brand.tagline')}
              </span>
            </div>
            <Link to="/store" className="btn btn-outline btn-sm">
              <NavIcon name="edit" size={14} />
              <span>{uploadedShopPhoto ? 'Change photo' : 'Upload photo'}</span>
            </Link>
          </div>
        </aside>
      </section>

      {sync?.syncNotice && !showUnreachableBanner && (
        <div className="alert alert-success">{t(sync.syncNotice.key, sync.syncNotice.vars)}</div>
      )}

      {fetchState === 'offline' && (
        <div className="alert alert-info alert-with-action">
          <span>
            {forceOffline
              ? 'Manual offline mode enabled: showing cached device data. Changes queue safely for sync.'
              : totalRecords > 0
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
        <>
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
                {t('kpi.expiryBreakdown', {
                  expired: expiredOnlyCount,
                  upcoming: upcomingExpiryCount,
                })}
              </div>
            </Link>
          </div>

          <div className="kpi-grid-secondary">
            <Link to="/products" className="kpi-card">
              <div className="kpi-label">{t('kpi.lowStockLabel')}</div>
              <div className={`kpi-value tabular-nums ${lowStockCount ? 'kpi-value-amber' : ''}`}>
                {lowStockCount}
              </div>
              <div className="kpi-meta">{t('kpi.lowStockMeta')}</div>
            </Link>

            <Link to="/repeat-customers" className="kpi-card">
              <div className="kpi-label">{t('kpi.repeatBuyersLabel')}</div>
              <div className="kpi-value tabular-nums">{data.retention?.repeatBuyerCount || 0}</div>
              <div className="kpi-meta tabular-nums">
                {t('kpi.repeatBuyersMeta', { atRisk: data.retention?.atRiskCount || 0 })}
              </div>
            </Link>

            <Link to="/repeat-customers" className="kpi-card">
              <div className="kpi-label">{t('kpi.retainedLabel')}</div>
              <div className="kpi-value kpi-value-emerald tabular-nums">{formatINR(attributed)}</div>
              <div className="kpi-meta tabular-nums">
                {t('kpi.retainedMeta', { count: data.retention?.atRiskCount || 0 })}
              </div>
            </Link>
          </div>

          <div className="dashboard-columns">
            <div className="dashboard-col">
              <section className="card">
                <div className="card-title-row">
                  <h2 className="card-title">{t('attribution.title')}</h2>
                  <span className="pill pill-amber tabular-nums">
                    {t('attribution.window', { days: windowDays })}
                  </span>
                </div>

                <div className="revenue-bar" aria-label={t('attribution.title')}>
                  <div
                    className="revenue-bar-attributed"
                    style={{ width: `${attributedPct}%` }}
                  />
                  <div
                    className="revenue-bar-baseline"
                    style={{ width: `${100 - attributedPct}%` }}
                  />
                </div>

                <div className="attribution-legend">
                  <div className="legend-item">
                    <span className="legend-heading">
                      <span className="legend-swatch legend-swatch-attributed" aria-hidden="true" />
                      <span>{t('attribution.attributedLabel')}</span>
                    </span>
                    <span className="legend-amount tabular-nums">{formatINR(attributed)}</span>
                    <span className="legend-sub tabular-nums">
                      {attributedPct}% ·{' '}
                      {t('attribution.ordersCount', {
                        count: data.retention?.attributedOrderCount || 0,
                      })}
                    </span>
                  </div>
                  <div className="legend-item">
                    <span className="legend-heading">
                      <span className="legend-swatch legend-swatch-baseline" aria-hidden="true" />
                      <span>{t('attribution.baselineLabel')}</span>
                    </span>
                    <span className="legend-amount tabular-nums">{formatINR(baseline)}</span>
                    <span className="legend-sub tabular-nums">
                      {100 - attributedPct}% ·{' '}
                      {t('attribution.ordersCount', {
                        count: data.retention?.baselineOrderCount ?? data.orders.length,
                      })}
                    </span>
                  </div>
                </div>

                <p className="field-hint spacer-sm">
                  {t('attribution.ruleNote', { days: windowDays })}
                </p>
              </section>

              <section className="card">
                <h2 className="card-title">{t('quick.title')}</h2>
                <div className="quick-grid spacer-sm">
                  <Link to="/add-product" className="quick-tile">
                    <NavIcon name="plus" size={18} />
                    <span>{t('quick.addStock')}</span>
                  </Link>
                  <Link to="/orders" className="quick-tile">
                    <NavIcon name="orders" size={18} />
                    <span>{t('quick.newOrder')}</span>
                  </Link>
                  <Link to="/expiry" className="quick-tile">
                    <NavIcon name="expiry" size={18} />
                    <span>{t('quick.expiryList')}</span>
                  </Link>
                  <Link to="/store" className="quick-tile">
                    <NavIcon name="store" size={18} />
                    <span>{t('quick.myStore')}</span>
                  </Link>
                  <Link to="/settings" className="quick-tile tabular-nums">
                    <NavIcon name="sync" size={18} />
                    <span>{t('quick.sync', { count: sync?.pendingCount || 0 })}</span>
                  </Link>
                  <Link to="/login" className="quick-tile">
                    <NavIcon name="user" size={18} />
                    <span>{t('quick.account')}</span>
                  </Link>
                </div>
              </section>
            </div>

            <div className="dashboard-col">
              <section className="card">
                <div className="card-title-row">
                  <h2 className="card-title">{t('expiry.watchTitle')}</h2>
                  <Link to="/expiry" className="section-link">
                    <span>{t('expiry.viewAll')}</span>
                    <NavIcon name="chevronRight" size={14} />
                  </Link>
                </div>

                {data.expiring.length === 0 ? (
                  <div className="empty-state">
                    <strong>{t('expiry.emptyTitle')}</strong>
                    {t('expiry.emptyCopy')}
                  </div>
                ) : (
                  <div className="list-stack">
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
                  <h2 className="card-title">{t('dashboard.recentOrdersTitle')}</h2>
                  <Link to="/orders" className="section-link">
                    <span>{t('expiry.viewAll')}</span>
                    <NavIcon name="chevronRight" size={14} />
                  </Link>
                </div>

                {recentOrders.length === 0 ? (
                  <div className="empty-state">
                    <strong>{t('dashboard.recentOrdersEmpty')}</strong>
                    {t('orders.emptyCopy')}
                  </div>
                ) : (
                  <div>
                    {recentOrders.map((ord) => (
                      <div key={ord.orderId} className="recent-order-row">
                        <div>
                          <div className="item-name">{ord.customerName || ord.customerId}</div>
                          <div className="item-meta">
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
                <h2 className="card-title">{t('dashboard.nextStepsTitle')}</h2>
                <ul className="next-steps-list">
                  {nextSteps.map((step) => (
                    <li
                      key={step.id}
                      className={`next-step-item ${step.done ? 'is-done' : ''}`}
                    >
                      <span className="next-step-left">
                        <span className="next-step-dot" aria-hidden="true">
                          {step.done && <NavIcon name="check" size={14} />}
                        </span>
                        <span>{step.label}</span>
                      </span>
                      <Link to={step.to} className="btn btn-outline btn-sm">
                        <NavIcon name="arrowRight" size={14} />
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>

              <section className="card card-amber">
                <div className="card-title-row">
                  <h2 className="card-title">{t('sync.cardTitle')}</h2>
                </div>
                <p className="muted-note tabular-nums">
                  {t('sync.cardNote', { count: sync?.pendingCount || 0 })}
                </p>
              </section>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
