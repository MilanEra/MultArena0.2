// Incremental football catalog (real reference data) used by search and
// the catalog panel. The catalog files in /data/football are the only
// non-fictional data and contain no fixtures yet; search exposes clubs and
// competitions so they can be discovered without inventing matches for them.
//
// Calendar-item search lives in the data-access layer (provider.search);
// this module stays the reference-data mechanism (clubs & competitions).

let catalog = { clubs: [], competitions: [], loaded: false };

export function catalogState() {
  return catalog;
}

async function readJson(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Catalog request failed: ${path}`);
  return response.json();
}

/** Load the football catalog once at boot. Failures degrade gracefully. */
export async function loadCatalog() {
  try {
    const [clubs, competitions] = await Promise.all([
      readJson('./data/football/clubs.json'),
      readJson('./data/football/competitions.json')
    ]);
    catalog = { clubs: clubs.clubs || [], competitions: competitions.competitions || [], loaded: true };
  } catch {
    // Catalog search simply stays unavailable (e.g. file:// context).
    catalog = { clubs: [], competitions: [], loaded: false };
  }
  return catalog;
}

function normalize(value) {
  return String(value || '').toLocaleLowerCase();
}

/**
 * Pure search across the loaded football reference data (clubs and
 * competitions). Calendar items are searched through the provider/store.
 */
export function searchReference(query, { limit = 5 } = {}) {
  const needle = String(query || '').trim().toLocaleLowerCase();
  const result = { clubs: [], competitions: [] };
  if (needle.length < 2 || !catalog.loaded) return result;
  result.clubs = catalog.clubs
    .filter((club) => normalize(club.name).includes(needle))
    .slice(0, limit);
  result.competitions = catalog.competitions
    .filter((competition) => normalize(competition.name).includes(needle))
    .slice(0, limit);
  return result;
}

/** Resolve one searchable id ("club:…", "competition:…") to its catalog record. */
export function findCatalogRecord(kind, id) {
  if (kind === 'club') return catalog.clubs.find((club) => club.id === id) || null;
  if (kind === 'competition') return catalog.competitions.find((item) => item.id === id) || null;
  return null;
}
