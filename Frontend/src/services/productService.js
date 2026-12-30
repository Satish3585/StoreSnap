import api from './api.js';

export const listProducts = (storeId, params = {}) => {
  const q = new URLSearchParams({ storeId });
  if (params.search) q.set('search', params.search);
  if (params.category && params.category !== 'ALL') q.set('category', params.category);
  if (params.page) q.set('page', String(params.page));
  if (params.limit) q.set('limit', String(params.limit));
  return api.get(`/products?${q.toString()}`);
};

export const createProduct = (payload) => api.post('/products', payload);

export const updateProduct = (productId, payload) =>
  api.put(`/products/${encodeURIComponent(productId)}`, payload);

export const deleteProduct = (storeId, productId) =>
  api.del(`/products/${encodeURIComponent(productId)}?storeId=${encodeURIComponent(storeId)}`);

export const listExpiringProducts = (storeId, days = 14) =>
  api.get(`/expiry?storeId=${encodeURIComponent(storeId)}&days=${encodeURIComponent(days)}`);

export const uploadPackPhoto = (storeId, file) => {
  const fd = new FormData();
  fd.append('storeId', storeId);
  fd.append('photo', file);
  return api.upload('/products/upload-photo', fd);
};
