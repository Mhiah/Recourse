// Random checks of the rules that must hold for any input.
// FUZZ_CASES and FUZZ_SEED change the size and the starting seed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewMonth } from '../../src/engine/index.js';
import * as is from './properties.js';
import { makeInput, reorder, markIncomplete, eraseHistory, eraseRca, monthsFrom } from './generate.js';

const CASES = Number(process.env.FUZZ_CASES ?? 2000);
const SEED = Number(process.env.FUZZ_SEED ?? 20260105);

function fuzz(check) {
  for (let i = 0; i < CASES; i += 1) {
    const seed = SEED + i;
    const input = makeInput(seed);
    let problems;
    try {
      problems = check(input, seed);
    } catch (error) {
      throw new Error(`seed ${seed}: the engine threw on valid input: ${error.message}`, { cause: error });
    }
    if (problems.length) assert.fail(`seed ${seed}: ${problems.slice(0, 5).join('; ')}`);
  }
}

test('the generator reaches every kind of result', () => {
  const seen = {};
  fuzz((input) => {
    for (const f of reviewMonth(input).findings) {
      const name = f.reason === 'INVOICE_MISSING' ? f.reason : f.result;
      seen[name] = (seen[name] ?? 0) + 1;
    }
    return [];
  });
  for (const name of ['CREDIT_DUE', 'PARTLY_CREDITED', 'ALREADY_CREDITED', 'UNVERIFIED', 'SUSPENDED', 'MET', 'INVOICE_MISSING']) {
    assert.ok(seen[name] >= CASES / 200, `${name} was seen ${seen[name] ?? 0} times in ${CASES} cases`);
  }
});

test('outstanding never exceeds the cap', () => {
  fuzz((input) => is.claimWithinCap(input, reviewMonth(input)));
});

test('outstanding plus credits on the invoice stays within the cap, or nothing is claimed', () => {
  fuzz((input) => {
    const review = reviewMonth(input);
    return [...is.claimPlusCreditsWithinCap(input, review), ...is.noClaimWithoutInvoice(input, review)];
  });
});

test('every amount has a clause, a version and a ticket behind it', () => {
  fuzz((input) => is.amountsHaveEvidence(input, reviewMonth(input)));
});

test('every money value is a safe whole number of cents', () => {
  fuzz((input) => is.moneyIsWholeCents(reviewMonth(input)));
});

test('counts agree with the listed tickets', () => {
  fuzz((input) => is.countsMatchTickets(reviewMonth(input)));
});

test('missing evidence never creates a failure or a larger claim', () => {
  let compared = 0;
  fuzz((input, seed) => {
    const before = reviewMonth(input);
    return [markIncomplete, eraseHistory].flatMap((remove) => {
      const after = reviewMonth(remove(input, seed));
      if (before.totals.outstandingCents > 0) compared += 1;
      return [...is.noNewFailures(before, after), ...is.claimNotIncreased(before, after)];
    });
  });
  assert.ok(compared >= CASES / 100, `only ${compared} claims were compared`);
});

test('removing the root cause report records never creates a failure or a larger claim', () => {
  fuzz((input, seed) => {
    const [before, after] = [reviewMonth(input), reviewMonth(eraseRca(input, seed))];
    return [...is.noNewFailures(before, after), ...is.claimNotIncreased(before, after)];
  });
});

test('input order does not change results or money', () => {
  fuzz((input, seed) => is.sameDecision(reviewMonth(input), reviewMonth(reorder(input, seed))));
});

test('input order does not change the evidence shown', () => {
  fuzz((input, seed) => is.sameReview(reviewMonth(input), reviewMonth(reorder(input, seed))));
});

test('a review does not change its input', () => {
  fuzz((input) => {
    const copy = JSON.stringify(input);
    reviewMonth(input);
    return JSON.stringify(input) === copy ? [] : ['the input was changed'];
  });
});

test('a ticket is counted in at most one month per metric over 14 months', () => {
  let counted = 0;
  fuzz((input) => {
    const months = monthsFrom(input.month, 14);
    // Start a month earlier when the contract already existed.
    if (input.versions[0].effectiveFrom < `${Number(input.month.slice(0, 4)) - 1}${input.month.slice(4)}`) {
      const [y, m] = months[0].split('-').map(Number);
      months.unshift(new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7));
      months.pop();
    }
    const last = months.at(-1);
    const reviews = months.map((month) => reviewMonth({ ...input, month, asOf: `${last}-28T00:00:00.000Z` }));
    counted += reviews.flatMap((r) => r.findings).reduce((n, f) => n + f.counts.total, 0);
    return is.oneMonthPerMetric(input, reviews);
  });
  assert.ok(counted > CASES, `only ${counted} outcomes were counted`);
});
