import React, { useState, useEffect, useRef } from 'react';
import { NavLink, Link, useLocation, useNavigate } from 'react-router-dom';
import { useOfflineControl } from '../../context/OfflineContext.jsx';
import useAuth from '../../hooks/useAuth.js';
import { useLanguage } from '../../context/LanguageContext.jsx';
import { logoutUser } from '../../services/authService.js';
import { resolveApiAssetUrl } from '../../services/api.js';
import {
  DEFAULT_OWNER_AVATAR,
  loadOwnerProfilePhoto,
  subscribeOwnerProfilePhoto,
} from '../../utils/profilePhoto.js';
import NavIcon from './NavIcons.jsx';
import LanguageSwitcher from './LanguageSwitcher.jsx';

// Mandatory continuous sidebar order with NO section headings; Settings & sync MUST be last.
const SIDEBAR_ITEMS = [
  { to: '/', labelKey: 'nav.dashboard', icon: 'home', end: true },
  { to: '/scan', labelKey: 'nav.scan', icon: 'scan' },
  { to: '/products', labelKey: 'nav.products', icon: 'stock' },
  { to: '/add-product', labelKey: 'nav.addProduct', icon: 'plus' },
  { to: '/expiry', labelKey: 'nav.expiry', icon: 'expiry' },
  { to: '/orders', labelKey: 'nav.orders', icon: 'orders' },
  { to: '/udhaar', labelKey: 'nav.udhaarBook', icon: 'udhaar' },
  { to: '/repeat-customers', labelKey: 'nav.repeatCustomers', icon: 'retain' },
  { to: '/store', labelKey: 'nav.store', icon: 'store' },
  { to: '/settings', labelKey: 'nav.settings', icon: 'settings' },
];

const BOTTOM_TABS = [
  { to: '/', labelKey: 'nav.home', icon: 'home', end: true },
  { to: '/scan', labelKey: 'nav.snap', icon: 'scan' },
  { to: '/udhaar', labelKey: 'nav.udhaar', icon: 'udhaar' },
  { to: '/repeat-customers', labelKey: 'nav.retain', icon: 'retain' },
  { to: '/products', labelKey: 'nav.stock', icon: 'stock' },
];

const DRAWER_LINKS = [
  ...SIDEBAR_ITEMS,
  { to: '/register', labelKey: 'nav.register', icon: 'plus' },
];

export function getShopInitials(name = '', fallback = 'S') {
  const words = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return fallback;
}

export default function AppShell({ sync, children }) {
  const { isOffline, forceOffline, browserOnline, apiUnreachable, toggleForceOffline } = useOfflineControl();
  const { storeId, storeProfile, user, isAuthenticated, logout } = useAuth();
  const { t, hasChosenLanguage, dismissLanguagePrompt } = useLanguage();
  const location = useLocation();
  const navigate = useNavigate();

  const [menuOpen, setMenuOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [sidebarProfileOpen, setSidebarProfileOpen] = useState(false);
  const [logoError, setLogoError] = useState(false);
  const [ownerPhoto, setOwnerPhoto] = useState(() => loadOwnerProfilePhoto(user));
  const accountMenuRef = useRef(null);
  const sidebarProfileRef = useRef(null);

  useEffect(() => {
    setOwnerPhoto(loadOwnerProfilePhoto(user));
    return subscribeOwnerProfilePhoto(user, (next) => setOwnerPhoto(next));
  }, [user?.id, user?._id, user?.email]);

  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('storesnap_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('storesnap_sidebar_collapsed', String(next));
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  };

  useEffect(() => {
    setMenuOpen(false);
    setAccountOpen(false);
    setSidebarProfileOpen(false);
    sync?.refreshCount(storeId);
  }, [location.pathname, storeId]);

  useEffect(() => {
    setLogoError(false);
  }, [storeProfile?.logoUrl]);

  useEffect(() => {
    if (!accountOpen && !sidebarProfileOpen) return undefined;
    const onPointerDown = (e) => {
      if (accountOpen && accountMenuRef.current && !accountMenuRef.current.contains(e.target)) {
        setAccountOpen(false);
      }
      if (
        sidebarProfileOpen &&
        sidebarProfileRef.current &&
        !sidebarProfileRef.current.contains(e.target)
      ) {
        setSidebarProfileOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setAccountOpen(false);
        setSidebarProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [accountOpen, sidebarProfileOpen]);

  const handleSignOut = async () => {
    setAccountOpen(false);
    setSidebarProfileOpen(false);
    setMenuOpen(false);
    await logoutUser().catch(() => {});
    logout();
    navigate('/login');
  };

  const statusKind = !browserOnline
    ? 'offline'
    : forceOffline
      ? 'offline'
      : apiUnreachable
        ? 'error'
        : !isAuthenticated
          ? 'signed_out'
          : sync?.syncState === 'failed'
            ? 'error'
            : sync?.pendingCount > 0
              ? 'pending'
              : 'online';
  const statusText = !browserOnline
    ? t('status.offline')
    : forceOffline
      ? t('status.offlineMode')
      : apiUnreachable
        ? t('status.apiUnreachable')
        : !isAuthenticated
          ? 'Online · Signed out'
          : sync?.syncState === 'failed'
            ? 'Sync failed'
            : sync?.pendingCount > 0
              ? `Online · ${sync.pendingCount} pending`
              : t('status.online');
  const syncLabel = sync?.syncing
    ? t('sync.stateSyncing')
    : sync?.pendingCount > 0
      ? t('status.queued', { count: sync.pendingCount })
      : t('dashboard.syncNow');
  const offlineToggleLabel = forceOffline ? t('status.offlineOn') : t('status.offlineOff');
  const userInitial = user?.name ? String(user.name).trim().charAt(0).toUpperCase() : 'U';
  const roleLabel = user?.role === 'staff' ? t('auth.roleStaff') : t('auth.roleOwner');
  const shopDisplayName = storeProfile?.name || t('brand.name');
  const shopOwnerText = storeProfile?.ownerName || user?.name || t('nav.workspaceFooter');
  const shopLogoSrc = !logoError ? resolveApiAssetUrl(storeProfile?.logoUrl || '') : '';
  const sidebarAvatarSrc = ownerPhoto || shopLogoSrc || DEFAULT_OWNER_AVATAR;
  const hasNamedShop = Boolean(storeProfile?.name || user?.name);
  const shopInitials = getShopInitials(storeProfile?.name || user?.name || '', '');
  const brandSubText = storeProfile?.location || t('brand.tagline');

  return (
    <div className={`app-layout ${collapsed ? 'sidebar-is-collapsed' : ''}`}>
      {/* Desktop persistent / collapsible sidebar (>= 1024px) */}
      <aside className="desktop-sidebar" aria-label="Sidebar navigation">
        <div className="sidebar-brand-row">
          <Link to="/" className="brand-link" title={t('brand.name')}>
            <span className="brand-mark" aria-hidden="true">S</span>
            {!collapsed && (
              <span className="brand-text">
                <span className="brand-title">{t('brand.name')}</span>
                <span className="brand-sub">{t('brand.tagline')}</span>
              </span>
            )}
          </Link>
          <button
            type="button"
            className="sidebar-collapse-btn"
            onClick={toggleCollapsed}
            aria-label={collapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')}
            title={collapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')}
          >
            <NavIcon name={collapsed ? 'chevronRight' : 'chevronLeft'} size={16} />
          </button>
        </div>

        {/* Continuous flat navigation list — zero section headings */}
        <nav className="sidebar-nav sidebar-nav-flat" aria-label="Main menu">
          {SIDEBAR_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              title={collapsed ? t(item.labelKey) : undefined}
              className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}
            >
              <span className="sidebar-icon-slot">
                <NavIcon name={item.icon} size={17} />
              </span>
              {!collapsed && <span className="sidebar-link-label">{t(item.labelKey)}</span>}
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-footer" ref={sidebarProfileRef}>
          <button
            type="button"
            className={`sidebar-profile-btn ${sidebarProfileOpen ? 'is-open' : ''}`}
            onClick={() => setSidebarProfileOpen((prev) => !prev)}
            aria-expanded={sidebarProfileOpen}
            aria-haspopup="menu"
            aria-label={shopDisplayName}
            title={collapsed ? shopDisplayName : undefined}
          >
            <span className="sidebar-profile-avatar owner-avatar-circle" aria-hidden={!sidebarAvatarSrc}>
              {sidebarAvatarSrc ? (
                <img
                  src={sidebarAvatarSrc}
                  alt={shopOwnerText || shopDisplayName}
                  className="sidebar-profile-img owner-avatar-img"
                  onError={() => {
                    if (!ownerPhoto) setLogoError(true);
                  }}
                />
              ) : hasNamedShop && shopInitials ? (
                shopInitials
              ) : (
                <NavIcon name="user" size={17} />
              )}
            </span>
            {!collapsed && (
              <>
                <span className="sidebar-profile-meta">
                  <span className="sidebar-profile-name">{shopDisplayName}</span>
                  <span className="sidebar-profile-sub">{shopOwnerText}</span>
                </span>
                <span className="sidebar-profile-chevron" aria-hidden="true">
                  <NavIcon name="chevronDown" size={15} />
                </span>
              </>
            )}
          </button>

          {sidebarProfileOpen && (
            <div
              className={`sidebar-profile-menu ${collapsed ? 'is-collapsed' : ''}`}
              role="menu"
              aria-label={shopDisplayName}
            >
              <div className="sidebar-profile-menu-head">
                <div className="sidebar-profile-menu-title">{shopDisplayName}</div>
                <div className="sidebar-profile-menu-sub">{shopOwnerText}</div>
              </div>
              <Link to="/settings" className="sidebar-profile-menu-item" role="menuitem">
                <NavIcon name="settings" size={15} />
                <span>{t('nav.settings')}</span>
              </Link>
              <Link to="/store" className="sidebar-profile-menu-item" role="menuitem">
                <NavIcon name="store" size={15} />
                <span>{t('nav.store')}</span>
              </Link>
              {user ? (
                <button
                  type="button"
                  className="sidebar-profile-menu-item sidebar-profile-menu-signout"
                  role="menuitem"
                  onClick={handleSignOut}
                >
                  <NavIcon name="logout" size={15} />
                  <span>{t('settings.signOut')}</span>
                </button>
              ) : (
                <Link
                  to="/login"
                  state={{ from: location }}
                  className="sidebar-profile-menu-item"
                  role="menuitem"
                >
                  <NavIcon name="user" size={15} />
                  <span>{t('nav.login')}</span>
                </Link>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* Main fluid column */}
      <div className="workspace-column">
        {/* Sticky mobile & tablet top bar (< 1024px) */}
        <header className="top-bar">
          <Link to="/" className="brand-link">
            <span className="brand-mark" aria-hidden="true">S</span>
            <span className="brand-text">
              <span className="brand-title">{t('brand.name')}</span>
              {brandSubText && <span className="brand-sub tabular-nums">{brandSubText}</span>}
            </span>
          </Link>

          <div className="top-actions">
            <LanguageSwitcher variant="compact" tone="dark" />
            <span
              className={`status-chip top-status-chip ${
                statusKind === 'offline' || statusKind === 'pending'
                  ? 'status-offline'
                  : statusKind === 'error'
                    ? 'status-error'
                    : statusKind === 'signed_out'
                      ? 'status-signed-out'
                      : 'status-online'
              }`}
              title={statusText}
            >
              <span className="status-dot" />
              <span className="top-status-text">{statusText}</span>
            </span>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label={t('nav.openMenu')}
              aria-expanded={menuOpen}
            >
              <NavIcon name="menu" size={19} />
            </button>
          </div>
        </header>

        {/* Canonical Desktop top-right header (>= 1024px) */}
        <header className="desktop-topbar">
          <div className="desktop-topbar-left">
            <span className="desktop-location-text">{shopDisplayName}</span>
            {storeProfile?.location && (
              <>
                <span className="desktop-sep" aria-hidden="true">·</span>
                <span className="desktop-location-sub">{storeProfile.location}</span>
              </>
            )}
          </div>

          <div className="desktop-topbar-right">
            <span
              className={`status-chip ${browserOnline ? 'status-online-light' : 'status-offline-light'}`}
              title={browserOnline ? 'Browser is online' : 'Browser is offline'}
              data-browser-online={String(browserOnline)}
            >
              <span className="status-dot" />
              <span>{browserOnline ? 'Browser Online' : 'Browser Offline'}</span>
            </span>

            <span
              className={`status-chip ${
                statusKind === 'offline' || statusKind === 'pending'
                  ? 'status-offline-light'
                  : statusKind === 'error'
                    ? 'status-error-light'
                    : statusKind === 'signed_out'
                      ? 'status-signed-out-light'
                      : 'status-online-light'
              }`}
              data-status={statusKind}
            >
              <span className="status-dot" />
              <span>{statusText}</span>
            </span>

            <button
              type="button"
              className={`btn btn-sm header-offline-btn ${forceOffline ? 'is-offline-active' : 'btn-outline'}`}
              onClick={toggleForceOffline}
              aria-pressed={forceOffline}
              disabled={!browserOnline && !forceOffline}
              title={t('settings.offlineModeTitle')}
            >
              <span>{offlineToggleLabel}</span>
            </button>

            <button
              type="button"
              className="btn btn-outline btn-sm tabular-nums header-sync-btn"
              onClick={() => sync?.syncNow(storeId)}
              disabled={sync?.syncing || isOffline}
            >
              <NavIcon name="sync" size={15} />
              <span>{syncLabel}</span>
            </button>

            <LanguageSwitcher variant="compact" tone="light" />

            {user ? (
              <div className="account-menu-wrap" ref={accountMenuRef}>
                <button
                  type="button"
                  className="header-auth-pill header-account-btn"
                  aria-label={t('auth.accountMenuLabel')}
                  aria-expanded={accountOpen}
                  aria-haspopup="menu"
                  onClick={() => setAccountOpen((prev) => !prev)}
                >
                  <span className="account-avatar" aria-hidden="true">{userInitial}</span>
                  <span className="account-pill-name">{user.name}</span>
                  <NavIcon name="chevronDown" size={14} />
                </button>

                {accountOpen && (
                  <div className="account-dropdown" role="menu">
                    <div className="account-dropdown-head">
                      <div className="account-dropdown-name">{user.name}</div>
                      <div className="account-dropdown-email">{user.email}</div>
                      <div className="account-dropdown-meta tabular-nums">
                        <span className="pill pill-navy">{roleLabel}</span>
                        <span className="mono">{storeId}</span>
                      </div>
                    </div>
                    <div className="account-dropdown-items">
                      <Link to="/store" className="account-dropdown-item" role="menuitem">
                        <NavIcon name="store" size={15} />
                        <span>{t('nav.store')}</span>
                      </Link>
                      <Link to="/settings" className="account-dropdown-item" role="menuitem">
                        <NavIcon name="settings" size={15} />
                        <span>{t('nav.settings')}</span>
                      </Link>
                      <button
                        type="button"
                        className="account-dropdown-item account-dropdown-signout"
                        role="menuitem"
                        onClick={handleSignOut}
                      >
                        <NavIcon name="logout" size={15} />
                        <span>{t('settings.signOut')}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <Link to="/login" state={{ from: location }} className="header-auth-pill">
                <NavIcon name="user" size={15} />
                <span>{t('nav.login')}</span>
              </Link>
            )}
          </div>
        </header>

        {/* Slide-down full navigation & controls drawer for mobile & tablet */}
        {menuOpen && (
          <div className="drawer-overlay" onClick={() => setMenuOpen(false)}>
            <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
              <div className="drawer-header">
                <div>
                  <strong className="card-title">{shopDisplayName}</strong>
                  <p className="muted-note">
                    {user ? `${user.name} · ${roleLabel}` : t('nav.workspaceFooter')}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => setMenuOpen(false)}
                >
                  {t('nav.closeMenu')}
                </button>
              </div>

              <div className="drawer-control-cluster">
                <div className="btn-row">
                  <button
                    type="button"
                    className={`btn btn-sm ${forceOffline ? 'btn-primary' : 'btn-outline'}`}
                    onClick={toggleForceOffline}
                    aria-pressed={forceOffline}
                  >
                    {offlineToggleLabel}
                  </button>
                  <button
                    type="button"
                    className="btn btn-dark btn-sm tabular-nums"
                    onClick={() => sync?.syncNow(storeId)}
                    disabled={sync?.syncing || isOffline}
                  >
                    <NavIcon name="sync" size={15} />
                    <span>{syncLabel}</span>
                  </button>
                </div>

                {user ? (
                  <button
                    type="button"
                    className="btn btn-danger-outline btn-sm btn-full"
                    onClick={handleSignOut}
                  >
                    <NavIcon name="logout" size={15} />
                    <span>{t('settings.signOut')} ({user.name})</span>
                  </button>
                ) : (
                  <Link
                    to="/login"
                    state={{ from: location }}
                    className="drawer-link drawer-auth-link"
                  >
                    <span className="drawer-link-left">
                      <NavIcon name="user" size={16} />
                      <span>{t('nav.login')}</span>
                    </span>
                    <NavIcon name="chevronRight" size={14} />
                  </Link>
                )}

                <LanguageSwitcher variant="pills" tone="light" />
              </div>

              <div className="drawer-grid">
                {DRAWER_LINKS.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) => `drawer-link ${isActive ? 'active' : ''}`}
                  >
                    <span className="drawer-link-left">
                      <NavIcon name={item.icon} size={16} />
                      <span>{t(item.labelKey)}</span>
                    </span>
                    <NavIcon name="chevronRight" size={14} />
                  </NavLink>
                ))}
              </div>

              <div className="drawer-profile-footer">
                <Link to="/settings" className="drawer-profile-link">
                  <span className="sidebar-profile-avatar owner-avatar-circle" aria-hidden={!sidebarAvatarSrc}>
                    <img
                      src={sidebarAvatarSrc}
                      alt={shopOwnerText || shopDisplayName}
                      className="sidebar-profile-img owner-avatar-img"
                      onError={() => {
                        if (!ownerPhoto) setLogoError(true);
                      }}
                    />
                  </span>
                  <span className="drawer-profile-meta">
                    <span className="drawer-profile-name">{shopDisplayName}</span>
                    <span className="drawer-profile-sub">{shopOwnerText}</span>
                  </span>
                  <NavIcon name="chevronRight" size={15} />
                </Link>
              </div>
            </div>
          </div>
        )}

        {/* First-time non-blocking language selection prompt */}
        {!hasChosenLanguage && (
          <div className="lang-welcome-bar" role="region" aria-label={t('langPicker.title')}>
            <div>
              <strong className="card-title">{t('langPicker.title')}</strong>
              <p className="field-hint">{t('langPicker.subtitle')}</p>
            </div>
            <div className="lang-welcome-actions">
              <LanguageSwitcher variant="pills" tone="light" />
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={dismissLanguagePrompt}
              >
                {t('langPicker.keepEnglish')}
              </button>
            </div>
          </div>
        )}

        <main className="workspace-main">
          <div className="workspace-inner">{children}</div>
        </main>

        {/* Mobile bottom tab bar (< 768px) */}
        <nav className="bottom-nav" aria-label="Primary navigation">
          {BOTTOM_TABS.map((tab) => (
            <NavLink
              key={tab.to}
              to={tab.to}
              end={tab.end}
              className={({ isActive }) => (isActive ? 'active' : '')}
            >
              <NavIcon name={tab.icon} size={19} />
              <span>{t(tab.labelKey)}</span>
            </NavLink>
          ))}
        </nav>
      </div>
    </div>
  );
}
