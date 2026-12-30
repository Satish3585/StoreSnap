import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import useOffline from '../hooks/useOffline.js';
import { useLanguage } from '../context/LanguageContext.jsx';
import NavIcon from '../components/layout/NavIcons.jsx';
import UpiQrCard from '../components/common/UpiQrCard.jsx';
import StorefrontQrCard from '../components/common/StorefrontQrCard.jsx';
import { fetchStoreProfile, updateStoreProfile, uploadStoreLogo } from '../services/authService.js';
import { downloadCsv, resolveApiAssetUrl } from '../services/api.js';
import { getMeta, setMeta } from '../database/localDatabase.js';
import { enqueueSyncOp } from '../sync/syncQueue.js';
import { isValidUpiId, isNonEmptyString } from '../utils/validation.js';

export default function MyStore({ sync }) {
  const { storeId, setStoreProfile } = useAuth();
  const isOffline = useOffline();
  const { t } = useLanguage();
  const [form, setForm] = useState({
    name: '',
    ownerName: '',
    storeType: 'kirana',
    gstin: '',
    location: '',
    whatsappNumber: '',
    upiId: '',
    openingHours: '',
    tagline: '',
    defaultAttributionDays: 7,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoImgFailed, setPhotoImgFailed] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const photoInputRef = useRef(null);

  const loadStore = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      if (isOffline) throw new Error('offline');
      const profile = await fetchStoreProfile(storeId);
      if (profile) {
        setForm((prev) => ({ ...prev, ...profile }));
        setStoreProfile(profile);
        await setMeta(`storeProfile:${storeId}`, profile).catch(() => {});
      }
    } catch {
      const cached = await getMeta(`storeProfile:${storeId}`).catch(() => null);
      if (cached) setForm((prev) => ({ ...prev, ...cached }));
    } finally {
      setLoading(false);
    }
  }, [storeId, isOffline]);

  useEffect(() => {
    loadStore();
  }, [loadStore]);

  const handleSave = async (e) => {
    e.preventDefault();
    setError('');
    setMessage('');

    if (!isNonEmptyString(form.name)) return setError(t('store.errNameRequired'));
    if (!isValidUpiId(form.upiId)) return setError(t('store.errUpiFormat'));

    const payload = { ...form, storeId, defaultAttributionDays: Number(form.defaultAttributionDays || 7) };
    setSaving(true);
    try {
      await setMeta(`storeProfile:${storeId}`, payload).catch(() => {});
      setStoreProfile(payload);
      if (isOffline) throw new Error('offline');
      const saved = await updateStoreProfile(payload);
      if (saved) setStoreProfile(saved);
      setMessage(t('store.saved'));
    } catch (err) {
      if (err?.status >= 400 && err?.status < 500) {
        setError(err.message);
        return;
      }
      await enqueueSyncOp({ storeId, entity: 'store', action: 'UPDATE', payload });
      await sync?.refreshCount(storeId);
      setMessage(`${t('sync.stateSavedDevice')} — ${t('sync.stateWaiting')}`);
    } finally {
      setSaving(false);
    }
  };

  const handleCsv = async (path, filename) => {
    setError('');
    try {
      await downloadCsv(`${path}?storeId=${encodeURIComponent(storeId)}`, filename);
    } catch (err) {
      setError(err.message);
    }
  };

  const handlePhotoUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setMessage('');
    if (isOffline) {
      if (photoInputRef.current) photoInputRef.current.value = '';
      return setError('Shop photo upload requires an internet connection.');
    }
    if (file.size > 2 * 1024 * 1024) {
      if (photoInputRef.current) photoInputRef.current.value = '';
      return setError('Shop photo must be 2 MB or smaller.');
    }
    setUploadingPhoto(true);
    try {
      const res = await uploadStoreLogo(storeId, file);
      const nextProfile = res.store || {
        ...form,
        storeId,
        logoUrl: res.logoUrl,
        logoStorageKey: res.storageKey,
      };
      setForm((prev) => ({ ...prev, ...nextProfile }));
      setStoreProfile(nextProfile);
      setPhotoImgFailed(false);
      await setMeta(`storeProfile:${storeId}`, nextProfile).catch(() => {});
      setMessage('Shop photo updated.');
    } catch (err) {
      setError(err.message || 'Failed to upload shop photo.');
    } finally {
      setUploadingPhoto(false);
      if (photoInputRef.current) photoInputRef.current.value = '';
    }
  };

  const handleRemovePhoto = async () => {
    setError('');
    setMessage('');
    const next = { ...form, storeId, logoUrl: '', logoStorageKey: '' };
    setForm(next);
    setStoreProfile(next);
    await setMeta(`storeProfile:${storeId}`, next).catch(() => {});
    try {
      if (isOffline) throw new Error('offline');
      await updateStoreProfile({ storeId, logoUrl: '', logoStorageKey: '' });
      setMessage('Shop photo removed.');
    } catch {
      await enqueueSyncOp({
        storeId,
        entity: 'store',
        action: 'UPDATE',
        payload: { logoUrl: '', logoStorageKey: '' },
      });
      await sync?.refreshCount(storeId);
      setMessage(`${t('sync.stateSavedDevice')} — ${t('sync.stateWaiting')}`);
    }
  };

  const currentShopPhoto = !photoImgFailed ? resolveApiAssetUrl(form.logoUrl || '') : '';

  const publicPath = `/shop/${encodeURIComponent(storeId)}`;
  const publicUrl =
    typeof window !== 'undefined' ? `${window.location.origin}${publicPath}` : publicPath;
  const locationSuffix = form.location ? ` (${form.location})` : '';
  const hoursSuffix = form.openingHours ? ` Open ${form.openingHours}.` : '';
  const shareText = `Order daily essentials from ${form.name || storeId}${locationSuffix}.${hoursSuffix} View store: ${publicUrl}. UPI: ${form.upiId || 'Pay on delivery'}.`;
  const waShareUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`;

  const handleCopyStoreLink = async () => {
    try {
      await navigator.clipboard.writeText(publicUrl);
      setMessage(t('store.linkCopied'));
    } catch {
      setMessage(publicUrl);
    }
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('store.title')}</h1>
          <p className="page-subtitle">{t('store.subtitle')}</p>
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {message && <div className="alert alert-success">{message}</div>}

      {loading ? (
        <div className="card loading-card">{t('common.loading')}</div>
      ) : (
        <div className="dashboard-columns">
          <div className="dashboard-col">
            <section className="card card-amber">
              <div className="card-title">{form.name}</div>
              <p className="item-meta">{form.tagline}</p>
              <p className="item-meta spacer-xs">
                {form.location} · {form.openingHours}
              </p>
              <div className="btn-row spacer-sm">
                <Link to={publicPath} className="btn btn-primary btn-sm">
                  <NavIcon name="external" size={15} />
                  <span>{t('store.publicPreview')}</span>
                </Link>
                <button type="button" className="btn btn-outline btn-sm" onClick={handleCopyStoreLink}>
                  {t('store.copyStoreLink')}
                </button>
                <a href={waShareUrl} target="_blank" rel="noreferrer" className="btn btn-whatsapp btn-sm">
                  {t('store.shareWa')}
                </a>
              </div>
              <StorefrontQrCard url={publicUrl} storeName={form.name} />
              {form.upiId && (
                <div className="spacer-sm">
                  <UpiQrCard
                    upiId={form.upiId}
                    payeeName={form.name}
                    caption={t('store.qrCaption')}
                  />
                </div>
              )}
            </section>

            <section className="card">
              <h2 className="card-title">Shop Photo / Banner</h2>
              <p className="field-hint spacer-xs">
                Displayed on your dashboard hero banner (JPG, PNG, WebP, or HEIC up to 2 MB).
              </p>
              <div className="store-banner-preview spacer-sm">
                <img
                  src={currentShopPhoto || '/images/default-kirana-hero.jpg'}
                  alt={form.name ? `${form.name} banner` : 'Default grocery store banner'}
                  className="store-banner-preview-img"
                  onError={() => {
                    if (currentShopPhoto) setPhotoImgFailed(true);
                  }}
                />
              </div>
              <div className="btn-row spacer-sm">
                <label className="btn btn-primary btn-sm" htmlFor="mystore-photo-upload">
                  {uploadingPhoto
                    ? 'Uploading…'
                    : currentShopPhoto
                      ? 'Change Photo'
                      : 'Upload Shop Photo'}
                </label>
                <input
                  ref={photoInputRef}
                  id="mystore-photo-upload"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/heic"
                  className="sr-only"
                  disabled={uploadingPhoto}
                  onChange={handlePhotoUpload}
                />
                {currentShopPhoto && (
                  <button
                    type="button"
                    className="btn btn-danger-outline btn-sm"
                    onClick={handleRemovePhoto}
                  >
                    Remove Photo
                  </button>
                )}
              </div>
            </section>

            <section className="card">
              <h2 className="card-title">{t('store.backupsTitle')}</h2>
              <div className="btn-row spacer-sm">
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={isOffline}
                  onClick={() => handleCsv('/products/export.csv', `${storeId}-products.csv`)}
                >
                  {t('nav.products')} CSV
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={isOffline}
                  onClick={() => handleCsv('/orders/export.csv', `${storeId}-orders.csv`)}
                >
                  {t('nav.orders')} CSV
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={isOffline}
                  onClick={() => handleCsv('/udhaar/export.csv', `${storeId}-udhaar.csv`)}
                >
                  {t('nav.udhaar')} CSV
                </button>
              </div>
            </section>
          </div>

          <form className="card" onSubmit={handleSave}>
            <div className="field">
              <label className="field-label" htmlFor="store-name">
                {t('store.name')}
              </label>
              <input
                id="store-name"
                type="text"
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                required
              />
            </div>

            <div className="form-row-2">
              <div className="field">
                <label className="field-label" htmlFor="store-owner">
                  {t('store.ownerName')}
                </label>
                <input
                  id="store-owner"
                  type="text"
                  value={form.ownerName || ''}
                  onChange={(e) => setForm((p) => ({ ...p, ownerName: e.target.value }))}
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="store-type">
                  {t('store.storeType')}
                </label>
                <select
                  id="store-type"
                  value={form.storeType || 'kirana'}
                  onChange={(e) => setForm((p) => ({ ...p, storeType: e.target.value }))}
                >
                  <option value="kirana">Kirana</option>
                  <option value="medical">Medical</option>
                  <option value="general">General</option>
                </select>
              </div>
            </div>

            <div className="form-row-2">
              <div className="field">
                <label className="field-label" htmlFor="store-wa">
                  {t('store.whatsapp')}
                </label>
                <input
                  id="store-wa"
                  type="tel"
                  value={form.whatsappNumber || ''}
                  onChange={(e) => setForm((p) => ({ ...p, whatsappNumber: e.target.value }))}
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="store-gstin">
                  {t('store.gstin')}
                </label>
                <input
                  id="store-gstin"
                  type="text"
                  value={form.gstin || ''}
                  onChange={(e) => setForm((p) => ({ ...p, gstin: e.target.value }))}
                />
              </div>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="store-location">
                {t('store.location')}
              </label>
              <input
                id="store-location"
                type="text"
                value={form.location || ''}
                onChange={(e) => setForm((p) => ({ ...p, location: e.target.value }))}
              />
            </div>

            <div className="form-row-2">
              <div className="field">
                <label className="field-label" htmlFor="store-upi">
                  {t('store.upiId')}
                </label>
                <input
                  id="store-upi"
                  type="text"
                  placeholder="shopname@upi"
                  value={form.upiId || ''}
                  onChange={(e) => setForm((p) => ({ ...p, upiId: e.target.value }))}
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="store-window">
                  {t('store.window')}
                </label>
                <input
                  id="store-window"
                  type="number"
                  min="1"
                  max="30"
                  value={form.defaultAttributionDays || 7}
                  onChange={(e) => setForm((p) => ({ ...p, defaultAttributionDays: e.target.value }))}
                />
              </div>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="store-hours">
                {t('store.hours')}
              </label>
              <input
                id="store-hours"
                type="text"
                value={form.openingHours || ''}
                onChange={(e) => setForm((p) => ({ ...p, openingHours: e.target.value }))}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="store-tagline">
                {t('store.tagline')}
              </label>
              <input
                id="store-tagline"
                type="text"
                value={form.tagline || ''}
                onChange={(e) => setForm((p) => ({ ...p, tagline: e.target.value }))}
              />
            </div>

            <button type="submit" className="btn btn-primary btn-full" disabled={saving}>
              {saving ? t('common.saving') : t('store.save')}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
