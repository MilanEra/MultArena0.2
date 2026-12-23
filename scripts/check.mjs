import { readdir, readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { EVENTS } from '../src/data/events.js';
import { messages } from '../src/i18n/messages.js';

const sportsConfig = JSON.parse(readFileSync(new URL('../data/sports.json', import.meta.url), 'utf8'));
if (sportsConfig.schemaVersion !== 1) throw new Error('data/sports.json: unsupported schemaVersion');
const registryIds = new Set(Object.keys(sportsConfig.sports || {}));
if (!registryIds.size) throw new Error('data/sports.json: no sports registered');
for (const [id, entry] of Object.entries(sportsConfig.sports)) {
  if (!entry.labels?.en || !entry.labels?.ru) throw new Error(`data/sports.json: ${id} needs en+ru labels`);
  if (!/^#[0-9A-Fa-f]{6}$/.test(entry.color || '') || !/^#[0-9A-Fa-f]{6}$/.test(entry.ink || '')) {
    throw new Error(`data/sports.json: ${id} color/ink must be #RRGGBB`);
  }
  if (typeof entry.featured !== 'boolean') throw new Error(`data/sports.json: ${id} featured must be boolean`);
  if (entry.order !== undefined && !Number.isFinite(entry.order)) throw new Error(`data/sports.json: ${id} order must be numeric`);
}
// Demo events must stay within the registry (same rule the runtime uses).

const projectRoot = path.resolve('.');
const sourceRoot = path.join(projectRoot, 'src');
for (const requiredDoc of ['PHIL.md', 'PRAVKI.md']) {
  if (!existsSync(path.join(projectRoot, requiredDoc))) throw new Error(`Missing project working document: ${requiredDoc}`);
}
const files = [];

async function walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) await walk(fullPath);
    else if (entry.name.endsWith('.js')) files.push(fullPath);
  }
}

await walk(sourceRoot);
for (const file of files) {
  const source = await readFile(file, 'utf8');
  if (!source.trim()) throw new Error(`Empty JavaScript module: ${file}`);
  for (const match of source.matchAll(/from\s+['"](\.\.?\/[^'"]+)['"]/g)) {
    const dependency = path.resolve(path.dirname(file), match[1]);
    if (!existsSync(dependency)) throw new Error(`Missing import ${match[1]} in ${path.relative(projectRoot, file)}`);
  }
}

const ids = new Set();
for (const event of EVENTS) {
  if (!event.id || ids.has(event.id)) throw new Error(`Missing or duplicate event id: ${event.id}`);
  ids.add(event.id);
  if (!registryIds.has(event.sport)) throw new Error(`Unknown sport ${event.sport} in ${event.id}`);
  if (new Date(event.end) < new Date(event.start)) throw new Error(`Event ends before it starts: ${event.id}`);
  // Timed events are half-open [start, end) intervals: zero-length is invalid.
  if (event.kind === 'timed' && !(new Date(event.end) > new Date(event.start))) {
    throw new Error(`Timed event must be longer than zero: ${event.id}`);
  }
}

// Validate the incremental football catalog.
const dataDir = path.join(projectRoot, 'data');
async function readJson(relativePath) {
  return JSON.parse(await readFile(path.join(dataDir, relativePath), 'utf8'));
}
const manifest = await readJson('manifest.json');
const footballCompetitions = await readJson('football/competitions.json');
const footballClubs = await readJson('football/clubs.json');
const footballEvents = await readJson('football/events.json');
if (!manifest.availableSports?.includes('football')) throw new Error('Football missing from data manifest');
if (footballClubs.clubs.length !== 96) throw new Error(`Expected 96 football clubs; found ${footballClubs.clubs.length}`);
const competitionIds = new Set(footballCompetitions.competitions.map((item) => item.id));
if (competitionIds.size !== footballCompetitions.competitions.length) throw new Error('Duplicate football competition id');
const clubIds = new Set();
const clubCounts = {};
for (const club of footballClubs.clubs) {
  if (!club.id || clubIds.has(club.id)) throw new Error(`Missing or duplicate club id: ${club.id}`);
  clubIds.add(club.id);
  if (!competitionIds.has(club.primaryLeagueId)) throw new Error(`Unknown league ${club.primaryLeagueId} for ${club.name}`);
  clubCounts[club.countryCode] = (clubCounts[club.countryCode] || 0) + 1;
}
const expectedClubCounts = { GER: 18, ENG: 20, ESP: 20, FRA: 18, ITA: 20 };
for (const [countryCode, expected] of Object.entries(expectedClubCounts)) {
  if (clubCounts[countryCode] !== expected) throw new Error(`Unexpected ${countryCode} club count: ${clubCounts[countryCode] || 0}; expected ${expected}`);
}
if (footballEvents.events.length !== 0) throw new Error('Initial football event catalog should remain empty until fixtures are supplied and verified');
if (footballClubs.scope.gender !== 'men' || footballClubs.scope.ageCategory !== 'senior') throw new Error('Football club catalog must remain men senior only');

const html = await readFile(path.join(projectRoot, 'index.html'), 'utf8');
const translationKeys = new Set();
for (const attribute of ['data-i18n', 'data-i18n-placeholder', 'data-i18n-aria']) {
  const pattern = new RegExp(`${attribute}="([^"]+)"`, 'g');
  for (const match of html.matchAll(pattern)) translationKeys.add(match[1]);
}
for (const file of files) {
  const source = await readFile(file, 'utf8');
  for (const match of source.matchAll(/(?<![\w$])t\(\s*['"]([^'"]+)['"]\s*(?:,|\))/g)) translationKeys.add(match[1]);
}
translationKeys.add('sports.all');
for (const locale of ['en', 'ru']) {
  for (const key of translationKeys) {
    if (!Object.hasOwn(messages[locale], key)) throw new Error(`Missing ${locale} translation: ${key}`);
  }
}

for (const href of html.matchAll(/(?:href|src)="\.\/([^\"]+)"/g)) {
  const assetPath = path.join(projectRoot, href[1]);
  if (!existsSync(assetPath)) throw new Error(`Missing HTML asset: ${href[1]}`);
}

console.log(`Checked ${files.length} JavaScript modules, ${EVENTS.length} demo events, ${registryIds.size} registered sports, ${translationKeys.size} translation keys, ${footballClubs.clubs.length} football clubs, ${footballCompetitions.competitions.length} football competitions and HTML assets.`);
