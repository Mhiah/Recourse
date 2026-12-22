// Pure predicates over review inputs and outputs. Each returns a list of
// problems; an empty list means the property holds. Nothing here calls the
// engine, so any runner can wrap them, for example:
//   fc.property(arb, (input) => claimWithinCap(input, reviewMonth(input)).length === 0)

export const RULE_IDS = ['P1_RESPONSE', 'P2_RESPONSE', 'P1_RESOLUTION', 'P2_RESOLUTION', 'RCA'];
const COUNTED = new Set(['MET', 'FAILED', 'UNKNOWN']);

export const share = (cents, bps) => Number((BigInt(cents) * BigInt(bps)) / 10000n);
const sum = (list, pick) => list.reduce((total, item) => total + pick(item), 0);
const versionOf = (input, id) => input.versions.find((v) => v.id === id);
const byKey = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function invoiceCredits(input) {
  if (!input.invoice) return 0;
  const lines = input.invoice.lines.filter((l) => l.type === 'credit' && l.month === input.month);
  return sum(lines, (l) => Math.abs(l.amountCents));
}

// The smallest cap across the versions that supplied a decisive failure.
export function expectedCap(input, review) {
  const caps = review.findings
    .filter((f) => f.decisiveTicket !== null)
    .map((f) => versionOf(input, f.versionId))
    .map((v) => share(v.monthlyFeeCents, v.capBps));
  return caps.length ? Math.min(...caps) : 0;
}

export function claimWithinCap(input, review) {
  const cap = expectedCap(input, review);
  const problems = [];
  const claimed = sum(review.findings, (f) => f.outstandingCents);
  if (claimed !== review.totals.outstandingCents) problems.push(`findings add up to ${claimed}, total says ${review.totals.outstandingCents}`);
  if (claimed > cap) problems.push(`outstanding ${claimed} is above the cap ${cap}`);
  return problems;
}

export function claimPlusCreditsWithinCap(input, review) {
  const claimed = review.totals.outstandingCents;
  const cap = expectedCap(input, review);
  const credits = invoiceCredits(input);
  if (claimed === 0 || claimed + credits <= cap) return [];
  return [`outstanding ${claimed} + invoice credits ${credits} is above the cap ${cap}`];
}

export function noClaimWithoutInvoice(input, review) {
  return input.invoice === null && review.totals.outstandingCents !== 0
    ? ['money is claimed although no invoice was supplied'] : [];
}

export function amountsHaveEvidence(input, review) {
  const problems = [];
  for (const f of review.findings) {
    const claimable = ['grossCents', 'dueCents', 'outstandingCents'].some((k) => f[k] > 0);
    const invoiceMissing = f.reason === 'INVOICE_MISSING' && f.unverifiedCents > 0;
    if (!claimable && !(f.unverifiedCents > 0) && !(f.suspendedCents > 0)) continue;

    const version = versionOf(input, f.versionId);
    if (!f.clause) problems.push(`${f.id}: amount without a clause`);
    if (!version) problems.push(`${f.id}: amount without a known version`);

    if (claimable || invoiceMissing) {
      const failures = f.tickets.filter((t) => t.outcome === 'FAILED' && !t.suspended);
      if (!failures.length) problems.push(`${f.id}: amount without a failed ticket`);
      if (!failures.some((t) => t.key === f.decisiveTicket)) problems.push(`${f.id}: decisive ticket ${f.decisiveTicket} is not a failed ticket`);
      const rule = version?.rules.find((r) => r.id === f.ruleId);
      if (rule?.clause !== f.clause) problems.push(`${f.id}: clause ${f.clause} is not the clause in version ${f.versionId}`);
    } else if (f.unverifiedCents > 0 && !f.tickets.some((t) => t.outcome === 'UNKNOWN' || t.outcome === 'FAILED')) {
      // Usually an unknown ticket. A failure alone can also lead here when a
      // later version in the same month has a stricter target.
      problems.push(`${f.id}: unverified amount without an unknown or failed ticket`);
    }
    if (f.suspendedCents > 0 && !f.tickets.some((t) => t.outcome === 'FAILED' && t.suspended)) {
      problems.push(`${f.id}: suspended amount without a suspended failure`);
    }
  }
  return problems;
}

export function moneyIsWholeCents(review) {
  const problems = [];
  let seen = 0;
  const walk = (value, path) => {
    if (value === null || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (key.endsWith('Cents')) {
        seen += 1;
        if (!Number.isSafeInteger(child) || child < 0) problems.push(`${path}.${key} is ${child}`);
      } else walk(child, `${path}.${key}`);
    }
  };
  walk(review, 'review');
  if (!seen) problems.push('no money values found');
  return problems;
}

export function countsMatchTickets(review) {
  const problems = [];
  for (const f of review.findings) {
    const c = f.counts;
    const n = (test) => f.tickets.filter(test).length;
    const listed = {
      met: n((t) => t.outcome === 'MET'),
      failed: n((t) => t.outcome === 'FAILED' && !t.suspended),
      suspended: n((t) => t.outcome === 'FAILED' && t.suspended),
      unknown: n((t) => t.outcome === 'UNKNOWN'),
    };
    for (const [name, count] of Object.entries(listed)) {
      if (c[name] !== count) problems.push(`${f.id}: counts.${name} is ${c[name]}, ${count} listed`);
    }
    if (c.total !== c.met + c.failed + c.suspended + c.unknown) problems.push(`${f.id}: counts do not add up to the total`);
  }
  return problems;
}

function failedTickets(review) {
  return new Set(review.findings.flatMap((f) => f.tickets.filter((t) => t.outcome === 'FAILED').map((t) => `${f.ruleId}/${t.key}`)));
}

// before: review with the evidence; after: the same review with some removed.
export function noNewFailures(before, after) {
  const known = failedTickets(before);
  return [...failedTickets(after)].filter((id) => !known.has(id)).map((id) => `${id} became FAILED when evidence was removed`);
}

// Per rule, a claim can only grow with missing evidence if tickets left the
// count (an unknown ticket is dated at creation, so it can move to another
// month) or if another contract version became decisive. This says whether a
// pair of reviews is free of both, so that the amounts can be compared.
export function comparable(input, before, after) {
  return input.versions.length === 1
    && before.findings.every((f, i) => after.findings[i].counts.total >= f.counts.total);
}

export function claimNotIncreased(input, before, after) {
  if (!comparable(input, before, after)) return [];
  const problems = [];
  before.findings.forEach((f, i) => {
    const g = after.findings[i];
    if (g.grossCents > f.grossCents) problems.push(`${f.id}: gross rose from ${f.grossCents} to ${g.grossCents}`);
  });
  if (after.totals.outstandingCents > before.totals.outstandingCents) {
    problems.push(`outstanding rose from ${before.totals.outstandingCents} to ${after.totals.outstandingCents}`);
  }
  return problems;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Results, counts and money, without the lists.
export function sameDecision(a, b) {
  const essence = (r) => ({
    totals: r.totals,
    findings: r.findings.map(({ tickets, steps, decisiveTicket, creditLineIds, ...rest }) => rest),
  });
  return same(essence(a), essence(b)) ? [] : ['results or money changed with the input order'];
}

// Everything, apart from the order in which tickets and line ids are listed.
export function sameReview(a, b) {
  const sorted = (r) => ({
    ...r,
    findings: r.findings.map((f) => ({
      ...f,
      tickets: [...f.tickets].sort((x, y) => byKey(x.key, y.key)),
      creditLineIds: [...f.creditLineIds].sort(byKey),
    })),
  });
  const [x, y] = [sorted(a), sorted(b)];
  if (same(x, y)) return [];
  const problems = [];
  x.findings.forEach((f, i) => {
    for (const key of Object.keys(f)) if (!same(f[key], y.findings[i]?.[key])) problems.push(`${f.id}: ${key} changed with the input order`);
  });
  return problems.length ? problems : ['the review changed with the input order'];
}

// reviews: the same input reviewed for a run of months.
export function oneMonthPerMetric(input, reviews) {
  const problems = [];
  const nullPriority = new Set(input.tickets.filter((t) => t.priority === null).map((t) => t.key));
  const seen = new Map();
  for (const review of reviews) {
    for (const f of review.findings) {
      for (const t of f.tickets) {
        if (!COUNTED.has(t.outcome)) continue;
        const id = `${t.key}/${f.metric}`;
        const places = seen.get(id) ?? [];
        places.push({ month: review.month, ruleId: f.ruleId });
        seen.set(id, places);
      }
    }
  }
  for (const [id, places] of seen) {
    const months = new Set(places.map((p) => p.month));
    if (months.size > 1) problems.push(`${id} is counted in ${[...months].join(' and ')}`);
    // Only a ticket with no known priority may sit under both P1 and P2 rules.
    const rules = new Set(places.map((p) => p.ruleId));
    if (places.length !== rules.size) problems.push(`${id} is counted twice under one rule`);
    if (rules.size > 1 && !nullPriority.has(id.split('/')[0])) problems.push(`${id} is counted under ${[...rules].join(' and ')}`);
  }
  return problems;
}
