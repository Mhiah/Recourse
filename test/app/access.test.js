import test from "node:test";
import assert from "node:assert/strict";
import { world } from "./fakes.js";
import { invoice, realWorld } from "./real.js";

const code = (expected) => (error) => { assert.equal(error.code, expected, error.message); return true; };

const VIEW = [["getReview", { month: "2026-01" }], ["prepareClaim", { month: "2026-01" }], ["listClaims"], ["getClaim", { id: "s-2026-01-0123456789abcdef" }], ["getSetup"], ["getIssue"]];
const ADMIN = [["changeClaim", { id: "s-2026-01-0123456789abcdef", action: "approve" }], ["listPages", { query: "x" }], ["readContract", { pageId: "1" }],
  ["confirmContract", { pageId: "1", pageVersion: 1, sha256: "x" }], ["importInvoice", { csv: "x" }], ["loadSample"]];

test("someone without access to the project gets nothing, and storage is not read", async () => {
  const w = await world();
  await w.call("loadSample");
  w.as("eve");
  for (const [name, payload] of [...VIEW, ...ADMIN]) await assert.rejects(w.call(name, payload), code("FORBIDDEN"), name);
  const context = await w.call("getContext");
  assert.deepEqual(context.permissions, { view: false, approve: false, setup: false });
  assert.deepEqual([context.months, context.customer, context.sample], [[], null, false]);
});

test("a call without a user account is refused", async () => {
  const w = await world();
  for (const [name, payload] of [...VIEW, ...ADMIN]) await assert.rejects(w.call(name, payload, { accountId: undefined }), code("FORBIDDEN"), name);
});

test("a viewer can read and draft, but every administrator function refuses", async () => {
  const w = await world();
  await w.call("loadSample");
  w.as("tom");
  for (const [name, payload] of ADMIN) await assert.rejects(w.call(name, payload), code("NOT_ALLOWED"), name);
  assert.deepEqual((await w.call("getContext")).permissions, { view: true, approve: false, setup: false });
  assert.equal((await w.call("prepareClaim", { month: "2026-01" })).createdBy, "Tom Hale");
});

test("someone who cannot open the contract page does not get its terms, invoices or claims", async () => {
  const w = await realWorld();
  const JAN = { month: "2026-01" };
  w.jira.add({ created: "2026-01-05T09:00:00.000+0000" });
  const { id } = await w.call("prepareClaim", JAN);
  assert.equal((await w.as("tom").call("getReview", JAN)).contractPage, "same");
  assert.equal((await w.call("getClaim", { id })).id, id);
  w.confluence.fail = () => ({ status: 404, data: {} });
  const all = [["getReview", JAN], ["prepareClaim", JAN], ["getClaim", { id }], ["listClaims"]];
  for (const [name, payload] of all) await assert.rejects(w.call(name, payload), code("NO_TERMS"), name);
  for (const name of ["getReviewSummary", "listFindings", "explainFinding", "listMissingEvidence", "draftClaim"]) {
    const out = await w.action(name, { projectKey: "SUP", month: "2026-01", rule: "RCA" });
    assert.deepEqual([Object.keys(out), out.error.code], [["error"], "NO_TERMS"], name);
  }
  assert.equal((await w.as("ada").call("getReview", JAN)).contractPage, "unknown", "an administrator of the project still sees the terms confirmed there");
  w.confluence.fail = () => { throw Object.assign(new Error("x"), { name: "PROXY_ERR", status: 500, errorCode: "DOWN" }); };
  await assert.rejects(w.as("tom").call("getReview", JAN), code("UPSTREAM"), "an outage is not a refusal");
});

test("the project comes from the context, not from what the browser sends", async () => {
  const w = await world();
  await w.call("loadSample");
  await assert.rejects(w.call("getReview", { month: "2026-01", projectId: "10001" }, { extension: { project: { id: "999", key: "OTHER" } } }), code("FORBIDDEN"));
  await assert.rejects(w.call("getSetup", { projectId: "10001" }, { extension: { project: undefined } }), code("BAD_INPUT"));
});

test("an admin logged in as someone else cannot approve, confirm or load", async () => {
  const w = await world();
  await w.call("loadSample");
  const claim = await w.call("prepareClaim", { month: "2026-01" });
  const as = { actorAccountId: "someone-else" };
  await assert.rejects(w.call("changeClaim", { id: claim.id, action: "approve" }, as), code("IMPERSONATED"));
  const page = await w.call("readContract", { pageId: (await w.call("getSetup")).contract.pageId });
  await assert.rejects(w.call("confirmContract", { pageId: page.page.id, pageVersion: page.page.version, sha256: page.sha256 }, as), code("IMPERSONATED"));
  await assert.rejects(w.call("loadSample", {}, as), code("IMPERSONATED"));
  await assert.rejects(w.call("importInvoice", { csv: invoice("Z,2026-01,1,fee,,Fee,1.00,GBP") }, as), code("IMPERSONATED"));
  await assert.rejects(w.call("prepareClaim", { month: "2026-01" }, as), code("IMPERSONATED"));
  assert.equal((await w.action("draftClaim", { projectKey: "SUP", month: "2026-01" }, as)).error.code, "IMPERSONATED");
  assert.deepEqual((await w.call("getContext", {}, as)).permissions, { view: true, approve: false, setup: false });
  assert.equal((await w.call("getClaim", { id: claim.id })).state, "Draft");
});

test("the Forge resolver passes on that an admin is impersonating the user", async () => {
  const { default: Resolver } = (await import("@forge/resolver")).default;
  let bare;
  const plain = new Resolver();
  plain.define("x", ({ context }) => { bare = context; return null; });
  const event = { call: { functionKey: "x", payload: {} }, context: { extension: {} } };
  const runtime = { principal: { accountId: "ada" }, actorAccountId: "admin" };
  await plain.getDefinitions()(event, runtime);
  assert.equal(bare.actorAccountId, undefined, "Forge's resolver still drops it, so the wrapper is needed");
  const { resolverFor } = await import("../../src/forge.js");
  let seen;
  await resolverFor({ x: ({ context }) => { seen = context; return null; } })(event, runtime);
  assert.deepEqual([seen.accountId, seen.actorAccountId], ["ada", "admin"]);
});

test("someone else's sign-in name is never recorded", async () => {
  const w = await world();
  await assert.rejects(w.call("loadSample", {}, { accountId: "ben" }), code("FORBIDDEN"));
});

test("the consent request from Forge is passed on, not turned into an error message", async () => {
  const w = await world();
  w.app.jira = async () => { throw Object.assign(new Error("consent"), { name: "NEEDS_AUTHENTICATION_ERR" }); };
  await assert.rejects(w.raw("getSetup", {}), { name: "NEEDS_AUTHENTICATION_ERR" });
  await assert.rejects(w.action("getReviewSummary", { projectKey: "SUP" }), { name: "NEEDS_AUTHENTICATION_ERR" });
});

test("an unexpected error does not reveal its details", async (t) => {
  t.mock.method(console, "error", () => {});
  const w = await world();
  w.app.jira = async () => { throw new Error("secret detail"); };
  const { error } = await w.raw("getSetup", {});
  assert.equal(error.code, "INTERNAL");
  assert.doesNotMatch(JSON.stringify(error) + JSON.stringify(console.error.mock.calls.map((c) => c.arguments)), /secret detail/);
});

test("the issue panel shows limits for a ticket, and refuses a ticket the user cannot see", async () => {
  const w = await world();
  await w.call("loadSample");
  const [issue] = [...w.jira.issues.values()].filter((i) => i.fields.summary === "Cold store sensors not reporting");
  const extension = { type: "jira:issuePanel", issue: { id: issue.id, key: issue.key } };
  assert.equal((await w.call("getContext", {}, { extension })).view, "issue");
  const shown = await w.call("getIssue", {}, { extension });
  assert.deepEqual([shown.key, shown.sample, shown.timeZone, shown.measurements.length], [issue.key, true, "Europe/London", 3]);
  for (const m of shown.measurements) assert.ok(m.clause && m.ruleId && m.metric && m.priority && m.calendar);
  issue.hiddenFrom = ["tom"];
  await assert.rejects(w.as("tom").call("getIssue", {}, { extension }), code("FORBIDDEN"));
});
