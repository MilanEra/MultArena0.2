// Timezone Clock (spec PART 2): current time for the selected display mode
// shown inside the existing TZ panel. Modes map to the SAME zone the
// calendar uses (scaleZone): UTC → UTC time, local → device time, event →
// no single zone, so a `PER EVENT` text indicator is shown instead.
//
// ONE shared 1-minute interval ticks the clock — repeated UI renders
// never create duplicate timers (single module instance + idempotent
// start). Mode changes and returning to the tab (visibilitychange) resync
// immediately, so the display can never drift from the system clock.
import { scaleZone } from '../core/date-time.js';
import { state } from '../core/state.js';

let timer = null;
let label = null;
let lastMode = null;

/** HH:MM (24h, zero-padded) in the given IANA zone via Intl — no seconds. */
export function clockText(date = new Date(), zone) {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: false
  });
  return formatter.format(date);
}

/** Resolve the zone the clock must show, or null for per-event mode. */
function clockZone() {
  return state.timezone === 'event' ? null : scaleZone();
}

function render() {
  if (!label) return;
  const zone = clockZone();
  if (zone === null) {
    label.textContent = 'PER EVENT';
    label.dataset.mode = 'event';
  } else {
    label.textContent = clockText(new Date(), zone);
    label.dataset.mode = zone === 'UTC' ? 'utc' : 'local';
  }
}

function ensureTimer() {
  if (timer) return; // exactly one interval per page lifetime
  timer = setInterval(render, 30 * 1000); // every 30s — well within "≥1/min"
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) render(); // resync after long inactivity
  });
}

/** Mount the clock into the TZ panel (#timezoneMode's label) and start it.
 *  Called from initControls(); re-renders never duplicate the timer. */
export function initTimezoneClock() {
  const host = document.querySelector('.ma-tz-select');
  if (!host || label) return; // already mounted
  label = document.createElement('span');
  label.id = 'tzClock';
  label.className = 'ma-tz-clock';
  label.setAttribute('aria-live', 'off');
  host.appendChild(label);
  const mode = state.timezone;
  ensureTimer();
  if (mode !== lastMode) { lastMode = mode; }
  render();
}

/** Immediate refresh on timezone mode change (called by updateTimezone). */
export function refreshTimezoneClock() {
  if (state.timezone !== lastMode) lastMode = state.timezone;
  render();
}
