// Sports Registry — the single source of sport metadata for the UI.
//
// The registry lives in data/sports.json (schemaVersion 1). Each entry
// provides: labels (per-locale, at least en/ru), icon, color, ink,
// featured (main row vs the "More" group) and order. Adding a new sport =
// adding one JSON object — no component edits, no static lists, no
// data-model change. Real events still arrive through the Provider and
// pass the existing canonical normalization; the registry only governs
// names, icons, colors, grouping, order and registered-ness for the UI and
// validation.
//
// Boot order (v1.1, spec PART 3): loadSportsRegistry() must resolve BEFORE
// the calendar store bootstraps, so validation always sees the FULL sport
// list (no four-sport window). In the browser the JSON is fetched from
// './data/sports.json' (the established static-data convention, works at a
// site root and inside a GitHub Pages subpath). In Node (unit tests, the
// integrity check) there is no fetch layer for project files, so the
// SAME shipped JSON is read once via fs and seeded — there is exactly one
// source of truth, never two.
//
// Failure policy (spec §3.4): a registry that cannot be loaded or does not
// validate is a startup error — the app must NOT continue with a partial
// four-sport list silently. loadSportsRegistry() rejects; the caller
// (main.js) shows the app-level startup error surface and stops the
// calendar bootstrap. No silent fallback, no unlimited recovery.
//
// Colors (spec PART 4): `color` is the sport's base identity; `ink` is the
// sport's secondary color from the JSON. Every sport-aware element gets
// its OWN local custom properties (--ma-sport, --ma-sport-ink,
// --ma-sport-soft, --ma-sport-border, --ma-sport-dot) computed per entry
// — see sportStyleVars(). Text ink keeps the JSON `ink` when it is AA
// readable on the derived soft tint; otherwise a derived dark ink is used
// (the palette itself is never rewritten). CSS consumes only the local
// variables, so colors can never leak between neighboring events.

import { getLocaleCode } from '../i18n/index.js';

const COLOR_RE = /^#[0-9A-Fa-f]{6}$/;
const JSON_PATH = './data/sports.json';

/* ---------- color math (pure helpers, unit-tested) ---------- */

function hexToRgb(hex) {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}
function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}
function luminance(r, g, b) {
  const [rs, gs, bs] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
}
/** WCAG contrast ratio of ink-hex ON bg-hex (public, unit-tested). */
export function contrastRatio(inkHex, bgHex) {
  const l1 = luminance(...hexToRgb(inkHex));
  const l2 = luminance(...hexToRgb(bgHex));
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
function mix(rgbA, rgbB, weight) {
  return rgbA.map((v, i) => v * (1 - weight) + rgbB[i] * weight);
}

/** Darker on-tone mixes of the base color until one is AA on white.
 *  Also accepts the JSON ink itself as a candidate when it is AA —
 *  deriveSportTokens decides that; here we only hunt for a readable ink. */
function darkenedInk(colorHex) {
  const rgb = hexToRgb(colorHex);
  for (const w of [0.30, 0.40, 0.50, 0.60, 0.70, 0.78]) {
    const ink = rgbToHex(...mix(rgb, [0, 0, 0], w));
    if (contrastRatio(ink, '#FFFFFF') >= 4.5) return ink;
  }
  return '#26262B'; // neutral dark fallback (AA on light tints)
}

/**
 * The style token set ONE sport element needs. `ink` semantics: the JSON
 * value is kept when it is AA-readable on the derived soft tint; otherwise
 * a derived dark ink substitutes (readability wins, palette is preserved
 * as the marker color). `soft` is a very light tint of `color`,
 * `border` a mid tone, `dot` the base color itself.
 */
export function deriveSportTokens(meta) {
  const rgb = hexToRgb(meta.color);
  const soft = rgbToHex(...mix(rgb, [255, 255, 255], 0.88));
  const border = rgbToHex(...mix(rgb, [255, 255, 255], 0.45));
  const ink = contrastRatio(meta.ink, soft) >= 4.5 ? meta.ink : darkenedInk(meta.color);
  return { color: meta.color, ink, soft, border, dot: meta.color };
}

/**
 * Inline `style` payload for a sport-aware element: the five LOCAL custom
 * properties CSS consumes (--ma-sport*). Scoping them to the element (or
 * its wrapper) is what prevents neighbor-to-neighbor color leaks.
 */
export function sportStyleVars(meta) {
  if (typeof meta === 'string') meta = sportMeta(meta); // id convenience overload
  const tokens = deriveSportTokens(meta);
  return `--ma-sport:${tokens.color};--ma-sport-ink:${tokens.ink};--ma-sport-soft:${tokens.soft};--ma-sport-border:${tokens.border};--ma-sport-dot:${tokens.dot}`;
}

/* ---------- validation (public pure function, spec §6.2) ---------- */

/** Validate one sport entry; returns an issues list (empty = valid). */
export function entryIssues(id, entry) {
  const issues = [];
  if (!/^[a-z][a-z0-9-]*$/.test(id)) issues.push(`id "${id}" must be a lowercase slug`);
  const labels = entry?.labels;
  if (!labels || typeof labels !== 'object' || Array.isArray(labels)) {
    issues.push(`"${id}": labels must be an object`);
  } else {
    for (const [locale, label] of Object.entries(labels)) {
      if (!locale || typeof label !== 'string' || !label.trim()) {
        issues.push(`"${id}": empty label for locale "${locale}"`);
      }
    }
    if (!Object.keys(labels).length) issues.push(`"${id}": labels is empty`);
  }
  if (typeof entry?.icon !== 'string' || !entry.icon.trim()) {
    issues.push(`"${id}": icon is required`);
  }
  for (const field of ['color', 'ink']) {
    if (!COLOR_RE.test(entry?.[field] || '')) {
      issues.push(`"${id}": ${field} must be a #RRGGBB color`);
    }
  }
  if (typeof entry?.featured !== 'boolean') {
    issues.push(`"${id}": featured must be boolean`);
  }
  if (entry?.order !== undefined && (!Number.isFinite(entry.order) || entry.order < 0)) {
    issues.push(`"${id}": order must be a non-negative number`);
  }
  return issues;
}

/**
 * Validate a whole sports configuration object (the JSON payload).
 * Returns an array of human-readable issues — the PUBLIC validator used
 * by both the runtime loader and the tests (spec §6.2C).
 */
export function validateSportsConfig(config) {
  const issues = [];
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    return ['sports-registry: config must be an object'];
  }
  if (config.schemaVersion !== 1) {
    issues.push(`sports-registry: unsupported schemaVersion ${JSON.stringify(config?.schemaVersion)}`);
  }
  const sports = config.sports;
  if (!sports || typeof sports !== 'object' || Array.isArray(sports)) {
    issues.push('sports-registry: "sports" must be an object keyed by sport id');
    return issues;
  }
  if (!Object.keys(sports).length) issues.push('sports-registry: no sports registered');
  for (const [id, entry] of Object.entries(sports)) {
    issues.push(...entryIssues(id, entry));
  }
  return issues;
}

/** Structure check + shape normalization (order default). Throws on the
 *  FIRST broken piece with a precise message — no silent partial loads. */
function normalize(sports) {
  if (!sports || typeof sports !== 'object' || Array.isArray(sports)) {
    throw new Error('sports-registry: "sports" must be an object keyed by sport id');
  }
  const entries = Object.entries(sports);
  if (!entries.length) throw new Error('sports-registry: no sports registered');
  const normalized = {};
  for (const [id, entry] of entries) {
    const issues = entryIssues(id, entry);
    if (issues.length) throw new Error(`sports-registry: invalid entry — ${issues.join('; ')}`);
    normalized[id] = {
      labels: { ...entry.labels },
      icon: entry.icon,
      color: entry.color,
      ink: entry.ink,
      featured: entry.featured,
      order: entry.order ?? 999
    };
  }
  return normalized;
}

/* ---------- registry state ---------- */

let registry = {};
let loaded = false;
let loadPromise = null;

/** Seed the registry from a parsed configuration (Node/tests + the
 *  browser path shares this after fetch). Returns the normalized map. */
function applyConfig(config) {
  const issues = validateSportsConfig(config);
  if (issues.length) throw new Error(issues.join(' | '));
  registry = normalize(config.sports);
  loaded = true;
  return registry;
}

/** Node-only seeding from the shipped data/sports.json (read once via fs).
 *  The ONLY guard is "not in a real browser": the browser loads through
 *  loadSportsRegistry() in the boot sequence. A DOM *shim* (unit tests)
 *  still counts as Node — validation must see the full registry there.
 *  Uses dynamic import of node:module/createRequire — plain `require`
 *  does not exist in ESM. Top-level await: the seed settles before any
 *  importer observes the module's registry state. */
async function seedFromFs() {
  if (loaded) return;
  if (typeof window !== 'undefined' && window === globalThis) return; // real browser
  if (typeof process === 'undefined' || !process.versions?.node) return;
  try {
    const { createRequire } = await import('node:module');
    const nodeRequire = createRequire(import.meta.url);
    const filePath = new URL('../../data/sports.json', import.meta.url).pathname;
    applyConfig(JSON.parse(nodeRequire('node:fs').readFileSync(filePath, 'utf8')));
  } catch (error) {
    // Not seeded here (a test may stub its own config via fetch/load);
    // loadSportsRegistry() then governs the outcome. A broken shipped file
    // is still surfaced — never a silent empty registry.
    console.warn('sports-registry: fs seed skipped —', error?.message || error);
  }
}
await seedFromFs();

/** Load and validate data/sports.json once. Idempotent. Rejection means a
 *  startup error — callers must surface it and NOT continue silently. */
export function loadSportsRegistry() {
  if (loaded) return Promise.resolve(registry);
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    const response = await fetch(JSON_PATH);
    if (!response.ok) throw new Error(`sports-registry: request failed (${response.status})`);
    const config = await response.json();
    return applyConfig(config);
  })();
  return loadPromise;
}

/** All registered entries ordered by `order` (id + metadata). */
export function listSports() {
  return byOrder(Object.entries(registry)).map(([id, meta]) => ({ id, ...meta }));
}

function byOrder(entries) {
  return [...entries].sort((a, b) =>
    (a[1].order ?? 999) - (b[1].order ?? 999) || a[0].localeCompare(b[0]));
}

/** Featured sports (main filter row), ordered. */
export function featuredSports() {
  return listSports().filter((sport) => sport.featured);
}

/** Non-featured sports (the "More" group), ordered. */
export function nonFeaturedSports() {
  return listSports().filter((sport) => !sport.featured);
}

/** Is the id registered? */
export function isRegisteredSport(id) {
  return Boolean(registry[id]);
}

/** Metadata by id (or null) — labels, icon, color, ink, featured, order. */
export function sportMeta(id) {
  return registry[id] ? { id, ...registry[id] } : null;
}

/**
 * Localized label with the full fallback chain (spec §5.2):
 * exact locale → base language (ru-RU → ru) → English → the raw id.
 */
export function sportLabel(id, locale = getLocaleCode()) {
  const entry = registry[id];
  if (!entry) return id;
  const { labels } = entry;
  if (labels[locale]) return labels[locale];
  const base = String(locale).split('-')[0];
  if (base && labels[base]) return labels[base];
  return labels.en || id;
}

/** Registered-ness map for consumers that test `SPORTS[key]`-style. */
export function registeredSportsMap() {
  return { ...registry };
}
