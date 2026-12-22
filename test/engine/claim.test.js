import test from "node:test";
import assert from "node:assert/strict";
import { draftClaim, freeze, nextState, reviewMonth, verifySnapshot } from "../../src/engine/index.js";
import { failed, invoice, rule, ticket, version } from "./fixtures.js";

const AT = "2026-03-01T00:00:00Z";
const review = (extra = {}) => reviewMonth({
  versions: [version({ rules: [rule("P1_RESPONSE"), rule("P2_RESPONSE")] })],
  tickets: [failed(), ticket("2026-01-06T10:00:00Z", [], { priority: "P2" })],
  invoice: invoice(["P2-RESPONSE", -50000], [null, -1]), month: "2026-01", asOf: AT, ...extra,
});

test("a draft holds only outstanding findings, copied from the review", () => {
  const r = review();
  const c = draftClaim(r);
  assert.equal(c.state, "Draft");
  assert.deepEqual(c.lineItems.map((l) => [l.ruleId, l.amountCents]), [["P1_RESPONSE", 49999]]);
  assert.equal(c.totalCents, r.totals.outstandingCents);
  assert.match(c.text, /clause P1-RESPONSE: 499\.99 GBP/);
  assert.match(c.text, new RegExp(r.findings[0].decisiveTicket));
});

test("a month in progress cannot be claimed", () => {
  assert.throws(() => draftClaim(review({ asOf: "2026-01-20T00:00:00Z" })), { code: "MONTH_IN_PROGRESS" });
});

test("nothing outstanding gives an empty draft that cannot be approved", () => {
  const c = draftClaim(review({ invoice: null }));
  assert.deepEqual([c.lineItems, c.totalCents], [[], 0]);
  assert.throws(() => nextState(c, "approve", "ada", AT), { code: "NOTHING_TO_CLAIM" });
});

test("a claim moves one step at a time, with a named person", () => {
  const draft = draftClaim(review());
  const approved = nextState(draft, "approve", "ada", AT);
  const sent = nextState(approved, "send", "ada", AT);
  assert.equal(draft.state, "Draft");
  assert.equal(nextState(sent, "recover", "ada", AT).state, "Recovered");
  const disputed = nextState(sent, "dispute", "bo", AT);
  assert.equal(disputed.state, "Disputed");
  assert.deepEqual(disputed.history.map((h) => [h.from, h.to, h.actor]), [["Draft", "Approved", "ada"], ["Approved", "Sent", "ada"], ["Sent", "Disputed", "bo"]]);
  for (const actor of [undefined, null, "", "  "]) assert.throws(() => nextState(draft, "approve", actor, AT), { code: "ACTOR_REQUIRED" });
  const allowed = { Draft: ["approve"], Approved: ["send"], Sent: ["recover", "dispute"], Recovered: [], Disputed: [] };
  for (const [state, ok] of Object.entries(allowed)) {
    for (const action of ["approve", "send", "recover", "dispute"]) {
      if (!ok.includes(action)) assert.throws(() => nextState({ state }, action, "ada", AT), { code: "BAD_TRANSITION" });
    }
  }
  assert.throws(() => nextState(draft, "delete", "ada", AT), { code: "BAD_ACTION" });
  assert.throws(() => nextState(draft, "approve", "ada", "soon"), { code: "BAD_DATE" });
});

test("a snapshot does not depend on key order and shows tampering", () => {
  const a = freeze({ b: [1, { d: "x", c: null }], a: true });
  assert.equal(a.json, '{"a":true,"b":[1,{"c":null,"d":"x"}]}');
  assert.equal(a.sha256, freeze({ a: true, b: [1, { c: null, d: "x" }] }).sha256);
  assert.match(a.sha256, /^[0-9a-f]{64}$/);
  assert.equal(verifySnapshot(a), true);
  assert.equal(verifySnapshot({ ...a, json: a.json.replace("1", "2") }), false);
  assert.equal(verifySnapshot(a, { a: true }), false);
  assert.throws(() => freeze({ x: NaN }), { code: "BAD_EVIDENCE" });
  assert.equal(verifySnapshot(freeze(review())), true);
});
