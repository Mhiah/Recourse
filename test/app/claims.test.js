import test from "node:test";
import assert from "node:assert/strict";
import { world } from "./fakes.js";
import { freeze, verifySnapshot } from "../../src/engine/index.js";

const JAN = { month: "2026-01" };
async function loaded() {
  const w = await world();
  await w.call("loadSample");
  return w;
}
const issueNamed = (w, summary) => [...w.jira.issues.values()].find((i) => i.fields.summary === summary);

test("from an empty project to an approved claim whose evidence can be checked", async () => {
  const w = await world();
  await w.call("loadSample");
  const { contract } = await w.call("getSetup");
  const read = await w.call("readContract", { pageId: contract.pageId });
  await w.call("confirmContract", { pageId: read.page.id, pageVersion: read.page.version, sha256: read.sha256 });
  const { months } = await w.call("getContext");
  const labels = new Set();
  let waited = 0;
  for (const month of months) {
    const { review, sample } = await w.call("getReview", { month });
    assert.equal(sample, true);
    review.findings.forEach((f) => { labels.add(f.result); waited += f.tickets.filter((t) => t.metOnlyBecausePaused).length; });
  }
  assert.equal(labels.size, 6);
  assert.ok(waited > 0, "a ticket is met only because the customer kept it waiting");

  w.as("tom");
  const draft = await w.call("prepareClaim", JAN);
  assert.deepEqual([draft.state, draft.createdBy, draft.history, draft.hiddenTickets], ["Draft", "Tom Hale", [], 0]);
  assert.equal(draft.totalCents, draft.lineItems.reduce((n, l) => n + l.amountCents, 0));
  assert.deepEqual((await w.call("getReview", JAN)).claim, { id: draft.id, state: "Draft" });

  w.as("ada");
  w.time += 60000;
  const approved = await w.call("changeClaim", { id: draft.id, action: "approve", note: null });
  assert.equal(approved.state, "Approved");
  assert.deepEqual(approved.history, [{ action: "approve", from: "Draft", to: "Approved", actor: "Ada Okoro", at: "2026-04-20T09:01:00.000Z" }]);
  const snapshot = await w.app.store.snapshot(draft.id);
  assert.ok(verifySnapshot(snapshot));
  assert.equal(snapshot.sha256, draft.evidenceHash);
  const evidence = JSON.parse(snapshot.json);
  assert.equal(freeze(evidence).sha256, draft.evidenceHash);
  assert.deepEqual([evidence.contract.pageVersion, evidence.invoice.id, evidence.claim.text], [1, "TW-2026-01", draft.text]);

  w.time += 60000;
  await w.call("changeClaim", { id: draft.id, action: "send" });
  const closed = await w.call("changeClaim", { id: draft.id, action: "dispute", note: " They disagree. " });
  assert.deepEqual([closed.state, closed.history.at(-1).note, closed.history.length], ["Disputed", "They disagree.", 3]);
  assert.deepEqual((await w.call("listClaims")).claims.map((c) => [c.id, c.state, c.updatedAt]), [[draft.id, "Disputed", "2026-04-20T09:02:00.000Z"]]);
  assert.equal((await w.call("prepareClaim", JAN)).state, "Disputed", "the month already has its claim");
});

test("the same evidence gives the same draft, at any time and for anyone", async () => {
  const w = await loaded();
  const first = await w.call("prepareClaim", JAN);
  w.time += 86400000;
  const second = await w.as("tom").call("prepareClaim", JAN);
  assert.deepEqual([second.id, second.createdBy], [first.id, "Ada Okoro"]);
  assert.equal((await w.call("listClaims")).claims.length, 1);
});

test("evidence that changed after the draft stops the approval", async () => {
  const w = await loaded();
  const draft = await w.call("prepareClaim", JAN);
  const issue = issueNamed(w, "Stock system unavailable overnight");
  const { events } = issue.properties["recourse.sample"].ticket;
  events[0].at = "2026-01-07T02:33:00.000Z";
  events[1].at = "2026-01-07T02:33:00.000Z";
  await assert.rejects(w.call("changeClaim", { id: draft.id, action: "approve" }), { code: "EVIDENCE_CHANGED" });
  assert.equal((await w.call("getClaim", { id: draft.id })).state, "Draft");
  assert.equal(await w.app.store.snapshot(draft.id), null);
  assert.equal((await w.call("getReview", JAN)).claim, null, "the review offers a new draft");
  const next = await w.call("prepareClaim", JAN);
  assert.notEqual(next.id, draft.id);
  assert.deepEqual((await w.call("listClaims")).claims.map((c) => c.id), [next.id]);
  assert.equal((await w.call("changeClaim", { id: next.id, action: "approve" })).state, "Approved");
  await assert.rejects(w.call("changeClaim", { id: draft.id, action: "approve" }), { code: "EVIDENCE_CHANGED" });
});

test("a new invoice after the draft stops the approval", async () => {
  const w = await loaded();
  const draft = await w.call("prepareClaim", JAN);
  await w.call("importInvoice", { csv: "invoice_id,month,line_id,type,clause,description,amount,currency\nCN-1,2026-01,1,credit,7.2(a),Credit note,-2100.00,GBP" });
  await assert.rejects(w.call("changeClaim", { id: draft.id, action: "approve" }), { code: "EVIDENCE_CHANGED" });
});

test("two people approving at once: one approval is recorded", async () => {
  const w = await loaded();
  const { id } = await w.call("prepareClaim", JAN);
  const both = await Promise.all([1, 2].map(() => w.raw("changeClaim", { id, action: "approve" })));
  assert.deepEqual(both.map((r) => r.ok).sort(), [false, true]);
  assert.equal(both.find((r) => !r.ok).error.code, "BAD_STATE");
  const claim = await w.call("getClaim", { id });
  assert.deepEqual([claim.state, claim.history.length], ["Approved", 1]);
  await assert.rejects(w.call("changeClaim", { id, action: "approve" }), { code: "BAD_STATE" });
  await w.call("changeClaim", { id, action: "send" });
  const ends = await Promise.all(["recover", "dispute"].map((action) => w.raw("changeClaim", { id, action })));
  assert.deepEqual(ends.map((r) => r.ok).sort(), [false, true]);
});

test("steps cannot be skipped or made up", async () => {
  const w = await loaded();
  const { id } = await w.call("prepareClaim", JAN);
  for (const action of ["send", "recover", "dispute"]) await assert.rejects(w.call("changeClaim", { id, action }), { code: "BAD_STATE" });
  for (const action of ["delete", "constructor", undefined]) await assert.rejects(w.call("changeClaim", { id, action }), { code: "BAD_INPUT" });
  await assert.rejects(w.call("changeClaim", { id: "s-2026-01-0000000000000000", action: "approve" }), { code: "NOT_FOUND" });
  assert.equal(await w.call("getClaim", { id: "config:10001" }), null);
});

test("an approval cut off before it was recorded can be made again", async () => {
  const w = await loaded();
  const { id } = await w.call("prepareClaim", JAN);
  const { addMove } = w.app.store;
  w.app.store.addMove = async () => { throw Object.assign(new Error("cut off"), { name: "AppError", code: "UPSTREAM" }); };
  await assert.rejects(w.call("changeClaim", { id, action: "approve" }), { code: "UPSTREAM" });
  assert.equal((await w.call("getClaim", { id })).state, "Draft");
  w.app.store.addMove = addMove;
  assert.equal((await w.call("changeClaim", { id, action: "approve" })).state, "Approved");
});

test("a stored snapshot that was altered is refused", async () => {
  const w = await loaded();
  const { id } = await w.call("prepareClaim", JAN);
  await w.call("changeClaim", { id, action: "approve" });
  const part = w.kvs.data.get(`snapshot:${id}:1`);
  part.text = part.text.replace("Tidewell", "Other").replace("GBP", "USD");
  await assert.rejects(w.app.store.snapshot(id), { code: "SNAPSHOT_DAMAGED" });
});

test("evidence larger than one value is split and put back together", async () => {
  const w = await world();
  const frozen = freeze({ text: `${"a".repeat(59990)}${"\u{1F4C4}\"é".repeat(40000)}` });
  await w.app.store.saveSnapshot("c-2026-01-0123456789abcdef", frozen);
  assert.ok([...w.kvs.data.keys()].length > 3);
  assert.equal((await w.app.store.snapshot("c-2026-01-0123456789abcdef")).json, frozen.json);
  await w.app.store.saveSnapshot("c-2026-01-0123456789abcdef", frozen);
  await assert.rejects(w.app.store.saveSnapshot("c-2026-01-0123456789abcdef", freeze({ text: "other" })), { code: "SNAPSHOT_CONFLICT" });
});

test("tickets a viewer cannot open are not named in a claim", async () => {
  const w = await loaded();
  const draft = await w.call("prepareClaim", JAN);
  const secret = issueNamed(w, "Stock system unavailable overnight");
  assert.ok(draft.text.includes(secret.key));
  await w.call("changeClaim", { id: draft.id, action: "approve", note: `See ${secret.key}, not ${secret.key}9` });
  secret.hiddenFrom = ["tom", "ben"];
  const seen = await w.as("tom").call("getClaim", { id: draft.id });
  assert.doesNotMatch(JSON.stringify(seen), new RegExp(`${secret.key}(?!\\d)`));
  assert.match(seen.text, /\[ticket you cannot see\]/);
  assert.match(seen.history[0].note, new RegExp(`not ${secret.key}9$`));
  assert.deepEqual([seen.hiddenTickets, seen.totalCents], [1, draft.totalCents]);
  assert.equal((await w.as("ada").call("getClaim", { id: draft.id })).text, draft.text);
});

test("someone who cannot see every ticket cannot approve", async () => {
  const w = await loaded();
  const draft = await w.call("prepareClaim", JAN);
  issueNamed(w, "Stock system unavailable overnight").hiddenFrom = ["ben"];
  await assert.rejects(w.as("ben").call("changeClaim", { id: draft.id, action: "approve" }), { code: "EVIDENCE_CHANGED" });
});

test("a running month and a month with nothing owed cannot be claimed", async () => {
  const w = await loaded();
  await assert.rejects(w.call("prepareClaim", { month: "2026-04" }), { code: "MONTH_IN_PROGRESS" });
  await assert.rejects(w.call("prepareClaim", { month: "2025-12" }), { code: "NOTHING_TO_CLAIM" });
  await assert.rejects(w.call("prepareClaim", { month: "2024-01" }), { code: "NOT_FOUND" });
});
