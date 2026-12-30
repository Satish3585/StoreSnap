import React, { createContext, useState, useCallback, useEffect, useMemo } from 'react';

export const AuthContext = createContext(null);

const DEFAULT_STORE_ID = import.meta.env.VITE_STORE_ID || 'default_store';

function readStoredUser() {
  try {
    const raw = localStorage.getItem('storesnap_user');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function readStoredToken() {
  try {
    return localStorage.getItem('storesnap_token') || '';
  } catch {
    return '';
  }
}

function readStoredStoreId() {
  try {
    return localStorage.getItem('storesnap_store_id') || readStoredUser()?.storeId || DEFAULT_STORE_ID;
  } catch {
    return DEFAULT_STORE_ID;
  }
}

function readStoredStoreProfile() {
  try {
    const raw = localStorage.getItem('storesnap_store_profile');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(readStoredUser);
  const [token, setToken] = useState(readStoredToken);
  const [storeId, setStoreIdState] = useState(readStoredStoreId);
  const [storeProfile, setStoreProfileState] = useState(readStoredStoreProfile);

  const setStoreProfile = useCallback((profile) => {
    setStoreProfileState(profile || null);
    try {
      if (profile) localStorage.setItem('storesnap_store_profile', JSON.stringify(profile));
      else localStorage.removeItem('storesnap_store_profile');
    } catch {
      // Ignore storage access errors.
    }
  }, []);

  const setStoreId = useCallback((nextId) => {
    const cleaned = String(nextId || '').trim() || DEFAULT_STORE_ID;
    setStoreIdState((prev) => {
      if (prev !== cleaned) {
        setStoreProfile(null);
      }
      return cleaned;
    });
    try {
      localStorage.setItem('storesnap_store_id', cleaned);
    } catch {
      // Ignore storage access errors.
    }
  }, [setStoreProfile]);

  const login = useCallback((userData, jwt, profileData) => {
    const nextToken = jwt || '';
    setUser(userData || null);
    setToken(nextToken);
    try {
      if (userData) localStorage.setItem('storesnap_user', JSON.stringify(userData));
      else localStorage.removeItem('storesnap_user');
      if (nextToken) localStorage.setItem('storesnap_token', nextToken);
      else localStorage.removeItem('storesnap_token');
    } catch {
      // Ignore storage access errors.
    }
    if (userData?.storeId) {
      setStoreIdState(userData.storeId);
      try {
        localStorage.setItem('storesnap_store_id', userData.storeId);
      } catch {
        // Ignore storage access errors.
      }
    }
    if (profileData) {
      setStoreProfile(profileData);
    } else if (userData?.storeId) {
      setStoreProfile(null);
    }
  }, [setStoreProfile]);

  const logout = useCallback(() => {
    setUser(null);
    setToken('');
    setStoreProfileState(null);
    setStoreIdState(DEFAULT_STORE_ID);
    try {
      localStorage.removeItem('storesnap_token');
      localStorage.removeItem('storesnap_user');
      localStorage.removeItem('storesnap_store_profile');
      localStorage.removeItem('storesnap_store_id');
    } catch {
      // Ignore storage access errors.
    }
  }, []);

  useEffect(() => {
    const onStorage = (event) => {
      if (event.key === 'storesnap_user') setUser(readStoredUser());
      if (event.key === 'storesnap_token') setToken(readStoredToken());
      if (event.key === 'storesnap_store_id') setStoreIdState(readStoredStoreId());
      if (event.key === 'storesnap_store_profile') setStoreProfileState(readStoredStoreProfile());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const value = useMemo(
    () => ({
      user,
      token,
      storeId,
      storeProfile,
      isAuthenticated: Boolean(user && token),
      setStoreId,
      setStoreProfile,
      login,
      logout,
    }),
    [user, token, storeId, storeProfile, setStoreId, setStoreProfile, login, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
