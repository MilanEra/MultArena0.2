// UI Polish & Sports Registry v1.1 — regression tests for the corrected
// integration (spec PART 6 + PART 3):
//  - registry loads BEFORE the calendar store bootstraps (order test);
//  - Node seeding: the SAME shipped data/sports.json is the single source;
//  - Cycling passes the REAL validation contract ({severity, code, ...});
//  - an unregistered sport ID is rejected with the exact production code;
//  - a registry load failure surfaces as a startup error (no silent partial
//    four-sport app — loadSportsRegistry() rejects and stays rejected);
//  - the REAL public validator (validateSportsConfig) accepts the shipped
//    config and rejects malformed ones with precise issues;
//  - color/ink semantics: deriveSportTokens keeps the JSON ink when it is
//    AA on the soft tint, otherwise derives one; contrast verified for
//    EVERY registered sport; sportStyleVars scopes vars per element;
//  - label fallback chain: locale → base language → en → id.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const shippedConfig = () =>
  JSON.parse(readFileSync(new URL('../data/sports.json', import.meta.url), 'utf8'));

test('registry: shipped data/sports.json — 18 sports, 4 featured, 14 non-featured, en+ru labels', () => {
  const config = shippedConfig();
  assert.equal(config.schemaVersion, 1);
  const entries = Object.entries(config.sports);
  assert.equal(entries.length, 18, 'the final catalogue (PART 7): 18 sports');
  assert.equal(entries.filter(([, s]) => s.featured).length, 4, 'featured main row');
  assert.equal(entries.filter(([, s]) => !s.featured).length, 14, 'non-featured More group');
  for (const [id, sport] of entries) {
    assert.ok(sport.labels?.en?.trim() && sport.labels?.ru?.trim(), `${id}: en+ru labels`);
    assert.match(sport.color, /^#[0-9A-Fa-f]{6}$/);
    assert.match(sport.ink, /^#[0-9A-Fa-f]{6}$/);
    assert.equal(typeof sport.icon, 'string');
    assert.notEqual(sport.icon.trim(), '');
    assert.equal(typeof sport.featured, 'boolean');
    assert.equal(typeof sport.order, 'number');
  }
  for (const id of ['football', 'tennis', 'basketball', 'hockey', 'skiing', 'esports']) {
    assert.ok(config.sports[id], `${id} present`);
  }
  const orders = entries.filter(([, s]) => s.featured).map(([, s]) => s.order);
  assert.deepEqual([...orders].sort((a, b) => a - b), orders, 'featured order ascends');
});

test('registry: Node seeding gives validation the FULL sport list BEFORE any calendar load', async () => {
  // §3.5/1-3: by the time data-access modules run, cycling must already be
  // registered — this is exactly what the fs seed guarantees at import.
  const registry = await import('../src/data/sports-registry.js');
  assert.equal(registry.isRegisteredSport('cycling'), true, 'cycling registered pre-bootstrap');
  assert.ok(registry.isRegisteredSport('skiing') && registry.isRegisteredSport('esports'));
  // The seed must reflect the SHIPPED file, not a built-in list.
  assert.equal(registry.listSports().length, 18);
  // The façade surface reads the same live state (single source).
  const facade = await import('../src/data/sports.js');
  assert.ok(facade.SPORTS.football && facade.SPORTS.cycling && facade.SPORTS.esports);
  assert.equal(Object.keys(facade.SPORTS).length, 18);
});

test('registry load order: loadSportsRegistry() resolves BEFORE store bootstrap in main.js', async () => {
  // Read the production boot sequence and assert the ordering statically:
  // the await of the registry precedes the store bootstrap call.
  const source = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const registryAwait = source.indexOf('await loadSportsRegistry()');
  const bootstrapCall = source.indexOf('store.bootstrap(');
  assert.ok(registryAwait !== -1 && bootstrapCall !== -1, 'both steps exist in boot()');
  assert.ok(registryAwait < bootstrapCall,
    'registry load+validate happens before calendar data bootstrap (spec §3.2)');
  // And the failure branch stops the boot (no partial-sport continuation).
  assert.ok(/catch[^}]*showStartupError/.test(source.replace(/\s+/g, ' ')),
    'a registry load failure surfaces a startup error and returns early');
});

test('cycling fixture passes the REAL validation contract; unregistered ID rejected with the production code', async () => {
  const { validateCalendarItem } = await import('../src/data-access/validation.js');
  const mkItem = (sport) => ({
    id: 'cyc-1', entityType: 'match', sport,
    temporalSpec: { type: 'instant', startAt: '2027-06-15T10:00:00.000Z', endAt: '2027-06-15T11:00:00.000Z', timeZoneId: 'UTC' },
    timeConfirmationStatus: 'confirmed', eventStatus: 'scheduled', verificationStatus: 'verified',
    dataset: 'test', sourceIds: [], participantRefs: [], externalIds: [],
    title: 'Cycling stage', venue: 'V', location: 'L', tz: 'UTC', translations: {}
  });
  // §6.2 Cycling: the REAL issue contract is {severity, code, ...}.
  const cyclingIssues = validateCalendarItem(mkItem('cycling'));
  assert.equal(cyclingIssues.filter((entry) => entry.code === 'item.sport').length, 0,
    'cycling passes the sport rule (registered via the shipped JSON seed)');
  // §6.2 unregistered: rejected with the exact production code/severity.
  const unknown = validateCalendarItem(mkItem('quidditch'));
  const sportIssue = unknown.filter((entry) => entry.code === 'item.sport');
  assert.equal(sportIssue.length, 1, 'exactly one item.sport issue');
  assert.equal(sportIssue[0].severity, 'error');
  assert.match(sportIssue[0].message, /Unknown sport: quidditch/);
  // The four demo sports keep passing.
  for (const sport of ['football', 'tennis', 'basketball', 'hockey']) {
    assert.equal(validateCalendarItem(mkItem(sport)).filter((e) => e.code === 'item.sport').length, 0,
      `${sport} still passes`);
  }
});

test('registry load failure is a REJECTED startup error — never a silent four-sport app', async () => {
  // Emulate a REAL browser environment (window === globalThis skips the
  // Node fs seed), then fail fetch: loadSportsRegistry() must reject and
  // REMAIN rejected — there is no fallback sport list at all (§3.4).
  const globalFetch = globalThis.fetch;
  globalThis.window = globalThis; // browser guard engaged for this import
  try {
    const fresh = await import('../src/data/sports-registry.js?failcase');
    globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
    await assert.rejects(fresh.loadSportsRegistry(), /sports-registry: request failed \(503\)/);
    // Rejected load = still rejected on retry (predictable state).
    await assert.rejects(fresh.loadSportsRegistry());
    // No sport is silently accepted in this state.
    assert.equal(fresh.isRegisteredSport('football'), false,
      'no four-sport fallback list exists at all (§3.4)');
    assert.equal(fresh.listSports().length, 0, 'registry stays empty — the error is honest');
  } finally {
    globalThis.fetch = globalFetch;
    delete globalThis.window;
  }
});

test('validateSportsConfig — the REAL public validator on good and bad configs', async () => {
  const { validateSportsConfig } = await import('../src/data/sports-registry.js');
  // Good: the shipped file has zero issues.
  assert.deepEqual(validateSportsConfig(shippedConfig()), []);
  // Bad configs each produce the precise issue(s) — no skip, no stub.
  assert.ok(validateSportsConfig(null).some((m) => m.includes('must be an object')));
  assert.ok(validateSportsConfig({ schemaVersion: 2, sports: {} }).some((m) => m.includes('schemaVersion')));
  assert.ok(validateSportsConfig({ schemaVersion: 1, sports: [] }).some((m) => m.includes('must be an object')));
  assert.ok(validateSportsConfig({ schemaVersion: 1, sports: {} }).some((m) => m.includes('no sports')));
  assert.ok(validateSportsConfig({ schemaVersion: 1, sports: { golf: { labels: { ru: 'Гольф' }, icon: '⛳', color: 'bad', ink: '#111111', featured: false } } })
    .some((m) => m.includes('golf') && m.includes('color')));
  assert.ok(validateSportsConfig({ schemaVersion: 1, sports: { 'Bad Id': { labels: { en: 'x', ru: 'x' }, icon: 'i', color: '#111111', ink: '#222222', featured: true } } })
    .some((m) => m.includes('lowercase slug')));
  // A genuinely broken entry: icon missing, ink malformed, order negative.
  const broken = validateSportsConfig({ schemaVersion: 1, sports: {
    golf: { labels: { ru: 'Гольф', en: 'Golf' }, icon: '', color: '#22C55E', ink: 'green', featured: false, order: -1 }
  } });
  assert.ok(broken.some((m) => m.includes('golf') && m.includes('icon is required')), 'icon rule fires');
  assert.ok(broken.some((m) => m.includes('golf') && m.includes('ink must be a #RRGGBB')), 'ink rule fires');
  assert.ok(broken.some((m) => m.includes('golf') && m.includes('order must be a non-negative number')), 'order rule fires');
  assert.equal(broken.length, 3, 'exactly the three broken fields — no noise: ' + broken.join(' | '));
  // A ru-only label set is legitimate (en is required only for the shipped
  // file by convention — the validator itself accepts any non-empty labels).
  assert.equal(validateSportsConfig({ schemaVersion: 1, sports: { biathlon: { labels: { ru: 'Биатлон' }, icon: '🎯', color: '#1FA2FF', ink: '#6BC4FF', featured: false } } }).length, 0);
});

test('colors: JSON ink kept when AA on the soft tint, otherwise derived; EVERY sport verifies AA', async () => {
  const { deriveSportTokens, contrastRatio, sportStyleVars, listSports } =
    await import('../src/data/sports-registry.js');
  for (const sport of listSports()) {
    const tokens = deriveSportTokens(sport);
    assert.match(tokens.color, /^#[0-9A-Fa-f]{6}$/, `${sport.id}: base color`);
    assert.match(tokens.soft, /^#[0-9A-Fa-f]{6}$/, `${sport.id}: soft tint`);
    assert.match(tokens.border, /^#[0-9A-Fa-f]{6}$/, `${sport.id}: border`);
    // §4.4: the text ink is AA-readable on the soft tint — ALWAYS.
    assert.ok(contrastRatio(tokens.ink, tokens.soft) >= 4.5,
      `${sport.id}: ink ${tokens.ink} on soft ${tokens.soft} = ${contrastRatio(tokens.ink, tokens.soft).toFixed(2)} (need ≥4.5)`);
    // §4.4: the JSON ink is honored exactly when it is AA itself.
    const jsonInkAA = contrastRatio(sport.ink, tokens.soft) >= 4.5;
    assert.equal(tokens.ink === sport.ink, jsonInkAA,
      `${sport.id}: ink ${jsonInkAA ? 'kept from JSON' : 'derived (JSON ink not AA)'}`);
    // §4.3: the style payload scopes the five LOCAL vars to one element.
    const style = sportStyleVars(sport);
    for (const name of ['--ma-sport:', '--ma-sport-ink:', '--ma-sport-soft:', '--ma-sport-border:', '--ma-sport-dot:']) {
      assert.ok(style.includes(name), `${sport.id}: ${name} present in the style payload`);
    }
  }
});

test('labels: locale → base language → en → id fallback chain', async () => {
  const { sportLabel } = await import('../src/data/sports-registry.js');
  assert.equal(sportLabel('cycling', 'en'), 'Cycling');
  assert.equal(sportLabel('cycling', 'ru'), 'Велоспорт');
  assert.equal(sportLabel('cycling', 'ru-RU'), 'Велоспорт', 'base-language fallback for ru-RU');
  assert.equal(sportLabel('skiing', 'en'), 'Skiing');
  assert.equal(sportLabel('skiing', 'ru'), 'Лыжный спорт');
  assert.equal(sportLabel('esports', 'ru-RU'), 'Киберспорт');
  assert.equal(sportLabel('esports', 'fr-FR'), 'Esports', 'en fallback for unknown locale');
  assert.equal(sportLabel('not-registered', 'en'), 'not-registered', 'final fallback = id');
  for (const sport of ['football', 'tennis', 'basketball', 'hockey']) {
    assert.ok(sportLabel(sport, 'en').length > 0 && sportLabel(sport, 'ru').length > 0);
  }
});

test('timezone clock: HH:MM 24h two digits, no seconds; IANA zone correctness', async () => {
  const { clockText } = await import('../src/features/tz-clock.js');
  assert.equal(clockText(new Date('2027-06-15T09:05:00Z'), 'UTC'), '09:05', 'zero-padded HH:MM');
  assert.equal(clockText(new Date('2027-06-15T23:59:00Z'), 'UTC'), '23:59', 'day rollover');
  assert.equal(clockText(new Date('2027-06-15T09:05:00Z'), 'Asia/Kolkata'), '14:35', 'UTC+5:30');
  assert.equal(clockText(new Date('2027-06-15T09:05:00Z'), 'Europe/Kyiv'), '12:05', 'UTC+2');
  assert.equal(clockText(new Date('2027-06-15T02:05:00Z'), 'America/New_York'), '22:05', 'UTC-5 pre-midnight');
  assert.ok(clockText(new Date(), 'UTC').match(/^\d{2}:\d{2}$/), 'never any seconds');
});
