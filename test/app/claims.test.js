import test from "node:test";
import assert from "node:assert/strict";
import { STATUSES, world } from "./fakes.js";
import { history, invoice, realWorld } from "./real.js";
import { freeze, verifySnapshot } from "../../src/engine/index.js";

const JAN = { month: "2026-01" };
async function loaded() {
  const w = await world();
  await w.call("loadSample");
  return w;
}
/** A real P1 ticket on a day of January, answered and resolved after some minutes. */
function addTicket(w, day, respond, resolve, during = "2") {
  const start = Date.UTC(2026, 0, day, 9);
  const at = (m) => new Date(start + m * 60000).toISOString();
  return w.jira.add({ created: at(0), status: STATUSES[3], labels: ["rca-delivered"] }, { history: history(at(respond), at(resolve), during) });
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
  issue.fields.summary = "Stock system slow overnight";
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
  await assert.rejects(w.as("ben").call("changeClaim", { id: draft.id, action: "approve" }), { code: "TICKETS_HIDDEN" });
});

test("sample tickets that are hidden or deleted make the review incomplete and stop a claim", async () => {
  const w = await loaded();
  assert.deepEqual((await w.call("getReview", JAN)).notices, []);
  const met = issueNamed(w, "VPN refuses every connection");
  met.hiddenFrom = ["ben"];
  w.as("ben");
  assert.match((await w.call("getReview", JAN)).notices[0], /incomplete: 1 sample ticket is hidden/);
  await assert.rejects(w.call("prepareClaim", JAN), { code: "TICKETS_HIDDEN" });
  const { id } = await w.as("ada").call("prepareClaim", JAN);
  await assert.rejects(w.as("ben").call("changeClaim", { id, action: "approve" }), { code: "TICKETS_HIDDEN" });
  assert.equal((await w.as("ada").call("changeClaim", { id, action: "approve" })).state, "Approved");
});

test("a claim made higher by hidden tickets is refused when an earlier draft shows it", async () => {
  const w = await realWorld();
  // 20 tickets, 4 responses missed. The target is 90%, so both credits are due.
  for (let i = 1; i <= 20; i++) addTicket(w, i, i <= 4 ? 60 : 5, i <= 4 ? 300 : 90);
  const { id, totalCents } = await w.call("prepareClaim", JAN);
  assert.equal(totalCents, 150000);
  await w.call("importInvoice", { csv: invoice("CN,2026-01,1,credit,4.1,x,-10.00,GBP") });
  const lower = await w.call("prepareClaim", JAN);
  assert.equal(lower.totalCents, 149000);
  [...w.jira.issues.values()].at(-1).hiddenFrom = ["ben"];
  w.as("ben");
  assert.match((await w.call("getReview", JAN)).notices[0], /only the tickets you can see/);
  await assert.rejects(w.call("changeClaim", { id: lower.id, action: "approve" }), { code: "TICKETS_HIDDEN" });
  await w.call("importInvoice", { csv: invoice("CN,2026-01,1,credit,4.1,x,-5.00,GBP") });
  await assert.rejects(w.call("prepareClaim", JAN), { code: "TICKETS_HIDDEN" }, "higher than an earlier draft that names a hidden ticket");
  assert.notEqual(id, lower.id);
});

test("without the change history a missing report is unverified, and a fault in Jira is an error", async () => {
  const w = await realWorld();
  w.jira.add({ created: "2026-01-05T09:00:00.000+0000", status: STATUSES[3], labels: ["rca-not-delivered"] }, { history: history("2026-01-05T09:05:00Z", "2026-03-20T10:00:00Z") });
  await w.call("importInvoice", { csv: invoice("I,2026-01,1,fee,,x,1.00,GBP") });
  const rca = async () => (await w.call("getReview", JAN)).review.findings.find((f) => f.ruleId === "RCA");
  assert.deepEqual([(await rca()).result, (await rca()).counts.total], ["MET", 0]);
  const broken = (status) => (method, path) => (path.includes("changelog") ? { status, data: {} } : null);
  w.jira.fail = broken(403);
  const unsure = await rca();
  assert.deepEqual([unsure.result, unsure.outstandingCents, unsure.counts.failed], ["UNVERIFIED", 0, 0]);
  await assert.rejects(w.call("prepareClaim", JAN), { code: "NOTHING_TO_CLAIM" });
  w.jira.fail = broken(429);
  await assert.rejects(w.call("getReview", JAN), { code: "BUSY" });
  w.jira.fail = broken(503);
  await assert.rejects(w.call("getReview", JAN), { code: "UPSTREAM" });
});

test("a credit note after the approval stops the claim from being marked as sent, until a person confirms", async () => {
  const w = await loaded();
  const { id } = await w.call("prepareClaim", JAN);
  await w.call("changeClaim", { id, action: "approve" });
  assert.deepEqual((await w.call("getReview", JAN)).claim, { id, state: "Approved" });
  await w.call("importInvoice", { csv: invoice("CN-1,2026-01,1,credit,7.2(a),Credit note,-99000.00,GBP") });
  assert.equal((await w.call("getReview", JAN)).claim.figuresChanged, true);
  assert.match((await w.action("getReviewSummary", { projectKey: "SUP", ...JAN })).claim.warning, /lower than the approved claim/);
  await assert.rejects(w.call("changeClaim", { id, action: "send" }), (e) => e.code === "FIGURES_CHANGED" && /0\.00 GBP outstanding/.test(e.message));
  assert.equal((await w.call("getClaim", { id })).state, "Approved");
  const sent = await w.call("changeClaim", { id, action: "send", confirmed: true });
  assert.deepEqual([sent.state, sent.history.at(-1).note], ["Sent", "Marked as sent without comparing it with today's figures."]);
});

test("a contract that excludes waiting time warns when no status was read as waiting", async () => {
  const w = await realWorld();
  addTicket(w, 5, 5, 90);
  const notices = async () => (await w.call("getReview", JAN)).notices;
  assert.match((await notices())[1], /Counted as the supplier's time: In Progress/);
  addTicket(w, 6, 5, 90, "3");
  assert.equal((await notices()).length, 1);
  STATUSES.push({ id: "95", name: "On hold", statusCategory: { key: "indeterminate" } });
  addTicket(w, 7, 5, 90, "95");
  assert.match((await notices())[1], /not read that way and count as the supplier's time: On hold/);
});

test("a draft whose evidence has changed is said to be out of date, until a new one is made", async () => {
  const w = await loaded();
  assert.equal((await w.call("getReview", JAN)).outdatedDraft, false);
  const { id } = await w.call("prepareClaim", JAN);
  assert.deepEqual([(await w.call("getReview", JAN)).claim.id, (await w.call("getReview", JAN)).outdatedDraft], [id, false]);
  // A credit note arrives, so the draft no longer matches the month.
  await w.call("importInvoice", { csv: invoice("CN-9,2026-01,1,credit,7.2(a),Late credit,-100.00,GBP") });
  const now = await w.call("getReview", JAN);
  assert.deepEqual([now.claim, now.outdatedDraft], [null, true]);
  assert.equal((await w.action("getReviewSummary", { projectKey: "SUP", ...JAN })).claim.state, "Out of date");
  const fresh = await w.call("prepareClaim", JAN);
  assert.notEqual(fresh.id, id);
  assert.equal((await w.call("getReview", JAN)).outdatedDraft, false);
});

test("a running month and a month with nothing owed cannot be claimed", async () => {
  const w = await loaded();
  await assert.rejects(w.call("prepareClaim", { month: "2026-04" }), { code: "MONTH_IN_PROGRESS" });
  await assert.rejects(w.call("prepareClaim", { month: "2025-12" }), { code: "NOTHING_TO_CLAIM" });
  await assert.rejects(w.call("prepareClaim", { month: "2024-01" }), { code: "NOT_FOUND" });
});
