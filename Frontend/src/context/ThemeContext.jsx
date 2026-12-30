import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import useAuth from '../hooks/useAuth.js';

export const THEME_OPTIONS = [
  {
    id: 'midnight',
    name: 'Midnight',
    badge: 'Dark',
    description: 'Full dark navy and black workspace with yellow actions and subtle blue borders.',
  },
  {
    id: 'classic',
    name: 'Classic',
    badge: 'Light',
    description: 'Light cream and white workspace with crisp navy typography and yellow highlights.',
  },
  {
    id: 'fusion',
    name: 'Fusion',
    badge: 'Hybrid',
    description: 'Dark navy sidebar and welcome banner paired with a bright cream and white dashboard.',
  },
];

const VALID_THEMES = new Set(THEME_OPTIONS.map((t) => t.id));
const DEFAULT_THEME = 'fusion';
const GLOBAL_KEY = 'storesnap_theme';

function userStorageKey(user) {
  const id = user?.id || user?._id || user?.email;
  return id ? `storesnap_theme_user_${String(id).toLowerCase().trim()}` : '';
}

function normalizeTheme(value) {
  const clean = String(value || '').trim().toLowerCase();
  return VALID_THEMES.has(clean) ? clean : DEFAULT_THEME;
}

function readStoredTheme(user) {
  try {
    const perUserKey = userStorageKey(user);
    if (perUserKey) {
      const userTheme = localStorage.getItem(perUserKey);
      if (userTheme && VALID_THEMES.has(userTheme.trim().toLowerCase())) {
        return userTheme.trim().toLowerCase();
      }
    }
    const globalTheme = localStorage.getItem(GLOBAL_KEY);
    if (globalTheme && VALID_THEMES.has(globalTheme.trim().toLowerCase())) {
      return globalTheme.trim().toLowerCase();
    }
  } catch {
    // Ignore restricted storage errors.
  }
  return DEFAULT_THEME;
}

function applyThemeToDom(theme) {
  if (typeof document === 'undefined') return;
  const safe = normalizeTheme(theme);
  document.documentElement.setAttribute('data-theme', safe);
  document.documentElement.style.colorScheme = safe === 'midnight' ? 'dark' : 'light';
}

export const ThemeContext = createContext(null);

export function ThemeProvider({ children }) {
  const { user } = useAuth();
  const [theme, setThemeState] = useState(() => {
    const initial = readStoredTheme(user);
    applyThemeToDom(initial);
    return initial;
  });

  // Re-sync when user logs in/out or switches accounts on the same device.
  useEffect(() => {
    const next = readStoredTheme(user);
    setThemeState(next);
    applyThemeToDom(next);
  }, [user?.id, user?._id, user?.email]);

  const setTheme = useCallback(
    (nextTheme) => {
      const safe = normalizeTheme(nextTheme);
      setThemeState(safe);
      applyThemeToDom(safe);
      try {
        localStorage.setItem(GLOBAL_KEY, safe);
        const perUserKey = userStorageKey(user);
        if (perUserKey) {
          localStorage.setItem(perUserKey, safe);
        }
      } catch {
        // Ignore restricted storage errors.
      }
    },
    [user]
  );

  // Keep multiple tabs synchronized.
  useEffect(() => {
    const onStorage = (e) => {
      const perUserKey = userStorageKey(user);
      if (e.key === GLOBAL_KEY || (perUserKey && e.key === perUserKey)) {
        const next = normalizeTheme(e.newValue);
        setThemeState(next);
        applyThemeToDom(next);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [user]);

  const value = useMemo(
    () => ({
      theme,
      setTheme,
      themes: THEME_OPTIONS,
    }),
    [theme, setTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used within ThemeProvider');
  }
  return ctx;
}
