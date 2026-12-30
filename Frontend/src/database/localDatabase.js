const DB_NAME = 'storesnap_local_db';
const DB_VERSION = 2;

const STORES = {
  sync_queue: { keyPath: 'client_op_id' },
  products_cache: { keyPath: 'productId' },
  customers_cache: { keyPath: 'customerId' },
  orders_cache: { keyPath: 'orderId' },
  udhaar_cache: { keyPath: 'udhaarId' },
  store_meta: { keyPath: 'key' },
};

export function openLocalDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available in this environment'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const [name, config] of Object.entries(STORES)) {
        if (!db.objectStoreNames.contains(name)) {
          const store = db.createObjectStore(name, config);
          if (name === 'sync_queue') {
            store.createIndex('by_store', 'storeId', { unique: false });
            store.createIndex('by_ts', 'clientTs', { unique: false });
          }
        }
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function putCacheItems(storeName, items = []) {
  if (!Array.isArray(items) || items.length === 0) return;
  const db = await openLocalDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    for (const item of items) {
      if (item) store.put(item);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function replaceCacheItems(storeName, items = [], storeId) {
  const db = await openLocalDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    if (!storeId) {
      store.clear();
      for (const item of items) if (item) store.put(item);
    } else {
      const req = store.getAll();
      req.onsuccess = () => {
        for (const existing of req.result || []) {
          if (existing.storeId === storeId) {
            store.delete(existing[STORES[storeName].keyPath]);
          }
        }
        for (const item of items) {
          if (item && !item.isDeleted) store.put(item);
        }
      };
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function upsertCacheItem(storeName, item) {
  const db = await openLocalDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(item);
    tx.oncomplete = () => resolve(item);
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteCacheItem(storeName, key) {
  const db = await openLocalDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getCacheItems(storeName, storeId) {
  const db = await openLocalDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => {
      const rows = (req.result || []).filter((item) => !item.isDeleted);
      resolve(storeId ? rows.filter((item) => item.storeId === storeId) : rows);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getMeta(key) {
  const db = await openLocalDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('store_meta', 'readonly');
    const req = tx.objectStore('store_meta').get(key);
    req.onsuccess = () => resolve(req.result ? req.result.value : null);
    req.onerror = () => reject(req.error);
  });
}

export async function setMeta(key, value) {
  const db = await openLocalDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('store_meta', 'readwrite');
    tx.objectStore('store_meta').put({ key, value, updatedAt: new Date().toISOString() });
    tx.oncomplete = () => resolve(value);
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearStoreCaches() {
  const db = await openLocalDB();
  return new Promise((resolve, reject) => {
    const names = ['products_cache', 'customers_cache', 'orders_cache', 'udhaar_cache'];
    const tx = db.transaction(names, 'readwrite');
    for (const name of names) tx.objectStore(name).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
