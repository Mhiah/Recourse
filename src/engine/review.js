import { EngineError } from "./errors.js";
import { localToUtcMs, parseInstant } from "./calendar.js";
import { mayHideOutcome, measurePrepared, metThenReopened } from "./clocks.js";
import { formatCents, performanceBps, shareOf } from "./money.js";
import { RULE_IDS, prepareVersions, versionAt } from "./versions.js";

export { versionAt };

const isMonth = (m) => typeof m === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);

function monthAfter(month) {
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${String(y + 1).padStart(4, "0")}-01` : `${month.slice(0, 5)}${String(m + 1).padStart(2, "0")}`;
}

const percent = (bps) => `${Math.floor(bps / 100)}.${String(bps % 100).padStart(2, "0")}%`;
const sum = (items, field) => items.reduce((total, item) => total + item[field], 0);

// Versions in force at some moment of the month, each judged in its own zone.
function versionsInMonth(list, month) {
  const next = monthAfter(month);
  return list.filter((p, i) => {
    const tz = p.version.timeZone;
    const from = localToUtcMs(`${month}-01`, "00:00", tz);
    const to = localToUtcMs(`${next}-01`, "00:00", tz);
    return p.startMs < to && (list[i + 1]?.startMs ?? Infinity) > from;
  });
}

function checkInvoice(invoice, currency) {
  if (invoice === null || invoice === undefined) return;
  if (typeof invoice.currency !== "string" || !invoice.currency) throw new EngineError("BAD_INVOICE", "The invoice has no currency");
  if (!Array.isArray(invoice.lines)) throw new EngineError("BAD_INVOICE", "The invoice has no lines");
  if (invoice.currency !== currency) {
    throw new EngineError("CURRENCY_MISMATCH", `The invoice is in ${invoice.currency} but the contract is in ${currency}`);
  }
  const ids = new Set();
  for (const line of invoice.lines) {
    if (!line || typeof line.id !== "string" || !line.id) throw new EngineError("BAD_INVOICE", "An invoice line has no id");
    if ((line.clause ?? null) !== null && typeof line.clause !== "string") {
      throw new EngineError("BAD_INVOICE", `Invoice line ${line.id}: the clause must be text`);
    }
    if (ids.has(line.id)) throw new EngineError("BAD_INVOICE", `Invoice line ${line.id} appears more than once`);
    ids.add(line.id);
    if (!isMonth(line.month)) throw new EngineError("BAD_DATE", `Invoice line ${line.id}: "${line.month}" is not a month`);
    if (!["fee", "credit", "other"].includes(line.type)) {
      throw new EngineError("BAD_INVOICE", `Invoice line ${line.id}: type "${line.type}" is not known`);
    }
    if (!Number.isSafeInteger(line.amountCents)) {
      throw new EngineError("BAD_MONEY", `Invoice line ${line.id}: amount must be whole cents, got ${line.amountCents}`);
    }
  }
}

// Decide a rule from its tickets. Money is worked out afterwards, because the
// cap and the invoice are shared between rules. `reopened` is how many tickets
// had been met in the month and were reopened only after it ended. `hidden`
// holds the keys of tickets that missing evidence may have taken out of the
// month. A credit must stand with all of them put back as met.
function decide(ruleId, tickets, inForce, reopened, hidden) {
  const latest = inForce.findLast((p) => p.rules.has(ruleId));
  const failures = tickets.filter((t) => t.outcome === "FAILED" && !t.suspended);
  const M = tickets.filter((t) => t.outcome === "MET").length;
  const S = tickets.filter((t) => t.outcome === "FAILED" && t.suspended).length;
  const unknown = tickets.filter((t) => t.outcome === "UNKNOWN");
  const Uo = unknown.filter((t) => !t.suspended).length;
  const F = failures.length;
  const U = unknown.length;
  const N = tickets.length;
  const below = (x, target, n = N) => (n - x) * 10000 < target * n;

  let source = latest;
  let result = null;
  let reason = null;
  const firstBelow = (n) => failures.findIndex((f, i) => {
    const p = inForce.find((q) => q.version.id === f.versionId);
    return below(i + 1, p.rules.get(ruleId).targetBps, n);
  });
  const uncertain = U + reopened + hidden.length > 0;
  const creditOf = (p) => shareOf(p.version.monthlyFeeCents, p.rules.get(ruleId).creditBps);
  const index = firstBelow(N + reopened + hidden.length);
  let decisive = index < 0 ? null : failures[index];
  // With evidence missing, the true decisive failure may be an earlier one. If
  // that could have earned less, the amount is not known.
  if (decisive && uncertain) {
    const at = inForce.findIndex((q) => q.version.id === decisive.versionId);
    if (inForce.slice(0, at).some((p) => p.rules.has(ruleId) && creditOf(p) < creditOf(inForce[at]))) decisive = null;
  }
  if (decisive) {
    source = inForce.find((q) => q.version.id === decisive.versionId);
    result = "CREDIT_DUE";
  } else if (uncertain && firstBelow(N) >= 0) {
    result = "UNVERIFIED";
    reason = reopened && firstBelow(N + reopened) < 0 ? "REOPENED_LATER" : "EVIDENCE_MISSING";
  } else {
    const t = latest.rules.get(ruleId).targetBps;
    if (below(F + Uo, t)) result = "UNVERIFIED";
    else if (below(F + S, t)) result = "SUSPENDED";
    else if (below(F + S + U, t)) result = "UNVERIFIED";
    else result = "MET";
    if (result === "UNVERIFIED") reason = "EVIDENCE_MISSING";
    if (result === "SUSPENDED") reason = "CREDITS_SUSPENDED";
  }

  const { version } = source;
  const rule = source.rules.get(ruleId);
  const gross = shareOf(version.monthlyFeeCents, rule.creditBps);
  const steps = [
    { label: "Tickets counted this month", value: `${N}` },
    { label: "Met, failed, failed while credits were suspended, unknown", value: `${M}, ${F}, ${S}, ${U}` },
  ];
  if (N) {
    steps.push({ label: "Performance, giving the supplier the benefit of unknown tickets", value: percent(performanceBps(M + U, N, rule.targetBps)) });
  }
  if (reopened) steps.push({ label: "Met this month, then reopened after it ended", value: `${reopened}` });
  if (hidden.length) steps.push({ label: "Tickets with missing evidence that may belong to this month, treated as met before any credit", value: `${hidden.length}` });
  steps.push({ label: `Target in ${version.label ?? version.id}, clause ${rule.clause}`, value: percent(rule.targetBps) });
  if (decisive) {
    steps.push({ label: "Failure that took the month below target", value: `${decisive.key} at ${decisive.outcomeAt} (failure ${index + 1} of ${F})` });
  }
  return {
    ruleId, metric: rule.metric, priority: rule.priority, result, reason, clause: rule.clause, versionId: version.id,
    counts: { total: N, met: M, failed: F, suspended: S, unknown: U },
    targetBps: rule.targetBps, performanceBps: N ? performanceBps(M + U, N, rule.targetBps) : null,
    creditBps: rule.creditBps, feeCents: version.monthlyFeeCents,
    grossCents: decisive ? gross : 0, dueCents: 0, creditedCents: 0, outstandingCents: 0,
    unverifiedCents: result === "UNVERIFIED" ? gross : 0, suspendedCents: result === "SUSPENDED" ? gross : 0,
    capped: false, decisiveTicket: decisive?.key ?? null, creditLineIds: [], tickets, hiddenTickets: hidden, uncertain, steps,
    capCents: shareOf(version.monthlyFeeCents, version.capBps),
  };
}

// Returns the size of invoice credits that no finding could absorb.
function applyInvoice(due, invoice, month) {
  const credits = invoice.lines
    .filter((l) => l.type === "credit" && l.month === month)
    .map((l) => ({ id: l.id, clause: l.clause?.trim() || null, left: Math.abs(l.amountCents) }))
    // Fixed order, so moving rows around on the invoice changes nothing.
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const apply = (credit, finding) => {
    const amount = Math.min(credit.left, finding.dueCents - finding.creditedCents);
    if (amount <= 0) return;
    credit.left -= amount;
    finding.creditedCents += amount;
    if (!finding.creditLineIds.includes(credit.id)) finding.creditLineIds.push(credit.id);
  };
  for (const c of credits) for (const f of due) if (c.clause !== null && c.clause === f.clause?.trim()) apply(c, f);
  for (const c of credits) for (const f of due) apply(c, f);
  return sum(credits, "left");
}

/** Reviews one month of a contract. See docs/SPEC.md for the full contract. */
export function reviewMonth({ versions, tickets, invoice = null, month, asOf }) {
  if (!isMonth(month)) throw new EngineError("BAD_DATE", `"${month}" is not a month in the form YYYY-MM`);
  const asOfMs = parseInstant(asOf, "asOf");
  const list = prepareVersions(versions);
  const inForce = versionsInMonth(list, month);
  if (!inForce.length) throw new EngineError("NO_VERSION", `No contract version is in force during ${month}`);
  const last = inForce[inForce.length - 1].version;
  const { currency } = last;
  if (inForce.some((p) => p.version.currency !== currency)) {
    throw new EngineError("CURRENCY_MISMATCH", `The contract versions in force during ${month} use different currencies`);
  }
  checkInvoice(invoice, currency);
  if (!Array.isArray(tickets)) throw new EngineError("BAD_TICKET", "The tickets must be a list");

  const byRule = new Map(RULE_IDS.map((id) => [id, []]));
  const reopened = new Map(RULE_IDS.map((id) => [id, 0]));
  const hidden = new Map(RULE_IDS.map((id) => [id, []]));
  const monthEndMs = Math.max(...inForce.map((p) => localToUtcMs(`${monthAfter(month)}-01`, "00:00", p.version.timeZone)));
  const keys = new Set();
  for (const ticket of tickets) {
    if (keys.has(ticket?.key)) throw new EngineError("BAD_TICKET", `Ticket ${ticket.key} appears more than once`);
    keys.add(ticket?.key);
    const counted = new Set();
    for (const m of measurePrepared(ticket, list, asOfMs)) {
      if (m.month !== month) continue;
      counted.add(m.ruleId);
      const { ruleId, metric, month: _, suspension, ...shown } = m;
      if (suspension && m.outcome !== "MET") {
        shown.reason = `${m.reason} Credits were suspended under clause ${suspension.clause}: ${suspension.reason}`;
      }
      byRule.get(ruleId).push(shown);
    }
    if (Date.parse(ticket.createdAt) < monthEndMs) {
      for (const id of RULE_IDS) {
        if (!counted.has(id) && mayHideOutcome(ticket, id === "RCA" ? "rca" : "clock", list, asOfMs)) hidden.get(id).push(ticket.key);
      }
    }
    const movedOut = metThenReopened(ticket, list, asOfMs).find((m) => m.month === month && m.reopenedMonth > month);
    if (movedOut) reopened.set(movedOut.ruleId, reopened.get(movedOut.ruleId) + 1);
  }

  const findings = [];
  for (const ruleId of RULE_IDS) {
    if (!inForce.some((p) => p.rules.has(ruleId))) continue;
    const counted = byRule.get(ruleId);
    counted.sort((a, b) => (a.outcomeAt < b.outcomeAt ? -1 : a.outcomeAt > b.outcomeAt ? 1 : a.key < b.key ? -1 : 1));
    findings.push({ id: `${month}:${ruleId}`, ...decide(ruleId, counted, inForce, reopened.get(ruleId), hidden.get(ruleId).sort()) });
  }

  const due = findings.filter((f) => f.decisiveTicket !== null);
  // With evidence missing, a credit under another version could have set the cap.
  const caps = due.map((f) => f.capCents);
  if (findings.some((f) => f.uncertain)) caps.push(...inForce.map((p) => shareOf(p.version.monthlyFeeCents, p.version.capBps)));
  const capCents = due.length ? Math.min(...caps) : shareOf(last.monthlyFeeCents, last.capBps);
  let capLeft = capCents;
  for (const f of due) {
    f.dueCents = Math.min(f.grossCents, capLeft);
    capLeft -= f.dueCents;
    f.capped = f.dueCents < f.grossCents;
    f.steps.push({ label: `Credit: ${percent(f.creditBps)} of the monthly fee ${formatCents(f.feeCents)} ${currency}, rounded down`, value: `${formatCents(f.grossCents)} ${currency}` });
    if (f.capped) f.steps.push({ label: `Limited by the monthly cap of ${formatCents(capCents)} ${currency}`, value: `${formatCents(f.dueCents)} ${currency}` });
  }

  let unmatchedCreditCents = 0;
  if (invoice) {
    unmatchedCreditCents = applyInvoice(due, invoice, month);
    for (const f of due) {
      f.outstandingCents = f.dueCents - f.creditedCents;
      if (f.creditedCents > 0) f.result = f.outstandingCents > 0 ? "PARTLY_CREDITED" : "ALREADY_CREDITED";
      if (f.dueCents === 0) f.reason = f.capped ? "CAP_REACHED" : "NO_AMOUNT";
      f.steps.push({ label: "Already credited on the invoice", value: `${formatCents(f.creditedCents)} ${currency}` });
      f.steps.push({ label: "Potential credit", value: `${formatCents(f.outstandingCents)} ${currency}` });
    }
  } else {
    for (const f of due) {
      f.result = "UNVERIFIED";
      f.reason = "INVOICE_MISSING";
      f.unverifiedCents = f.dueCents;
      f.grossCents = 0;
      f.dueCents = 0;
      f.steps.push({ label: "No invoice supplied, so any credit already given is unknown. Amount to verify", value: `${formatCents(f.unverifiedCents)} ${currency}` });
    }
  }
  for (const f of findings) {
    delete f.capCents;
    delete f.uncertain;
    if (f.reason === "EVIDENCE_MISSING") f.steps.push({ label: "Missing evidence could change the result. Amount at stake", value: `${formatCents(f.unverifiedCents)} ${currency}` });
    if (f.reason === "REOPENED_LATER") f.steps.push({ label: "Below target only because a met ticket was reopened after the month ended. Amount not claimed", value: `${formatCents(f.unverifiedCents)} ${currency}` });
    if (f.result === "SUSPENDED") f.steps.push({ label: "Below target only because of failures while credits were suspended. Amount not claimable", value: `${formatCents(f.suspendedCents)} ${currency}` });
    f.steps.push({ label: "Result", value: f.result });
  }

  return {
    month, asOf: new Date(asOfMs).toISOString(), currency,
    inProgress: asOfMs < localToUtcMs(`${monthAfter(month)}-01`, "00:00", last.timeZone),
    versionIds: inForce.map((p) => p.version.id),
    findings,
    totals: {
      capCents, grossCents: sum(findings, "grossCents"), dueCents: sum(findings, "dueCents"),
      outstandingCents: sum(findings, "outstandingCents"), alreadyCreditedCents: sum(findings, "creditedCents"),
      unverifiedCents: sum(findings, "unverifiedCents"), suspendedCents: sum(findings, "suspendedCents"), unmatchedCreditCents,
    },
  };
}
