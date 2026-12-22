// Every combination of credit rules within small limits, compared with a tiny
// reference written from docs/SPEC.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewMonth } from '../../src/engine/index.js';
import { RULE_IDS, share } from './properties.js';

const MONTH = '2026-01';
const ASOF = '2026-03-01T00:00:00.000Z';
const FEE = 1_000_003;
const instant = (date, minutes) => new Date(Date.parse(`2026-01-${String(date).padStart(2, '0')}T09:00:00Z`) + minutes * 60_000).toISOString();

const contract = (rules, extra = {}) => ({
  id: 'v1', label: 'Version 1', effectiveFrom: '2025-01-01', timeZone: 'UTC', currency: 'GBP',
  businessHours: { days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00' },
  holidays: [], monthlyFeeCents: FEE, capBps: 10000, pauseOnCustomerWait: false, suspensions: [], rules, source: null, ...extra,
});
const invoiceOf = (lines) => ({ id: 'INV-1', currency: 'GBP', lines });

// ---- One rule, all counts ----

// (N - x) / N is below the target.
const below = (x, n, target) => (n - x) * 10000 < target * n;

function expectedRule({ m, f, s, uo, us }, target) {
  const n = m + f + s + uo + us;
  for (let i = 1; i <= f; i += 1) if (below(i, n, target)) return { result: 'CREDIT_DUE', decisive: `F${i}` };
  if (below(f + uo, n, target)) return { result: 'UNVERIFIED', decisive: null };
  if (below(f + s, n, target)) return { result: 'SUSPENDED', decisive: null };
  if (below(f + s + uo + us, n, target)) return { result: 'UNVERIFIED', decisive: null };
  return { result: 'MET', decisive: null };
}

function oneRuleTickets({ m, f, s, uo, us }) {
  const make = (prefix, date, count, answeredAfter, historyComplete) => Array.from({ length: count }, (_, i) => ({
    key: `${prefix}${i + 1}`, summary: '', createdAt: instant(date + i, 0), priority: 'P1', historyComplete,
    events: historyComplete ? [{ at: instant(date + i, answeredAfter), type: 'response' }] : [],
  }));
  // The suspension runs from the 20th to the 25th. Failures are listed last first.
  return [
    ...make('M', 2, m, 60, true), ...make('F', 6, f, 61, true).reverse(), ...make('U', 12, uo, 0, false),
    ...make('S', 20, s, 61, true), ...make('V', 23, us, 0, false),
  ];
}

// Tries every basis point and keeps the closest one the spec allows.
function shownPerformance(good, n, target) {
  let best = 0;
  for (let bps = 0; bps <= 10000; bps++) {
    if (good * 10000 < target * n && bps >= target) break;
    if (good < n && bps === 10000) break;
    if (Math.abs(bps * n - good * 10000) <= Math.abs(best * n - good * 10000)) best = bps;
  }
  return best;
}

test('one rule: every count of met, failed, suspended and unknown', () => {
  let cases = 0;
  const range = [0, 1, 2, 3];
  for (const target of [1, 5000, 6667, 7500, 9000, 9999, 10000]) {
    const version = contract([{ id: 'P1_RESPONSE', metric: 'response', priority: 'P1', calendar: '24x7', limitMinutes: 60, targetBps: target, creditBps: 777, clause: '5.1' }],
      { suspensions: [{ from: '2026-01-20', to: '2026-01-25', clause: '9.1', reason: 'Move' }] });
    const amount = share(FEE, 777);
    for (const m of range) for (const f of range) for (const s of range) for (const uo of range) for (const us of range) {
      const mix = { m, f, s, uo, us };
      const n = m + f + s + uo + us;
      const want = expectedRule(mix, target);
      const name = `target ${target}, ${JSON.stringify(mix)}`;
      const review = reviewMonth({ versions: [version], tickets: oneRuleTickets(mix), invoice: invoiceOf([]), month: MONTH, asOf: ASOF });
      assert.equal(review.findings.length, 1, name);
      const got = review.findings[0];
      const when = (result) => (want.result === result ? amount : 0);
      assert.deepEqual({
        result: got.result, decisive: got.decisiveTicket, counts: { ...got.counts }, performance: got.performanceBps,
        gross: got.grossCents, due: got.dueCents, outstanding: got.outstandingCents, unverified: got.unverifiedCents, suspended: got.suspendedCents,
      }, {
        result: want.result, decisive: want.decisive, counts: { total: n, met: m, failed: f, suspended: s, unknown: uo + us },
        performance: n ? shownPerformance(m + uo + us, n, target) : null,
        gross: when('CREDIT_DUE'), due: when('CREDIT_DUE'), outstanding: when('CREDIT_DUE'), unverified: when('UNVERIFIED'), suspended: when('SUSPENDED'),
      }, name);
      cases += 1;
    }
  }
  assert.equal(cases, 7 * 4 ** 5);
});

// ---- Five rules: due or not, caps, invoices ----

const CREDIT_BPS = { P1_RESPONSE: 1000, P2_RESPONSE: 333, P1_RESOLUTION: 1500, P2_RESOLUTION: 401, RCA: 700 };
const CLAUSE = Object.fromEntries(RULE_IDS.map((id, i) => [id, `6.${i + 1}`]));
const RULES = RULE_IDS.map((id) => {
  const metric = id === 'RCA' ? 'rca' : id.endsWith('RESPONSE') ? 'response' : 'resolution';
  return {
    id, metric, priority: id.startsWith('P2') ? 'P2' : 'P1', calendar: metric === 'rca' ? 'business' : '24x7',
    ...(metric === 'rca' ? { limitBusinessDays: 5 } : { limitMinutes: metric === 'response' ? 60 : 240 }),
    targetBps: 9500, creditBps: CREDIT_BPS[id], clause: CLAUSE[id],
  };
});

// A ticket that breaks exactly one rule, or none.
function ticketBreaking(ruleId, priority, date) {
  const response = ruleId?.endsWith('RESPONSE') ? 90 : 10;
  const resolved = ruleId?.endsWith('RESOLUTION') ? 241 : 200;
  return {
    key: `T-${ruleId ?? priority}`, summary: '', createdAt: instant(date, 0), priority, historyComplete: true,
    events: [
      { at: instant(date, response), type: 'response' },
      { at: instant(date, resolved), type: 'status', to: 'resolved' },
      { at: instant(date + (ruleId === 'RCA' ? 14 : 1), 0), type: 'rca_delivered' },
    ],
  };
}

function expectedMoney(dueIds, capBps, invoice) {
  const cap = share(FEE, capBps);
  let left = cap;
  const rows = dueIds.map((id) => {
    const gross = share(FEE, CREDIT_BPS[id]);
    const due = Math.min(gross, left);
    left -= due;
    return { id, gross, due, credited: 0 };
  });
  const credits = (invoice?.lines ?? []).filter((l) => l.type === 'credit' && l.month === MONTH);
  let spare = 0;
  for (const line of credits) {
    const row = rows.find((x) => CLAUSE[x.id] === line.clause);
    const used = row ? Math.min(Math.abs(line.amountCents), row.due - row.credited) : 0;
    if (row) row.credited += used;
    spare += Math.abs(line.amountCents) - used;
  }
  for (const row of rows) {
    const used = Math.min(spare, row.due - row.credited);
    row.credited += used;
    spare -= used;
  }
  return { rows, spare, cap };
}

const credit = (id, clause, amountCents) => ({ id, month: MONTH, type: 'credit', clause, description: 'Service credit', amountCents });
const labelled = (rows, size) => rows.map((x, i) => credit(`C${i}`, CLAUSE[x.id], (i % 2 ? 1 : -1) * size(x))).filter((l) => l.amountCents !== 0);
// Lines that must be ignored.
const NOISE = [
  { ...credit('N1', '6.1', -999_999), month: '2025-12' },
  { ...credit('N2', '6.1', -999_999), type: 'other' },
  { ...credit('N3', null, FEE), type: 'fee' },
];
const total = (rows) => rows.reduce((n, x) => n + x.due, 0);
const INVOICES = {
  none: () => [],
  exact: (rows) => labelled(rows, (x) => x.due),
  'one cent short': (rows) => labelled(rows, (x) => Math.max(0, x.due - 1)),
  partial: (rows) => labelled(rows, (x) => Math.floor(x.due / 3)),
  excess: (rows) => labelled(rows, (x) => x.due + 1234),
  'excess on the last rule': (rows) => labelled(rows.slice(-1), (x) => x.due + 20_000),
  unlabelled: (rows) => [credit('U1', null, -Math.floor(total(rows) * 0.6)), credit('U2', null, 17)],
  'unlabelled before labelled': (rows) => [credit('U1', null, -20_000), ...labelled(rows.slice(0, 2), (x) => x.due)],
  'unknown clause': (rows) => [credit('U1', '99.9', total(rows) + 5)],
  'missing invoice': null,
};

test('five rules: every mix of due and not due, with caps and invoice credits', () => {
  let cases = 0;
  for (let mask = 0; mask < 32; mask += 1) {
    const dueIds = RULE_IDS.filter((_, i) => mask & (1 << i));
    const tickets = [ticketBreaking(null, 'P1', 5), ticketBreaking(null, 'P2', 5),
      ...dueIds.map((id, i) => ticketBreaking(id, id.startsWith('P2') ? 'P2' : 'P1', 6 + i))];
    for (const capBps of [0, 1, 1000, 1200, 2500, 3934, 10000]) {
      for (const [kind, lines] of Object.entries(INVOICES)) {
        const name = `due ${dueIds.join('+') || 'nothing'}, cap ${capBps}, invoice ${kind}`;
        const invoice = lines && invoiceOf([...NOISE, ...lines(expectedMoney(dueIds, capBps, null).rows)]);
        const want = expectedMoney(dueIds, capBps, invoice);
        const review = reviewMonth({ versions: [contract(RULES, { capBps })], tickets, invoice, month: MONTH, asOf: ASOF });
        assert.deepEqual(review.findings.map((f) => f.ruleId), RULE_IDS, name);

        for (const f of review.findings) {
          const row = want.rows.find((x) => x.id === f.ruleId);
          const where = `${name}, ${f.ruleId}`;
          if (!row) {
            assert.deepEqual([f.result, f.grossCents, f.dueCents, f.creditedCents, f.outstandingCents, f.unverifiedCents, f.suspendedCents],
              ['MET', 0, 0, 0, 0, 0, 0], where);
            continue;
          }
          assert.equal(f.decisiveTicket, `T-${f.ruleId}`, where);
          assert.equal(f.clause, CLAUSE[f.ruleId], where);
          if (!invoice) {
            assert.deepEqual([f.outstandingCents, f.unverifiedCents], [0, row.due], where);
            if (row.due > 0) assert.deepEqual([f.result, f.reason], ['UNVERIFIED', 'INVOICE_MISSING'], where);
            continue;
          }
          const result = row.credited === 0 ? 'CREDIT_DUE' : row.credited >= row.due ? 'ALREADY_CREDITED' : 'PARTLY_CREDITED';
          assert.deepEqual([f.result, f.grossCents, f.dueCents, f.creditedCents, f.outstandingCents, f.unverifiedCents],
            [result, row.gross, row.due, row.credited, row.due - row.credited, 0], where);
          if (row.due === 0) assert.equal(f.capped, true, where);
          if (row.due === row.gross) assert.equal(f.capped, false, where);
          assert.equal(f.creditLineIds.length > 0, row.credited > 0, where);
        }

        const paid = want.rows.reduce((n, x) => n + x.credited, 0);
        const t = review.totals;
        if (invoice) {
          const credits = paid + want.spare;
          assert.equal(t.outstandingCents, Math.max(0, total(want.rows) - credits), name);
          assert.deepEqual([t.dueCents, t.alreadyCreditedCents, t.unmatchedCreditCents, t.unverifiedCents], [total(want.rows), paid, want.spare, 0], name);
        } else {
          assert.deepEqual([t.outstandingCents, t.unverifiedCents], [0, total(want.rows)], name);
        }
        if (dueIds.length) assert.equal(t.capCents, want.cap, name);
        cases += 1;
      }
    }
  }
  assert.equal(cases, 32 * 7 * 10);
});
