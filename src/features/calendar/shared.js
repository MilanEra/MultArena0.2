// Shared calendar plumbing: render callback and event button binding.
import { $ } from '../../core/dom.js';
import { openEvent } from '../overlays.js';

let requestRender = () => {};

export function setCalendarRender(callback) {
  requestRender = typeof callback === 'function' ? callback : () => {};
}

export function requestCalendarRender() {
  requestRender();
}

export function bindEventButtons(container = $('#calendarContent')) {
  container.querySelectorAll('[data-event]').forEach((button) => {
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      openEvent(button.dataset.event);
    });
  });
}
