import React from 'react';
import { Link } from 'react-router-dom';
import useAuth from '../../hooks/useAuth.js';
import { useLanguage } from '../../context/LanguageContext.jsx';
import LanguageSwitcher from './LanguageSwitcher.jsx';
import NavIcon from './NavIcons.jsx';

export default function AuthLayout({ variant = 'single', children }) {
  const { storeId, storeProfile } = useAuth();
  const { t } = useLanguage();
  const isSingle = variant === 'single';
  const displayStoreId = storeId && storeId !== 'default_store' ? storeId : '';
  const eyebrowText = [storeProfile?.location, storeProfile?.name, displayStoreId]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="auth-shell">
      <header className="auth-topbar">
        <div className="auth-topbar-inner">
          <Link to="/" className="auth-brand-link">
            <span className="brand-mark" aria-hidden="true">S</span>
            <span className="auth-brand-name">{t('brand.name')}</span>
          </Link>

          <div className="auth-topbar-actions">
            <LanguageSwitcher variant="compact" tone="light" />
            <Link to="/" className="auth-back-link">
              <NavIcon name="arrowLeft" size={15} />
              <span>{t('auth.backToStore')}</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="auth-main">
        {isSingle ? (
          <div className="auth-single-wrap">{children}</div>
        ) : (
          <div className="auth-grid">
            <section className="auth-brand-panel" aria-label={t('brand.name')}>
              <div className="auth-panel-top">
                <div className="hero-eyebrow">
                  <span className="hero-eyebrow-dot" aria-hidden="true" />
                  <span className="tabular-nums">{eyebrowText}</span>
                </div>
                <h2 className="auth-panel-title">{t('auth.panelTitle')}</h2>
                <p className="auth-panel-copy">{t('auth.panelCopy')}</p>

                <ul className="auth-feature-list">
                  <li className="auth-feature-item">
                    <span className="auth-feature-icon" aria-hidden="true">
                      <NavIcon name="check" size={14} />
                    </span>
                    <div>
                      <div className="auth-feature-title">{t('auth.point1Title')}</div>
                      <div className="auth-feature-copy">{t('auth.point1Copy')}</div>
                    </div>
                  </li>
                  <li className="auth-feature-item">
                    <span className="auth-feature-icon" aria-hidden="true">
                      <NavIcon name="check" size={14} />
                    </span>
                    <div>
                      <div className="auth-feature-title">{t('auth.point2Title')}</div>
                      <div className="auth-feature-copy">{t('auth.point2Copy')}</div>
                    </div>
                  </li>
                  <li className="auth-feature-item">
                    <span className="auth-feature-icon" aria-hidden="true">
                      <NavIcon name="check" size={14} />
                    </span>
                    <div>
                      <div className="auth-feature-title">{t('auth.point3Title')}</div>
                      <div className="auth-feature-copy">{t('auth.point3Copy')}</div>
                    </div>
                  </li>
                </ul>
              </div>

              <div className="auth-panel-note">
                <span className="auth-note-dot" aria-hidden="true" />
                <span>{t('auth.upiNote')}</span>
              </div>
            </section>

            <section className="auth-card-panel">{children}</section>
          </div>
        )}
      </main>
    </div>
  );
}
