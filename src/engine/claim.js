import { createHash } from "node:crypto";
import { EngineError } from "./errors.js";
import { parseInstant } from "./calendar.js";
import { formatCents } from "./money.js";

const RULE_NAMES = {
  P1_RESPONSE: "P1 response time", P2_RESPONSE: "P2 response time",
  P1_RESOLUTION: "P1 resolution time", P2_RESOLUTION: "P2 resolution time", RCA: "Root cause report",
};

const percent = (bps) => `${Math.floor(bps / 100)}.${String(bps % 100).padStart(2, "0")}%`;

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
    dueCents: f.dueCents, creditedCents: f.creditedCents, targetBps: f.targetBps, performanceBps: f.performanceBps,
    failedTickets: f.tickets.filter((t) => t.outcome === "FAILED" && !t.suspended).map((t) => t.key),
  }));
  const { outstandingCents: totalCents } = review.totals;

  const text = [];
  if (!lineItems.length) text.push(`No service credits are outstanding for ${month}.`);
  else {
    text.push(`Service credit claim for ${month}`, "", "Under the contract, the following service credits are due and have not been credited:", "");
    lineItems.forEach((l, i) => {
      text.push(`${i + 1}. ${RULE_NAMES[l.ruleId]}, clause ${l.clause}: ${formatCents(l.amountCents)} ${currency}`);
      text.push(`   Performance was ${percent(l.performanceBps)} against a target of ${percent(l.targetBps)}.`);
      text.push(`   Tickets that missed the limit: ${l.failedTickets.join(", ")}.`);
      if (l.creditedCents > 0) {
        text.push(`   Credit due ${formatCents(l.dueCents)} ${currency}, less ${formatCents(l.creditedCents)} ${currency} already credited.`);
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
  if (claim.totalCents === 0) throw new EngineError("NOTHING_TO_CLAIM", "The claim has nothing outstanding to claim");
  const history = claim.history ?? [];
  const previous = history[history.length - 1];
  if (previous && when < Date.parse(previous.at)) {
    throw new EngineError("BAD_DATE", `The change at ${at} is before the previous one at ${previous.at}`);
  }
  return { ...claim, state: move.to, history: [...history, { action, from: move.from, to: move.to, actor: actor.trim(), at }] };
}

/** JSON with object keys sorted at every level, so equal evidence gives equal text. */
export function canonicalJson(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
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

/** True if the snapshot still matches its hash and, when given, the evidence. */
export function verifySnapshot(snapshot, evidence) {
  if (typeof snapshot?.json !== "string" || hash(snapshot.json) !== snapshot.sha256) return false;
  return evidence === undefined || canonicalJson(evidence) === snapshot.json;
}
