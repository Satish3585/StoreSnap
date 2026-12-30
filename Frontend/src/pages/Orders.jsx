import React, { useState, useEffect, useCallback, useMemo } from 'react';
import useAuth from '../hooks/useAuth.js';
import { useOfflineControl } from '../context/OfflineContext.jsx';
import { useLanguage } from '../context/LanguageContext.jsx';
import { listOrders, createOrder, reconcileOrderUpi, updateOrderStatus } from '../services/orderService.js';
import { listCustomers } from '../services/customerService.js';
import { listProducts } from '../services/productService.js';
import { isAuthError } from '../services/api.js';
import { getCacheItems, replaceCacheItems, upsertCacheItem } from '../database/localDatabase.js';
import { enqueueSyncOp } from '../sync/syncQueue.js';
import { formatINR } from '../utils/formatCurrency.js';
import { formatDisplayDate } from '../utils/dateUtils.js';

const ORDER_STATUSES = ['NEW', 'CONFIRMED', 'PACKED', 'COMPLETED', 'CANCELLED'];

function generateOrderKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `ordkey_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;
}

export default function Orders({ sync }) {
  const { storeId } = useAuth();
  const { isOffline, forceOffline, setApiUnreachable } = useOfflineControl();
  const { t } = useLanguage();
  const [orders, setOrders] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [fetchState, setFetchState] = useState('ok');
  const [expandedOrderId, setExpandedOrderId] = useState('');

  const [customerId, setCustomerId] = useState('');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [qty, setQty] = useState('1');
  const [paymentMode, setPaymentMode] = useState('UPI_ASSISTED');
  const [upiRef, setUpiRef] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [reconcilingId, setReconcilingId] = useState('');
  const [reconRef, setReconRef] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    if (isOffline) {
      const [cOrd, cCust, cProd] = await Promise.all([
        getCacheItems('orders_cache', storeId).catch(() => []),
        getCacheItems('customers_cache', storeId).catch(() => []),
        getCacheItems('products_cache', storeId).catch(() => []),
      ]);
      setOrders(cOrd.sort((a, b) => new Date(b.orderedAt) - new Date(a.orderedAt)));
      setCustomers(cCust);
      setProducts(cProd);
      setCustomerId((prev) => prev || cCust[0]?.customerId || '');
      setSelectedProductId((prev) => prev || cProd[0]?.productId || '');
      setFetchState('offline');
      setApiUnreachable(false);
      setLoading(false);
      return;
    }
    try {
      const [ordRows, custRows, prodRows] = await Promise.all([
        listOrders(storeId),
        listCustomers(storeId),
        listProducts(storeId),
      ]);
      setOrders(ordRows);
      setCustomers(custRows);
      setProducts(prodRows);
      setCustomerId((prev) => prev || custRows[0]?.customerId || '');
      setSelectedProductId((prev) => prev || prodRows[0]?.productId || '');
      await Promise.all([
        replaceCacheItems('orders_cache', ordRows, storeId),
        replaceCacheItems('customers_cache', custRows, storeId),
        replaceCacheItems('products_cache', prodRows, storeId),
      ]).catch(() => {});
      setFetchState('ok');
      setApiUnreachable(false);
    } catch (err) {
      const [cOrd, cCust, cProd] = await Promise.all([
        getCacheItems('orders_cache', storeId).catch(() => []),
        getCacheItems('customers_cache', storeId).catch(() => []),
        getCacheItems('products_cache', storeId).catch(() => []),
      ]);
      setOrders(cOrd.sort((a, b) => new Date(b.orderedAt) - new Date(a.orderedAt)));
      setCustomers(cCust);
      setProducts(cProd);
      setCustomerId((prev) => prev || cCust[0]?.customerId || '');
      setSelectedProductId((prev) => prev || cProd[0]?.productId || '');
      if (isAuthError(err)) {
        setFetchState('signed_out');
        setApiUnreachable(false);
        setError('Please sign in to view and manage live orders.');
      } else {
        setFetchState('unreachable');
        setApiUnreachable(true);
        setError(t('dashboard.apiUnreachableBanner'));
      }
    } finally {
      setLoading(false);
    }
  }, [storeId, isOffline, setApiUnreachable, t]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const customerMap = useMemo(() => {
    const map = {};
    customers.forEach((c) => {
      map[c.customerId] = c;
    });
    return map;
  }, [customers]);

  const selectedProduct = products.find((p) => p.productId === selectedProductId) || null;
  const computedTotal = selectedProduct ? Number(selectedProduct.price) * Math.max(1, Number(qty || 1)) : 0;

  const handleCreateOrder = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError('');
    setMessage('');

    if (!customerId || !selectedProduct) return setError(t('orders.errSelectBoth'));
    const count = Number(qty);
    if (!Number.isFinite(count) || count <= 0) return setError('Order quantity must be greater than zero.');
    if (paymentMode === 'UPI_ASSISTED' && upiRef.trim() && !/^[A-Za-z0-9\-_]{6,40}$/.test(upiRef.trim())) {
      return setError('UPI reference / UTR must be 6–40 alphanumeric characters.');
    }

    const payload = {
      orderId: `ord_${Date.now().toString(36)}`,
      idempotencyKey: generateOrderKey(),
      storeId,
      customerId,
      items: [
        {
          productId: selectedProduct.productId,
          name: selectedProduct.name,
          qty: count,
          price: Number(selectedProduct.price),
        },
      ],
      totalAmount: computedTotal,
      orderStatus: 'NEW',
      channel: 'POS',
      paymentMode,
      upiRef: paymentMode === 'UPI_ASSISTED' ? upiRef.trim() : '',
      reconciliationStatus:
        paymentMode === 'CASH'
          ? 'CONFIRMED'
          : paymentMode === 'UPI_ASSISTED'
            ? 'PENDING_MANUAL'
            : 'NOT_APPLICABLE',
      orderedAt: new Date().toISOString(),
    };

    setSubmitting(true);
    try {
      if (isOffline) throw new Error('offline');
      const created = await createOrder(payload);
      setOrders((prev) => [created, ...prev]);
      await upsertCacheItem('orders_cache', created).catch(() => {});
      setShowCreate(false);
      setUpiRef('');
      setQty('1');
      setMessage(`${created.orderId} (${formatINR(created.totalAmount)})`);
      loadData();
    } catch (err) {
      if (err?.status >= 400 && err?.status < 500) {
        setError(err.message);
        return;
      }
      setOrders((prev) => [payload, ...prev]);
      await upsertCacheItem('orders_cache', payload).catch(() => {});
      await enqueueSyncOp({ storeId, entity: 'order', action: 'CREATE', payload });
      await sync?.refreshCount(storeId);
      setShowCreate(false);
      setUpiRef('');
      setQty('1');
      setMessage(`${t('sync.stateSavedDevice')} — ${t('sync.stateWaiting')}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (order, nextStatus) => {
    setError('');
    setMessage('');
    const updated = { ...order, orderStatus: nextStatus };
    setOrders((prev) => prev.map((o) => (o.orderId === order.orderId ? updated : o)));
    await upsertCacheItem('orders_cache', updated).catch(() => {});

    try {
      if (isOffline) throw new Error('offline');
      await updateOrderStatus(order.orderId, { storeId, orderStatus: nextStatus });
      setMessage(`${order.orderId} → ${t(`orders.status.${nextStatus}`)}`);
    } catch (err) {
      if (err?.status >= 400 && err?.status < 500) {
        setError(err.message);
        loadData();
        return;
      }
      await enqueueSyncOp({
        storeId,
        entity: 'order',
        action: 'UPDATE_STATUS',
        payload: { orderId: order.orderId, orderStatus: nextStatus },
      });
      await sync?.refreshCount(storeId);
      setMessage(`${t('sync.stateSavedDevice')} — ${t('sync.stateWaiting')}`);
    }
  };

  const handleReconcile = async (order) => {
    setError('');
    setMessage('');
    if (!reconRef.trim()) return setError(t('udhaar.errUtr'));
    const updated = { ...order, upiRef: reconRef.trim(), reconciliationStatus: 'CONFIRMED' };
    setOrders((prev) => prev.map((o) => (o.orderId === order.orderId ? updated : o)));
    await upsertCacheItem('orders_cache', updated).catch(() => {});
    setReconcilingId('');
    setReconRef('');

    try {
      if (isOffline) throw new Error('offline');
      await reconcileOrderUpi(order.orderId, { storeId, upiRef: updated.upiRef });
      setMessage(`${order.orderId} reconciled.`);
    } catch (err) {
      if (err?.status >= 400 && err?.status < 500) {
        setError(err.message);
        loadData();
        return;
      }
      await enqueueSyncOp({
        storeId,
        entity: 'order',
        action: 'RECONCILE',
        payload: { orderId: order.orderId, upiRef: updated.upiRef },
      });
      await sync?.refreshCount(storeId);
      setMessage(`${t('sync.stateSavedDevice')} — ${t('sync.stateWaiting')}`);
    }
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('orders.title')}</h1>
          <p className="page-subtitle tabular-nums">
            {t('orders.subtitle', { count: orders.length })}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => setShowCreate((prev) => !prev)}
        >
          {showCreate ? t('common.close') : t('orders.newOrder')}
        </button>
      </div>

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
      {message && <div className="alert alert-success">{message}</div>}

      {showCreate && (
        <form className="card" onSubmit={handleCreateOrder}>
          <h2 className="card-title">{t('orders.quickEntry')}</h2>
          <div className="field spacer-xs">
            <label className="field-label" htmlFor="ord-cust">
              {t('orders.customer')}
            </label>
            <select
              id="ord-cust"
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              required
            >
              <option value="">{t('orders.customer')}</option>
              {customers.map((c) => (
                <option key={c.customerId} value={c.customerId}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="form-row-2">
            <div className="field">
              <label className="field-label" htmlFor="ord-prod">
                {t('orders.product')}
              </label>
              <select
                id="ord-prod"
                value={selectedProductId}
                onChange={(e) => setSelectedProductId(e.target.value)}
                required
              >
                <option value="">{t('orders.product')}</option>
                {products.map((p) => (
                  <option key={p.productId} value={p.productId}>
                    {p.name} ({formatINR(p.price)})
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="ord-qty">
                {t('orders.qty')}
              </label>
              <input
                id="ord-qty"
                type="number"
                min="1"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
              />
            </div>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="ord-pay">
              {t('orders.paymentMode')}
            </label>
            <select
              id="ord-pay"
              value={paymentMode}
              onChange={(e) => setPaymentMode(e.target.value)}
            >
              <option value="UPI_ASSISTED">{t('dashboard.snapshotReconValue')}</option>
              <option value="CASH">Cash</option>
              <option value="UDHAAR">{t('nav.udhaar')}</option>
            </select>
          </div>

          {paymentMode === 'UPI_ASSISTED' && (
            <div className="field">
              <label className="field-label" htmlFor="ord-utr">
                {t('orders.utrOptional')}
              </label>
              <input
                id="ord-utr"
                type="text"
                value={upiRef}
                onChange={(e) => setUpiRef(e.target.value)}
              />
            </div>
          )}

          <button type="submit" className="btn btn-primary btn-full" disabled={submitting}>
            {submitting ? t('common.saving') : t('orders.recordOrder', { amount: formatINR(computedTotal) })}
          </button>
        </form>
      )}

      {loading ? (
        <div className="card loading-card">{t('common.loading')}</div>
      ) : orders.length === 0 ? (
        <div className="empty-state">
          <strong>{t('orders.emptyTitle')}</strong>
          {t('orders.emptyCopy')}
        </div>
      ) : (
        <div className="list-stack">
          {orders.map((ord) => {
            const custName = ord.customerName || customerMap[ord.customerId]?.name || ord.customerId;
            const pendingRecon = ord.paymentMode === 'UPI_ASSISTED' && ord.reconciliationStatus !== 'CONFIRMED';
            const status = ord.orderStatus || 'NEW';
            const isExpanded = expandedOrderId === ord.orderId;

            return (
              <div key={ord.orderId} className="item-card">
                <div className="item-top">
                  <div>
                    <div className="item-name">{custName}</div>
                    <div className="item-meta">
                      {formatDisplayDate(ord.orderedAt)} · {ord.orderId}
                    </div>
                  </div>
                  <div className="item-price">{formatINR(ord.totalAmount)}</div>
                </div>

                {Array.isArray(ord.items) && ord.items.length > 0 && (
                  <p className="item-meta spacer-xs">
                    {ord.items.map((it) => `${it.name} ×${it.qty}`).join(', ')}
                  </p>
                )}

                <div className="chip-row spacer-xs">
                  <span className="pill pill-navy">
                    {ord.paymentMode === 'UPI_ASSISTED' ? 'Assisted UPI' : ord.paymentMode}
                  </span>
                  <span className="pill pill-blue">
                    {ord.channel === 'STOREFRONT' ? t('orders.channelStorefront') : t('orders.channelPos')}
                  </span>
                  {ord.reconciliationStatus === 'CONFIRMED' && (
                    <span className="pill pill-emerald">
                      {ord.upiRef ? ord.upiRef : 'Confirmed'}
                    </span>
                  )}
                  {pendingRecon && <span className="pill pill-amber">{t('orders.pendingUtr')}</span>}
                </div>

                <div className="item-footer">
                  <label className="sr-only" htmlFor={`status-${ord.orderId}`}>
                    {t('orders.statusLabel')}
                  </label>
                  <select
                    id={`status-${ord.orderId}`}
                    className="order-status-select"
                    value={status}
                    onChange={(e) => handleStatusChange(ord, e.target.value)}
                  >
                    {ORDER_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {t(`orders.status.${s}`)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setExpandedOrderId(isExpanded ? '' : ord.orderId)}
                  >
                    {isExpanded ? t('orders.hideDetails') : t('orders.details')}
                  </button>
                </div>

                {isExpanded && (
                  <div className="ledger-list">
                    <div className="ledger-row">
                      <span>{t('orders.customer')}</span>
                      <span>{custName}{ord.customerPhone ? ` (${ord.customerPhone})` : ''}</span>
                    </div>
                    {(ord.items || []).map((it, idx) => (
                      <div key={`${ord.orderId}-${idx}`} className="ledger-row tabular-nums">
                        <span>{it.name} × {it.qty}</span>
                        <span>{formatINR(Number(it.price || 0) * Number(it.qty || 1))}</span>
                      </div>
                    ))}
                    {ord.notes && (
                      <div className="ledger-row">
                        <span>{t('udhaar.note')}</span>
                        <span>{ord.notes}</span>
                      </div>
                    )}
                  </div>
                )}

                {pendingRecon &&
                  (reconcilingId === ord.orderId ? (
                    <div className="spacer-sm">
                      <input
                        type="text"
                        placeholder={t('udhaar.utrPlaceholder')}
                        value={reconRef}
                        onChange={(e) => setReconRef(e.target.value)}
                      />
                      <div className="btn-row spacer-xs">
                        <button
                          type="button"
                          className="btn btn-emerald btn-sm"
                          onClick={() => handleReconcile(ord)}
                        >
                          {t('orders.verifyUtr')}
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => setReconcilingId('')}
                        >
                          {t('common.cancel')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="spacer-xs">
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => setReconcilingId(ord.orderId)}
                      >
                        {t('orders.addUpiRef')}
                      </button>
                    </div>
                  ))}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
