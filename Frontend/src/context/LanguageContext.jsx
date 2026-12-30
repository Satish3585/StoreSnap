import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { SUPPORTED_LANGUAGES, translations } from '../i18n/translations.js';

const STORAGE_KEY = 'storesnap_lang';
const PROMPT_SEEN_KEY = 'storesnap_lang_chosen';
const VALID_CODES = new Set(SUPPORTED_LANGUAGES.map((l) => l.code));

export const LanguageContext = createContext(null);

function readInitialLanguage() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && VALID_CODES.has(saved)) return saved;
  } catch {
    // Ignore storage access errors in restricted browsers.
  }
  return 'en';
}

function readHasChosenLanguage() {
  try {
    if (localStorage.getItem(PROMPT_SEEN_KEY) === 'true') return true;
    const saved = localStorage.getItem(STORAGE_KEY);
    return Boolean(saved && VALID_CODES.has(saved));
  } catch {
    return true;
  }
}

function interpolate(template, vars) {
  if (!vars || typeof template !== 'string') return template;
  return template.replace(/\{(\w+)\}/g, (_match, token) =>
    vars[token] !== undefined && vars[token] !== null ? String(vars[token]) : `{${token}}`
  );
}

export function LanguageProvider({ children }) {
  const [lang, setLangState] = useState(readInitialLanguage);
  const [hasChosenLanguage, setHasChosenLanguage] = useState(readHasChosenLanguage);

  const setLang = useCallback((nextLang) => {
    const safe = VALID_CODES.has(nextLang) ? nextLang : 'en';
    setLangState(safe);
    setHasChosenLanguage(true);
    try {
      localStorage.setItem(STORAGE_KEY, safe);
      localStorage.setItem(PROMPT_SEEN_KEY, 'true');
    } catch {
      // Ignore storage errors.
    }
  }, []);

  const dismissLanguagePrompt = useCallback(() => {
    setHasChosenLanguage(true);
    try {
      localStorage.setItem(PROMPT_SEEN_KEY, 'true');
    } catch {
      // Ignore storage errors.
    }
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
      document.documentElement.dataset.lang = lang;
    }
  }, [lang]);

  const t = useCallback(
    (key, vars) => {
      const dict = translations[lang] || translations.en;
      const fallback = translations.en[key] ?? key;
      const raw = dict[key] ?? fallback;
      return interpolate(raw, vars);
    },
    [lang]
  );

  const value = useMemo(
    () => ({
      lang,
      setLang,
      hasChosenLanguage,
      dismissLanguagePrompt,
      t,
      languages: SUPPORTED_LANGUAGES,
    }),
    [lang, setLang, hasChosenLanguage, dismissLanguagePrompt, t]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useLanguage must be used within LanguageProvider');
  }
  return ctx;
}
