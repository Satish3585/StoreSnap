import React, { useState, useEffect, useCallback, useRef } from 'react';
import useAuth from '../hooks/useAuth.js';
import { useOfflineControl } from '../context/OfflineContext.jsx';
import { useLanguage } from '../context/LanguageContext.jsx';
import LanguageSwitcher from '../components/layout/LanguageSwitcher.jsx';
import { getShopInitials } from '../components/layout/AppShell.jsx';
import {
  logoutUser,
  fetchStoreProfile,
  updateStoreProfile,
  uploadStoreLogo,
} from '../services/authService.js';
import { getQueuedOps, clearQueuedOps } from '../sync/syncQueue.js';
import { clearStoreCaches, getMeta, setMeta } from '../database/localDatabase.js';
import { getApiBaseUrl, resolveApiAssetUrl } from '../services/api.js';
import { enqueueSyncOp } from '../sync/syncQueue.js';
import { formatDisplayDate } from '../utils/dateUtils.js';

const ALLOWED_LOGO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic']);
const MAX_LOGO_BYTES = 2 * 1024 * 1024;

export default function Settings({ sync }) {
  const { storeId, setStoreId, storeProfile, setStoreProfile, user, logout } = useAuth();
  const { isOffline, browserOnline, forceOffline, setForceOffline, apiUnreachable } = useOfflineControl();
  const { t, languages } = useLanguage();
  const logoInputRef = useRef(null);

  const [storeInput, setStoreInput] = useState(storeId);
  const [apiUrl, setApiUrl] = useState(getApiBaseUrl());
  const [queuedOps, setQueuedOps] = useState([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // Optional Shop Profile state (kept strictly separate from personal login account)
  const [profile, setProfile] = useState({
    name: storeProfile?.name || '',
    ownerName: storeProfile?.ownerName || '',
    whatsappNumber: storeProfile?.whatsappNumber || '',
    location: storeProfile?.location || '',
    storeType: storeProfile?.storeType || 'kirana',
    logoUrl: storeProfile?.logoUrl || '',
    logoStorageKey: storeProfile?.logoStorageKey || '',
  });
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  const loadQueue = useCallback(async () => {
    const ops = await getQueuedOps().catch(() => []);
    setQueuedOps(ops);
  }, []);

  const loadProfile = useCallback(async () => {
    try {
      if (isOffline) throw new Error('offline');
      const data = await fetchStoreProfile(storeId);
      if (data) {
        setProfile((prev) => ({ ...prev, ...data }));
        setStoreProfile(data);
        await setMeta(`storeProfile:${storeId}`, data).catch(() => {});
      }
    } catch {
      const cached = await getMeta(`storeProfile:${storeId}`).catch(() => null);
      if (cached) setProfile((prev) => ({ ...prev, ...cached }));
    }
  }, [storeId, isOffline, setStoreProfile]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue, sync?.pendingCount]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  const handleLanguageChange = (code) => {
    const chosen = languages.find((l) => l.code === code);
    setMessage(t('settings.langSaved', { lang: chosen ? chosen.nativeName : code }));
  };

  const handleToggleOffline = () => {
    const next = !forceOffline;
    setForceOffline(next);
    setMessage(next ? t('settings.offlineSavedOn') : t('settings.offlineSavedOff'));
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setError('');
    setMessage('');
    if (!String(profile.name || '').trim()) {
      return setError(t('store.errNameRequired'));
    }

    const payload = {
      storeId,
      name: String(profile.name).trim(),
      ownerName: String(profile.ownerName || '').trim(),
      whatsappNumber: String(profile.whatsappNumber || '').trim(),
      location: String(profile.location || '').trim(),
      storeType: profile.storeType || 'kirana',
      logoUrl: profile.logoUrl || '',
      logoStorageKey: profile.logoStorageKey || '',
    };

    setSavingProfile(true);
    try {
      await setMeta(`storeProfile:${storeId}`, payload).catch(() => {});
      setStoreProfile({ ...(storeProfile || {}), ...payload });
      if (isOffline) throw new Error('offline');
      const saved = await updateStoreProfile(payload);
      if (saved) {
        setProfile((prev) => ({ ...prev, ...saved }));
        setStoreProfile(saved);
        await setMeta(`storeProfile:${storeId}`, saved).catch(() => {});
      }
      setMessage(t('profile.saved'));
    } catch (err) {
      if (err?.status >= 400 && err?.status < 500) {
        setError(err.message);
        return;
      }
      await enqueueSyncOp({ storeId, entity: 'store', action: 'UPDATE', payload });
      await sync?.refreshCount(storeId);
      setMessage(`${t('sync.stateSavedDevice')} — ${t('sync.stateWaiting')}`);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleLogoUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setMessage('');

    if (!ALLOWED_LOGO_TYPES.has(file.type)) {
      if (logoInputRef.current) logoInputRef.current.value = '';
      return setError(t('profile.errPhotoType'));
    }
    if (file.size > MAX_LOGO_BYTES) {
      if (logoInputRef.current) logoInputRef.current.value = '';
      return setError(t('profile.errPhotoSize'));
    }
    if (isOffline) {
      if (logoInputRef.current) logoInputRef.current.value = '';
      return setError(t('auth.errOffline'));
    }

    setUploadingLogo(true);
    try {
      const res = await uploadStoreLogo(storeId, file);
      const nextStore = res.store || {
        ...(storeProfile || {}),
        storeId,
        logoUrl: res.logoUrl,
        logoStorageKey: res.storageKey,
      };
      setProfile((prev) => ({
        ...prev,
        logoUrl: res.logoUrl,
        logoStorageKey: res.storageKey,
      }));
      setStoreProfile(nextStore);
      await setMeta(`storeProfile:${storeId}`, nextStore).catch(() => {});
      setMessage(t('profile.photoSaved'));
    } catch (err) {
      setError(err.message);
    } finally {
      setUploadingLogo(false);
      if (logoInputRef.current) logoInputRef.current.value = '';
    }
  };

  const handleRemoveLogo = async () => {
    setError('');
    setMessage('');
    const next = { ...(storeProfile || {}), storeId, logoUrl: '', logoStorageKey: '' };
    setProfile((prev) => ({ ...prev, logoUrl: '', logoStorageKey: '' }));
    setStoreProfile(next);
    await setMeta(`storeProfile:${storeId}`, next).catch(() => {});
    try {
      if (isOffline) throw new Error('offline');
      await updateStoreProfile({ storeId, logoUrl: '', logoStorageKey: '' });
      setMessage(t('profile.photoRemoved'));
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

  const handleSaveConfig = (e) => {
    e.preventDefault();
    setStoreId(storeInput);
    localStorage.setItem('storesnap_api_base_url', apiUrl.trim());
    setMessage(t('settings.configSaved'));
  };

  const handleSync = async () => {
    setMessage('');
    await sync?.syncNow(storeId);
    await loadQueue();
  };

  const handleClearCache = async () => {
    if (!window.confirm(t('settings.confirmClearCache'))) return;
    await clearStoreCaches().catch(() => {});
    setMessage(t('settings.cacheCleared'));
  };

  const handleClearQueue = async () => {
    if (!window.confirm(t('settings.confirmDiscardQueue'))) return;
    await clearQueuedOps().catch(() => {});
    await sync?.refreshCount(storeId);
    await loadQueue();
    setMessage(t('settings.queueCleared'));
  };

  const handleLogout = async () => {
    await logoutUser().catch(() => {});
    logout();
    setMessage(t('settings.signedOut'));
  };

  const conflicts = sync?.conflicts || [];
  const connectionModeText = forceOffline
    ? t('dashboard.modeOfflineManual')
    : isOffline
      ? t('dashboard.modeOfflineBrowser')
      : apiUnreachable
        ? t('dashboard.modeApiDown')
        : t('dashboard.modeOnline');
  const logoSrc = resolveApiAssetUrl(profile.logoUrl);
  const initials = getShopInitials(profile.name, 'S');
  const syncStateLabel =
    sync?.syncState === 'syncing'
      ? t('sync.stateSyncing')
      : sync?.syncState === 'failed'
        ? t('sync.stateFailed')
        : sync?.syncState === 'synced'
          ? t('sync.stateSynced')
          : queuedOps.length > 0
            ? isOffline
              ? t('sync.stateSavedDevice')
              : t('sync.stateWaiting')
            : '';

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('settings.title')}</h1>
          <p className="page-subtitle">{t('settings.subtitle')}</p>
        </div>
        {syncStateLabel && <span className="pill pill-amber">{syncStateLabel}</span>}
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {message && <div className="alert alert-success">{message}</div>}
      {sync?.syncNotice && (
        <div className="alert alert-success">{t(sync.syncNotice.key, sync.syncNotice.vars)}</div>
      )}
      {sync?.syncErrorNotice && (
        <div className="alert alert-error">{t(sync.syncErrorNotice.key, sync.syncErrorNotice.vars)}</div>
      )}

      {conflicts.length > 0 && (
        <section className="card card-red">
          <div className="card-title-row">
            <h2 className="card-title">{t('sync.conflictsTitle', { count: conflicts.length })}</h2>
          </div>
          <p className="muted-note">{t('sync.conflictsHint')}</p>
          <div className="dashboard-col spacer-sm">
            {conflicts.map((conflict) => (
              <div key={conflict.client_op_id} className="queue-item">
                <div className="item-top">
                  <div>
                    <strong>
                      {conflict.entity} · {conflict.action}
                    </strong>
                    <div className="field-hint">{conflict.message}</div>
                  </div>
                  <span className="mono">{conflict.client_op_id.slice(0, 8)}</span>
                </div>
                <div className="btn-row spacer-xs">
                  <button
                    type="button"
                    className="btn btn-dark btn-sm"
                    onClick={() => sync?.retryConflict(conflict)}
                    disabled={isOffline}
                  >
                    {t('sync.retry')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => sync?.dismissConflict(conflict.client_op_id)}
                  >
                    {t('sync.discard')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="settings-grid">
        {/* Optional Shop Profile (separate from personal login account) */}
        <form className="card" onSubmit={handleSaveProfile}>
          <h2 className="card-title">{t('profile.title')}</h2>
          <p className="muted-note spacer-xs">{t('profile.subtitle')}</p>

          <div className="profile-avatar-row spacer-sm">
            <div className="profile-avatar-lg" aria-label={profile.name || t('brand.name')}>
              {logoSrc ? (
                <img src={logoSrc} alt={profile.name || t('brand.name')} className="profile-avatar-img" />
              ) : (
                initials
              )}
            </div>
            <div>
              <div className="btn-row">
                <label className="btn btn-outline btn-sm" htmlFor="shop-logo-upload">
                  {uploadingLogo
                    ? t('profile.uploading')
                    : logoSrc
                      ? t('profile.changePhoto')
                      : t('profile.uploadPhoto')}
                </label>
                <input
                  ref={logoInputRef}
                  id="shop-logo-upload"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/heic"
                  className="sr-only"
                  disabled={uploadingLogo}
                  onChange={handleLogoUpload}
                />
                {logoSrc && (
                  <button
                    type="button"
                    className="btn btn-danger-outline btn-sm"
                    onClick={handleRemoveLogo}
                  >
                    {t('profile.removePhoto')}
                  </button>
                )}
              </div>
              <p className="field-hint">
                {logoSrc ? t('profile.photoHint') : t('profile.noPhotoNote')}
              </p>
            </div>
          </div>

          <div className="field spacer-sm">
            <label className="field-label" htmlFor="prof-name">{t('store.name')}</label>
            <input
              id="prof-name"
              type="text"
              value={profile.name || ''}
              onChange={(e) => setProfile((p) => ({ ...p, name: e.target.value }))}
              required
            />
          </div>

          <div className="form-row-2">
            <div className="field">
              <label className="field-label" htmlFor="prof-owner">{t('store.ownerName')}</label>
              <input
                id="prof-owner"
                type="text"
                value={profile.ownerName || ''}
                onChange={(e) => setProfile((p) => ({ ...p, ownerName: e.target.value }))}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="prof-type">{t('store.storeType')}</label>
              <select
                id="prof-type"
                value={profile.storeType || 'kirana'}
                onChange={(e) => setProfile((p) => ({ ...p, storeType: e.target.value }))}
              >
                <option value="kirana">{t('auth.storeTypeKirana')}</option>
                <option value="medical">{t('auth.storeTypeMedical')}</option>
                <option value="general">{t('auth.storeTypeGeneral')}</option>
              </select>
            </div>
          </div>

          <div className="form-row-2">
            <div className="field">
              <label className="field-label" htmlFor="prof-phone">{t('profile.mobileLabel')}</label>
              <input
                id="prof-phone"
                type="tel"
                value={profile.whatsappNumber || ''}
                onChange={(e) => setProfile((p) => ({ ...p, whatsappNumber: e.target.value }))}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="prof-addr">{t('profile.addressLabel')}</label>
              <input
                id="prof-addr"
                type="text"
                value={profile.location || ''}
                onChange={(e) => setProfile((p) => ({ ...p, location: e.target.value }))}
              />
            </div>
          </div>

          <button type="submit" className="btn btn-primary btn-full" disabled={savingProfile}>
            {savingProfile ? t('common.saving') : t('profile.save')}
          </button>
        </form>

        <div className="dashboard-col">
          <section className="card">
            <h2 className="card-title">{t('settings.langTitle')}</h2>
            <p className="muted-note spacer-xs">{t('settings.langDesc')}</p>
            <div className="spacer-sm">
              <LanguageSwitcher variant="pills" tone="light" onChange={handleLanguageChange} />
            </div>
          </section>

          <section className="card">
            <div className="card-title-row">
              <h2 className="card-title">{t('settings.offlineModeTitle')}</h2>
              <span className={`pill ${forceOffline ? 'pill-amber' : 'pill-emerald'}`}>
                {forceOffline ? t('status.offlineOn') : t('status.offlineOff')}
              </span>
            </div>
            <p className="muted-note">{t('settings.offlineModeDesc')}</p>
            {!browserOnline && (
              <p className="field-hint spacer-xs">{t('settings.browserOfflineNote')}</p>
            )}
            <div className="spacer-sm">
              <button
                type="button"
                className={`btn btn-full ${forceOffline ? 'btn-primary' : 'btn-outline'}`}
                aria-pressed={forceOffline}
                onClick={handleToggleOffline}
              >
                {forceOffline ? t('settings.offlineToggleOn') : t('settings.offlineToggleOff')}
              </button>
            </div>
          </section>

          <section className="card">
            <h2 className="card-title">{t('profile.accountTitle')}</h2>
            <p className="muted-note spacer-xs">
              {user
                ? t('settings.sessionSignedIn', { name: user.name, email: user.email })
                : t('settings.sessionDemo')}
            </p>
            {user && (
              <div className="chip-row spacer-xs">
                <span className="pill pill-navy">
                  {t('profile.roleLabel')}: {user.role === 'staff' ? t('auth.roleStaff') : t('auth.roleOwner')}
                </span>
              </div>
            )}
            {user && (
              <button
                type="button"
                className="btn btn-danger-outline btn-sm spacer-xs"
                onClick={handleLogout}
              >
                {t('settings.signOut')}
              </button>
            )}
          </section>
        </div>

        <section className="card">
          <div className="card-title-row">
            <h2 className="card-title">{t('settings.queueTitle')}</h2>
            <span className={`pill tabular-nums ${queuedOps.length ? 'pill-amber' : 'pill-emerald'}`}>
              {t('settings.queuePending', { count: queuedOps.length })}
            </span>
          </div>
          <div className="snapshot-rows spacer-xs">
            <div className="snapshot-row">
              <span className="snapshot-key">{t('dashboard.snapshotModeLabel')}</span>
              <span className="snapshot-val">{connectionModeText}</span>
            </div>
            <div className="snapshot-row">
              <span className="snapshot-key">{t('dashboard.snapshotQueueLabel')}</span>
              <span className="snapshot-val tabular-nums">{queuedOps.length}</span>
            </div>
            <div className="snapshot-row">
              <span className="snapshot-key">{t('dashboard.snapshotReconLabel')}</span>
              <span className="snapshot-val">{t('dashboard.snapshotReconValue')}</span>
            </div>
            <div className="snapshot-row">
              <span className="snapshot-key">{t('dashboard.snapshotLastPull')}</span>
              <span className="snapshot-val tabular-nums">
                {sync?.lastSyncTs ? formatDisplayDate(sync.lastSyncTs) : t('dashboard.notSynced')}
              </span>
            </div>
          </div>
          <div className="btn-row spacer-sm">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleSync}
              disabled={sync?.syncing || isOffline}
            >
              {sync?.syncing ? t('sync.stateSyncing') : t('settings.pushPull')}
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={handleClearCache}>
              {t('settings.clearCache')}
            </button>
          </div>

          {queuedOps.length > 0 && (
            <>
              <div className="divider" />
              <div className="dashboard-col">
                {queuedOps.slice(0, 8).map((op) => (
                  <div key={op.client_op_id} className="queue-item">
                    <div className="item-top">
                      <strong>
                        {op.entity} · {op.action}
                      </strong>
                      <span className="mono">{op.client_op_id.slice(0, 8)}</span>
                    </div>
                    <div className="field-hint tabular-nums">{op.clientTs}</div>
                  </div>
                ))}
              </div>
              <button
                type="button"
                className="btn btn-danger-outline btn-sm btn-full spacer-sm"
                onClick={handleClearQueue}
              >
                {t('settings.discardQueue')}
              </button>
            </>
          )}
        </section>

        <form className="card" onSubmit={handleSaveConfig}>
          <h2 className="card-title">{t('settings.configTitle')}</h2>
          <div className="field spacer-sm">
            <label className="field-label" htmlFor="cfg-store">
              {t('settings.storeIdLabel')}
            </label>
            <input
              id="cfg-store"
              type="text"
              value={storeInput}
              onChange={(e) => setStoreInput(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="cfg-api">
              {t('settings.apiUrlLabel')}
            </label>
            <input
              id="cfg-api"
              type="text"
              value={apiUrl}
              onChange={(e) => setApiUrl(e.target.value)}
              required
            />
          </div>
          <button type="submit" className="btn btn-dark btn-full">
            {t('settings.saveConfig')}
          </button>
        </form>
      </div>
    </div>
  );
}
