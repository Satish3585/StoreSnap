import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import useOffline from '../hooks/useOffline.js';
import { useLanguage } from '../context/LanguageContext.jsx';
import { createProduct, uploadPackPhoto } from '../services/productService.js';
import { upsertCacheItem } from '../database/localDatabase.js';
import { enqueueSyncOp } from '../sync/syncQueue.js';
import { isNonEmptyString, isValidPrice, isValidIsoDate } from '../utils/validation.js';

const CATEGORIES = ['Staples', 'Dairy', 'Bakery', 'Oil & Ghee', 'Snacks', 'Instant Food', 'Beverages', 'Medicine', 'Household', 'Groceries'];

export default function AddProduct({ sync }) {
  const { storeId } = useAuth();
  const isOffline = useOffline();
  const { t } = useLanguage();
  const navigate = useNavigate();

  const [form, setForm] = useState({
    name: '',
    category: 'Staples',
    unit: 'pack',
    price: '',
    stockQty: '10',
    lowStockThreshold: '5',
    expiryDate: '',
    imageUrl: '',
    photoStorageKey: '',
    isPublished: true,
  });
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  const updateField = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const handlePhotoUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (isOffline) {
      setError('Image upload requires an internet connection.');
      return;
    }
    setUploadingPhoto(true);
    setError('');
    try {
      const uploaded = await uploadPackPhoto(storeId, file);
      if (uploaded?.imageUrl) {
        setForm((prev) => ({
          ...prev,
          imageUrl: uploaded.imageUrl,
          photoStorageKey: uploaded.storageKey || '',
        }));
        setFeedback('Product image uploaded.');
      }
    } catch (err) {
      setError(err.message || 'Failed to upload product image.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setFeedback('');

    if (!isNonEmptyString(form.name)) return setError(t('addProduct.errName'));
    if (!isValidPrice(form.price)) return setError(t('addProduct.errPrice'));
    if (Number(form.stockQty) < 0) return setError(t('addProduct.errStock'));
    if (!isValidIsoDate(form.expiryDate)) return setError(t('addProduct.errDate'));

    const productId = `prod_${Date.now().toString(36)}`;
    const payload = {
      productId,
      storeId,
      name: form.name.trim(),
      category: form.category,
      unit: form.unit.trim() || 'unit',
      price: Number(form.price),
      stockQty: Math.max(0, Number(form.stockQty || 0)),
      lowStockThreshold: Math.max(0, Number(form.lowStockThreshold || 5)),
      expiryDate: form.expiryDate,
      expiryConfirmed: Boolean(form.expiryDate),
      ocrConfidence: form.expiryDate ? 1 : 0,
      imageUrl: form.imageUrl.trim(),
      photoStorageKey: form.photoStorageKey || '',
      isPublished: Boolean(form.isPublished),
      updatedAt: new Date().toISOString(),
    };

    setSubmitting(true);
    try {
      await upsertCacheItem('products_cache', payload).catch(() => {});
      if (isOffline) throw new Error('offline');
      await createProduct(payload);
      setFeedback(`${payload.name} saved.`);
      setForm({
        name: '',
        category: form.category,
        unit: form.unit,
        price: '',
        stockQty: '10',
        lowStockThreshold: '5',
        expiryDate: '',
        imageUrl: '',
        photoStorageKey: '',
        isPublished: true,
      });
    } catch (err) {
      if (err?.status >= 400 && err?.status < 500) {
        setError(err.message);
        return;
      }
      await enqueueSyncOp({ storeId, entity: 'product', action: 'UPSERT', payload });
      await sync?.refreshCount(storeId);
      setFeedback(`${t('sync.stateSavedDevice')} — ${t('sync.stateWaiting')}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="page page-narrow">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('addProduct.title')}</h1>
          <p className="page-subtitle">{t('addProduct.subtitle')}</p>
        </div>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => navigate('/scan')}>
          {t('addProduct.useScanner')}
        </button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {feedback && <div className="alert alert-success">{feedback}</div>}

      <form className="card" onSubmit={handleSubmit}>
        <div className="field">
          <label className="field-label" htmlFor="prod-name">
            {t('addProduct.name')}
          </label>
          <input
            id="prod-name"
            type="text"
            value={form.name}
            onChange={(e) => updateField('name', e.target.value)}
            required
          />
        </div>

        <div className="form-row-2">
          <div className="field">
            <label className="field-label" htmlFor="prod-category">
              {t('addProduct.category')}
            </label>
            <select
              id="prod-category"
              value={form.category}
              onChange={(e) => updateField('category', e.target.value)}
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="field-label" htmlFor="prod-unit">
              {t('addProduct.unit')}
            </label>
            <input
              id="prod-unit"
              type="text"
              value={form.unit}
              onChange={(e) => updateField('unit', e.target.value)}
            />
          </div>
        </div>

        <div className="form-row-2">
          <div className="field">
            <label className="field-label" htmlFor="prod-price">
              {t('addProduct.price')}
            </label>
            <input
              id="prod-price"
              type="number"
              min="0.5"
              step="0.5"
              value={form.price}
              onChange={(e) => updateField('price', e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="prod-qty">
              {t('addProduct.stockQty')}
            </label>
            <input
              id="prod-qty"
              type="number"
              min="0"
              value={form.stockQty}
              onChange={(e) => updateField('stockQty', e.target.value)}
            />
          </div>
        </div>

        <div className="form-row-2">
          <div className="field">
            <label className="field-label" htmlFor="prod-expiry">
              {t('addProduct.expiryDate')}
            </label>
            <input
              id="prod-expiry"
              type="date"
              value={form.expiryDate}
              onChange={(e) => updateField('expiryDate', e.target.value)}
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="prod-threshold">
              {t('addProduct.lowThreshold')}
            </label>
            <input
              id="prod-threshold"
              type="number"
              min="0"
              value={form.lowStockThreshold}
              onChange={(e) => updateField('lowStockThreshold', e.target.value)}
            />
          </div>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="prod-photo-file">
            Upload Product Image
          </label>
          <input
            id="prod-photo-file"
            type="file"
            accept="image/jpeg,image/png,image/webp,image/heic"
            disabled={uploadingPhoto}
            onChange={handlePhotoUpload}
          />
          {uploadingPhoto && <p className="field-hint">Uploading image…</p>}
        </div>

        <div className="field">
          <label className="field-label" htmlFor="prod-img">
            {t('products.imageUrlLabel')}
          </label>
          <input
            id="prod-img"
            type="text"
            placeholder="https://..."
            value={form.imageUrl}
            onChange={(e) => updateField('imageUrl', e.target.value)}
          />
        </div>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={form.isPublished}
            onChange={(e) => updateField('isPublished', e.target.checked)}
          />
          <span>{t('products.publishToggle')}</span>
        </label>

        <button type="submit" className="btn btn-primary btn-full" disabled={submitting}>
          {submitting
            ? t('common.saving')
            : isOffline
              ? t('addProduct.submitOffline')
              : t('addProduct.submitOnline')}
        </button>
      </form>
    </div>
  );
}
