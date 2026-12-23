// Sport taxonomy for the calendar UI — a thin façade over the Sports
// Registry (src/data/sports-registry.js, data/sports.json). The registry
// is the SINGLE source of sport metadata; this module only preserves the
// legacy import surface (SPORTS / SPORT_KEYS) so existing consumers
// (validation, overlays, the integrity check, tests) keep working while
// reading live registry state — there is no duplicate sport list here.
//
// In Node (tests / integrity check) the registry seeds itself from the
// shipped data/sports.json at import time; in the browser it resolves
// from the boot sequence BEFORE the calendar store bootstraps (§P1).
export * from './sports-registry.js';

import { registeredSportsMap } from './sports-registry.js';

/**
 * Live map of registered sports. `SPORTS[key]` truthiness = registered,
 * `Object.keys(SPORTS)` = the id list — both reflect the CURRENT
 * registry. A Proxy keeps every existing import site working unchanged.
 */
export const SPORTS = new Proxy({}, {
  has: (target, key) => key in registeredSportsMap(),
  get: (target, key) => registeredSportsMap()[key],
  ownKeys: () => Object.keys(registeredSportsMap()),
  getOwnPropertyDescriptor: (target, key) => {
    const map = registeredSportsMap();
    if (key in map) return { enumerable: true, configurable: true, value: map[key] };
    return undefined;
  }
});

/** Live ordered key list. */
export function SPORT_KEYS() { return Object.keys(registeredSportsMap()); }
