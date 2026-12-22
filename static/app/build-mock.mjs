// Writes the made-up data for viewing the app outside Jira:
//   src/mock-data.js    the sample the app itself can load, from src/sample/data.js
//   src/mock-other.js   a busy project with other ticket keys, currency and time zone (?case=other)
// Every review and claim comes from the real engine, so the screens show exactly what it returns.
// Run again after a change to the engine or the sample:
//   node static/app/build-mock.mjs
// All companies, people and tickets are made up.
import { writeFile } from 'node:fs/promises';
import { reviewMonth, measureTicket, draftClaim, nextState, freeze, formatCents } from '../../src/engine/index.js';
import { AS_OF, CUSTOMER, DEFAULT_MONTH, INVOICES_BY_MONTH, MONTHS, SUPPLIER, TICKETS_LIST, VERSIONS } from '../../src/sample/data.js';
import { CLAIM_COVERAGE, COVERAGE } from '../../src/claims/live.js';

const MIN = 60000;
const plus = (iso, minutes) => new Date(Date.parse(iso) + minutes * MIN).toISOString();

// As the backend keeps a claim, with what presentClaim adds for the page.
const present = (draft, { month, versions, by, at, sample }) => ({
  ...draft, id: `${sample ? 's' : 'c'}-${month}`, sample, createdBy: by, createdAt: at, timeZone: versions.at(-1).timeZone,
  evidenceHash: freeze({ month, versions, claim: { text: draft.text, totalCents: draft.totalCents, lineItems: draft.lineItems } }).sha256,
  notices: sample ? [] : [CLAIM_COVERAGE], hiddenTickets: 0,
});
function moved(claim, moves, note) {
  let next = claim;
  for (const [action, actor, at] of moves) next = nextState(next, action, actor, at);
  if (note) next.history.at(-1).note = note;
  return next;
}
const withSource = (versions, pageId, pageVersion) => versions.map((v) => ({ ...v, source: { pageId, pageVersion, sha256: freeze({ pageId, pageVersion }).sha256 } }));

function run({ versions, tickets, invoices, months, asOf }) {
  const reviews = {};
  const drafts = {};
  for (const month of months) {
    const review = reviewMonth({ versions, tickets, invoice: invoices[month] ?? null, month, asOf });
    reviews[month] = review;
    if (!review.inProgress && review.totals.outstandingCents > 0) drafts[month] = draftClaim(review);
  }
  return { reviews, drafts };
}

// One ticket: minutes to the first reply, minutes to being resolved, and options.
function ticket(key, summary, createdAt, priority, respond, resolve, { rca = null, complete = true, more = [] } = {}) {
  const events = [{ at: plus(createdAt, respond), type: 'response' }, { at: plus(createdAt, respond), type: 'status', to: 'in_progress' }];
  if (resolve !== null) events.push({ at: plus(createdAt, resolve), type: 'status', to: 'resolved' });
  if (rca !== null) events.push({ at: plus(createdAt, rca), type: 'rca_delivered' });
  return { key, summary, createdAt, priority, initialStatus: 'new', historyComplete: complete, events: [...events, ...more] };
}

const write = async (file, out) => {
  const text = Object.entries(out).map(([name, value]) => `export const ${name} = ${JSON.stringify(value)};\n`).join('');
  await writeFile(new URL(`./src/${file}`, import.meta.url), `// Written by build-mock.mjs. Do not edit by hand.\n${text}`);
};
const say = (reviews) => { for (const [month, r] of Object.entries(reviews)) console.log(month, r.findings.map((f) => `${f.ruleId}=${f.result}${f.reason ? `(${f.reason})` : ''}`).join(' ')); };

// The sample.
{
  const versions = withSource(VERSIONS, '98314', 4);
  const { reviews, drafts } = run({ versions, tickets: TICKETS_LIST, invoices: INVOICES_BY_MONTH, months: MONTHS, asOf: AS_OF });
  const months = Object.fromEntries(MONTHS.map((m) => [m, INVOICES_BY_MONTH[m] ?? null]));

  // Older claims, one for each answer a supplier can give.
  const DAY = 1440;
  const old = [
    ticket('SUP-88', 'Price file missing at the depot', '2025-11-11T10:00:00Z', 'P1', 8, 395, { rca: 2 * DAY }),
    ticket('SUP-71', 'Till server restarts by itself', '2025-10-06T09:00:00Z', 'P1', 9, 180, { rca: 12 * DAY }),
    ticket('SUP-52', 'Payment links return an error', '2025-09-09T08:30:00Z', 'P1', 36, 150, { rca: 2 * DAY }),
    ticket('SUP-55', 'Rota export has no names', '2025-09-10T09:00:00Z', 'P2', 105, 300),
  ];
  const past = (month, moves, note, { by = 'Tom Hale', at }) => {
    const fee = { id: `TW-${month}`, currency: 'GBP', lines: [{ id: '1', month, type: 'fee', clause: null, description: 'Managed service', amountCents: 4200000 }] };
    const review = reviewMonth({ versions, tickets: old, invoice: fee, month, asOf: AS_OF });
    return moved(present(draftClaim(review), { month, versions, by, at, sample: true }), moves, note);
  };
  const CLAIMS = [
    present(drafts[DEFAULT_MONTH], { month: DEFAULT_MONTH, versions, by: 'Tom Hale', at: '2026-02-02T10:05:00.000Z', sample: true }),
    past('2025-11', [['approve', 'Ada Okoro', '2025-12-01T14:02:00.000Z'], ['send', 'Tom Hale', '2025-12-02T08:47:00.000Z']], null, { at: '2025-12-01T09:20:00.000Z' }),
    past('2025-10', [['approve', 'Ada Okoro', '2025-11-03T11:30:00.000Z'], ['send', 'Tom Hale', '2025-11-04T09:00:00.000Z'], ['dispute', 'Tom Hale', '2025-11-18T15:26:00.000Z']], 'Tidewell IT says the report was handed over in a meeting.', { at: '2025-11-03T10:11:00.000Z' }),
    past('2025-09', [['approve', 'Ada Okoro', '2025-10-01T13:18:00.000Z'], ['send', 'Tom Hale', '2025-10-02T09:12:00.000Z'], ['recover', 'Tom Hale', '2025-11-03T10:40:00.000Z']], 'Credited in full on the October invoice.', { at: '2025-10-01T08:55:00.000Z' }),
  ];
  for (const [month, d] of Object.entries(drafts)) drafts[month] = present(d, { month, versions, by: '', at: AS_OF, sample: true });

  // The issue panel, as issueLimits builds it: a ticket still running has no clause of its own yet.
  const shown = TICKETS_LIST.find((x) => x.key === 'SUP-174');
  const ISSUE = { key: shown.key, summary: shown.summary, timeZone: versions.at(-1).timeZone, sample: true,
    measurements: measureTicket(shown, versions, AS_OF).filter((m) => m.outcome !== 'NOT_MEASURED').map((m) => {
      const r = versions.find((v) => v.id === m.clockVersionId).rules.find((x) => x.id === m.ruleId);
      return { ...m, clause: m.clause ?? r.clause, priority: r.priority, calendar: r.calendar };
    }) };
  await write('mock-data.js', { CUSTOMER, SUPPLIER, DEFAULT_MONTH, MONTHS, VERSIONS: versions, REVIEWS: reviews, INVOICES: months, DRAFTS: drafts, CLAIMS, ISSUE });
  say(reviews);
}

// The busy project.
{
  const AS_OF_OTHER = '2026-11-12T21:30:00.000Z';
  const VERSION = {
    id: 'v-2026-01-01', label: 'FY26 Master Agreement', effectiveFrom: '2026-01-01', timeZone: 'America/Los_Angeles', currency: 'USD',
    businessHours: { days: [1, 2, 3, 4, 5], start: '08:00', end: '18:00' }, holidays: ['2026-09-07', '2026-11-26'], monthlyFeeCents: 1845000000, capBps: 800,
    pauseOnCustomerWait: true, suspensions: [{ from: '2026-10-19', to: '2026-10-20', clause: '14.2(c)(iv)', reason: 'Planned network cutover, agreed in writing.' }],
    rules: [
      { id: 'P1_RESPONSE', metric: 'response', priority: 'P1', calendar: '24x7', limitMinutes: 30, targetBps: 9750, creditBps: 500, clause: 'Schedule 4, 2.1(a)' },
      { id: 'P2_RESPONSE', metric: 'response', priority: 'P2', calendar: '24x7', limitMinutes: 120, targetBps: 9500, creditBps: 0, clause: 'Schedule 4, 2.1(b)' },
      { id: 'P1_RESOLUTION', metric: 'resolution', priority: 'P1', calendar: '24x7', limitMinutes: 480, targetBps: 9000, creditBps: 500, clause: 'Schedule 4, 2.2(a)' },
      { id: 'RCA', metric: 'rca', priority: 'P2', calendar: 'business', limitBusinessDays: 3, targetBps: 9000, creditBps: 100, clause: 'Schedule 4, 3' },
    ],
  };
  const versions = withSource([VERSION], '551201', 12);
  const WORDS = [
    'Nightly replication job fails', 'Users in the Boise office cannot sign in', 'Certificate expired on the partner gateway', 'Storage array reports a failed disk',
    'Escalated by the regional operations desk after three earlier reports: outbound shipping notifications are delayed, duplicated or missing altogether for customers whose orders were split across two distribution centres during the weekend maintenance window',
    'com.example.integration.scheduler.PartnerSettlementReconciliationJobExecutionTimeoutException',
  ];
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const list = [];
  const key = () => `INFRAOPS-${10400 + list.length}`;
  const add = (at, priority, respond, resolve, more) => { const k = key(); list.push(ticket(k, WORDS[list.length % WORDS.length], at, priority, respond, resolve, more)); };
  // A ticket from June has an incomplete history, so it may belong to any month after it.
  add('2026-06-24T17:00:00Z', 'P1', 10, 200, { complete: false });
  // August: below target only because a met ticket was reopened later, and a target that earns nothing.
  for (let i = 0; i < 8; i++) add(`2026-08-${String(4 + i * 2).padStart(2, '0')}T15:00:00Z`, 'P1', 12, 260);
  add('2026-08-26T16:00:00Z', 'P1', 14, 900);
  add('2026-08-27T16:00:00Z', 'P1', 9, 200, { more: [{ at: '2026-09-02T16:00:00Z', type: 'status', to: 'in_progress' }, { at: '2026-09-02T18:00:00Z', type: 'status', to: 'resolved' }] });
  add('2026-08-12T16:00:00Z', 'P2', 400, 900, { rca: 2 * 1440 });
  // September: few tickets, one answered days late.
  add('2026-09-01T06:30:00Z', 'P1', 5200, 5600);
  add('2026-09-15T16:00:00Z', 'P1', 11, 300);
  add('2026-09-30T23:30:00Z', 'P2', 70, 300, { rca: 1440 });
  // October: a crowd.
  for (let i = 0; i < 230; i++) {
    const at = plus('2026-10-01T08:00:00Z', Math.floor(random() ** 1.15 * 30 * 1440));
    const late = random() < 0.13;
    const p1 = random() < 0.6;
    add(at, p1 ? 'P1' : 'P2', Math.floor((p1 ? 30 : 120) * (late ? 1.1 + random() * 3 : 0.2 + random() * 0.75)), Math.floor(480 * (random() < 0.12 ? 1.1 + random() * 2 : 0.35 + random() * 0.6)),
      { rca: random() < 0.95 ? 1440 : null, complete: random() > 0.01 });
  }
  // November: still running.
  add('2026-11-03T18:00:00Z', 'P1', 45, 300);
  add('2026-11-12T19:00:00Z', 'P1', 12, null);

  const invoice = (month, lines) => ({ id: `INV-${month.replace('-', '')}-0091877`, currency: 'USD', lines: lines.map(([type, clause, description, amountCents], i) => ({ id: `L${i + 1}`, month, type, clause, description, amountCents })) });
  const fee = ['fee', null, 'Infrastructure services', VERSION.monthlyFeeCents];
  const INVOICES = {
    '2026-11': null, '2026-10': invoice('2026-10', [fee]), '2026-09': invoice('2026-09', [fee]),
    '2026-08': invoice('2026-08', [['credit', 'Schedule 4, 9', 'Late credit from an earlier month', -1250000]]), '2026-07': invoice('2026-07', [fee]),
  };
  const months = Object.keys(INVOICES);
  const { reviews, drafts } = run({ versions, tickets: list, invoices: INVOICES, months, asOf: AS_OF_OTHER });
  for (const [month, d] of Object.entries(drafts)) drafts[month] = present(d, { month, versions, by: '', at: AS_OF_OTHER, sample: false });
  const CLAIMS = [moved({ ...drafts['2026-09'], createdBy: 'Priyanka Venkataraman-Oyelaran', createdAt: '2026-10-05T17:00:00.000Z' }, [['approve', 'Ada Okoro', '2026-10-06T17:00:00.000Z']])];
  // A credit note that arrives after the September claim was approved.
  const noted = invoice('2026-09', [fee, ['credit', 'Schedule 4, 2.1(a)', 'Service credit, P1 response', -60000000]]);
  const later = reviewMonth({ versions, tickets: list, invoice: noted, month: '2026-09', asOf: AS_OF_OTHER });
  const CREDITED = { month: '2026-09', review: later, invoice: noted,
    message: `The month now shows ${formatCents(later.totals.outstandingCents)} USD outstanding, but this claim is for ${formatCents(CLAIMS[0].totalCents)} USD. It was not marked as sent. Check the monthly review before you send it.` };
  const waiting = 'The contract leaves out time spent waiting on the customer, but none of these tickets was in a status read that way. Counted as the supplier\'s time: In Progress, On hold. If one of these means waiting on the customer, give it a name such as "Waiting for customer" in Jira before you claim.';
  await write('mock-other.js', { DEFAULT_MONTH: months[1], MONTHS: months, VERSIONS: versions, REVIEWS: reviews, INVOICES, DRAFTS: drafts, CLAIMS, CREDITED, NOTICES: { all: [COVERAGE], '2026-10': [COVERAGE, waiting] } });
  say(reviews);
}
