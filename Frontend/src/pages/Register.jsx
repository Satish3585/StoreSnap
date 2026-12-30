import React, { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import { useOfflineControl } from '../context/OfflineContext.jsx';
import { useLanguage } from '../context/LanguageContext.jsx';
import NavIcon from '../components/layout/NavIcons.jsx';
import { registerUser, checkApiHealth } from '../services/authService.js';
import { isNonEmptyString, isValidEmail, normalizeIndianMobile } from '../utils/validation.js';

function getSafeReturnPath(location) {
  const from = location.state?.from;
  const candidate = typeof from === 'string' ? from : from?.pathname ? `${from.pathname}${from.search || ''}` : '';
  if (candidate && candidate.startsWith('/') && !candidate.startsWith('//') && !/^\/(login|register)/.test(candidate)) {
    return candidate;
  }
  return '/';
}

export default function Register() {
  const { login } = useAuth();
  const { isOffline, setApiUnreachable } = useOfflineControl();
  const { t } = useLanguage();
  const navigate = useNavigate();
  const location = useLocation();
  const returnPath = getSafeReturnPath(location);

  const [form, setForm] = useState({
    name: '',
    storeName: '',
    location: '',
    storeType: 'kirana',
    phone: '',
    email: '',
    password: '',
    confirmPassword: '',
  });
  const [touched, setTouched] = useState({});
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [apiDown, setApiDown] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const verifyBackendHealth = useCallback(async () => {
    if (isOffline) return;
    try {
      await checkApiHealth();
      setApiDown(false);
      setApiUnreachable(false);
    } catch (err) {
      if (!err?.status) {
        setApiDown(true);
        setApiUnreachable(true);
      }
    }
  }, [isOffline, setApiUnreachable]);

  useEffect(() => {
    verifyBackendHealth();
  }, [verifyBackendHealth]);

  const update = (key, value) => setForm((p) => ({ ...p, [key]: value }));
  const markTouched = (key) => setTouched((p) => ({ ...p, [key]: true }));

  const normalizedEmail = form.email.trim().toLowerCase();
  const normalizedPhone = normalizeIndianMobile(form.phone);

  const fieldErrors = {
    name:
      touched.name && (!isNonEmptyString(form.name) || form.name.trim().length < 2)
        ? t('auth.errName')
        : '',
    email:
      touched.email && (!normalizedEmail || !isValidEmail(normalizedEmail))
        ? t('auth.errEmail')
        : '',
    phone:
      touched.phone && !normalizedPhone
        ? t('auth.errPhone')
        : '',
    password:
      touched.password && form.password.length < 6
        ? t('auth.errPasswordMin')
        : '',
    confirmPassword:
      (touched.confirmPassword || form.confirmPassword.length > 0) &&
      form.confirmPassword !== form.password
        ? t('auth.errPasswordMismatch')
        : '',
  };

  const hasPasswordMismatch =
    form.confirmPassword.length > 0 && form.confirmPassword !== form.password;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setTouched({
      name: true,
      email: true,
      phone: true,
      password: true,
      confirmPassword: true,
    });

    if (isOffline) return setError(t('auth.errOffline'));
    if (!isNonEmptyString(form.name) || form.name.trim().length < 2) {
      return setError(t('auth.errName'));
    }
    if (!isValidEmail(normalizedEmail)) return setError(t('auth.errEmail'));
    if (!normalizedPhone) return setError(t('auth.errPhone'));
    if (form.password.length < 6) return setError(t('auth.errPasswordMin'));
    if (form.confirmPassword !== form.password) return setError(t('auth.errPasswordMismatch'));

    setLoading(true);
    try {
      const res = await registerUser({
        name: form.name.trim(),
        storeName: form.storeName.trim(),
        location: form.location.trim(),
        storeType: form.storeType,
        phone: normalizedPhone,
        email: normalizedEmail,
        password: form.password,
        confirmPassword: form.confirmPassword,
      });
      setApiUnreachable(false);
      const assignedStoreId = res.user?.storeId || '';
      login(res.user, res.accessToken || res.token, {
        ...(assignedStoreId ? { storeId: assignedStoreId } : {}),
        name: form.storeName.trim() || `${form.name.trim()}'s Store`,
        location: form.location.trim(),
        storeType: form.storeType,
        whatsappNumber: normalizedPhone,
      });
      navigate(returnPath, { replace: true });
    } catch (err) {
      if (!err.status) {
        setApiUnreachable(true);
        setError(t('auth.errUnreachable'));
      } else if (err.status === 409) {
        setError(t('auth.errEmailExists'));
      } else if (err.status === 429) {
        setError(t('auth.errRateLimited'));
      } else if (err.status >= 500) {
        setError(t('auth.errServer'));
      } else {
        setError(err.message);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-card auth-card-single auth-card-register">
      <div className="auth-card-mark-row">
        <span className="brand-mark auth-card-mark" aria-hidden="true">S</span>
        <span className="auth-card-brand-text">{t('brand.name')}</span>
      </div>

      <div className="auth-card-header">
        <h1 className="auth-title">{t('auth.registerTitle')}</h1>
        <p className="auth-subtitle">{t('auth.registerSubtitle')}</p>
      </div>

      {isOffline && <div className="alert alert-info">{t('auth.errOffline')}</div>}
      {!isOffline && apiDown && !error && (
        <div className="alert alert-error alert-with-action" role="alert">
          <span>{t('auth.errUnreachable')}</span>
          <button type="button" className="btn btn-outline btn-sm" onClick={verifyBackendHealth}>
            {t('dashboard.retry')}
          </button>
        </div>
      )}
      {error && <div className="alert alert-error" role="alert">{error}</div>}

      <form onSubmit={handleSubmit} noValidate>
        <div className="field">
          <label className="field-label" htmlFor="reg-name">
            {t('store.ownerName')}
          </label>
          <input
            id="reg-name"
            type="text"
            autoComplete="name"
            value={form.name}
            onChange={(e) => update('name', e.target.value)}
            onBlur={() => markTouched('name')}
            aria-invalid={Boolean(fieldErrors.name)}
            required
          />
          {fieldErrors.name && <p className="field-error">{fieldErrors.name}</p>}
        </div>

        <div className="form-row-2">
          <div className="field">
            <label className="field-label" htmlFor="reg-store">
              {t('auth.storeName')}
            </label>
            <input
              id="reg-store"
              type="text"
              placeholder={t('auth.storeNamePlaceholder')}
              value={form.storeName}
              onChange={(e) => update('storeName', e.target.value)}
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="reg-type">
              {t('store.storeType')}
            </label>
            <select
              id="reg-type"
              value={form.storeType}
              onChange={(e) => update('storeType', e.target.value)}
            >
              <option value="kirana">{t('auth.storeTypeKirana')}</option>
              <option value="medical">{t('auth.storeTypeMedical')}</option>
              <option value="general">{t('auth.storeTypeGeneral')}</option>
            </select>
          </div>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="reg-location">
            {t('store.location')} ({t('auth.optionalLabel')})
          </label>
          <input
            id="reg-location"
            type="text"
            placeholder={t('auth.locationPlaceholder')}
            value={form.location}
            onChange={(e) => update('location', e.target.value)}
          />
        </div>

        <div className="form-row-2">
          <div className="field">
            <label className="field-label" htmlFor="reg-phone">
              {t('auth.mobileLabel')}
            </label>
            <input
              id="reg-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder={t('auth.phonePlaceholder')}
              value={form.phone}
              onChange={(e) => update('phone', e.target.value)}
              onBlur={() => markTouched('phone')}
              aria-invalid={Boolean(fieldErrors.phone)}
              required
            />
            {fieldErrors.phone ? (
              <p className="field-error">{fieldErrors.phone}</p>
            ) : (
              <p className="field-hint">{t('auth.phoneHelper')}</p>
            )}
          </div>

          <div className="field">
            <label className="field-label" htmlFor="reg-email">
              {t('auth.email')}
            </label>
            <input
              id="reg-email"
              type="email"
              autoComplete="email"
              placeholder={t('auth.emailPlaceholder')}
              value={form.email}
              onChange={(e) => update('email', e.target.value)}
              onBlur={() => markTouched('email')}
              aria-invalid={Boolean(fieldErrors.email)}
              required
            />
            {fieldErrors.email && <p className="field-error">{fieldErrors.email}</p>}
          </div>
        </div>

        <div className="form-row-2">
          <div className="field">
            <label className="field-label" htmlFor="reg-password">
              {t('auth.password')}
            </label>
            <div className="password-field">
              <input
                id="reg-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder={t('auth.passwordPlaceholder')}
                value={form.password}
                onChange={(e) => update('password', e.target.value)}
                onBlur={() => markTouched('password')}
                aria-invalid={Boolean(fieldErrors.password)}
                required
              />
              <button
                type="button"
                className="password-toggle-btn"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
                aria-pressed={showPassword}
              >
                <NavIcon name={showPassword ? 'eyeOff' : 'eye'} size={17} />
              </button>
            </div>
            {fieldErrors.password && <p className="field-error">{fieldErrors.password}</p>}
          </div>

          <div className="field">
            <label className="field-label" htmlFor="reg-confirm-password">
              {t('auth.confirmPassword')}
            </label>
            <div className="password-field">
              <input
                id="reg-confirm-password"
                type={showConfirmPassword ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder={t('auth.confirmPasswordPlaceholder')}
                value={form.confirmPassword}
                onChange={(e) => update('confirmPassword', e.target.value)}
                onBlur={() => markTouched('confirmPassword')}
                aria-invalid={Boolean(fieldErrors.confirmPassword)}
                required
              />
              <button
                type="button"
                className="password-toggle-btn"
                onClick={() => setShowConfirmPassword((prev) => !prev)}
                aria-label={showConfirmPassword ? t('auth.hidePassword') : t('auth.showPassword')}
                aria-pressed={showConfirmPassword}
              >
                <NavIcon name={showConfirmPassword ? 'eyeOff' : 'eye'} size={17} />
              </button>
            </div>
            {fieldErrors.confirmPassword && (
              <p className="field-error">{fieldErrors.confirmPassword}</p>
            )}
          </div>
        </div>

        <button
          type="submit"
          className="btn btn-primary btn-full auth-submit-btn"
          disabled={loading || hasPasswordMismatch}
        >
          {loading ? t('auth.creating') : t('auth.registerBtn')}
        </button>
      </form>

      <div className="auth-card-footer">
        <span>{t('auth.alreadyRegistered')}</span>{' '}
        <Link to="/login" state={location.state} className="auth-inline-link">
          {t('auth.signInBtn')}
        </Link>
      </div>
    </div>
  );
}
