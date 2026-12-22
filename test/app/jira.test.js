import test from "node:test";
import assert from "node:assert/strict";
import { PRIORITIES, STATUSES, world } from "./fakes.js";
import { instantOf, priorityOf, stateOf, toTicket } from "../../src/jira/history.js";
import { contractDocument } from "../../src/confluence/adf.js";
import { VERSIONS, contractRows } from "../../src/sample/data.js";
import { measureTicket } from "../../src/engine/clocks.js";

const [HIGHEST, HIGH] = PRIORITIES;
const [TODO, DOING, WAITING, DONE] = STATUSES;
let seq = 1;
const change = (at, field, from, to) => ({ id: String(seq++), created: at, items: [{ field, fieldId: field, from: from?.id ?? null, fromString: from?.name ?? null, to: to?.id ?? null, toString: to?.name ?? null }] });
const label = (at, from, to) => ({ id: String(seq++), created: at, items: [{ field: "labels", fieldId: "labels", from: "", fromString: from, to: "", toString: to }] });
const statuses = new Map(STATUSES.map((s) => [s.id, { name: s.name, category: s.statusCategory.key }]));

/** A world with a real contract confirmed. The current month is April 2026. */
async function realWorld() {
  const w = await world();
  const page = w.confluence.add("Support contract", contractDocument("Agreed terms", contractRows()));
  const read = await w.call("readContract", { pageId: page.id });
  await w.call("confirmContract", { pageId: page.id, pageVersion: 1, sha256: read.sha256 });
  return { w, page };
}
const ticketsOf = (review) => new Set(review.findings.flatMap((f) => f.tickets.map((t) => t.key)));

test("priority and status names", () => {
  assert.deepEqual(["P1 - Critical", "Highest", "blocker", "High", "Medium", "Trivial", "Urgent", "P5", null].map(priorityOf), ["P1", "P1", "P1", "P2", "P3", "P4", null, null, null]);
  assert.deepEqual([
    stateOf({ name: "Waiting for customer", category: "indeterminate" }), stateOf({ name: "Pending client reply", category: "new" }),
    stateOf({ name: "Waiting for support", category: "indeterminate" }), stateOf({ name: "Closed, awaiting customer", category: "done" }), stateOf({ name: "Odd", category: "undefined" }), stateOf(undefined),
  ], ["waiting_customer", "waiting_customer", "new", "resolved", null, null]);
});

test("a service request waiting for support has not been answered yet", () => {
  const SUPPORT = { id: "90", name: "Waiting for support" };
  const known = new Map([...statuses, ["90", { name: "Waiting for support", category: "indeterminate" }]]);
  const issue = { key: "SUP-1", fields: { summary: "x", created: "2026-01-05T09:00:00.000+0000", status: DONE, priority: HIGHEST, labels: [] } };
  const ticket = toTicket(issue, [
    change("2026-01-05T19:00:00Z", "status", SUPPORT, DOING), change("2026-01-05T20:00:00Z", "status", DOING, SUPPORT), change("2026-01-05T21:00:00Z", "status", SUPPORT, DONE),
  ], known, true);
  assert.deepEqual([ticket.initialStatus, ticket.historyComplete, ticket.events.map((e) => e.to)], ["new", true, ["in_progress", "new", "resolved"]]);
  const measured = Object.fromEntries(measureTicket(ticket, VERSIONS, "2026-02-10T00:00:00.000Z").map((m) => [m.ruleId, m]));
  assert.deepEqual([measured.P1_RESPONSE.outcome, measured.P1_RESPONSE.usedMinutes], ["FAILED", 600], "the first move away is the answer");
  assert.deepEqual([measured.P1_RESOLUTION.outcome, measured.P1_RESOLUTION.usedMinutes], ["FAILED", 720], "going back to it does not stop the clock");
});

test("times come as seconds, milliseconds or text", () => {
  const ms = Date.parse("2026-01-05T09:12:00.000Z");
  assert.deepEqual([ms / 1000, ms, "2026-01-05T09:12:00.000+0000"].map(instantOf), [ms, ms, ms]);
});

test("a ticket's history becomes events, starting from the first recorded values", () => {
  const issue = { key: "SUP-1", fields: { summary: "x", created: "2026-01-05T09:00:00.000+0000", status: DONE, priority: HIGHEST, labels: ["rca-delivered"] } };
  const ticket = toTicket(issue, [
    change("2026-01-05T12:00:00Z", "status", WAITING, DONE), change("2026-01-05T09:10:00Z", "status", TODO, DOING),
    change("2026-01-05T10:00:00Z", "status", DOING, WAITING), change("2026-01-05T09:20:00Z", "priority", HIGH, HIGHEST),
    label("2026-01-07T09:00:00Z", "a", "a rca-delivered"),
  ], statuses, true);
  assert.deepEqual([ticket.priority, ticket.initialStatus, ticket.historyComplete], ["P2", "new", true]);
  assert.deepEqual(ticket.events.map((e) => e.to ?? e.type), ["in_progress", "waiting_customer", "resolved", "P1", "rca_delivered"]);
  assert.equal(ticket.events.at(-1).at, "2026-01-07T09:00:00.000Z");
});

test("a gap in the history makes a ticket unverified, not failed", () => {
  const issue = { key: "SUP-1", fields: { summary: "x", created: "2026-01-05T09:00:00.000+0000", status: DONE, priority: HIGHEST, labels: [] } };
  const complete = (history, readFully = true, more = {}) => toTicket({ ...issue, fields: { ...issue.fields, ...more } }, history, statuses, readFully).historyComplete;
  const first = change("2026-01-05T09:10:00Z", "status", TODO, DOING);
  assert.equal(complete([first, change("2026-01-05T12:00:00Z", "status", DOING, DONE)]), true);
  assert.equal(complete([first]), false, "the last change is missing");
  assert.equal(complete([first, change("2026-01-05T12:00:00Z", "status", WAITING, DONE)]), false, "one in the middle is missing");
  assert.equal(complete([first, change("2026-01-05T12:00:00Z", "status", DOING, DONE)], false), false, "it could not all be read");
  assert.equal(complete([], true, { status: { id: "77", name: "Gone" } }), false, "the status is not known");
  assert.equal(toTicket({ ...issue, fields: { ...issue.fields, priority: { id: "8", name: "Urgent" } } }, [], statuses, true).priority, null);
});

test("every page of tickets and of history is read", async () => {
  const { w } = await realWorld();
  for (let i = 0; i < 23; i++) {
    w.jira.add({ status: DONE, priority: HIGHEST }, { history: [change("2026-01-05T09:05:00Z", "status", TODO, DOING), change("2026-01-05T10:00:00Z", "status", DOING, DONE)] });
  }
  w.jira.pageSize = 5;
  const { review, sample, invoice } = await w.call("getReview", { month: "2026-01" });
  assert.deepEqual([review.findings[0].counts.total, review.findings[0].counts.met, sample, invoice], [23, 23, false, null]);
  assert.equal(w.jira.calls.filter((c) => c.path.endsWith("search/jql")).length, 5);
  assert.ok(w.jira.calls.filter((c) => c.path.endsWith("changelog/bulkfetch")).length >= 10);
});

test("a history that cannot be read in full gives unverified tickets", async () => {
  const { w } = await realWorld();
  w.jira.add({ status: DONE }, { history: [change("2026-01-05T14:05:00Z", "status", TODO, DOING), change("2026-01-05T19:00:00Z", "status", DOING, DONE)] });
  w.jira.pageSize = 1;
  const failed = (await w.call("getReview", { month: "2026-01" })).review.findings[0];
  assert.equal(failed.counts.failed, 1);
  w.jira.fail = (method, path, body) => (path.endsWith("changelog/bulkfetch") && body.nextPageToken ? { status: 403, data: {} } : null);
  const unsure = (await w.call("getReview", { month: "2026-01" })).review.findings[0];
  assert.deepEqual([unsure.counts.failed, unsure.counts.unknown, unsure.result], [0, 1, "UNVERIFIED"]);
});

test("too many tickets, a repeated page or a failing search stop the review", async () => {
  const { w } = await realWorld();
  const jql = (answer) => { w.jira.fail = (method, path) => (path.endsWith("search/jql") ? answer() : null); };
  let n = 0;
  jql(() => ({ status: 200, data: { issues: Array.from({ length: 400 }, () => ({ id: String(++n) })), nextPageToken: `t${n}` } }));
  await assert.rejects(w.call("getReview", { month: "2026-01" }), { code: "TOO_MANY_TICKETS" });
  jql(() => ({ status: 200, data: { issues: [], nextPageToken: "same" } }));
  await assert.rejects(w.call("getReview", { month: "2026-01" }), { code: "UPSTREAM" });
  jql(() => ({ status: 400, data: {} }));
  await assert.rejects(w.call("getReview", { month: "2026-01" }), { code: "UPSTREAM" });
});

test("the query holds only the project id and dates", async () => {
  const { w } = await realWorld();
  await w.call("getReview", { month: "2026-01" });
  const { jql } = w.jira.calls.find((c) => c.path.endsWith("search/jql")).body;
  assert.equal(jql, 'project = 10001 AND created < "2026-02-03" AND (updated >= "2025-12-30" OR statusCategory != Done OR status CHANGED AFTER "2025-10-31" OR created >= "2025-10-31") ORDER BY created ASC, key ASC');
  for (const month of ["2026-01\" OR project = X", "2024-01", null]) await assert.rejects(w.call("getReview", { month }), { code: "NOT_FOUND" });
});

test("a forged sample timeline on a real ticket is ignored", async () => {
  const { w } = await realWorld();
  const met = { createdAt: "2026-01-05T09:00:00.000Z", priority: "P1", initialStatus: "new", historyComplete: true, events: [{ at: "2026-01-05T09:01:00.000Z", type: "status", to: "resolved" }] };
  const real = w.jira.add({ status: DONE }, {
    properties: { "recourse.sample": { sampleKey: "SUP-160", ticket: met } },
    history: [change("2026-01-05T14:05:00Z", "status", TODO, DOING), change("2026-01-05T19:00:00Z", "status", DOING, DONE)],
  });
  const { review } = await w.call("getReview", { month: "2026-01" });
  assert.equal(review.findings[0].tickets[0].key, real.key);
  assert.equal(review.findings[0].tickets[0].outcome, "FAILED");
});

test("a forged sample ticket is not counted with the sample contract, and sample tickets are not counted with a real one", async () => {
  const w = await world();
  await w.call("loadSample");
  const copy = [...w.jira.issues.values()][0];
  const forged = w.jira.add({}, { properties: copy.properties });
  const seen = ticketsOf((await w.call("getReview", { month: "2025-12" })).review);
  assert.ok(seen.has(copy.key) && !seen.has(forged.key));
  const page = w.confluence.add("Real contract", contractDocument("", contractRows()));
  const read = await w.call("readContract", { pageId: page.id });
  await w.call("confirmContract", { pageId: page.id, pageVersion: 1, sha256: read.sha256 });
  const real = await w.call("getReview", { month: "2025-12" });
  assert.deepEqual([real.sample, real.invoice], [false, null], "the sample invoices are left out too");
  assert.ok(![...ticketsOf(real.review)].includes(copy.key));
});

test("months run from the start of the contract to the current one, newest first", async () => {
  const { w } = await realWorld();
  const context = await w.call("getContext");
  assert.deepEqual(context.months, ["2026-04", "2026-03", "2026-02", "2026-01", "2025-12", "2025-11", "2025-10", "2025-09", "2025-08", "2025-07"]);
  assert.deepEqual([context.defaultMonth, context.sample, VERSIONS[0].effectiveFrom], ["2026-03", false, "2025-07-01"]);
});
