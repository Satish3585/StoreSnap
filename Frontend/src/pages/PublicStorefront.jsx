import React, { useState, useEffect, useMemo } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useLanguage } from '../context/LanguageContext.jsx';
import LanguageSwitcher from '../components/layout/LanguageSwitcher.jsx';
import NavIcon from '../components/layout/NavIcons.jsx';
import UpiQrCard from '../components/common/UpiQrCard.jsx';
import { fetchPublicStorefront, placePublicOrder, trackPublicOrder } from '../services/authService.js';
import { getApiBaseUrl } from '../services/api.js';
import { formatINR } from '../utils/formatCurrency.js';
import { normalizeIndianMobile } from '../utils/validation.js';

function resolveImage(url) {
  if (!url) return '';
  if (url.startsWith('/api/')) {
    return `${getApiBaseUrl().replace(/\/api\/?$/, '')}${url}`;
  }
  return url;
}

export default function PublicStorefront() {
  const { storeId } = useParams();
  const { t } = useLanguage();
  const [store, setStore] = useState(null);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('ALL');
  const [cart, setCart] = useState(() => {
    try {
      const saved = localStorage.getItem(`storesnap_cart_${storeId}`);
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const [showCheckout, setShowCheckout] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [fulfillment, setFulfillment] = useState('PICKUP');
  const [paymentMode, setPaymentMode] = useState('UPI_ASSISTED');
  const [notes, setNotes] = useState('');
  const [placing, setPlacing] = useState(false);
  const [orderResult, setOrderResult] = useState(null);
  const [checkoutError, setCheckoutError] = useState('');

  const [showTrack, setShowTrack] = useState(false);
  const [trackOrderId, setTrackOrderId] = useState('');
  const [trackPhone, setTrackPhone] = useState('');
  const [trackLoading, setTrackLoading] = useState(false);
  const [trackError, setTrackError] = useState('');
  const [trackedOrder, setTrackedOrder] = useState(null);

  useEffect(() => {
    try {
      localStorage.setItem(`storesnap_cart_${storeId}`, JSON.stringify(cart));
    } catch {
      // Ignore storage errors
    }
  }, [cart, storeId]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    fetchPublicStorefront(storeId)
      .then((res) => {
        if (!active) return;
        setStore(res.store);
        setProducts(res.products || []);
      })
      .catch((err) => {
        if (!active) return;
        setError(err.message || t('shop.notFound'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [storeId, t]);

  const categories = useMemo(() => {
    const set = new Set(['ALL']);
    products.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return Array.from(set);
  }, [products]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (category !== 'ALL' && p.category !== category) return false;
      if (!q) return true;
      return (
        String(p.name || '').toLowerCase().includes(q) ||
        String(p.category || '').toLowerCase().includes(q)
      );
    });
  }, [products, search, category]);

  const cartLines = useMemo(() => {
    return Object.entries(cart)
      .filter(([, qty]) => qty > 0)
      .map(([productId, qty]) => {
        const product = products.find((p) => p.productId === productId);
        return product ? { product, qty } : null;
      })
      .filter(Boolean);
  }, [cart, products]);

  const cartCount = cartLines.reduce((s, line) => s + line.qty, 0);
  const cartTotal = cartLines.reduce((s, line) => s + Number(line.product.price) * line.qty, 0);

  const adjustQty = (product, delta) => {
    setCart((prev) => {
      const next = Math.max(0, Math.min(product.stockQty, (prev[product.productId] || 0) + delta));
      return { ...prev, [product.productId]: next };
    });
  };

  const handleCheckout = async (e) => {
    e.preventDefault();
    setCheckoutError('');
    if (!cartLines.length) return setCheckoutError(t('shop.errCart'));
    const normalizedPhone = normalizeIndianMobile(customerPhone);
    if (!customerName.trim() || !normalizedPhone) {
      return setCheckoutError(t('shop.errCustomer'));
    }

    setPlacing(true);
    try {
      const idempotencyKey =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `web_${Date.now()}`;
      const res = await placePublicOrder(storeId, {
        customerName: customerName.trim(),
        customerPhone: normalizedPhone,
        paymentMode,
        notes: `[${fulfillment}] ${notes.trim()}`.trim(),
        idempotencyKey,
        items: cartLines.map((line) => ({
          productId: line.product.productId,
          qty: line.qty,
        })),
      });
      setOrderResult(res);
      setCart({});
      try {
        localStorage.removeItem(`storesnap_cart_${storeId}`);
      } catch {
        // Ignore storage errors
      }
      setShowCheckout(false);
    } catch (err) {
      setCheckoutError(err.message);
    } finally {
      setPlacing(false);
    }
  };

  const handleTrackOrder = async (e) => {
    e.preventDefault();
    setTrackError('');
    setTrackedOrder(null);
    const normalizedPhone = normalizeIndianMobile(trackPhone);
    if (!trackOrderId.trim() || !normalizedPhone) {
      setTrackError('Enter your Order Reference ID and 10-digit mobile number.');
      return;
    }
    setTrackLoading(true);
    try {
      const res = await trackPublicOrder(storeId, trackOrderId.trim(), normalizedPhone);
      setTrackedOrder(res);
    } catch (err) {
      setTrackError(err.message || 'Order not found.');
    } finally {
      setTrackLoading(false);
    }
  };

  const waOrderMessage = orderResult
    ? `Order ${orderResult.orderId} at ${store?.name || storeId}: ${(orderResult.items || [])
        .map((it) => `${it.name} x${it.qty}`)
        .join(', ')}. Total: ${formatINR(orderResult.totalAmount)}. Payment: ${
        orderResult.paymentMode === 'CASH' ? 'Cash' : 'Assisted UPI'
      }.`
    : '';
  const storeWaDigits = String(store?.whatsappNumber || '').replace(/\D/g, '');
  const waTarget = storeWaDigits.length === 10 ? `91${storeWaDigits}` : storeWaDigits;
  const waOrderUrl = orderResult
    ? `https://wa.me/${waTarget}?text=${encodeURIComponent(waOrderMessage)}`
    : '';

  return (
    <div className="shop-shell">
      <header className="shop-header">
        <div className="shop-header-inner">
          <div>
            <div className="hero-eyebrow">
              <span className="hero-eyebrow-dot" aria-hidden="true" />
              <span>{t('shop.eyebrow')}</span>
            </div>
            <h1 className="shop-title">{store?.name || storeId}</h1>
            <p className="shop-meta">
              {[store?.tagline, store?.location, store?.openingHours].filter(Boolean).join(' · ')}
            </p>
          </div>
          <div className="top-actions">
            <button
              type="button"
              className="btn hero-secondary-btn btn-sm"
              onClick={() => {
                setShowTrack(true);
                setTrackError('');
              }}
            >
              Track Order
            </button>
            <LanguageSwitcher variant="compact" tone="dark" />
            <Link to="/" className="btn hero-secondary-btn btn-sm">
              {t('brand.name')}
            </Link>
          </div>
        </div>
      </header>

      <main className="shop-main">
        {loading ? (
          <div className="card loading-card">{t('common.loading')}</div>
        ) : error ? (
          <div className="empty-state">
            <strong>{t('shop.notFound')}</strong>
            {error}
          </div>
        ) : orderResult ? (
          <section className="card card-emerald">
            <h2 className="section-title">{t('shop.orderPlacedTitle')}</h2>
            <p className="spacer-xs">
              {t('shop.orderPlacedCopy', { orderId: orderResult.orderId })}
            </p>
            <div className="ledger-list">
              {(orderResult.items || []).map((it, idx) => (
                <div key={idx} className="ledger-row tabular-nums">
                  <span>{it.name} × {it.qty}</span>
                  <strong>{formatINR(Number(it.price) * Number(it.qty))}</strong>
                </div>
              ))}
              <div className="ledger-row tabular-nums">
                <strong>Total</strong>
                <strong>{formatINR(orderResult.totalAmount)}</strong>
              </div>
            </div>
            {store?.upiId && orderResult.paymentMode === 'UPI_ASSISTED' && (
              <UpiQrCard
                upiId={store.upiId}
                payeeName={store.name}
                amount={orderResult.totalAmount}
                txnRef={orderResult.orderId}
                caption={t('store.qrCaption')}
              />
            )}
            <div className="btn-row spacer-md">
              <a href={waOrderUrl} target="_blank" rel="noreferrer" className="btn btn-whatsapp">
                {t('shop.whatsappOrder')}
              </a>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setOrderResult(null)}
              >
                {t('shop.backToShop')}
              </button>
            </div>
          </section>
        ) : (
          <>
            <div className="field">
              <input
                type="search"
                placeholder={t('shop.searchPlaceholder')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label={t('shop.searchPlaceholder')}
              />
            </div>

            {categories.length > 1 && (
              <div className="chip-row spacer-xs">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={`chip ${category === cat ? 'chip-active' : ''}`}
                    onClick={() => setCategory(cat)}
                  >
                    {cat === 'ALL' ? t('common.all') : cat}
                  </button>
                ))}
              </div>
            )}

            {filtered.length === 0 ? (
              <div className="empty-state">
                <strong>{t('shop.emptyProducts')}</strong>
              </div>
            ) : (
              <div className="shop-grid">
                {filtered.map((prod) => {
                  const qty = cart[prod.productId] || 0;
                  const imgSrc = resolveImage(prod.imageUrl);
                  return (
                    <article key={prod.productId} className="shop-card">
                      <div>
                        {imgSrc ? (
                          <img src={imgSrc} alt={prod.name} className="shop-card-img" />
                        ) : (
                          <div className="shop-card-img-empty" aria-hidden="true">
                            <NavIcon name="stock" size={24} />
                          </div>
                        )}
                        <div className="item-top spacer-sm">
                          <div>
                            <h2 className="item-name">{prod.name}</h2>
                            <p className="item-meta">
                              {prod.category} · {prod.unit}
                            </p>
                          </div>
                          <strong className="item-price">{formatINR(prod.price)}</strong>
                        </div>
                        <p className="field-hint tabular-nums">
                          {prod.inStock
                            ? t('shop.inStock', { count: prod.stockQty })
                            : t('shop.outOfStock')}
                        </p>
                      </div>

                      {prod.inStock && (
                        qty > 0 ? (
                          <div className="stepper" aria-label={prod.name}>
                            <button type="button" className="stepper-btn" onClick={() => adjustQty(prod, -1)}>−</button>
                            <span className="stepper-val">{qty}</span>
                            <button type="button" className="stepper-btn" onClick={() => adjustQty(prod, 1)}>+</button>
                          </div>
                        ) : (
                          <button type="button" className="btn btn-primary btn-sm" onClick={() => adjustQty(prod, 1)}>
                            {t('shop.addToCart')}
                          </button>
                        )
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}
      </main>

      {cartCount > 0 && !orderResult && (
        <div className="shop-cart-bar">
          <div className="shop-cart-bar-inner">
            <span className="tabular-nums">
              <NavIcon name="cart" size={16} />{' '}
              {t('shop.cartItems', { count: cartCount, total: formatINR(cartTotal) })}
            </span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setShowCheckout(true)}
            >
              {t('shop.checkout')}
            </button>
          </div>
        </div>
      )}

      {showCheckout && (
        <div className="modal-overlay" role="dialog" aria-modal="true" onClick={() => setShowCheckout(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="card-title">{t('shop.checkoutTitle')}</h2>
              <button type="button" className="modal-close-btn" onClick={() => setShowCheckout(false)} aria-label={t('common.close')}>
                <NavIcon name="close" size={16} />
              </button>
            </div>
            {checkoutError && <div className="alert alert-error">{checkoutError}</div>}
            <form onSubmit={handleCheckout}>
              <div className="ledger-list">
                {cartLines.map(({ product, qty }) => (
                  <div key={product.productId} className="ledger-row tabular-nums">
                    <span>{product.name} × {qty}</span>
                    <strong>{formatINR(Number(product.price) * qty)}</strong>
                  </div>
                ))}
              </div>
              <div className="field spacer-sm">
                <label className="field-label" htmlFor="shop-name">{t('shop.yourName')}</label>
                <input id="shop-name" type="text" value={customerName} onChange={(e) => setCustomerName(e.target.value)} required />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="shop-phone">{t('shop.yourPhone')}</label>
                <input id="shop-phone" type="tel" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} required />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="shop-fulfill">Pickup or Delivery</label>
                <select id="shop-fulfill" value={fulfillment} onChange={(e) => setFulfillment(e.target.value)}>
                  <option value="PICKUP">Store Pickup</option>
                  <option value="DELIVERY">Local Delivery</option>
                </select>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="shop-pay">{t('shop.paymentMethod')}</label>
                <select id="shop-pay" value={paymentMode} onChange={(e) => setPaymentMode(e.target.value)}>
                  <option value="UPI_ASSISTED">{t('shop.payUpiAssisted')}</option>
                  <option value="CASH">{t('shop.payCash')}</option>
                </select>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="shop-notes">{t('udhaar.note')}</label>
                <input id="shop-notes" type="text" value={notes} onChange={(e) => setNotes(e.target.value)} />
              </div>
              <button type="submit" className="btn btn-primary btn-full" disabled={placing}>
                {placing ? t('common.saving') : t('shop.placeOrder', { amount: formatINR(cartTotal) })}
              </button>
            </form>
          </div>
        </div>
      )}
      {showTrack && (
        <div className="modal-overlay" role="dialog" aria-modal="true" onClick={() => setShowTrack(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="card-title">Track Your Order</h2>
              <button type="button" className="modal-close-btn" onClick={() => setShowTrack(false)} aria-label={t('common.close')}>
                <NavIcon name="close" size={16} />
              </button>
            </div>
            {trackError && <div className="alert alert-error">{trackError}</div>}
            <form onSubmit={handleTrackOrder}>
              <div className="field">
                <label className="field-label" htmlFor="track-id">Order Reference ID</label>
                <input
                  id="track-id"
                  type="text"
                  placeholder="ord_..."
                  value={trackOrderId}
                  onChange={(e) => setTrackOrderId(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="track-phone">Registered Mobile Number</label>
                <input
                  id="track-phone"
                  type="tel"
                  placeholder="10-digit mobile"
                  value={trackPhone}
                  onChange={(e) => setTrackPhone(e.target.value)}
                  required
                />
              </div>
              <button type="submit" className="btn btn-primary btn-full" disabled={trackLoading}>
                {trackLoading ? 'Checking…' : 'Check Status'}
              </button>
            </form>
            {trackedOrder && (
              <div className="ledger-list spacer-sm">
                <div className="ledger-row">
                  <span>Order ID</span>
                  <strong className="mono">{trackedOrder.orderId}</strong>
                </div>
                <div className="ledger-row">
                  <span>Status</span>
                  <span className="pill pill-navy">{trackedOrder.orderStatus}</span>
                </div>
                <div className="ledger-row">
                  <span>Payment</span>
                  <span>
                    {trackedOrder.paymentMode === 'CASH' ? 'Cash' : 'Assisted UPI'} ·{' '}
                    {trackedOrder.reconciliationStatus === 'CONFIRMED' ? 'Confirmed' : 'Pending verification'}
                  </span>
                </div>
                <div className="ledger-row tabular-nums">
                  <strong>Total</strong>
                  <strong>{formatINR(trackedOrder.totalAmount)}</strong>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
