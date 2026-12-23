import { messages } from './messages.js';
import { sportLabel as registrySportLabel } from '../data/sports-registry.js';

const SUPPORTED_LOCALES = ['en', 'ru'];
const STORAGE_KEY = 'multarena.locale';
let activeLocale = readStoredLocale();

function readStoredLocale() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return SUPPORTED_LOCALES.includes(stored) ? stored : 'en';
  } catch {
    return 'en';
  }
}

export function getLocaleCode() {
  return activeLocale;
}

export function getIntlLocale() {
  return activeLocale === 'ru' ? 'ru-RU' : 'en-GB';
}

export function t(key, values = {}) {
  const template = messages[activeLocale]?.[key] ?? messages.en[key] ?? key;
  return template.replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? `{${name}}`));
}

// Sport names resolve through the Sports Registry (data/sports.json) — the
// single source of localized labels (v1.1 §5.2). The locale comes from THIS
// layer (activeLocale) and the registry applies its fallback chain:
// exact locale → base language → en → id. The legacy `sports.<key>` message
// keys are no longer used for sport names.
export function sportLabel(key) {
  return registrySportLabel(key, activeLocale);
}

export function localizedField(record, field) {
  return record?.translations?.[activeLocale]?.[field] ?? record?.[field] ?? '';
}

export function setLocale(locale) {
  if (!SUPPORTED_LOCALES.includes(locale)) return false;
  activeLocale = locale;
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // The application remains usable when browser storage is disabled.
  }
  document.documentElement.lang = locale;
  applyStaticTranslations();
  return true;
}

export function applyStaticTranslations(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((element) => {
    element.textContent = t(element.dataset.i18n);
  });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((element) => {
    element.setAttribute('placeholder', t(element.dataset.i18nPlaceholder));
  });
  root.querySelectorAll('[data-i18n-aria]').forEach((element) => {
    element.setAttribute('aria-label', t(element.dataset.i18nAria));
  });
  document.title = activeLocale === 'ru'
    ? 'MultArena — мировой спортивный календарь'
    : 'MultArena — The World Sports Calendar';
  const description = document.querySelector('meta[name="description"]');
  if (description) {
    description.content = activeLocale === 'ru'
      ? 'MultArena — находите спортивные события, замечайте пересечения и планируйте просмотр.'
      : 'MultArena — discover the world’s sports calendar, see what overlaps, and plan what to watch.';
  }
  document.documentElement.lang = activeLocale;
}

export function supportedLocales() {
  return [...SUPPORTED_LOCALES];
}

// Apply this helper to controls inserted after initial page boot.
export function translateTree(root) {
  applyStaticTranslations(root);
}
