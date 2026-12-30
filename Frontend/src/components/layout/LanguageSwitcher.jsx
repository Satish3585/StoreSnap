import React from 'react';
import { useLanguage } from '../../context/LanguageContext.jsx';

export default function LanguageSwitcher({ variant = 'compact', tone = 'dark', onChange }) {
  const { lang, setLang, t, languages } = useLanguage();

  const handleSelect = (code) => {
    setLang(code);
    if (typeof onChange === 'function') onChange(code);
  };

  if (variant === 'pills') {
    return (
      <div
        className={`lang-pills ${tone === 'light' ? 'lang-pills-light' : 'lang-pills-dark'}`}
        role="group"
        aria-label={t('nav.language')}
      >
        {languages.map((item) => {
          const active = lang === item.code;
          return (
            <button
              key={item.code}
              type="button"
              className={`lang-pill-btn ${active ? 'lang-pill-active' : ''}`}
              aria-pressed={active}
              onClick={() => handleSelect(item.code)}
            >
              {item.nativeName}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <label className={`lang-select-wrap ${tone === 'light' ? 'lang-select-light' : 'lang-select-dark'}`}>
      <span className="sr-only">{t('nav.language')}</span>
      <select
        className="lang-select"
        value={lang}
        aria-label={t('nav.language')}
        onChange={(e) => handleSelect(e.target.value)}
      >
        {languages.map((item) => (
          <option key={item.code} value={item.code}>
            {item.nativeName}
          </option>
        ))}
      </select>
    </label>
  );
}
