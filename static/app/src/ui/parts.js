import { h, put, pc } from './dom.js';
import { icon } from './icons.js';
import { RESULTS, OUTCOMES, minutes, limitText, instant } from './format.js';

// Detail that is there when asked for, and out of the way until then.
export const fold = (title, ...content) => h('details', { class: 'fold' }, h('summary', null, title), h('div', { class: 'fold-in' }, content));

export function badge(result) {
  const r = RESULTS[result] ?? { label: result, icon: 'unverified' };
  return h('span', { class: `badge badge-${result.toLowerCase().replaceAll('_', '-')}` }, icon(r.icon), r.label);
}

export function stateBadge(state) {
  return h('span', { class: `badge badge-state-${state.toLowerCase()}` }, icon(state.toLowerCase()), state);
}

export function notice(kind, ...content) {
  const icons = { running: 'pending', info: 'unverified', changed: 'draft', locked: 'lock', credit: 'alreadyCredited' };
  return h('div', { class: `notice notice-${kind}` }, icon(icons[kind] ?? 'unverified'), h('div', null, ...content));
}

// What the backend says about the figures: true of all of them, so said once and quietly.
export const said = (words) => words?.map((w) => h('p', { class: 'hint' }, w));

const timed = (m) => Number.isInteger(m.limitMinutes) && Number.isInteger(m.usedMinutes);

// Time used as a share of the limit; 1 is the limit line. Null when the evidence cannot say.
// A limit in business days has no minutes, so it is the share of the way from start to due date.
export function shareUsed(m) {
  if (m.outcome === 'UNKNOWN') return null;
  if (Number.isInteger(m.limitMinutes)) return timed(m) ? m.usedMinutes / m.limitMinutes : null;
  if (!m.startAt || !m.dueAt) return null;
  const end = m.satisfiedAt ?? (m.outcome === 'FAILED' ? m.outcomeAt : null);
  // A report can be delivered before the ticket is resolved, which is when its clock starts.
  return end ? Math.max(0, new Date(end) - new Date(m.startAt)) / Math.max(1, new Date(m.dueAt) - new Date(m.startAt)) : null;
}
export const sharePaused = (m) => (Number.isInteger(m.limitMinutes) ? (m.pausedMinutes ?? 0) / m.limitMinutes : 0);

// A clock is drawn to its true length up to this many limits. Past that it is cut, and marked as cut,
// so one ticket left for a week never flattens every other one.
export const MOST = 4;
export const lengthUsed = (m) => (shareUsed(m) ?? 1) + sharePaused(m);
// How far the track must run for the longest clock.
export const reach = (list) => list.reduce((most, m) => Math.max(most, Math.min(MOST, lengthUsed(m)) * 1.03), 1.3);

// Every clock on the page is drawn against the same limit line, so a miss is a bar that crosses it.
export function clock(m, full = reach([m])) {
  const share = shareUsed(m);
  const paused = sharePaused(m);
  const piece = (name, from, end) => {
    const size = Math.min(end, full) - from;
    return size > 0 && put(h('i', { class: `ck-${name}` }), { left: pc(from / full), width: pc(size / full) });
  };
  return h('span', { class: `clock clock-${m.outcome.toLowerCase()}${lengthUsed(m) > MOST ? ' is-cut' : ''}`, 'aria-hidden': 'true' },
    share === null ? piece('unknown', 0, 1) : [piece('used', 0, Math.min(1, share)), piece('over', 1, share), piece('paused', share, share + paused)]);
}

const pair = (term, value) => h('div', null, h('dt', null, term), h('dd', null, value));

// The full record of one ticket against one limit, in words.
export function ticketFacts(m, { timeZone, calendar }) {
  const hours = calendar === 'business' ? ', working hours' : '';
  return h('dl', { class: 'facts' },
    timed(m) && pair(m.satisfiedAt ? 'Time used' : 'Time used so far', minutes(m.usedMinutes) + hours),
    timed(m) && pair('Waiting on customer', m.pausedMinutes > 0 ? minutes(m.pausedMinutes) : 'None'),
    pair('Limit', limitText(m) + (timed(m) ? hours : '')),
    timeZone && pair('Time zone', timeZone),
    pair('Started', instant(m.startAt, timeZone)),
    m.dueAt && pair('Due', instant(m.dueAt, timeZone)),
    m.outcome !== 'UNKNOWN' && pair('Done', m.satisfiedAt ? instant(m.satisfiedAt, timeZone) : 'Not yet'));
}

export function ticketNotes(m, decisive) {
  return [
    decisive && h('p', { class: 'ticket-note' }, h('strong', null, 'This ticket took the month below the target.')),
    m.metOnlyBecausePaused && h('p', { class: 'ticket-note' }, 'Met only because time waiting on the customer does not count.'),
    m.suspended && m.outcome === 'FAILED' && !m.reason && h('p', { class: 'ticket-note' }, 'Credits were suspended when this ticket passed its limit.'),
    m.reason && m.reason !== 'The time limit passed.' && h('p', { class: 'ticket-note' }, m.reason)];
}

export function outcome(m) {
  const o = OUTCOMES[m.outcome] ?? { label: m.outcome, icon: 'unverified' };
  return h('span', { class: `outcome outcome-${m.outcome.toLowerCase()}` }, icon(o.icon), h('span', null, o.label));
}

export const clockReading = (m, timeZone) => {
  if (timed(m)) return minutes(m.usedMinutes);
  if (m.outcome === 'UNKNOWN') return 'No record';
  return m.satisfiedAt ? instant(m.satisfiedAt, timeZone).replace(/ \d{4}, /, ', ') : 'Not yet';
};
