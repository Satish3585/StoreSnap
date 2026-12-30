import { openLocalDB } from '../database/localDatabase.js';

export function generateOpId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `op-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export async function enqueueSyncOp(op) {
  const db = await openLocalDB();
  const record = {
    client_op_id: op.client_op_id || generateOpId(),
    storeId: op.storeId || import.meta.env.VITE_STORE_ID || 'default_store',
    entity: op.entity || 'generic',
    action: op.action || 'UPSERT',
    payload: op.payload || {},
    clientTs: op.clientTs || new Date().toISOString(),
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction('sync_queue', 'readwrite');
    tx.objectStore('sync_queue').put(record);
    tx.oncomplete = () => resolve(record);
    tx.onerror = () => reject(tx.error);
  });
}

export async function getQueuedOps(storeId) {
  const db = await openLocalDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('sync_queue', 'readonly');
    const req = tx.objectStore('sync_queue').getAll();
    req.onsuccess = () => {
      const all = (req.result || []).sort((a, b) => String(a.clientTs).localeCompare(String(b.clientTs)));
      resolve(storeId ? all.filter((o) => o.storeId === storeId) : all);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function removeQueuedOps(ids = []) {
  if (!ids.length) return;
  const db = await openLocalDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('sync_queue', 'readwrite');
    const store = tx.objectStore('sync_queue');
    ids.forEach((id) => store.delete(id));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearQueuedOps() {
  const db = await openLocalDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('sync_queue', 'readwrite');
    tx.objectStore('sync_queue').clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
