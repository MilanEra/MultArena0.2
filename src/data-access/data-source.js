// Dataset selection & provider lifecycle (Phase 1.1 §P1, refined 1.1.1 §P1).
//
// The lifecycle is explicit and verifiable:
//
//   1. configureDataSource({ dataset, providers }) — dataset config;
//   2. the real provider's CONTRACT is verified at configuration time;
//   3. getActiveProvider() resolves the provider for the CURRENT config;
//   4. the store is created with that provider and bootstrapped;
//   5. ANY change of the effective source — a different dataset OR a
//      different provider instance for the same dataset — REBUILDS the
//      store (see store-instance.js), so the active dataset, the active
//      provider and the store's data always agree; a store never serves
//      requests to a previous provider.
//
// Requesting 'real' without a provider is a hard error — an empty or stub
// response must never be mistaken for a successful real-data load.
import { assertProviderContract } from './provider-contract.js';
import { createLocalDemoProvider } from './local-demo-provider.js';

let activeDataset = 'demo';
let demoProvider = null;
let realProvider = null;
let onDatasetChange = null;

export function configureDataSource({ dataset = 'demo', providers = {} } = {}) {
  if (dataset !== 'demo' && dataset !== 'real') {
    throw new Error(`Unknown dataset: ${dataset}`);
  }
  if (dataset === 'real') {
    if (!providers.real || typeof providers.real !== 'object') {
      throw new Error(
        'Real data provider is not configured. Configure a real provider ' +
        '(satisfying the provider contract) before selecting the real dataset.');
    }
    // Contract is verified at configuration time — BEFORE any store binds
    // the provider, so no premature fixation of a wrong provider happens.
    assertProviderContract(providers.real, 'real data provider');
  }
  const previousDataset = activeDataset;
  const previousProvider = dataset === 'real' ? realProvider : demoProvider;
  activeDataset = dataset;
  if (dataset === 'real') {
    realProvider = providers.real;
  } else {
    realProvider = providers.real ?? realProvider ?? null;
  }
  // Source change = different dataset OR a different provider instance for
  // the same dataset. Both rebuild the store (fresh: no items, no coverage,
  // no in-flight requests bound to the previous provider). Re-configuring
  // the SAME dataset with the SAME provider is a no-op by contract.
  const providerChanged = dataset === 'real'
    ? previousProvider !== realProvider
    : previousProvider !== getActiveProvider();
  if (onDatasetChange && (previousDataset !== dataset || providerChanged)) {
    onDatasetChange(dataset);
  }
}

/**
 * The provider for the CURRENT configuration. Resolved lazily on each call —
 * the demo provider is created once, the real provider is the configured one.
 * This function is only called at store construction (and on rebuild), so
 * the store can never hold a provider from a previous configuration.
 */
export function getActiveProvider() {
  if (activeDataset === 'real') return realProvider;
  demoProvider ??= createLocalDemoProvider();
  return demoProvider;
}

export function getDataset() {
  return activeDataset;
}

/** Internal hook used by store-instance.js to rebuild on dataset changes. */
export function setOnDatasetChange(listener) {
  onDatasetChange = listener;
}

/**
 * Test helper: restore the initial (unconfigured, demo) state — WITHOUT
 * firing a dataset-change rebuild (the listener is dropped, not invoked),
 * so a teardown between tests never disposes stores the next test still
 * wants, and the store-instance live binding stays as-is until the next
 * explicit configureDataSource() call.
 */
export function resetDataSource() {
  activeDataset = 'demo';
  demoProvider = null;
  realProvider = null;
  onDatasetChange = null;
}
