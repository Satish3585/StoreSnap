import api from './api.js';

export const listCustomers = (storeId) =>
  api.get(`/customers?storeId=${encodeURIComponent(storeId)}`);

export const createCustomer = (payload) => api.post('/customers', payload);

export const updateCustomer = (customerId, payload) =>
  api.put(`/customers/${encodeURIComponent(customerId)}`, payload);

export const getCustomerHistory = (storeId, customerId) =>
  api.get(`/customers/${encodeURIComponent(customerId)}/history?storeId=${encodeURIComponent(storeId)}`);

export const getRetentionSummary = (storeId, windowDays = 7) =>
  api.get(`/repeat-purchase/summary?storeId=${encodeURIComponent(storeId)}&windowDays=${encodeURIComponent(windowDays)}`);

export const listRetentionNudges = (storeId) =>
  api.get(`/repeat-purchase/nudges?storeId=${encodeURIComponent(storeId)}`);

export const logRetentionNudge = (payload) => api.post('/repeat-purchase/nudges', payload);
