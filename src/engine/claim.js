import { createHash } from "node:crypto";
import { EngineError } from "./errors.js";
import { parseInstant } from "./calendar.js";
import { formatCents, performanceBps } from "./money.js";
import { isClause } from "./text.js";

const RULE_NAMES = {
  P1_RESPONSE: "P1 response time", P2_RESPONSE: "P2 response time",
  P1_RESOLUTION: "P1 resolution time", P2_RESOLUTION: "P2 resolution time", RCA: "Root cause report",
};

const percent = (bps) => `${Math.floor(bps / 100)}.${String(bps % 100).padStart(2, "0")}%`;

const tickets = (n) => `${n} ${n === 1 ? "ticket" : "tickets"}`;

// The performance the claim rests on: only the failures it names count against the supplier.
function performanceLines(l) {
  const { total, failed, suspended, unknown } = l.counts;
  const lines = [`Performance was ${percent(performanceBps(total - failed, total, l.targetBps))} against a target of ${percent(l.targetBps)}: ${failed} of ${tickets(total)} missed the limit.`];
  if (suspended) lines.push(`Another ${tickets(suspended)} missed it while credits were suspended. They are not claimed and are not counted as misses here.`);
  if (unknown) lines.push(`Records are missing for ${tickets(unknown)}. They are not counted as misses here.`);
  return lines;
}

/**
 * Drafts a claim from a finished month. Every figure is copied from the review.
 * With nothing outstanding the draft has no line items, and cannot be approved.
 */
export function draftClaim(review) {
  if (review.inProgress) {
    throw new EngineError("MONTH_IN_PROGRESS", `${review.month} is not finished, so nothing can be claimed for it yet`);
  }
  const { month, currency } = review;
  const lineItems = review.findings.filter((f) => f.outstandingCents > 0).map((f) => ({
    findingId: f.id, ruleId: f.ruleId, clause: f.clause, versionId: f.versionId, amountCents: f.outstandingCents,
    dueCents: f.dueCents, creditedCents: f.creditedCents, targetBps: f.targetBps, performanceBps: f.performanceBps, counts: { ...f.counts },
    failedTickets: f.tickets.filter((t) => t.outcome === "FAILED" && !t.suspended).map((t) => t.key),
  }));
  const { outstandingCents: totalCents } = review.totals;

  const text = [];
  if (!lineItems.length) text.push(`No service credits are outstanding for ${month}.`);
  else {
    text.push(`Service credit claim for ${month}`, "", "We believe the following service credits apply under the contract and do not appear in full on the invoice:", "");
    lineItems.forEach((l, i) => {
      text.push(`${i + 1}. ${RULE_NAMES[l.ruleId]}, clause ${l.clause}: ${formatCents(l.amountCents)} ${currency}`);
      for (const line of performanceLines(l)) text.push(`   ${line}`);
      text.push(`   Tickets that missed the limit: ${l.failedTickets.join(", ")}.`);
      if (l.creditedCents > 0) {
        text.push(`   Credit calculated ${formatCents(l.dueCents)} ${currency}, less ${formatCents(l.creditedCents)} ${currency} already credited.`);
      }
    });
    text.push("", `Total claimed: ${formatCents(totalCents)} ${currency}`);
  }
  return { state: "Draft", month, currency, totalCents, lineItems, text: text.join("\n"), history: [] };
}

const MOVES = {
  approve: { from: "Draft", to: "Approved" },
  send: { from: "Approved", to: "Sent" },
  recover: { from: "Sent", to: "Recovered" },
  dispute: { from: "Sent", to: "Disputed" },
};

const badClaim = (message) => { throw new EngineError("BAD_CLAIM", message); };

// Every amount needs a clause, a version and a ticket, and the total must be their sum.
function checkAmounts({ totalCents, lineItems }) {
  if (totalCents === 0) throw new EngineError("NOTHING_TO_CLAIM", "The claim has nothing outstanding to claim");
  if (!Number.isSafeInteger(totalCents) || totalCents < 0) badClaim("The claim total must be a positive whole number of cents");
  if (!Array.isArray(lineItems) || !lineItems.length) badClaim("The claim has no line items");
  for (const l of lineItems) {
    if (!Number.isSafeInteger(l?.amountCents) || l.amountCents <= 0) badClaim("Every line of a claim needs a positive whole number of cents");
    if (!isClause(l.clause) || !l.versionId || !l.failedTickets?.length) badClaim("Every line of a claim needs a clause, a contract version and a failed ticket");
  }
  if (lineItems.reduce((sum, l) => sum + l.amountCents, 0) !== totalCents) badClaim("The claim total is not the sum of its lines");
}

// What was approved. It may not change afterwards.
const contentHash = ({ month = null, currency = null, totalCents, lineItems, text = null }) => freeze({ month, currency, totalCents, lineItems, text }).sha256;

/**
 * Moves a claim one step and returns a new claim; the old one is not changed.
 * @param {{ state: string, history?: object[], totalCents?: number }} claim
 * @param {"approve"|"send"|"recover"|"dispute"} action
 * @param {string} actor the person responsible, required
 * @param {string} at ISO instant
 */
export function nextState(claim, action, actor, at) {
  if (typeof actor !== "string" || !actor.trim()) {
    throw new EngineError("ACTOR_REQUIRED", "A claim can only be moved by a named person");
  }
  if (!Object.hasOwn(MOVES, action)) throw new EngineError("BAD_ACTION", `"${action}" is not something that can be done to a claim`);
  const when = parseInstant(at, "Time of the change");
  const move = MOVES[action];
  if (claim?.state !== move.from) {
    throw new EngineError("BAD_TRANSITION", `Cannot ${action} a claim that is ${claim?.state}; it must be ${move.from}`);
  }
  checkAmounts(claim);
  const history = claim.history ?? [];
  const contentSha256 = contentHash(claim);
  if (action !== "approve" && claim.approvedSha256 !== contentSha256) {
    badClaim("The claim is not the one that was approved");
  }
  const previous = history[history.length - 1];
  if (previous && when < Date.parse(previous.at)) {
    throw new EngineError("BAD_DATE", `The change at ${at} is before the previous one at ${previous.at}`);
  }
  return { ...claim, approvedSha256: contentSha256, state: move.to, history: [...history, { action, from: move.from, to: move.to, actor: actor.trim(), at }] };
}

/** JSON with object keys sorted at every level, so equal evidence gives equal text. */
export function canonicalJson(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${Array.from(value, (item) => canonicalJson(item)).join(",")}]`;
  const plain = typeof value === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(value));
  if (!plain) throw new EngineError("BAD_EVIDENCE", "Evidence may only hold plain JSON values");
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
}

const hash = (text) => createHash("sha256").update(text, "utf8").digest("hex");

/** Fixes evidence as canonical JSON with its SHA-256. */
export function freeze(evidence) {
  const json = canonicalJson(evidence);
  return Object.freeze({ json, sha256: hash(json) });
}

/**
 * True if the snapshot still matches its hash and, when a second argument is
 * passed, the evidence. Evidence that is undefined or not plain JSON never matches.
 */
export function verifySnapshot(snapshot, ...rest) {
  if (typeof snapshot?.json !== "string" || hash(snapshot.json) !== snapshot.sha256) return false;
  if (!rest.length) return true;
  try {
    return canonicalJson(rest[0]) === snapshot.json;
  } catch (error) {
    if (error instanceof EngineError) return false;
    throw error;
  }
}
