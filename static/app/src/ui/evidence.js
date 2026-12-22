import { h, put, pc, announce, toned, uid } from './dom.js';
import { icon } from './icons.js';
import { openIssue } from '../backend.js';
import { claimAction } from './claimbox.js';
import { badge, fold, clock, reach, clockReading, outcome, ticketFacts, ticketNotes } from './parts.js';
import { money, monthName, percent, actual, day, ruleName, reasonText, shownResult, limitText, stepLabel, stepValue, headlineAmount, lengthOf } from './format.js';

export const isClaimable = (f) => f.outstandingCents > 0;

async function open(key) {
  try {
    if (!(await openIssue(key))) announce(`In Jira this opens ${key}`);
  } catch { announce(`${key} could not be opened`); }
}
const jiraLink = (key, label = key) => h('button', { type: 'button', class: 'link', 'aria-label': `Open ${key} in Jira`, onClick: () => open(key) }, label);

function clauseWords(f, version, rule) {
  const suspended = f.result === 'SUSPENDED' ? version?.suspensions ?? [] : [];
  const counted = !rule ? '' : rule.metric === 'rca' ? ' of being resolved' : rule.calendar === 'business' ? ', in working hours' : ', day and night';
  return [
    h('p', null, `${percent(f.targetBps)} of ${f.priority} tickets must ${{ response: 'get a reply', resolution: 'be resolved', rca: 'have a root cause report' }[f.metric] ?? 'be done'} within ${rule ? limitText(rule) : 'the limit'}${counted}. ${f.creditBps > 0 ? `Below that, the credit is ${percent(f.creditBps)} of the monthly fee.` : 'The contract gives no credit for missing this.'}`,
      rule?.metric === 'resolution' && version.pauseOnCustomerWait && ' Time waiting on the customer does not count.'),
    suspended.map((s) => h('p', { class: 'aside' }, icon('suspended'), h('span', null, `Clause ${s.clause} suspends credits from ${day(s.from)} to ${day(s.to)}. ${s.reason ?? ''}`)))];
}

function ticketRow(t, version, rule, f, full, opened) {
  return h('li', null, h('details', { class: `ticket ticket-${t.outcome.toLowerCase()}${t.suspended ? ' ticket-excused' : ''}`, 'data-key': t.key, open: opened },
    h('summary', null,
      h('span', { class: 'ticket-key' }, t.key), h('span', { class: 'ticket-title' }, t.summary),
      h('span', { class: 'ticket-time' }, clockReading(t, version?.timeZone)), outcome(t),
      h('span', { class: 'ticket-clock' }, clock(t, full))),
    h('div', { class: 'ticket-more' },
      ticketNotes(t, t.key === f.decisiveTicket), ticketFacts(t, { timeZone: version?.timeZone, calendar: rule?.calendar }),
      jiraLink(t.key, `Open ${t.key} in Jira`))));
}

// Tickets that are not in the count, because their records do not say which month they belong to.
function notCounted(keys) {
  if (!keys?.length) return null;
  const one = keys.length === 1;
  return fold(`${keys.length} more ticket${one ? '' : 's'} may belong to this month`,
    h('p', null, `Records are missing, so Recourse cannot tell. ${one ? 'It is' : 'They are'} treated as met before any credit is given.`),
    h('ul', { class: 'keys-list', role: 'list' }, keys.map((k) => h('li', null, jiraLink(k)))));
}

// A long list starts with its first few. The rest come with one press.
const MISSED_SHOWN = 8;
const MET_SHOWN = 20;

// Tickets that missed, or that nobody can judge, are drawn. The ones that met the limit are folded away.
function happened(f, version, rule, ticket) {
  const c = f.counts;
  // Limits can differ between tickets when the contract changed in the month.
  const limits = new Set(f.tickets.map((t) => limitText(t)));
  const same = limits.size === 1 ? [...limits][0] : null;
  const limit = same ? `the limit of ${same}` : limits.size ? 'the limit' : '';
  const of = (n) => (c.total === 1 ? 'The one ticket' : `${n} of ${c.total} tickets`);
  const met = f.tickets.filter((t) => t.outcome === 'MET').sort((a, b) => Boolean(b.metOnlyBecausePaused) - Boolean(a.metOnlyBecausePaused));
  const weight = (t) => (t.key === f.decisiveTicket ? 0 : t.outcome === 'FAILED' ? 1 : 2);
  const others = f.tickets.filter((t) => t.outcome !== 'MET').sort((a, b) => weight(a) - weight(b));
  const says = c.total === 0 ? ['No tickets were measured this month.'] : [
    c.failed > 0 && `${of(c.failed)} missed ${limit}.`,
    c.suspended > 0 && `${of(c.suspended)} missed ${limit} while credits were suspended.`,
    c.unknown > 0 && `${of(c.unknown)} ${c.unknown === 1 ? 'has' : 'have'} evidence missing.`,
    c.met === c.total && `${c.total === 1 ? 'The one ticket' : `All ${c.total} tickets`} met ${limit}.`].filter(Boolean);
  if (!says.length) says.push(`${of(c.met)} met ${limit}.`);
  // Tickets without evidence count as met, which is not said as if it were known.
  if (c.total > c.unknown && f.performanceBps !== null) says.push(`${c.unknown > 0 && f.hiddenTickets?.length ? 'With those counted as met, that' : 'That'} is ${actual(f)} in time, against a target of ${percent(f.targetBps)}.`);
  if (f.decisiveTicket && c.failed > 1) says.push(`${f.decisiveTicket} took the month below the target.`);
  const list = (tickets, name, most) => {
    const full = reach(tickets);
    const first = tickets.slice(most).some((t) => t.key === ticket) ? tickets.length : most;
    const id = uid('tickets');
    const line = (t) => ticketRow(t, version, rule, f, full, t.key === ticket);
    const rows = h('ul', { role: 'list', id }, tickets.slice(0, first).map(line));
    const more = tickets.length > first && h('button', { type: 'button', class: 'btn btn-small more-tickets', 'aria-controls': id, onClick: () => {
      const added = tickets.slice(first).map(line);
      rows.append(...added);
      more.remove();
      added[0].querySelector('summary').focus({ preventScroll: true });
    } }, `Show ${tickets.length - first} more`);
    return put(h('div', { class: `clocks clocks-${name}` },
      h('p', { class: 'limit-label', 'aria-hidden': 'true' }, h('span', null, same ? `Limit ${same}` : 'Limit')), rows, more), { '--limit': pc(1 / full) });
  };
  const folded = met.length > 0 && fold(`Show ${met.length} ticket${met.length === 1 ? '' : 's'} that met the limit`, list(met, 'met', MET_SHOWN));
  if (folded && met.some((t) => t.key === ticket)) folded.open = true;
  const apart = notCounted(f.hiddenTickets);
  return h('section', { class: 'half', 'aria-label': 'What happened' }, h('h2', null, 'What happened'),
    h('p', null, says.join(' ')),
    others.length > 0 && list(others, 'open', MISSED_SHOWN),
    f.tickets.some((t) => t.pausedMinutes > 0 && t.outcome !== 'MET') && h('p', { class: 'striped' }, h('i', { 'aria-hidden': 'true' }), 'Striped time was spent waiting on the customer and is not counted.'),
    (folded || apart) && h('div', { class: 'folds' }, folded, apart));
}

// The answer as a short sum. Every figure is a field the backend sent; the full working sits underneath.
function sum(f, currency) {
  const line = (label, value, cls) => h('div', { class: cls }, h('dt', null, label), h('dd', null, value));
  const rows = [];
  if (f.feeCents) rows.push(line('Monthly fee', money(f.feeCents, currency)));
  if (f.grossCents > 0) rows.push(line(`Credit at ${percent(f.creditBps)}`, money(f.grossCents, currency)));
  if (f.capped) rows.push(line('Left under the monthly cap', money(f.dueCents, currency)));
  if (f.creditedCents > 0) rows.push(line('Already credited', money(-f.creditedCents, currency)));
  if (f.result === 'UNVERIFIED') rows.push(line('In doubt', money(f.unverifiedCents, currency), 'sum-total sum-doubt'));
  else if (f.result === 'SUSPENDED') rows.push(line('Suspended', money(f.suspendedCents, currency), 'sum-total sum-doubt'));
  else if (['MET', 'MISSED_ONLY'].includes(shownResult(f))) rows.push(line('Credit', 'None', 'sum-total'));
  else rows.push(line('Potential credit', money(f.outstandingCents, currency), 'sum-total'));
  return h('dl', { class: 'sum' }, rows);
}

function working(f, version) {
  const zone = version?.timeZone;
  return fold('Show the full working',
    h('dl', { class: 'facts' }, f.steps.map((s) => h('div', null, h('dt', null, stepLabel(s.label, zone)), h('dd', null, stepValue(s.value, zone))))),
    version && h('p', null, `Contract: ${version.label}${version.source ? `, page version ${version.source.pageVersion}` : ''}. Times are in the contract\u2019s time zone, ${version.timeZone}.`));
}

function invoiceFold(f, invoice, currency, canImport) {
  if (!invoice) return h('p', null, 'No invoice is imported for this month. ', canImport && h('a', { href: '#/setup' }, 'Import an invoice'));
  const lines = invoice.lines.filter((l) => f.creditLineIds.includes(l.id));
  return fold(`Invoice ${invoice.id}`, !lines.length
    ? h('p', null, ['MET', 'SUSPENDED', 'UNVERIFIED'].includes(f.result) ? 'No credit from it applies here.' : 'It shows no credit for this clause.')
    : h('ul', { class: 'lines', role: 'list' }, lines.map((l) => h('li', null,
      h('span', null, l.description, h('small', null, `Line ${l.id}, ${l.clause ? `clause ${l.clause}` : 'no clause given'}`)),
      h('span', { class: 'num' }, money(l.amountCents, currency))))));
}

function claimWords(f, { review }) {
  const why = { MET: 'Nothing to claim. The target was met.', ALREADY_CREDITED: 'Nothing left to claim. The invoice covers it in full.', SUSPENDED: 'Left out of the claim. The contract suspends credits for this time.', UNVERIFIED: 'Left out of the claim. Recourse never claims what it cannot verify.', MISSED_ONLY: f.reason === 'NO_AMOUNT' ? 'Nothing to claim. The contract gives no amount for this.' : 'Nothing left to claim under the monthly cap.' };
  return !isClaimable(f) ? why[shownResult(f)] ?? ''
    : review.inProgress ? 'It can go into a claim once the month ends.' : 'This goes into the claim once a draft is prepared.';
}

// One result, on its own page: the answer, then what happened beside what the contract says.
export function evidence({ data, claim, order }, f, { at, ticket, canImport, notices }) {
  const { review, versions, invoice } = data;
  const { currency, month } = review;
  const version = versions.find((v) => v.id === f.versionId);
  const rule = version?.rules.find((r) => r.id === f.ruleId);
  const hop = (target, label, name) => (target
    ? h('a', { class: 'step', href: `#/finding/${encodeURIComponent(target.id)}`, 'aria-label': `${label}: ${ruleName(target)}` }, icon(name))
    : h('span', { class: 'step step-off', 'aria-hidden': 'true' }, icon(name)));
  const amount = headlineAmount(f, currency);
  const result = shownResult(f);
  return h('div', { class: `view in view-result result-${result.toLowerCase().replaceAll('_', '-')}` },
    h('div', { class: 'page-top' }, h('a', { class: 'back', href: `#/review/${month}` }, icon('back'), `Back to ${monthName(month)}`),
      h('div', { class: 'steps-by' }, h('span', null, `${at + 1} of ${order.length}`), hop(order[at - 1], 'Previous finding', 'back'), hop(order[at + 1], 'Next finding', 'next'))),
    h('header', { class: 'verdict' },
      h('div', null, h('h1', { tabindex: '-1' }, toned(ruleName(f))), badge(result)),
      put(h('p', { class: `figure${isClaimable(f) ? ' figure-claim' : ''}` }, amount), lengthOf(amount)),
      h('p', { class: 'why' }, reasonText(f))),
    notices.length > 0 && h('div', { class: 'notices' }, notices),
    h('div', { class: 'halves' },
      happened(f, version, rule, ticket),
      h('section', { class: 'half', 'aria-label': 'What the contract says' }, h('h2', null, `What clause ${f.clause} says`),
        clauseWords(f, version, rule), sum(f, currency),
        isClaimable(f) && claim ? claimAction(data, claim, `Open the ${monthName(month)} claim`) : [h('p', null, claimWords(f, data)), isClaimable(f) && claimAction(data, null)],
        h('div', { class: 'folds' }, working(f, version), invoiceFold(f, invoice, currency, canImport)))));
}
