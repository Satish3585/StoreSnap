import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { getApiBaseUrl } from '../services/api.js';

const FORCE_OFFLINE_KEY = 'storesnap_force_offline';
const HEALTH_POLL_INTERVAL_MS = 20000;
const HEALTH_TIMEOUT_MS = 5000;

export const OfflineContext = createContext(null);

function clearStaleForceOffline() {
  try {
    if (localStorage.getItem(FORCE_OFFLINE_KEY) === 'true') {
      localStorage.removeItem(FORCE_OFFLINE_KEY);
    }
  } catch {
    // Ignore storage access errors in restricted contexts.
  }
}

export function OfflineProvider({ children }) {
  const [browserOnline, setBrowserOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  // Never force offline mode across fresh page loads because of an outdated localStorage flag.
  // Users can still enable manual offline mode during the active session.
  const [forceOffline, setForceOfflineState] = useState(false);
  const [apiUnreachable, setApiUnreachable] = useState(false);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const checkingRef = useRef(false);
  const apiUnreachableRef = useRef(false);

  const checkBackendHealth = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setBrowserOnline(false);
      apiUnreachableRef.current = false;
      setApiUnreachable(false);
      return false;
    }
    if (checkingRef.current) return !apiUnreachableRef.current;

    checkingRef.current = true;
    setCheckingHealth(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);

    try {
      const res = await fetch(`${getApiBaseUrl()}/health`, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      const ok = res.ok;
      apiUnreachableRef.current = !ok;
      setApiUnreachable(!ok);
      return ok;
    } catch {
      apiUnreachableRef.current = true;
      setApiUnreachable(true);
      return false;
    } finally {
      clearTimeout(timer);
      checkingRef.current = false;
      setCheckingHealth(false);
    }
  }, []);

  const setForceOffline = useCallback((nextValue) => {
    const enabled = Boolean(nextValue);
    setForceOfflineState(enabled);
    if (enabled) setApiUnreachable(false);
    try {
      localStorage.setItem(FORCE_OFFLINE_KEY, String(enabled));
    } catch {
      // Ignore storage write errors in restricted contexts.
    }
  }, []);

  const toggleForceOffline = useCallback(() => {
    setForceOfflineState((prev) => {
      const next = !prev;
      if (next) setApiUnreachable(false);
      try {
        localStorage.setItem(FORCE_OFFLINE_KEY, String(next));
      } catch {
        // Ignore storage write errors.
      }
      return next;
    });
  }, []);

  useEffect(() => {
    clearStaleForceOffline();
  }, []);

  useEffect(() => {
    const onOffline = () => {
      setBrowserOnline(false);
      setApiUnreachable(false);
    };
    const onOnline = () => {
      setBrowserOnline(true);
      if (!forceOffline) checkBackendHealth();
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, [forceOffline, checkBackendHealth]);

  // Active /api/health probe on mount, recovery from manual offline, and periodic visibility-aware polling
  useEffect(() => {
    if (!browserOnline || forceOffline) return undefined;
    checkBackendHealth();

    const intervalId = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        checkBackendHealth();
      }
    }, HEALTH_POLL_INTERVAL_MS);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') checkBackendHealth();
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [browserOnline, forceOffline, checkBackendHealth]);

  const isOffline = !browserOnline || forceOffline;
  const connectionState = !browserOnline
    ? 'offline'
    : forceOffline
      ? 'manual_offline'
      : apiUnreachable
        ? 'server_unavailable'
        : 'online';

  const value = useMemo(
    () => ({
      isOffline,
      browserOnline,
      forceOffline,
      setForceOffline,
      toggleForceOffline,
      apiUnreachable: !isOffline && apiUnreachable,
      setApiUnreachable,
      connectionState,
      checkingHealth,
      checkBackendHealth,
    }),
    [
      isOffline,
      browserOnline,
      forceOffline,
      setForceOffline,
      toggleForceOffline,
      apiUnreachable,
      connectionState,
      checkingHealth,
      checkBackendHealth,
    ]
  );

  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>;
}

export function useOfflineControl() {
  const ctx = useContext(OfflineContext);
  if (!ctx) {
    throw new Error('useOfflineControl must be used within OfflineProvider');
  }
  return ctx;
}
