import React, { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import { useOfflineControl } from '../context/OfflineContext.jsx';
import { useLanguage } from '../context/LanguageContext.jsx';
import NavIcon from '../components/layout/NavIcons.jsx';
import { loginUser, logoutUser, forgotPassword, resetPassword, checkApiHealth } from '../services/authService.js';
import { isValidEmail, normalizeIndianMobile } from '../utils/validation.js';

function getSafeReturnPath(location) {
  const from = location.state?.from;
  const candidate = typeof from === 'string' ? from : from?.pathname ? `${from.pathname}${from.search || ''}` : '';
  if (candidate && candidate.startsWith('/') && !candidate.startsWith('//') && !/^\/(login|register)/.test(candidate)) {
    return candidate;
  }
  return '/';
}

export default function Login() {
  const { login, user, isAuthenticated, logout } = useAuth();
  const { isOffline, setApiUnreachable } = useOfflineControl();
  const { t } = useLanguage();
  const navigate = useNavigate();
  const location = useLocation();
  const returnPath = getSafeReturnPath(location);

  const [mode, setMode] = useState('signin'); // 'signin' | 'forgot' | 'reset'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [resetIdentifier, setResetIdentifier] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmNewPassword, setShowConfirmNewPassword] = useState(false);

  const [apiDown, setApiDown] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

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

  const mapAuthError = (err, fallbackKey = 'auth.errServer') => {
    if (!err?.status) {
      setApiUnreachable(true);
      return t('auth.errUnreachable');
    }
    if (err.status === 401) return t('auth.errInvalidCredentials');
    if (err.status === 429) return t('auth.errRateLimited');
    if (err.status >= 500) return t(fallbackKey);
    return err.message || t(fallbackKey);
  };

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setError('');
    setSuccess('');
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (isOffline) return setError(t('auth.errOffline'));

    const normalizedEmail = email.trim().toLowerCase();
    if (!isValidEmail(normalizedEmail)) return setError(t('auth.errEmail'));
    if (!password) return setError(t('auth.errPassword'));

    setLoading(true);
    try {
      const res = await loginUser({ email: normalizedEmail, password });
      setApiUnreachable(false);
      login(res.user, res.accessToken || res.token);
      navigate(returnPath, { replace: true });
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleForgotSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (isOffline) return setError(t('auth.errOffline'));

    const raw = resetIdentifier.trim();
    const isMail = isValidEmail(raw);
    const isMobile = Boolean(normalizeIndianMobile(raw));
    if (!isMail && !isMobile) {
      return setError(t('auth.errIdentifier'));
    }

    setLoading(true);
    try {
      const res = await forgotPassword({ identifier: isMail ? raw.toLowerCase() : normalizeIndianMobile(raw) });
      setApiUnreachable(false);
      setSuccess(t('auth.resetRequestSent'));
      if (res?.devResetToken) {
        setResetToken(res.devResetToken);
      }
      setMode('reset');
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleResetSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (isOffline) return setError(t('auth.errOffline'));
    if (!resetToken.trim() || resetToken.trim().length < 16) {
      return setError(t('auth.errResetToken'));
    }
    if (newPassword.length < 6) return setError(t('auth.errPasswordMin'));
    if (newPassword !== confirmNewPassword) return setError(t('auth.errPasswordMismatch'));

    setLoading(true);
    try {
      await resetPassword({
        token: resetToken.trim(),
        password: newPassword,
        confirmPassword: confirmNewPassword,
      });
      setApiUnreachable(false);
      setResetToken('');
      setNewPassword('');
      setConfirmNewPassword('');
      setMode('signin');
      setSuccess(t('auth.resetSuccess'));
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    await logoutUser().catch(() => {});
    logout();
    setSuccess(t('settings.signedOut'));
  };

  const resetMismatch =
    confirmNewPassword.length > 0 && newPassword !== confirmNewPassword;

  return (
    <div className="auth-card auth-card-single">
      <div className="auth-card-mark-row">
        <span className="brand-mark auth-card-mark" aria-hidden="true">S</span>
        <span className="auth-card-brand-text">{t('brand.name')}</span>
      </div>

      {mode === 'signin' && (
        <>
          <div className="auth-card-header">
            <h1 className="auth-title">{t('auth.loginTitle')}</h1>
            <p className="auth-subtitle">{t('auth.loginSubtitle')}</p>
            {returnPath !== '/' && !isAuthenticated && (
              <p className="field-hint spacer-xs tabular-nums">
                {t('auth.returnHint', { path: returnPath })}
              </p>
            )}
          </div>

          {user && (
            <div className="alert alert-success auth-session-box">
              <div>{t('settings.sessionSignedIn', { name: user.name, email: user.email })}</div>
              <div className="btn-row spacer-sm">
                <Link to="/" className="btn btn-dark btn-sm">
                  {t('auth.goToDashboard')}
                </Link>
                <button type="button" className="btn btn-outline btn-sm" onClick={handleLogout}>
                  {t('settings.signOut')}
                </button>
              </div>
            </div>
          )}

          {isOffline && <div className="alert alert-info">{t('auth.errOffline')}</div>}
          {!isOffline && apiDown && !error && (
            <div className="alert alert-error alert-with-action" role="alert">
              <span>{t('auth.errUnreachable')}</span>
              <button type="button" className="btn btn-outline btn-sm" onClick={verifyBackendHealth}>
                {t('dashboard.retry')}
              </button>
            </div>
          )}
          {success && <div className="alert alert-success">{success}</div>}
          {error && <div className="alert alert-error" role="alert">{error}</div>}

          <form onSubmit={handleLogin} noValidate>
            <div className="field">
              <label className="field-label" htmlFor="login-email">
                {t('auth.email')}
              </label>
              <input
                id="login-email"
                type="email"
                autoComplete="email"
                placeholder={t('auth.emailPlaceholder')}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>

            <div className="field">
              <div className="field-label-row">
                <label className="field-label" htmlFor="login-password">
                  {t('auth.password')}
                </label>
                <button
                  type="button"
                  className="auth-link-btn"
                  onClick={() => {
                    setResetIdentifier(email.trim());
                    switchMode('forgot');
                  }}
                >
                  {t('auth.forgotLink')}
                </button>
              </div>
              <div className="password-field">
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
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
            </div>

            <button type="submit" className="btn btn-primary btn-full auth-submit-btn" disabled={loading}>
              {loading ? t('auth.signingIn') : t('auth.signInBtn')}
            </button>
          </form>

          <p className="auth-upi-caption">{t('auth.upiNote')}</p>

          <div className="auth-card-footer">
            <span>{t('auth.newStore')}</span>{' '}
            <Link to="/register" state={location.state} className="auth-inline-link">
              {t('auth.createAccount')}
            </Link>
          </div>
        </>
      )}

      {mode === 'forgot' && (
        <>
          <div className="auth-card-header">
            <h1 className="auth-title">{t('auth.forgotTitle')}</h1>
            <p className="auth-subtitle">{t('auth.forgotSubtitle')}</p>
          </div>

          {isOffline && <div className="alert alert-info">{t('auth.errOffline')}</div>}
          {error && <div className="alert alert-error" role="alert">{error}</div>}

          <form onSubmit={handleForgotSubmit} noValidate>
            <div className="field">
              <label className="field-label" htmlFor="reset-identifier">
                {t('auth.identifierLabel')}
              </label>
              <input
                id="reset-identifier"
                type="text"
                autoComplete="username"
                placeholder={t('auth.identifierPlaceholder')}
                value={resetIdentifier}
                onChange={(e) => setResetIdentifier(e.target.value)}
                required
              />
            </div>

            <button type="submit" className="btn btn-primary btn-full auth-submit-btn" disabled={loading}>
              {loading ? t('auth.sendingReset') : t('auth.sendResetBtn')}
            </button>
          </form>

          <div className="auth-card-footer">
            <button type="button" className="auth-link-btn" onClick={() => switchMode('reset')}>
              {t('auth.haveResetToken')}
            </button>
            <span className="auth-footer-sep" aria-hidden="true">·</span>
            <button type="button" className="auth-link-btn" onClick={() => switchMode('signin')}>
              {t('auth.backToSignIn')}
            </button>
          </div>
        </>
      )}

      {mode === 'reset' && (
        <>
          <div className="auth-card-header">
            <h1 className="auth-title">{t('auth.resetTitle')}</h1>
            <p className="auth-subtitle">{t('auth.resetSubtitle')}</p>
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
          {success && <div className="alert alert-success">{success}</div>}
          {error && <div className="alert alert-error" role="alert">{error}</div>}

          <form onSubmit={handleResetSubmit} noValidate>
            <div className="field">
              <label className="field-label" htmlFor="reset-token">
                {t('auth.resetTokenLabel')}
              </label>
              <input
                id="reset-token"
                type="text"
                autoComplete="one-time-code"
                value={resetToken}
                onChange={(e) => setResetToken(e.target.value)}
                required
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="reset-new-password">
                {t('auth.newPasswordLabel')}
              </label>
              <div className="password-field">
                <input
                  id="reset-new-password"
                  type={showNewPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder={t('auth.passwordPlaceholder')}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  className="password-toggle-btn"
                  onClick={() => setShowNewPassword((prev) => !prev)}
                  aria-label={showNewPassword ? t('auth.hidePassword') : t('auth.showPassword')}
                  aria-pressed={showNewPassword}
                >
                  <NavIcon name={showNewPassword ? 'eyeOff' : 'eye'} size={17} />
                </button>
              </div>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="reset-confirm-password">
                {t('auth.confirmPassword')}
              </label>
              <div className="password-field">
                <input
                  id="reset-confirm-password"
                  type={showConfirmNewPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  aria-invalid={resetMismatch}
                  required
                />
                <button
                  type="button"
                  className="password-toggle-btn"
                  onClick={() => setShowConfirmNewPassword((prev) => !prev)}
                  aria-label={showConfirmNewPassword ? t('auth.hidePassword') : t('auth.showPassword')}
                  aria-pressed={showConfirmNewPassword}
                >
                  <NavIcon name={showConfirmNewPassword ? 'eyeOff' : 'eye'} size={17} />
                </button>
              </div>
              {resetMismatch && (
                <p className="field-error">{t('auth.errPasswordMismatch')}</p>
              )}
            </div>

            <button
              type="submit"
              className="btn btn-primary btn-full auth-submit-btn"
              disabled={loading || resetMismatch}
            >
              {loading ? t('common.saving') : t('auth.resetPasswordBtn')}
            </button>
          </form>

          <div className="auth-card-footer">
            <button type="button" className="auth-link-btn" onClick={() => switchMode('signin')}>
              {t('auth.backToSignIn')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
