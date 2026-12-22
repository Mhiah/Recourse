import { h, toned } from './dom.js';
import { icon } from './icons.js';

const panel = (kind, iconName, title, body, action) =>
  h('section', { class: `view in state state-${kind}` }, icon(iconName), h('h1', { tabindex: '-1' }, toned(title)), h('p', null, body), action);

export function loadingState(what) {
  return h('div', { class: 'view in loading', role: 'status' }, h('p', null, `Loading ${what}`), h('div', { 'aria-hidden': 'true' }, Array.from({ length: 4 }, () => h('i'))));
}

export const emptyState = (title, body, action) => panel('empty', 'empty', title, body, action);

// The backend writes the message; the title only says what kind of trouble it is.
const TITLES = {
  BUSY: 'Busy right now', TOO_SLOW: 'This took too long', TOO_MANY_TICKETS: 'Too many tickets to check', CURRENCY_MISMATCH: 'The currencies do not match',
  NO_CONFLUENCE: 'Confluence is not connected', IMPERSONATED: 'Not while logged in as someone else', NOT_FOUND: 'Not found', TICKETS_HIDDEN: 'Some tickets are hidden from you',
};

export function errorState(err, retry) {
  const again = h('button', { type: 'button', class: 'btn btn-mark', onClick: retry }, 'Try again');
  if (err?.code === 'FORBIDDEN') return deniedState(err.message);
  if (err?.code === 'NO_TERMS') return panel('denied', 'lock', 'You cannot see the contract terms', err.message, again);
  if (err?.code === 'NO_CONTRACT') return panel('empty', 'empty', 'No contract yet', err.message, h('a', { class: 'btn btn-mark', href: '#/setup' }, 'Go to setup'));
  return panel('error', 'failed', TITLES[err?.code] ?? 'This could not be loaded', err?.message || 'Something went wrong while reading the data.', again);
}

export const deniedState = (message) => panel('denied', 'lock', 'You do not have access',
  message || 'You need permission to view this project in Jira. Ask an administrator of the project.');
