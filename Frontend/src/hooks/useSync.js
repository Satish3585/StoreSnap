import { useState, useCallback, useEffect, useRef } from 'react';
import {
  runFullSync,
  getSyncConflicts,
  dismissSyncConflict,
  retrySyncConflict,
  computeBackoffDelay,
} from '../sync/syncManager.js';
import { getQueuedOps } from '../sync/syncQueue.js';
import { getMeta } from '../database/localDatabase.js';
import { isAuthError } from '../services/api.js';
import { useOfflineControl } from '../context/OfflineContext.jsx';

export default function useSync(storeId, isAuthenticated = true) {
  const { isOffline, browserOnline, forceOffline, connectionState, setApiUnreachable } = useOfflineControl();
  const [pendingCount, setPendingCount] = useState(0);
  const [conflicts, setConflicts] = useState([]);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncTs, setLastSyncTs] = useState('');
  const [syncNotice, setSyncNotice] = useState(null); // { key, vars }
  const [syncErrorNotice, setSyncErrorNotice] = useState(null); // { key, vars }
  const [syncState, setSyncState] = useState('idle'); // 'idle' | 'saved_device' | 'waiting' | 'syncing' | 'synced' | 'failed' | 'auth_required'
  const [retryAttempt, setRetryAttempt] = useState(0);
  const retryTimerRef = useRef(null);
  const prevForceOfflineRef = useRef(forceOffline);
  const prevConnectionStateRef = useRef(connectionState);

  const clearRetryTimer = () => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  };

  const refreshStatus = useCallback(async (activeStoreId = storeId) => {
    try {
      const [ops, storedConflicts] = await Promise.all([
        getQueuedOps(activeStoreId),
        activeStoreId ? getSyncConflicts(activeStoreId) : Promise.resolve([]),
      ]);
      setPendingCount(ops.length);
      setConflicts(storedConflicts);
      setSyncState((prev) => {
        if (prev === 'syncing' || prev === 'failed' || prev === 'auth_required') return prev;
        if (ops.length > 0) return isOffline ? 'saved_device' : 'waiting';
        return prev === 'synced' ? 'synced' : 'idle';
      });
      if (activeStoreId) {
        const ts = await getMeta(`lastSyncTs:${activeStoreId}`);
        if (ts) setLastSyncTs(ts);
      }
    } catch {
      // IndexedDB unavailable in restricted environments
    }
  }, [storeId, isOffline]);

  const syncNow = useCallback(async (activeStoreId = storeId, { fromRetry = false } = {}) => {
    if (!activeStoreId) return null;
    if (!isAuthenticated) {
      clearRetryTimer();
      setSyncErrorNotice(null);
      setSyncState(pendingCount > 0 ? 'auth_required' : 'idle');
      return null;
    }
    if (isOffline) {
      clearRetryTimer();
      setSyncErrorNotice(null);
      setSyncState(pendingCount > 0 ? 'saved_device' : 'idle');
      setSyncNotice({ key: 'sync.offlineSkipped', vars: { count: pendingCount } });
      return null;
    }

    clearRetryTimer();
    setSyncing(true);
    setSyncState('syncing');
    setSyncErrorNotice(null);
    if (!fromRetry) setSyncNotice(null);

    try {
      const result = await runFullSync(activeStoreId);
      setApiUnreachable(false);
      setRetryAttempt(0);
      await refreshStatus(activeStoreId);
      const { applied, duplicates, conflicts: conflictCount, failed } = result.push;
      if (conflictCount > 0 || failed > 0) {
        setSyncState('failed');
      } else {
        setSyncState('synced');
      }
      if (applied + duplicates + conflictCount + failed > 0) {
        setSyncNotice({
          key: 'sync.summary',
          vars: { applied, duplicates, conflicts: conflictCount, failed },
        });
      } else {
        setSyncNotice({ key: 'sync.upToDate', vars: {} });
      }
      return result;
    } catch (err) {
      if (isAuthError(err)) {
        // An unauthenticated 401/403 must never be presented as a backend outage.
        setApiUnreachable(false);
        setSyncState('auth_required');
        setSyncErrorNotice(null);
        await refreshStatus(activeStoreId);
        return null;
      }
      setApiUnreachable(true);
      setSyncState('failed');
      setSyncErrorNotice({ key: 'sync.errorApi', vars: {} });
      await refreshStatus(activeStoreId);
      if (browserOnline && !forceOffline && retryAttempt < 4) {
        const nextAttempt = retryAttempt + 1;
        setRetryAttempt(nextAttempt);
        const delayMs = computeBackoffDelay(retryAttempt);
        retryTimerRef.current = setTimeout(() => {
          syncNow(activeStoreId, { fromRetry: true });
        }, delayMs);
      }
      return null;
    } finally {
      setSyncing(false);
    }
  }, [storeId, isAuthenticated, isOffline, browserOnline, forceOffline, pendingCount, refreshStatus, retryAttempt, setApiUnreachable]);

  const dismissConflict = useCallback(async (clientOpId) => {
    if (!storeId) return;
    const next = await dismissSyncConflict(storeId, clientOpId);
    setConflicts(next);
  }, [storeId]);

  const retryConflict = useCallback(async (conflict) => {
    if (!storeId) return;
    await retrySyncConflict(storeId, conflict);
    await refreshStatus(storeId);
    await syncNow(storeId);
  }, [storeId, refreshStatus, syncNow]);

  useEffect(() => {
    refreshStatus(storeId);
    return clearRetryTimer;
  }, [storeId, refreshStatus]);

  useEffect(() => {
    if (!isAuthenticated) {
      clearRetryTimer();
      setSyncErrorNotice(null);
    }
  }, [isAuthenticated]);

  // Auto-sync whenever connectionState transitions back to 'online' AND user is authenticated
  useEffect(() => {
    const prevState = prevConnectionStateRef.current;
    prevConnectionStateRef.current = connectionState;
    const wasForcedOffline = prevForceOfflineRef.current;
    prevForceOfflineRef.current = forceOffline;

    if (isOffline || !isAuthenticated) {
      clearRetryTimer();
      setSyncErrorNotice(null);
      return;
    }
    if (
      storeId &&
      connectionState === 'online' &&
      (prevState !== 'online' || (wasForcedOffline && !forceOffline))
    ) {
      syncNow(storeId);
    }
  }, [connectionState, forceOffline, isOffline, isAuthenticated, storeId, syncNow]);

  useEffect(() => {
    if (!storeId || !isAuthenticated) return undefined;
    const onOnline = () => {
      if (!forceOffline) syncNow(storeId);
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [storeId, isAuthenticated, forceOffline, syncNow]);

  return {
    pendingCount,
    conflicts,
    syncing,
    syncState,
    lastSyncTs,
    syncNotice,
    syncErrorNotice,
    refreshCount: refreshStatus,
    syncNow,
    dismissConflict,
    retryConflict,
  };
}
