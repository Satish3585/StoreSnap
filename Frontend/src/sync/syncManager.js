import api from '../services/api.js';
import {
  putCacheItems,
  deleteCacheItem,
  getMeta,
  setMeta,
} from '../database/localDatabase.js';
import { getQueuedOps, removeQueuedOps, enqueueSyncOp } from './syncQueue.js';

const CONFLICTS_KEY = (storeId) => `syncConflicts:${storeId}`;
const BACKOFF_BASE_MS = 1500;
const MAX_BACKOFF_MS = 60000;

export async function getSyncConflicts(storeId) {
  return (await getMeta(CONFLICTS_KEY(storeId))) || [];
}

export async function saveSyncConflicts(storeId, conflicts = []) {
  await setMeta(CONFLICTS_KEY(storeId), conflicts);
  return conflicts;
}

export async function dismissSyncConflict(storeId, clientOpId) {
  const existing = await getSyncConflicts(storeId);
  const next = existing.filter((c) => c.client_op_id !== clientOpId);
  await saveSyncConflicts(storeId, next);
  return next;
}

export async function retrySyncConflict(storeId, conflict) {
  if (!conflict || !conflict.op) return [];
  const nextOp = {
    ...conflict.op,
    client_op_id: undefined, // New op id so a previously conflicted mutation is re-attempted cleanly
    clientTs: new Date().toISOString(),
  };
  await enqueueSyncOp(nextOp);
  return dismissSyncConflict(storeId, conflict.client_op_id);
}

export function computeBackoffDelay(attempt = 0) {
  const exp = Math.min(MAX_BACKOFF_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempt));
  const jitter = Math.round(exp * (0.15 * Math.random()));
  return exp + jitter;
}

export async function flushSyncQueue(storeId) {
  const ops = await getQueuedOps(storeId);
  if (!ops.length) {
    return { synced: 0, applied: 0, duplicates: 0, conflicts: 0, failed: 0, serverTs: null, results: [] };
  }

  const res = await api.post('/sync/push', { storeId, ops });
  const results = res.results || [];
  const opById = new Map(ops.map((o) => [o.client_op_id, o]));

  const applied = results.filter((r) => r.status === 'APPLIED').length;
  const duplicates = results.filter((r) => r.status === 'ACK_DUPLICATE').length;
  const conflictResults = results.filter((r) => r.status === 'CONFLICT');

  const doneIds = results
    .filter((r) => r.status === 'APPLIED' || r.status === 'ACK_DUPLICATE' || r.status === 'CONFLICT')
    .map((r) => r.client_op_id)
    .filter(Boolean);

  if (conflictResults.length) {
    const existing = await getSyncConflicts(storeId);
    const merged = [...existing];
    for (const c of conflictResults) {
      if (!merged.some((m) => m.client_op_id === c.client_op_id)) {
        merged.push({
          client_op_id: c.client_op_id,
          entity: c.entity || opById.get(c.client_op_id)?.entity || 'record',
          action: c.action || opById.get(c.client_op_id)?.action || 'UPSERT',
          message: c.message || 'Server conflict while applying operation',
          op: opById.get(c.client_op_id) || null,
          recordedAt: new Date().toISOString(),
        });
      }
    }
    await saveSyncConflicts(storeId, merged);
  }

  if (doneIds.length) {
    await removeQueuedOps(doneIds);
  }

  return {
    synced: applied + duplicates,
    applied,
    duplicates,
    conflicts: conflictResults.length,
    failed: results.length - doneIds.length,
    serverTs: res.serverTs || new Date().toISOString(),
    results,
  };
}

export async function pullDeltaUpdates(storeId, sinceOverride) {
  const metaKey = `lastSyncTs:${storeId}`;
  const since = sinceOverride !== undefined ? sinceOverride : (await getMeta(metaKey)) || '';
  const query = `storeId=${encodeURIComponent(storeId)}&since=${encodeURIComponent(since)}`;
  const res = await api.get(`/sync/pull?${query}`);
  const changes = res.changes || {};

  if (Array.isArray(changes.products) && changes.products.length) {
    const active = changes.products.filter((p) => !p.isDeleted);
    const deleted = changes.products.filter((p) => p.isDeleted);
    if (active.length) await putCacheItems('products_cache', active);
    for (const del of deleted) await deleteCacheItem('products_cache', del.productId);
  }
  if (Array.isArray(changes.customers) && changes.customers.length) {
    await putCacheItems('customers_cache', changes.customers);
  }
  if (Array.isArray(changes.orders) && changes.orders.length) {
    await putCacheItems('orders_cache', changes.orders);
  }
  if (Array.isArray(changes.udhaar) && changes.udhaar.length) {
    await putCacheItems('udhaar_cache', changes.udhaar);
  }
  if (changes.store) {
    await setMeta(`storeProfile:${storeId}`, changes.store);
  }

  const serverTs = res.serverTs || new Date().toISOString();
  await setMeta(metaKey, serverTs);

  return {
    serverTs,
    counts: res.counts || {},
    changes,
  };
}

export async function runFullSync(storeId) {
  const push = await flushSyncQueue(storeId);
  const pull = await pullDeltaUpdates(storeId);
  return { push, pull, serverTs: pull.serverTs };
}
