import React, { useState, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import useOffline from '../hooks/useOffline.js';
import { useLanguage } from '../context/LanguageContext.jsx';
import { createProduct, uploadPackPhoto } from '../services/productService.js';
import { resolveApiAssetUrl } from '../services/api.js';
import { upsertCacheItem } from '../database/localDatabase.js';
import { enqueueSyncOp } from '../sync/syncQueue.js';
import { loadScanDraft, clearScanDraft } from '../utils/scanDraft.js';
import { formatDisplayDate, daysUntil } from '../utils/dateUtils.js';
import { isNonEmptyString, isValidPrice, isValidIsoDate } from '../utils/validation.js';

const CATEGORIES = ['Staples', 'Dairy', 'Bakery', 'Oil & Ghee', 'Snacks', 'Instant Food', 'Beverages', 'Medicine', 'Household', 'Groceries'];

function emptyFormState(defaultCategory = 'Staples') {
  return {
    name: '',
    brand: '',
    netQuantity: '',
    mfgDate: '',
    barcode: '',
    category: defaultCategory,
    unit: 'pack',
    price: '',
    stockQty: '10',
    lowStockThreshold: '5',
    expiryDate: '',
    imageUrl: '',
    photoStorageKey: '',
    rawScanText: '',
    ocrConfidence: 0,
    expiryConfidence: 0,
    expiryConfirmed: false,
    isPublished: true,
  };
}

export default function AddProduct({ sync }) {
  const { storeId } = useAuth();
  const isOffline = useOffline();
  const { t } = useLanguage();
  const navigate = useNavigate();
  const location = useLocation();

  const [form, setForm] = useState(() => emptyFormState());
  const [scanBanner, setScanBanner] = useState(null); // { fields, ocrConfidence, expiryConfidence, photoDataUrl }
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [savedProductName, setSavedProductName] = useState('');

  // Hydrate automatically from Scanner draft (route state or sessionStorage so it survives refresh).
  useEffect(() => {
    const draft = location.state?.scanDraft || loadScanDraft();
    if (!draft) return;

    const hasUsefulData = Boolean(
      draft.name ||
        draft.brand ||
        draft.netQuantity ||
        draft.mfgDate ||
        draft.expiryDate ||
        draft.barcode ||
        draft.rawScanText ||
        draft.imageUrl
    );
    if (!hasUsefulData) return;

    setForm((prev) => ({
      ...prev,
      name: draft.name || prev.name,
      brand: draft.brand || prev.brand,
      netQuantity: draft.netQuantity || draft.unit || prev.netQuantity,
      unit: draft.unit || draft.netQuantity || prev.unit,
      mfgDate: draft.mfgDate || prev.mfgDate,
      barcode: draft.barcode || prev.barcode,
      category: CATEGORIES.includes(draft.category) ? draft.category : prev.category,
      price: draft.price || prev.price,
      stockQty: draft.stockQty || prev.stockQty,
      expiryDate: draft.expiryDate || prev.expiryDate,
      imageUrl: draft.imageUrl || prev.imageUrl,
      photoStorageKey: draft.photoStorageKey || prev.photoStorageKey,
      rawScanText: draft.rawScanText || prev.rawScanText,
      ocrConfidence: Number(draft.ocrConfidence || 0),
      expiryConfidence: Number(draft.expiryConfidence || 0),
      expiryConfirmed: Boolean(draft.expiryConfirmed),
    }));

    setScanBanner({
      fields: Array.isArray(draft.extractedFields) ? draft.extractedFields : [],
      ocrConfidence: Number(draft.ocrConfidence || 0),
      expiryConfidence: Number(draft.expiryConfidence || 0),
      photoDataUrl: draft.photoDataUrl || '',
    });
  }, [location.state]);

  const updateField = (key, value) => {
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      if (key === 'expiryDate') {
        next.expiryConfirmed = false;
      }
      if (key === 'netQuantity' && value && (!prev.unit || prev.unit === 'pack' || prev.unit === prev.netQuantity)) {
        next.unit = value;
      }
      return next;
    });
  };

  const handleClearScanDraft = () => {
    clearScanDraft();
    setScanBanner(null);
    setForm(emptyFormState(form.category));
    setFeedback('');
    setError('');
  };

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
    setSavedProductName('');

    if (!isNonEmptyString(form.name)) return setError(t('addProduct.errName'));
    if (!isValidPrice(form.price)) return setError(t('addProduct.errPrice'));
    if (!Number.isFinite(Number(form.stockQty)) || Number(form.stockQty) < 0) return setError(t('addProduct.errStock'));
    if (!isValidIsoDate(form.expiryDate)) return setError(t('addProduct.errDate'));

    // Validate mfgDate format and expiryDate >= mfgDate
    const trimmedMfg = form.mfgDate.trim();
    if (trimmedMfg) {
      let mfgMs = null;
      if (/^\d{4}-\d{2}-\d{2}$/.test(trimmedMfg) && isValidIsoDate(trimmedMfg)) {
        const [y, m, d] = trimmedMfg.split('-').map(Number);
        mfgMs = Date.UTC(y, m - 1, d);
      } else if (/^([0-3]?\d)[/\-.]([01]?\d)[/\-.](\d{4})$/.test(trimmedMfg)) {
        const [, dStr, mStr, yStr] = trimmedMfg.match(/^([0-3]?\d)[/\-.]([01]?\d)[/\-.](\d{4})$/);
        const dt = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr)));
        if (dt.getUTCFullYear() === Number(yStr) && dt.getUTCMonth() === Number(mStr) - 1 && dt.getUTCDate() === Number(dStr)) {
          mfgMs = dt.getTime();
        }
      } else if (/^([01]?\d)[/\-.](\d{4})$/.test(trimmedMfg)) {
        const [, mStr, yStr] = trimmedMfg.match(/^([01]?\d)[/\-.](\d{4})$/);
        const m = Number(mStr);
        if (m >= 1 && m <= 12) mfgMs = Date.UTC(Number(yStr), m - 1, 1);
      }
      if (mfgMs === null) {
        return setError('Manufacturing date must be valid (YYYY-MM-DD, DD/MM/YYYY, or MM/YYYY).');
      }
      if (form.expiryDate) {
        const [ey, em, ed] = form.expiryDate.split('-').map(Number);
        if (Date.UTC(ey, em - 1, ed) < mfgMs) {
          return setError('Expiry date cannot be earlier than manufacturing date.');
        }
      }
    }

    const trimmedBarcode = form.barcode.trim();
    if (trimmedBarcode && !/^[A-Za-z0-9\-_]{4,32}$/.test(trimmedBarcode)) {
      return setError('Barcode must be 4–32 alphanumeric characters (hyphens/underscores allowed).');
    }

    const needsExpiryConfirmation = Boolean(form.expiryDate && (scanBanner || form.rawScanText));
    if (needsExpiryConfirmation && !form.expiryConfirmed) {
      return setError(t('scan.errConfirm'));
    }

    const productId = `prod_${Date.now().toString(36)}`;
    const resolvedUnit = form.unit.trim() || form.netQuantity.trim() || 'unit';
    const payload = {
      productId,
      storeId,
      name: form.name.trim(),
      brand: form.brand.trim(),
      netQuantity: form.netQuantity.trim() || resolvedUnit,
      mfgDate: form.mfgDate.trim(),
      barcode: form.barcode.trim(),
      category: form.category,
      unit: resolvedUnit,
      price: Number(form.price),
      stockQty: Math.max(0, Number(form.stockQty || 0)),
      lowStockThreshold: Math.max(0, Number(form.lowStockThreshold || 5)),
      expiryDate: form.expiryDate,
      expiryConfirmed: Boolean(form.expiryDate && (form.expiryConfirmed || !needsExpiryConfirmation)),
      ocrConfidence: form.expiryConfidence || form.ocrConfidence || (form.expiryDate ? 1 : 0),
      rawScanText: [
        form.brand ? `BRAND: ${form.brand.trim()}` : '',
        form.mfgDate ? `MFG: ${form.mfgDate.trim()}` : '',
        form.rawScanText.trim(),
      ]
        .filter(Boolean)
        .join('\n'),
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
      clearScanDraft();
      setScanBanner(null);
      setSavedProductName(payload.name);
      setFeedback(`${payload.name} saved to Products Stock.`);
      setForm(emptyFormState(form.category));
    } catch (err) {
      if (err?.status >= 400 && err?.status < 500) {
        setError(err.message);
        return;
      }
      await enqueueSyncOp({ storeId, entity: 'product', action: 'UPSERT', payload });
      clearScanDraft();
      setScanBanner(null);
      setSavedProductName(payload.name);
      await sync?.refreshCount(storeId);
      setFeedback(`${t('sync.stateSavedDevice')} — ${t('sync.stateWaiting')}`);
      setForm(emptyFormState(form.category));
    } finally {
      setSubmitting(false);
    }
  };

  const previewSrc = resolveApiAssetUrl(form.imageUrl) || scanBanner?.photoDataUrl || '';
  const daysLeft = form.expiryDate ? daysUntil(form.expiryDate) : null;
  const needsExpiryConfirmation = Boolean(form.expiryDate && (scanBanner || form.rawScanText));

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

      {scanBanner && (
        <div className="alert alert-info alert-with-action" role="status">
          <div>
            <strong>Pre-filled from Scan Product</strong>
            <div className="spacer-xs">
              {scanBanner.fields.length > 0
                ? `Detected: ${scanBanner.fields.join(', ')}.`
                : 'Review the scanned fields below and fill any missing details manually.'}
              {scanBanner.ocrConfidence > 0 && (
                <span> · OCR confidence: {Math.round(scanBanner.ocrConfidence * 100)}%</span>
              )}
              {scanBanner.expiryConfidence > 0 && (
                <span> · Expiry match: {Math.round(scanBanner.expiryConfidence * 100)}%</span>
              )}
            </div>
          </div>
          <button type="button" className="btn btn-outline btn-sm" onClick={handleClearScanDraft}>
            Clear draft
          </button>
        </div>
      )}

      {error && <div className="alert alert-error">{error}</div>}
      {feedback && (
        <div className="alert alert-success alert-with-action">
          <span>{feedback}</span>
          {savedProductName && (
            <div className="btn-row">
              <Link to="/products" className="btn btn-outline btn-sm">
                View Products
              </Link>
              <Link to="/expiry" className="btn btn-outline btn-sm">
                Expiry Tracker
              </Link>
            </div>
          )}
        </div>
      )}

      <form className="card" onSubmit={handleSubmit}>
        {previewSrc && (
          <div className="spacer-sm">
            <img src={previewSrc} alt="Scanned product preview" className="preview-img" />
          </div>
        )}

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
            <label className="field-label" htmlFor="prod-brand">
              Brand (optional)
            </label>
            <input
              id="prod-brand"
              type="text"
              placeholder="e.g. Amul, Britannia"
              value={form.brand}
              onChange={(e) => updateField('brand', e.target.value)}
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="prod-netqty">
              Net Quantity (optional)
            </label>
            <input
              id="prod-netqty"
              type="text"
              placeholder="e.g. 500 ml, 1 kg"
              value={form.netQuantity}
              onChange={(e) => updateField('netQuantity', e.target.value)}
            />
          </div>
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
            <label className="field-label" htmlFor="prod-mfg">
              Manufacturing / Packed Date (optional)
            </label>
            <input
              id="prod-mfg"
              type="text"
              placeholder="e.g. 01/2026"
              value={form.mfgDate}
              onChange={(e) => updateField('mfgDate', e.target.value)}
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="prod-barcode">
              Barcode (optional)
            </label>
            <input
              id="prod-barcode"
              type="text"
              placeholder="EAN / UPC barcode"
              value={form.barcode}
              onChange={(e) => updateField('barcode', e.target.value)}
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
            {daysLeft !== null && (
              <div className="field-hint tabular-nums">
                {daysLeft < 0
                  ? t('expiry.expiredDays', { days: Math.abs(daysLeft) })
                  : daysLeft === 0
                    ? t('expiry.expiresToday')
                    : t('expiry.daysLeft', { days: daysLeft })}
              </div>
            )}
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

        {needsExpiryConfirmation && (
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={form.expiryConfirmed}
              onChange={(e) => updateField('expiryConfirmed', e.target.checked)}
            />
            <span>{t('scan.confirmCheckbox', { date: formatDisplayDate(form.expiryDate) })}</span>
          </label>
        )}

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
