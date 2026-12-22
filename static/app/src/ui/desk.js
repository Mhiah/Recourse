// Two screens over one month: the month itself, and one result on its own page.
import { h, put, announce, framed, toned, toTop } from './dom.js';
import { icon } from './icons.js';
import { call } from '../backend.js';
import { badge, notice, said } from './parts.js';
import { emptyState } from './states.js';
import { evidence, isClaimable } from './evidence.js';
import { claimAction, claimWords } from './claimbox.js';
import { monthStrip } from './strip.js';
import { money, monthName, ruleName, headlineAmount, shownResult, lengthOf } from './format.js';

function monthPicker(months, month) {
  const at = months.indexOf(month);
  const go = (m) => { location.hash = `#/review/${m}`; };
  const step = (target, label, name) => h('button', {
    type: 'button', class: 'step', 'aria-label': target ? `${label}, ${monthName(target)}` : label, disabled: !target, onClick: () => go(target),
  }, icon(name));
  // The month in the title is also the month list: the select lies over it, on a phone too.
  return h('div', { class: 'picker' },
    h('div', { class: 'month-pick' }, h('h1', { tabindex: '-1' }, monthName(month)), icon('down'),
      h('select', { 'aria-label': 'Go to month', onChange: (e) => go(e.target.value) }, months.map((m) => h('option', { value: m, selected: m === month }, monthName(m))))),
    h('div', { class: 'steps-by' }, step(months[at + 1], 'Previous month', 'back'), step(months[at - 1], 'Next month', 'next')));
}

function sums({ totals, findings, currency }, invoice) {
  const open = findings.filter(isClaimable).length;
  const missed = open + findings.filter((f) => f.result === 'ALREADY_CREDITED').length;
  const amount = money(totals.outstandingCents, currency);
  const doubt = findings.filter((f) => f.result === 'UNVERIFIED').length;
  const line = (cents, words) => cents > 0 && h('li', null, h('b', null, money(cents, currency)), ` ${words}`);
  return h('div', { class: 'sums' },
    h('p', { class: `big${totals.outstandingCents > 0 ? '' : ' big-none'}` }, h('span', null, 'potential credits'), put(h('strong', null, amount), lengthOf(amount))),
    h('p', { class: 'sums-say' }, open > 0 ? `${missed > open ? `${open} of ${missed} missed targets` : `${open} missed target${open === 1 ? '' : 's'}`} ${open === 1 ? 'is' : 'are'} not fully credited.`
      : doubt > 0 ? `${doubt} target${doubt === 1 ? '' : 's'} cannot be verified yet.` : 'No missed target is waiting for a credit.'),
    h('ul', { class: 'also', role: 'list' },
      line(totals.alreadyCreditedCents, invoice ? `already credited on ${invoice.id}` : 'already credited'),
      line(totals.unverifiedCents, 'unverified, not counted'),
      line(totals.suspendedCents, 'suspended, not claimable')));
}

// What can be claimed first, then what cannot be settled, then what needs nothing.
const rank = (f) => (isClaimable(f) ? 0 : f.result === 'UNVERIFIED' ? 1 : f.result === 'MET' ? 3 : 2);
const inOrder = (findings) => findings.map((f, i) => [f, i]).sort(([a, i], [b, j]) => rank(a) - rank(b) || i - j).map(([f]) => f);

function row(f, currency) {
  const result = shownResult(f);
  return h('li', null, h('a', { class: `row row-${result.toLowerCase().replaceAll('_', '-')}`, href: `#/finding/${encodeURIComponent(f.id)}`, 'data-finding': f.id },
    h('span', { class: 'row-name' }, ruleName(f)), badge(result),
    h('span', { class: 'row-amount' }, headlineAmount(f, currency)), icon('next')));
}

// Up and down move through the list, as in a mail inbox.
function arrows(e) {
  const move = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  const links = [...e.currentTarget.querySelectorAll('.row')];
  const to = links[links.indexOf(document.activeElement) + move];
  if (!move || !to) return;
  e.preventDefault();
  to.focus();
}

// The backend says this of every real project, so it is a footnote. Anything else it says is about this month.
const isFootnote = (words) => words.startsWith('These figures count only');

const toSetup = (ctx, label) => (ctx.permissions.setup ? h('a', { href: '#/setup' }, label) : 'An administrator of the project can do this in Setup.');

// True of every result of the month, so also said on the page of one result. `more` is said in between.
function sharedNotices({ review, contractPage, notices }, ctx, more = []) {
  return [
    review.inProgress && notice('running', h('p', null, h('strong', null, 'This month is still running. '), 'The figures can change, and no claim can be drafted until it ends.')),
    contractPage === 'changed' && notice('changed', h('p', null, h('strong', null, 'The contract page has changed since its terms were confirmed. '), 'These figures use the confirmed terms. ', toSetup(ctx, 'Review the terms'))),
    contractPage === 'unknown' && notice('info', h('p', null, 'Recourse could not check whether the contract page has changed. These figures use the confirmed terms.')),
    more,
    notices?.filter((words) => !isFootnote(words)).map((words) => notice('info', h('p', null, words)))].flat().filter(Boolean);
}

// What to know before relying on this month, the most pressing first.
function monthNotices(data, claim, ctx, importAbove) {
  const { review, invoice } = data;
  const { month, totals, currency } = review;
  const toImport = importAbove ? null : toSetup(ctx, 'Import an invoice');
  const lines = linesOf(review, invoice);
  return sharedNotices(data, ctx, [
    claim?.figuresChanged && notice('changed', h('p', null, h('strong', null, 'The approved claim is for more than this month now shows. '), `It was approved at ${money(claim.totalCents, claim.currency)}, and ${money(totals.outstandingCents, currency)} is left now. Check what changed before you send it.`)),
    !lines.length && notice('info', h('p', null, h('strong', null, `No invoice for ${monthName(month)}. `), 'Missed targets stay unverified until one is imported. ', toImport)),
    lines.length > 0 && !lines.some((l) => l.type === 'fee') && notice('info', h('p', null, h('strong', null, `No fee line for ${monthName(month)}. `), `Invoice ${invoice.id} has other lines for it, but the month\u2019s own invoice may be missing, with credits on it. `, toImport)),
    totals.unmatchedCreditCents > 0 && notice('credit', h('p', null, 'The invoice has ', h('strong', null, money(totals.unmatchedCreditCents, currency)), ' in credits that match no finding.'))]);
}
const linesOf = ({ month }, invoice) => invoice?.lines.filter((l) => l.month === month) ?? [];

function monthScreen({ data, claim, order }, ctx) {
  const { review, versions, invoice, notices } = data;
  const { currency, month } = review;
  const open = order.filter(isClaimable).length;
  const strip = monthStrip({ review, versions, onPick: (finding, ticket) => {
    asked = ticket;
    location.hash = `#/finding/${encodeURIComponent(finding)}`;
  } });
  // The invoice of a month that is still running is not late yet.
  const wantsInvoice = !linesOf(review, invoice).length && !review.inProgress && ctx.permissions.setup;
  const action = claimAction(data, claim);
  const know = monthNotices(data, claim, ctx, wantsInvoice && !action);
  return h('div', { class: 'view view-month' },
    h('header', { class: 'strip' }, h('div', { class: 'in' }, monthPicker(ctx.months, month), sums(review, invoice), strip)),
    h('section', { class: 'in results', 'aria-label': 'Results' },
      h('div', { class: 'results-head' },
        h('div', null, h('h2', { class: 'title' }, `${order.length} target${order.length === 1 ? '' : 's'}, `, h('span', { class: 'tail' }, open ? `${open} to claim` : 'none to claim')),
          h('p', { class: 'claim-words' }, claimWords(data, claim, ctx))),
        action ?? (wantsInvoice && h('a', { class: 'btn btn-mark', href: '#/setup' }, 'Import an invoice'))),
      know.length > 0 && h('div', { class: 'notices' }, know),
      order.length ? h('ul', { class: 'rows', role: 'list', onKeydown: arrows }, order.map((f) => row(f, currency))) : h('p', null, 'The contract in force this month has no service targets.'),
      said(notices?.filter(isFootnote))));
}

let desk = null; // the month on screen, so going to a result and back never loads it again
let asked = null; // a ticket pressed in the chart, to open on the result page
let left = null; // where the reader was in the month when a result was opened

async function load(month) {
  if (desk?.month === month && desk.node.isConnected) return desk;
  const data = await call('getReview', { month });
  const held = data.claim ? await call('getClaim', { id: data.claim.id }) : null;
  return { month, data, claim: held && { ...held, figuresChanged: data.claim.figuresChanged }, order: inOrder(data.review.findings) };
}

export async function deskView({ ctx, params, step }) {
  if (!ctx.months?.length && step === 'list') {
    return { title: 'Monthly review', node: emptyState('No months to review yet',
      'Load sample data in Setup to see a finished month, or confirm your own contract there.',
      h('a', { class: 'btn btn-mark', href: '#/setup' }, 'Go to setup')) };
  }
  const id = step === 'evidence' ? params.join('/') : null;
  const month = id ? id.slice(0, 7) : ctx.months.includes(params[0]) ? params[0] : (ctx.defaultMonth ?? ctx.months[0]);
  const from = desk?.node.isConnected && desk.month === month ? desk : null;
  if (from && !from.finding && id) left = scrollY;
  const next = await load(month);
  const ticket = asked;
  asked = null;
  const at = next.order.findIndex((f) => f.id === id);
  const f = next.order[at];
  if (id && !f) {
    return { title: 'Finding', node: emptyState('This finding is not in the review', 'The contract or tickets may have changed since the link was made.', h('a', { class: 'btn btn-mark', href: `#/review/${month}` }, `Back to ${monthName(month)}`)) };
  }
  const node = f ? evidence(next, f, { at, ticket, canImport: ctx.permissions.setup, notices: sharedNotices(next.data, ctx) }) : monthScreen(next, ctx);
  desk = { ...next, node, finding: f?.id };

  // Where the reader lands: on the ticket that was pressed, or back on the row that was opened.
  let arrive;
  if (f && ticket) {
    arrive = () => {
      const summary = node.querySelector('.ticket[open] summary');
      toTop(node);
      summary?.focus({ preventScroll: true });
      summary?.parentElement.scrollIntoView({ block: 'nearest' });
      announce(`Evidence for ${ticket} is open`);
    };
  } else if (!f && from?.finding && left !== null) {
    const place = left;
    arrive = () => {
      scrollTo(0, place);
      // In a frame as tall as the page only focus can bring the reader back to the row.
      [...node.querySelectorAll('.row')].find((a) => a.dataset.finding === from.finding)?.focus({ preventScroll: !framed });
    };
  }
  return { title: f ? ruleName(f) : monthName(month), node, arrive };
}
