import api from './api.js';

export const checkApiHealth = () => api.get('/health');
export const loginUser = (credentials) => api.post('/auth/login', credentials);
export const registerUser = (payload) => api.post('/auth/register', payload);
export const forgotPassword = (payload) => api.post('/auth/forgot-password', payload);
export const resetPassword = (payload) => api.post('/auth/reset-password', payload);
export const refreshSession = () => api.post('/auth/refresh', {});
export const logoutUser = () => api.post('/auth/logout', {});
export const fetchCurrentUser = () => api.get('/auth/me');
export const fetchStoreProfile = (storeId) => api.get(`/store?storeId=${encodeURIComponent(storeId)}`);
export const updateStoreProfile = (payload) => api.put('/store', payload);
export const uploadStoreLogo = (storeId, file) => {
  const fd = new FormData();
  fd.append('storeId', storeId);
  fd.append('logo', file);
  return api.upload('/store/upload-logo', fd);
};
export const fetchPublicStorefront = (storeId) => api.get(`/store/public/${encodeURIComponent(storeId)}`);
export const placePublicOrder = (storeId, payload) =>
  api.post(`/store/public/${encodeURIComponent(storeId)}/orders`, payload);
export const trackPublicOrder = (storeId, orderId, phone) =>
  api.get(
    `/store/public/${encodeURIComponent(storeId)}/orders/${encodeURIComponent(orderId)}?phone=${encodeURIComponent(phone)}`
  );
