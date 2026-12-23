// Runtime application state. The single source of truth for the calendar UI.
// Presentation reads from here; feature modules mutate through explicit actions.
const STORAGE_KEY = 'multarena.preferences';

function readPreferences() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
}

const preferences = readPreferences();

// The demo dataset is anchored around June 2027; the initial cursor opens
// on the richest sample window. "Today" still honours the real device date.
const initialCursor = new Date(2027, 5, 15);

export const state = {
  view: 'month',
  cursor: initialCursor,
  selectedDate: '2027-06-15',
  sports: new Set(),
  query: '',
  timezone: ['local', 'event', 'utc'].includes(preferences.timezone) ? preferences.timezone : 'local'
};

export function savePreferences() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      timezone: state.timezone
    }));
  } catch {
    // Storage is optional; the current session still works without it.
  }
}

export const VIEWS = ['day', 'week', 'month', 'year'];
