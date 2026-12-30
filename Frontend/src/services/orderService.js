import api from './api.js';

export const listOrders = (storeId) =>
  api.get(`/orders?storeId=${encodeURIComponent(storeId)}`);

export const createOrder = (payload) => api.post('/orders', payload);

export const reconcileOrderUpi = (orderId, payload) =>
  api.post(`/orders/${encodeURIComponent(orderId)}/reconcile`, payload);

export const updateOrderStatus = (orderId, payload) =>
  api.patch(`/orders/${encodeURIComponent(orderId)}/status`, payload);

export const listUdhaar = (storeId) =>
  api.get(`/udhaar?storeId=${encodeURIComponent(storeId)}`);

export const createUdhaar = (payload) => api.post('/udhaar', payload);

export const addUdhaarPayment = (udhaarId, payload) =>
  api.post(`/udhaar/${encodeURIComponent(udhaarId)}/payments`, payload);

export const settleUdhaar = (udhaarId, payload) =>
  api.post(`/udhaar/${encodeURIComponent(udhaarId)}/settle`, payload);
