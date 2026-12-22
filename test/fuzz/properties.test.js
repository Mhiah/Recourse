// The rules of test/spec/properties.js, run by fast-check so that a failure is
// reduced to a small case. A case is the seed for makeInput plus the positions
// of the tickets kept, so a report such as
//   {"seed":12,"tickets":[3]}
// is rebuilt with inputFor({ seed: 12, tickets: [3] }).
// FUZZ_RUNS changes the number of cases per rule and FUZZ_SEED the starting point.
// Below the default FUZZ_RUNS, the checks that enough cases had a claim are left out.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { draftClaim, reviewMonth } from '../../src/engine/index.js';
import * as is from '../spec/properties.js';
import { makeInput } from '../spec/generate.js';

const whole = (name, fallback) => {
  const value = Number(process.env[name] || fallback);
  assert.ok(Number.isInteger(value) && value > 0, `${name} must be a whole number above 0`);
  return value;
};
const DEFAULT_RUNS = 2500;
const RUNS = whole('FUZZ_RUNS', DEFAULT_RUNS);
const SEED = whole('FUZZ_SEED', 20260105);

const POSITIONS = Array.from({ length: 12 }, (_, i) => i); // makeInput gives at most 12 tickets
const positions = fc.subarray(POSITIONS);
const seed = fc.integer({ min: 1, max: 1_000_000 });
const cases = fc.record({ seed, tickets: positions });

function inputFor({ seed: from, tickets }) {
  const input = makeInput(from);
  assert.ok(input.tickets.length <= POSITIONS.length, 'makeInput gives more tickets than this file can pick from');
  return { ...input, tickets: input.tickets.filter((_, i) => tickets.includes(i)) };
}

// Sets each target to the performance reached, so the month is only just met and
// one met ticket lost from the count would wrongly turn it into a claim.
function onlyJustMet(input) {
  const counts = new Map(reviewMonth(input).findings.map((f) => [f.ruleId, f.counts]));
  const target = (r) => {
    const { total, failed } = counts.get(r.id) ?? {};
    return total ? Math.floor(((total - failed) * 10000) / total) : r.targetBps;
  };
  return { ...input, versions: input.versions.map((v) => ({ ...v, rules: v.rules.map((r) => ({ ...r, targetBps: target(r) })) })) };
}

// Ways for evidence to go missing. All but the last lose something about a ticket.
const LOSSES = {
  history: (t) => ({ ...t, historyComplete: false }),
  events: (t) => ({ ...t, historyComplete: false, events: [] }),
  firstEvents: (t) => ({ ...t, historyComplete: false, events: t.events.slice(Math.ceil(t.events.length / 2)) }),
  priority: (t) => ({ ...t, priority: null }),
  rootCauseReport: (t) => ({ ...t, events: t.events.filter((e) => !e.type.startsWith('rca_')) }),
  invoice: null,
};

// lostFrom holds positions in the list of tickets kept.
function without(input, { lost, lostFrom }) {
  if (lost === 'invoice') return { ...input, invoice: null };
  return { ...input, tickets: input.tickets.map((t, i) => (lostFrom.includes(i) ? LOSSES[lost](t) : t)) };
}

const rule = (arbitrary, problemsOf) => fc.property(arbitrary, (c) => {
  const problems = problemsOf(c);
  if (problems.length) throw new Error(problems.slice(0, 5).join('; '));
});
// fast-check 5 gives a promise, so every call must be awaited. It keeps the reason
// for a failure in "cause", which the test runner does not always print.
async function holds(arbitrary, problemsOf, numRuns = RUNS) {
  try {
    await fc.assert(rule(arbitrary, problemsOf), { numRuns, seed: SEED });
  } catch (error) {
    throw new Error(`${error.message}\n${error.cause?.message ?? ''}`, { cause: error.cause });
  }
}

// A rule about claims says nothing if hardly any case has a claim.
const enough = (count, what, least = RUNS / 100) => {
  if (RUNS >= DEFAULT_RUNS) assert.ok(count >= least, `only ${count} cases had ${what}`);
};

test('a claim never exceeds the cap', async () => {
  let claims = 0;
  await holds(cases, (c) => {
    const input = inputFor(c);
    const review = reviewMonth(input);
    if (review.totals.outstandingCents > 0) claims += 1;
    return [...is.claimWithinCap(input, review), ...is.claimPlusCreditsWithinCap(input, review)];
  });
  enough(claims, 'a claim');
});

test('missing evidence never creates or raises a claim', async () => {
  const claims = Object.fromEntries(Object.keys(LOSSES).map((k) => [k, 0]));
  const lossy = fc.record({ seed, tickets: positions, lost: fc.constantFrom(...Object.keys(LOSSES)), lostFrom: positions, onlyJust: fc.boolean() });
  await holds(lossy, (c) => {
    const input = c.onlyJust ? onlyJustMet(inputFor(c)) : inputFor(c);
    const less = without(input, c);
    const [before, after] = [reviewMonth(input), reviewMonth(less)];
    if (before.totals.outstandingCents > 0) claims[c.lost] += 1;
    return [...is.noNewFailures(before, after), ...is.claimNotIncreased(before, after), ...is.noClaimWithoutInvoice(less, after)];
  }, RUNS * 4); // the faults this rule guards against show up in few cases
  for (const [lost, count] of Object.entries(claims)) enough(count, `a claim and lost its ${lost}`, 1);
  enough(Object.values(claims).reduce((a, b) => a + b), 'a claim to compare');
});

test('all money is whole cents', async () => {
  await holds(cases, (c) => is.moneyIsWholeCents(reviewMonth(inputFor(c))));
});

test('each amount has a clause, a contract version and a ticket', async () => {
  await holds(cases, (c) => {
    const input = inputFor(c);
    return is.amountsHaveEvidence(input, reviewMonth(input));
  });
});

test('each line of a drafted claim has them too, and the lines add up to a total within the cap', async () => {
  let lines = 0;
  await holds(cases, (c) => {
    const input = inputFor(c);
    const review = reviewMonth(input);
    if (review.inProgress) return [];
    const claim = draftClaim(review);
    lines += claim.lineItems.length;
    const problems = [];
    for (const l of claim.lineItems) {
      const version = input.versions.find((v) => v.id === l.versionId);
      if (!version) problems.push(`${l.findingId}: unknown version ${l.versionId}`);
      else if (!l.clause || version.rules.find((r) => r.id === l.ruleId)?.clause !== l.clause) problems.push(`${l.findingId}: clause ${l.clause} is not in ${l.versionId}`);
      if (!l.failedTickets.length || l.failedTickets.some((k) => !input.tickets.some((t) => t.key === k))) problems.push(`${l.findingId}: no failed ticket, or an unknown one`);
      if (!Number.isSafeInteger(l.amountCents) || l.amountCents <= 0) problems.push(`${l.findingId}: the amount is ${l.amountCents}`);
    }
    const sum = claim.lineItems.reduce((total, l) => total + l.amountCents, 0);
    if (sum !== claim.totalCents) problems.push(`the lines add up to ${sum}, the total says ${claim.totalCents}`);
    if (claim.totalCents > is.expectedCap(input, review)) problems.push(`the claim of ${claim.totalCents} is above the cap`);
    return problems;
  });
  enough(lines, 'a claim line');
});

test('a planted fault is found and reduced to a few tickets', async () => {
  // Claims the unverified amounts, which rule 3 of the engine forbids.
  const faulty = (input) => {
    const review = structuredClone(reviewMonth(input));
    for (const f of review.findings) f.outstandingCents += f.unverifiedCents;
    review.totals.outstandingCents += review.totals.unverifiedCents;
    return review;
  };
  let report;
  try {
    await holds(cases, (c) => {
      const input = inputFor(c);
      return is.claimWithinCap(input, faulty(input));
    }, DEFAULT_RUNS);
  } catch (error) {
    report = error.message;
  }
  assert.ok(report, 'the planted fault was not found');
  const reduced = /Counterexample: \[(\{.*\})\]/.exec(report);
  assert.ok(reduced, `the report has no readable case: ${report}`);
  assert.ok(JSON.parse(reduced[1]).tickets.length <= 2, `reduced only to ${reduced[1]}`);
});
