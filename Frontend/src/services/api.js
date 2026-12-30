export const PRODUCTION_API_BASE_URL = 'https://storesnap.onrender.com/api';

export function getApiBaseUrl() {
  const stored = (localStorage.getItem('storesnap_api_base_url') || '').trim().replace(/\/+$/, '');
  const envUrl = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
  const fallback = envUrl || (import.meta.env.PROD ? PRODUCTION_API_BASE_URL : 'http://localhost:5000/api');
  return stored || fallback;
}

export function isAuthError(err) {
  return err?.status === 401 || err?.status === 403 || err?.code === 'UNAUTHORIZED' || err?.code === 'FORBIDDEN';
}

export function isServerUnavailableError(err) {
  if (!err) return false;
  if (isAuthError(err)) return false;
  if (err.status >= 400 && err.status < 500) return false;
  return true;
}

export function resolveApiAssetUrl(assetPath) {
  if (!assetPath) return '';
  if (assetPath.startsWith('/api/')) {
    return `${getApiBaseUrl().replace(/\/api\/?$/, '')}${assetPath}`;
  }
  return assetPath;
}

const DEFAULT_TIMEOUT_MS = 15000;
const UPLOAD_TIMEOUT_MS = 25000;

async function fetchWithTimeout(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      const timeoutErr = new Error('Request timed out. Check backend reachability and retry.');
      timeoutErr.code = 'TIMEOUT';
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

let refreshPromise = null;

async function tryRefreshAccessToken() {
  if (refreshPromise) return refreshPromise;
  refreshPromise = fetchWithTimeout(
    `${getApiBaseUrl()}/auth/refresh`,
    {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
    },
    DEFAULT_TIMEOUT_MS
  )
    .then(async (res) => {
      if (!res.ok) return null;
      const data = await res.json();
      const nextToken = data.accessToken || data.token || '';
      if (nextToken) {
        localStorage.setItem('storesnap_token', nextToken);
        if (data.user) localStorage.setItem('storesnap_user', JSON.stringify(data.user));
      }
      return nextToken || null;
    })
    .catch(() => null)
    .finally(() => {
      refreshPromise = null;
    });
  return refreshPromise;
}

async function request(path, options = {}, retried = false) {
  const token = localStorage.getItem('storesnap_token');
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  const res = await fetchWithTimeout(
    `${getApiBaseUrl()}${path}`,
    {
      ...options,
      headers,
      credentials: 'include',
    },
    isFormData ? UPLOAD_TIMEOUT_MS : DEFAULT_TIMEOUT_MS
  );

  if (res.status === 401 && !retried && !path.startsWith('/auth/')) {
    const newToken = await tryRefreshAccessToken();
    if (newToken) {
      return request(path, options, true);
    }
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({ message: `HTTP ${res.status}` }));
    const error = new Error(err.message || `API error ${res.status}`);
    error.status = res.status;
    error.code = err.error || 'API_ERROR';
    throw error;
  }
  return res.json();
}

export async function downloadCsv(path, filename) {
  const token = localStorage.getItem('storesnap_token');
  const res = await fetchWithTimeout(
    `${getApiBaseUrl()}${path}`,
    {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      credentials: 'include',
    },
    UPLOAD_TIMEOUT_MS
  );
  if (!res.ok) throw new Error(`Export failed (HTTP ${res.status})`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export default {
  get: (path) => request(path),
  post: (path, body) => request(path, { method: 'POST', body: JSON.stringify(body) }),
  put: (path, body) => request(path, { method: 'PUT', body: JSON.stringify(body) }),
  patch: (path, body) => request(path, { method: 'PATCH', body: JSON.stringify(body) }),
  del: (path) => request(path, { method: 'DELETE' }),
  upload: (path, formData) => request(path, { method: 'POST', body: formData }),
};
