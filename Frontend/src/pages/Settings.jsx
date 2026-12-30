import React, { useState, useEffect, useCallback } from 'react';
import useAuth from '../hooks/useAuth.js';
import { useOfflineControl } from '../context/OfflineContext.jsx';
import { useLanguage } from '../context/LanguageContext.jsx';
import { useTheme } from '../context/ThemeContext.jsx';
import LanguageSwitcher from '../components/layout/LanguageSwitcher.jsx';
import { getShopInitials } from '../components/layout/AppShell.jsx';
import {
  logoutUser,
  fetchStoreProfile,
  updateStoreProfile,
} from '../services/authService.js';
import { getQueuedOps, clearQueuedOps } from '../sync/syncQueue.js';
import { clearStoreCaches, getMeta, setMeta } from '../database/localDatabase.js';
import { getApiBaseUrl } from '../services/api.js';
import {
  DEFAULT_OWNER_AVATAR,
  validateProfilePhotoFile,
  readFileAsDataUrl,
  loadOwnerProfilePhoto,
  saveOwnerProfilePhoto,
} from '../utils/profilePhoto.js';
import { enqueueSyncOp } from '../sync/syncQueue.js';
import { formatDisplayDate } from '../utils/dateUtils.js';

export default function Settings({ sync }) {
  const { storeId, setStoreId, storeProfile, setStoreProfile, user, isAuthenticated, logout } = useAuth();
  const { isOffline, browserOnline, forceOffline, setForceOffline, apiUnreachable } = useOfflineControl();
  const { t, languages } = useLanguage();
  const { theme, setTheme, themes } = useTheme();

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
  });
  const [savingProfile, setSavingProfile] = useState(false);
  const [ownerPhoto, setOwnerPhoto] = useState(() => loadOwnerProfilePhoto(user));
  const [pendingPhotoPreview, setPendingPhotoPreview] = useState('');
  const [photoError, setPhotoError] = useState('');

  useEffect(() => {
    setOwnerPhoto(loadOwnerProfilePhoto(user));
    setPendingPhotoPreview('');
    setPhotoError('');
  }, [user?.id, user?._id, user?.email]);

  const handleSelectOwnerPhoto = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoError('');
    setMessage('');
    const errMsg = validateProfilePhotoFile(file);
    if (errMsg) {
      setPhotoError(errMsg);
      e.target.value = '';
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setPendingPhotoPreview(dataUrl);
    } catch (err) {
      setPhotoError(err.message || 'Failed to read selected photo.');
    }
    e.target.value = '';
  };

  const handleSaveOwnerPhoto = () => {
    if (!pendingPhotoPreview) return;
    setPhotoError('');
    const res = saveOwnerProfilePhoto(user, pendingPhotoPreview);
    if (!res.ok) {
      setPhotoError(res.error);
      return;
    }
    setOwnerPhoto(pendingPhotoPreview);
    setPendingPhotoPreview('');
    setMessage('Owner profile photo saved.');
  };

  const handleRemoveOwnerPhoto = () => {
    setPhotoError('');
    saveOwnerProfilePhoto(user, '');
    setOwnerPhoto('');
    setPendingPhotoPreview('');
    setMessage('Owner profile photo removed.');
  };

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
    : !browserOnline
      ? t('dashboard.modeOfflineBrowser')
      : apiUnreachable
        ? t('dashboard.modeApiDown')
        : !isAuthenticated
          ? 'Online (signed out)'
          : sync?.syncState === 'failed'
            ? 'Online (sync failed)'
            : sync?.pendingCount > 0
              ? `Online (${sync.pendingCount} sync pending)`
              : 'Online and authenticated';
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

      <div className="settings-masonry">
        <div className="settings-col">
        {/* Optional Shop Profile (separate from personal login account) */}
        <form className="card" onSubmit={handleSaveProfile}>
          <h2 className="card-title">{t('profile.title')}</h2>
          <p className="muted-note spacer-xs">{t('profile.subtitle')}</p>

          <div className="profile-avatar-row spacer-sm">
            <div className="profile-avatar-lg" aria-label={profile.name || t('brand.name')}>
              {initials}
            </div>
            <div>
              <strong className="item-name">{profile.name || t('brand.name')}</strong>
              <p className="field-hint">{profile.location || t('brand.tagline')}</p>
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

        <div className="settings-col">
          <section className="card">
            <h2 className="card-title">{t('profile.accountTitle')}</h2>
            <p className="muted-note spacer-xs">
              {user
                ? t('settings.sessionSignedIn', { name: user.name, email: user.email })
                : t('settings.sessionDemo')}
            </p>

            {/* Owner Profile Photo (distinct from shop/store logo) */}
            <div className="profile-avatar-row spacer-sm">
              <div className="owner-photo-preview-lg" aria-label={user?.name || 'Owner profile photo'}>
                <img
                  src={pendingPhotoPreview || ownerPhoto || DEFAULT_OWNER_AVATAR}
                  alt={user?.name ? `${user.name} profile` : 'Default StoreSnap owner avatar'}
                  className="owner-avatar-img"
                />
              </div>
              <div className="owner-photo-controls">
                <div className="btn-row">
                  <label className="btn btn-outline btn-sm" htmlFor="owner-photo-input">
                    {ownerPhoto || pendingPhotoPreview ? 'Replace photo' : 'Upload profile photo'}
                  </label>
                  <input
                    id="owner-photo-input"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    onChange={handleSelectOwnerPhoto}
                  />
                  {pendingPhotoPreview && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={handleSaveOwnerPhoto}
                    >
                      Save photo
                    </button>
                  )}
                  {(ownerPhoto || pendingPhotoPreview) && (
                    <button
                      type="button"
                      className="btn btn-danger-outline btn-sm"
                      onClick={handleRemoveOwnerPhoto}
                    >
                      Remove
                    </button>
                  )}
                </div>
                <p className="field-hint">
                  Owner avatar shown in sidebar (JPEG, PNG, or WebP, max 2 MB).
                </p>
                {photoError && <p className="field-hint" style={{ color: 'var(--red-ink)' }}>{photoError}</p>}
              </div>
            </div>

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

          <section className="card" aria-label="Theme Appearance">
            <div className="card-title-row">
              <h2 className="card-title">Theme Appearance</h2>
              <span className="pill pill-amber">
                {themes.find((th) => th.id === theme)?.name || 'Fusion'}
              </span>
            </div>
            <p className="muted-note spacer-xs">
              Choose your preferred workspace appearance. Changes apply immediately and stay saved on this device.
            </p>
            <div className="theme-picker-grid spacer-sm" role="radiogroup" aria-label="Select application theme">
              {themes.map((opt) => {
                const isActive = theme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={isActive}
                    className={`theme-card ${isActive ? 'is-active' : ''}`}
                    onClick={() => {
                      setTheme(opt.id);
                      setMessage(`Theme switched to ${opt.name} (${opt.badge}).`);
                    }}
                  >
                    <div className={`theme-preview theme-preview-${opt.id}`} aria-hidden="true">
                      <span className="tp-sidebar" />
                      <div className="tp-main">
                        <span className="tp-hero" />
                        <div className="tp-row">
                          <span className="tp-card" />
                          <span className="tp-card" />
                          <span className="tp-card tp-card-accent" />
                        </div>
                      </div>
                    </div>
                    <div className="theme-card-head">
                      <strong className="theme-card-name">
                        {opt.name} — {opt.badge}
                      </strong>
                      {isActive && <span className="pill pill-emerald">Active</span>}
                    </div>
                    <span className="theme-card-desc">{opt.description}</span>
                  </button>
                );
              })}
            </div>
          </section>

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
        </div>
      </div>
    </div>
  );
}
