export const DEFAULT_OWNER_AVATAR = '/images/default-owner-avatar.png';

const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_BYTES = 2 * 1024 * 1024; // 2 MB
const CHANGE_EVENT = 'storesnap:profile-photo-changed';

export function getProfilePhotoStorageKey(user) {
  const id = user?.id || user?._id || user?.email;
  return id
    ? `storesnap_owner_photo_${String(id).toLowerCase().trim()}`
    : 'storesnap_owner_photo_guest';
}

export function validateProfilePhotoFile(file) {
  if (!file) return 'Select an image file first.';
  if (!ALLOWED_TYPES.has(file.type)) {
    return 'Only JPEG, PNG, or WebP images are supported.';
  }
  if (file.size > MAX_BYTES) {
    return 'Profile photo must be 2 MB or smaller.';
  }
  return '';
}

export function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.readAsDataURL(file);
  });
}

export function loadOwnerProfilePhoto(user) {
  try {
    return localStorage.getItem(getProfilePhotoStorageKey(user)) || '';
  } catch {
    return '';
  }
}

export function saveOwnerProfilePhoto(user, dataUrl) {
  const key = getProfilePhotoStorageKey(user);
  try {
    if (dataUrl) localStorage.setItem(key, dataUrl);
    else localStorage.removeItem(key);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { key, dataUrl: dataUrl || '' } }));
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Storage limit reached. Try a smaller image under 1 MB.' };
  }
}

export function subscribeOwnerProfilePhoto(user, callback) {
  if (typeof window === 'undefined') return () => {};
  const key = getProfilePhotoStorageKey(user);
  const onCustom = (e) => {
    if (!e?.detail || e.detail.key === key) {
      callback(loadOwnerProfilePhoto(user));
    }
  };
  const onStorage = (e) => {
    if (e.key === key) {
      callback(loadOwnerProfilePhoto(user));
    }
  };
  window.addEventListener(CHANGE_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
  };
}
