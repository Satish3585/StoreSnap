import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import { useOfflineControl } from '../context/OfflineContext.jsx';
import { useLanguage } from '../context/LanguageContext.jsx';
import NavIcon from '../components/layout/NavIcons.jsx';
import { getApiBaseUrl } from '../services/api.js';
import { listProducts, updateProduct, deleteProduct, uploadPackPhoto } from '../services/productService.js';
import {
  getCacheItems,
  replaceCacheItems,
  upsertCacheItem,
  deleteCacheItem,
} from '../database/localDatabase.js';
import { enqueueSyncOp } from '../sync/syncQueue.js';
import { formatINR } from '../utils/formatCurrency.js';
import { daysUntil, formatDisplayDate } from '../utils/dateUtils.js';
import { isNonEmptyString, isValidPrice, isValidIsoDate } from '../utils/validation.js';

function resolveProductImageSrc(imageUrl) {
  if (!imageUrl) return '';
  if (imageUrl.startsWith('/api/')) {
    const origin = getApiBaseUrl().replace(/\/api\/?$/, '');
    return `${origin}${imageUrl}`;
  }
  return imageUrl;
}

export default function Products({ sync }) {
  const { storeId } = useAuth();
  const { isOffline, forceOffline, setForceOffline, setApiUnreachable } = useOfflineControl();
  const { t } = useLanguage();
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('ALL');
  const [stockFilter, setStockFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState('updated');
  const [editing, setEditing] = useState(null);
  const [editForm, setEditForm] = useState({});
  const [uploadingEditPhoto, setUploadingEditPhoto] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [fetchState, setFetchState] = useState('ok');

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setError('');
    if (isOffline) {
      const cached = await getCacheItems('products_cache', storeId).catch(() => []);
      setProducts(cached);
      setFetchState('offline');
      setApiUnreachable(false);
      setLoading(false);
      return;
    }
    try {
      const items = await listProducts(storeId);
      setProducts(items);
      await replaceCacheItems('products_cache', items, storeId).catch(() => {});
      setFetchState('ok');
      setApiUnreachable(false);
    } catch {
      const cached = await getCacheItems('products_cache', storeId).catch(() => []);
      setProducts(cached);
      setFetchState('unreachable');
      setApiUnreachable(true);
      setError(t('dashboard.apiUnreachableBanner'));
    } finally {
      setLoading(false);
    }
  }, [storeId, isOffline, setApiUnreachable, t]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  const categories = useMemo(() => {
    const set = new Set(['ALL']);
    products.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return Array.from(set);
  }, [products]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = products.filter((p) => {
      if (category !== 'ALL' && p.category !== category) return false;
      const qtyNum = Number(p.stockQty || 0);
      const threshold = Number(p.lowStockThreshold ?? 5);
      if (stockFilter === 'LOW' && !(qtyNum > 0 && qtyNum <= threshold)) return false;
      if (stockFilter === 'OUT' && qtyNum > 0) return false;
      if (stockFilter === 'PUBLISHED' && p.isPublished === false) return false;
      if (stockFilter === 'HIDDEN' && p.isPublished !== false) return false;
      if (!q) return true;
      return (
        String(p.name || '').toLowerCase().includes(q) ||
        String(p.category || '').toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (sortBy === 'name') return String(a.name || '').localeCompare(String(b.name || ''));
      if (sortBy === 'price_asc') return Number(a.price || 0) - Number(b.price || 0);
      if (sortBy === 'price_desc') return Number(b.price || 0) - Number(a.price || 0);
      if (sortBy === 'stock_asc') return Number(a.stockQty || 0) - Number(b.stockQty || 0);
      if (sortBy === 'expiry_asc') {
        const da = a.expiryDate ? daysUntil(a.expiryDate) ?? 99999 : 99999;
        const db = b.expiryDate ? daysUntil(b.expiryDate) ?? 99999 : 99999;
        return da - db;
      }
      return new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0);
    });
  }, [products, search, category, stockFilter, sortBy]);

  const handleAdjustStock = async (product, delta) => {
    const nextQty = Math.max(0, Number(product.stockQty || 0) + delta);
    const updated = { ...product, stockQty: nextQty, updatedAt: new Date().toISOString() };
    setProducts((prev) => prev.map((p) => (p.productId === product.productId ? updated : p)));
    await upsertCacheItem('products_cache', updated).catch(() => {});
    setMessage('');
    setError('');

    try {
      if (isOffline) throw new Error('offline');
      await updateProduct(product.productId, { storeId, stockQty: nextQty });
      setMessage(`${product.name}: ${nextQty}`);
    } catch (err) {
      if (err?.status >= 400 && err?.status < 500) {
        setError(err.message);
        loadProducts();
        return;
      }
      await enqueueSyncOp({
        storeId,
        entity: 'product',
        action: 'ADJUST_STOCK',
        payload: { productId: product.productId, delta },
      });
      await sync?.refreshCount(storeId);
      setMessage(t('sync.stateSavedDevice'));
    }
  };

  const handleDelete = async (product) => {
    if (!window.confirm(t('products.confirmDelete', { name: product.name }))) return;
    setProducts((prev) => prev.filter((p) => p.productId !== product.productId));
    await deleteCacheItem('products_cache', product.productId).catch(() => {});
    setMessage('');
    setError('');

    try {
      if (isOffline) throw new Error('offline');
      await deleteProduct(storeId, product.productId);
      setMessage(`${product.name} removed.`);
    } catch (err) {
      if (err?.status >= 400 && err?.status < 500) {
        setError(err.message);
        loadProducts();
        return;
      }
      await enqueueSyncOp({
        storeId,
        entity: 'product',
        action: 'DELETE',
        payload: { productId: product.productId },
      });
      await sync?.refreshCount(storeId);
      setMessage(t('sync.stateSavedDevice'));
    }
  };

  const openEditModal = (product) => {
    setError('');
    setMessage('');
    setEditing(product);
    setEditForm({
      name: product.name || '',
      category: product.category || 'Groceries',
      unit: product.unit || 'unit',
      price: String(product.price ?? ''),
      stockQty: String(product.stockQty ?? 0),
      lowStockThreshold: String(product.lowStockThreshold ?? 5),
      expiryDate: product.expiryDate || '',
      imageUrl: product.imageUrl || '',
      photoStorageKey: product.photoStorageKey || '',
      isPublished: product.isPublished !== false,
    });
  };

  const handleEditPhotoUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (isOffline) {
      setError('Image upload requires an internet connection.');
      return;
    }
    setUploadingEditPhoto(true);
    setError('');
    try {
      const uploaded = await uploadPackPhoto(storeId, file);
      if (uploaded?.imageUrl) {
        setEditForm((prev) => ({
          ...prev,
          imageUrl: uploaded.imageUrl,
          photoStorageKey: uploaded.storageKey || '',
        }));
      }
    } catch (err) {
      setError(err.message || 'Failed to upload product image.');
    } finally {
      setUploadingEditPhoto(false);
    }
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editing) return;
    setError('');
    if (!isNonEmptyString(editForm.name)) return setError(t('addProduct.errName'));
    if (!isValidPrice(editForm.price)) return setError(t('addProduct.errPrice'));
    if (Number(editForm.stockQty) < 0) return setError(t('addProduct.errStock'));
    if (!isValidIsoDate(editForm.expiryDate)) return setError(t('addProduct.errDate'));

    const updated = {
      ...editing,
      name: editForm.name.trim(),
      category: editForm.category.trim() || 'Groceries',
      unit: editForm.unit.trim() || 'unit',
      price: Number(editForm.price),
      stockQty: Math.max(0, Number(editForm.stockQty || 0)),
      lowStockThreshold: Math.max(0, Number(editForm.lowStockThreshold ?? 5)),
      expiryDate: editForm.expiryDate,
      expiryConfirmed: Boolean(editForm.expiryDate),
      imageUrl: editForm.imageUrl.trim(),
      photoStorageKey: editForm.photoStorageKey || editing.photoStorageKey || '',
      isPublished: Boolean(editForm.isPublished),
      updatedAt: new Date().toISOString(),
    };

    setSavingEdit(true);
    setProducts((prev) => prev.map((p) => (p.productId === editing.productId ? updated : p)));
    await upsertCacheItem('products_cache', updated).catch(() => {});
    try {
      if (isOffline) throw new Error('offline');
      await updateProduct(editing.productId, {
        storeId,
        name: updated.name,
        category: updated.category,
        unit: updated.unit,
        price: updated.price,
        stockQty: updated.stockQty,
        lowStockThreshold: updated.lowStockThreshold,
        expiryDate: updated.expiryDate,
        expiryConfirmed: updated.expiryConfirmed,
        imageUrl: updated.imageUrl,
        photoStorageKey: updated.photoStorageKey,
        isPublished: updated.isPublished,
      });
      setMessage(`${updated.name} updated.`);
    } catch (err) {
      if (err?.status >= 400 && err?.status < 500) {
        setError(err.message);
        loadProducts();
        return;
      }
      await enqueueSyncOp({ storeId, entity: 'product', action: 'UPSERT', payload: updated });
      await sync?.refreshCount(storeId);
      setMessage(t('sync.stateSavedDevice'));
    } finally {
      setSavingEdit(false);
      setEditing(null);
    }
  };

  const formatDays = (days) => {
    if (days < 0) return t('expiry.expiredDays', { days: Math.abs(days) });
    if (days === 0) return t('expiry.expiresToday');
    if (days === 1) return t('expiry.oneDayLeft');
    return t('expiry.daysLeft', { days });
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('products.title')}</h1>
          <p className="page-subtitle tabular-nums">
            {t('products.subtitle', { count: products.length })}
          </p>
        </div>
        <Link to="/add-product" className="btn btn-primary btn-sm">
          {t('common.add')}
        </Link>
      </div>

      {message && <div className="alert alert-success">{message}</div>}
      {fetchState === 'offline' && (
        <div className="alert alert-info alert-with-action">
          <span>
            {forceOffline
              ? 'Manual offline mode enabled: showing cached IndexedDB data. Changes queue safely with unique operation IDs.'
              : t('dashboard.offlineBrowserBanner')}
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
      {error && (
        <div className="alert alert-error alert-with-action">
          <span>{error}</span>
          <button type="button" className="btn btn-outline btn-sm" onClick={loadProducts}>
            {t('dashboard.retry')}
          </button>
        </div>
      )}

      <div className="form-row-2">
        <div className="field">
          <input
            type="search"
            placeholder={t('products.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label={t('products.searchPlaceholder')}
          />
        </div>
        <div className="field">
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            aria-label="Sort products"
          >
            <option value="updated">Sort: Recently updated</option>
            <option value="name">Sort: Name (A–Z)</option>
            <option value="price_asc">Sort: Price (Low to High)</option>
            <option value="price_desc">Sort: Price (High to Low)</option>
            <option value="stock_asc">Sort: Stock (Low to High)</option>
            <option value="expiry_asc">Sort: Expiry (Soonest first)</option>
          </select>
        </div>
      </div>

      <div className="chip-row">
        {[
          { key: 'ALL', label: t('common.all') },
          { key: 'LOW', label: t('products.lowStock') },
          { key: 'OUT', label: t('products.outOfStock') },
          { key: 'PUBLISHED', label: t('products.published') },
          { key: 'HIDDEN', label: t('products.hidden') },
        ].map((sf) => (
          <button
            key={sf.key}
            type="button"
            className={`chip ${stockFilter === sf.key ? 'chip-active' : ''}`}
            onClick={() => setStockFilter(sf.key)}
          >
            {sf.label}
          </button>
        ))}
      </div>

      {categories.length > 1 && (
        <div className="chip-row spacer-xs" aria-label="Filter by category">
          <span className="field-hint" style={{ alignSelf: 'center', marginRight: '0.25rem' }}>
            Category:
          </span>
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              className={`chip ${category === cat ? 'chip-active' : ''}`}
              onClick={() => setCategory(cat)}
            >
              {cat === 'ALL' ? 'All categories' : cat}
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <div className="card loading-card">{t('common.loading')}</div>
      ) : fetchState === 'unreachable' && products.length === 0 ? (
        <div className="empty-state">
          <strong>Unable to load products</strong>
          Server is unavailable right now and no cached products exist on this device.
          <div className="btn-row spacer-sm">
            <button type="button" className="btn btn-primary btn-sm" onClick={loadProducts}>
              {t('dashboard.retry')}
            </button>
          </div>
        </div>
      ) : fetchState === 'offline' && products.length === 0 ? (
        <div className="empty-state">
          <strong>Offline — no cached products</strong>
          Reconnect to the internet to load your store catalog from the server.
          <div className="btn-row spacer-sm">
            {forceOffline && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setForceOffline(false)}
              >
                Go Online
              </button>
            )}
            <Link to="/add-product" className="btn btn-outline btn-sm">
              {t('products.addManually')}
            </Link>
          </div>
        </div>
      ) : filtered.length === 0 && products.length > 0 ? (
        <div className="empty-state">
          <strong>{t('products.emptyTitle')}</strong>
          No products match your current search or filter selection.
          <div className="btn-row spacer-sm">
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => {
                setSearch('');
                setCategory('ALL');
                setStockFilter('ALL');
              }}
            >
              Clear filters
            </button>
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <div className="empty-state">
          <strong>No products in your store yet</strong>
          Scan a product pack or add your first item manually to start tracking stock and expiry.
          <div className="btn-row spacer-sm">
            <Link to="/scan" className="btn btn-primary btn-sm">
              {t('products.scanPack')}
            </Link>
            <Link to="/add-product" className="btn btn-outline btn-sm">
              {t('products.addManually')}
            </Link>
          </div>
        </div>
      ) : (
        <div className="list-stack">
          {filtered.map((item) => {
            const days = item.expiryDate ? daysUntil(item.expiryDate) : null;
            const qtyNum = Number(item.stockQty || 0);
            const isOut = qtyNum <= 0;
            const isLow = !isOut && qtyNum <= Number(item.lowStockThreshold ?? 5);
            const imgSrc = resolveProductImageSrc(item.imageUrl);
            return (
              <div key={item.productId} className="item-card">
                <div className="product-row-head">
                  {imgSrc ? (
                    <img src={imgSrc} alt={item.name} className="product-thumb" />
                  ) : (
                    <span className="product-thumb-placeholder" aria-hidden="true">
                      <NavIcon name="stock" size={20} />
                    </span>
                  )}
                  <div className="product-row-body">
                    <div className="item-top">
                      <div>
                        <div className="item-name">{item.name}</div>
                        <div className="item-meta">
                          {item.category || 'Groceries'} · {item.unit || 'unit'}
                          {item.expiryDate ? ` · ${formatDisplayDate(item.expiryDate)}` : ''}
                        </div>
                      </div>
                      <div className="item-price">{formatINR(item.price)}</div>
                    </div>
                  </div>
                </div>

                <div className="chip-row spacer-xs">
                  {isOut && <span className="pill pill-red">{t('products.outOfStock')}</span>}
                  {isLow && <span className="pill pill-red">{t('products.lowStock')}</span>}
                  {days !== null && days <= 14 && (
                    <span className={`pill ${days < 0 ? 'pill-red' : 'pill-amber'}`}>
                      {formatDays(days)}
                    </span>
                  )}
                  {item.expiryConfirmed && (
                    <span className="pill pill-emerald">{t('products.expiryVerified')}</span>
                  )}
                  <span className={`pill ${item.isPublished === false ? 'pill-navy' : 'pill-blue'}`}>
                    {item.isPublished === false ? t('products.hidden') : t('products.published')}
                  </span>
                </div>

                <div className="item-footer">
                  <div className="stepper" aria-label={item.name}>
                    <button
                      type="button"
                      className="stepper-btn"
                      onClick={() => handleAdjustStock(item, -1)}
                      disabled={qtyNum <= 0}
                    >
                      −
                    </button>
                    <span className="stepper-val">{qtyNum}</span>
                    <button
                      type="button"
                      className="stepper-btn"
                      onClick={() => handleAdjustStock(item, 1)}
                    >
                      +
                    </button>
                  </div>
                  <div className="btn-row">
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => openEditModal(item)}
                    >
                      <NavIcon name="edit" size={14} />
                      <span>{t('products.edit')}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger-outline btn-sm"
                      onClick={() => handleDelete(item)}
                    >
                      {t('common.remove')}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editing && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="edit-prod-title" onClick={() => setEditing(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 id="edit-prod-title" className="card-title">{t('products.editTitle')}</h2>
              <button type="button" className="modal-close-btn" onClick={() => setEditing(null)} aria-label={t('common.close')}>
                <NavIcon name="close" size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveEdit}>
              <div className="field">
                <label className="field-label" htmlFor="ep-name">{t('addProduct.name')}</label>
                <input
                  id="ep-name"
                  type="text"
                  value={editForm.name || ''}
                  onChange={(e) => setEditForm((p) => ({ ...p, name: e.target.value }))}
                  required
                />
              </div>
              <div className="form-row-2">
                <div className="field">
                  <label className="field-label" htmlFor="ep-cat">{t('addProduct.category')}</label>
                  <input
                    id="ep-cat"
                    type="text"
                    value={editForm.category || ''}
                    onChange={(e) => setEditForm((p) => ({ ...p, category: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="ep-unit">{t('addProduct.unit')}</label>
                  <input
                    id="ep-unit"
                    type="text"
                    value={editForm.unit || ''}
                    onChange={(e) => setEditForm((p) => ({ ...p, unit: e.target.value }))}
                  />
                </div>
              </div>
              <div className="form-row-2">
                <div className="field">
                  <label className="field-label" htmlFor="ep-price">{t('addProduct.price')}</label>
                  <input
                    id="ep-price"
                    type="number"
                    min="0.5"
                    step="0.5"
                    value={editForm.price || ''}
                    onChange={(e) => setEditForm((p) => ({ ...p, price: e.target.value }))}
                    required
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="ep-qty">{t('addProduct.stockQty')}</label>
                  <input
                    id="ep-qty"
                    type="number"
                    min="0"
                    value={editForm.stockQty ?? '0'}
                    onChange={(e) => setEditForm((p) => ({ ...p, stockQty: e.target.value }))}
                  />
                </div>
              </div>
              <div className="form-row-2">
                <div className="field">
                  <label className="field-label" htmlFor="ep-exp">{t('addProduct.expiryDate')}</label>
                  <input
                    id="ep-exp"
                    type="date"
                    value={editForm.expiryDate || ''}
                    onChange={(e) => setEditForm((p) => ({ ...p, expiryDate: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="ep-low">{t('addProduct.lowThreshold')}</label>
                  <input
                    id="ep-low"
                    type="number"
                    min="0"
                    value={editForm.lowStockThreshold ?? '5'}
                    onChange={(e) => setEditForm((p) => ({ ...p, lowStockThreshold: e.target.value }))}
                  />
                </div>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="ep-photo-file">Upload Product Image</label>
                <input
                  id="ep-photo-file"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/heic"
                  disabled={uploadingEditPhoto}
                  onChange={handleEditPhotoUpload}
                />
                {uploadingEditPhoto && <p className="field-hint">Uploading image…</p>}
              </div>
              <div className="field">
                <label className="field-label" htmlFor="ep-img">{t('products.imageUrlLabel')}</label>
                <input
                  id="ep-img"
                  type="text"
                  placeholder="https://..."
                  value={editForm.imageUrl || ''}
                  onChange={(e) => setEditForm((p) => ({ ...p, imageUrl: e.target.value }))}
                />
              </div>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={Boolean(editForm.isPublished)}
                  onChange={(e) => setEditForm((p) => ({ ...p, isPublished: e.target.checked }))}
                />
                <span>{t('products.publishToggle')}</span>
              </label>
              <div className="btn-row">
                <button type="button" className="btn btn-outline" onClick={() => setEditing(null)}>
                  {t('common.cancel')}
                </button>
                <button type="submit" className="btn btn-primary" disabled={savingEdit}>
                  {savingEdit ? t('common.saving') : t('products.saveChanges')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
