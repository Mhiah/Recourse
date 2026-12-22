// The kit in examples/, docs/TRY-YOUR-OWN.md and skills/recourse. It has to work with tickets
// made by hand on any day of January 2027, and give the results the guide describes.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PRIORITIES, STATUSES, world } from "./fakes.js";
import { contractDocument } from "../../src/confluence/adf.js";
import { parseContractTable, parseInvoiceCsv } from "../../src/engine/index.js";

const file = (name) => readFile(new URL(`../../${name}`, import.meta.url), "utf8");
const [csv, html, invoice, guide, skill, manifest] = await Promise.all([
  "examples/contract-table.csv", "examples/contract-table.html", "examples/invoice.csv", "docs/TRY-YOUR-OWN.md", "skills/recourse/SKILL.md", "manifest.yml",
].map(file));

const ROWS = csv.trim().split("\n").map((line) => line.split(","));
const JAN = { month: "2027-01" };
const NOON = "2027-01-14T12:00:00.000Z";
const MIN = 60000;

async function confirm(w, rows = ROWS) {
  const page = w.confluence.add("Example support contract", contractDocument("", rows));
  const read = await w.call("readContract", { pageId: page.id });
  assert.deepEqual(read.errors, []);
  return w.call("confirmContract", { pageId: page.id, pageVersion: read.page.version, sha256: read.sha256 });
}

/** A ticket made at `start`, with [minute, field, from, to] changes. */
function add(w, summary, start, changes = [], priority = PRIORITIES[0]) {
  const all = { status: STATUSES, priority: PRIORITIES };
  const now = { status: STATUSES[0], priority };
  const history = changes.map(([minute, field, from, to], i) => {
    const [a, b] = [from, to].map((id) => all[field].find((x) => x.id === id));
    now[field] = b;
    return { id: String(i + 1), created: start + minute * MIN, items: [{ field, fieldId: field, from, to, fromString: a.name, toString: b.name }] };
  });
  return w.jira.add({ summary, created: new Date(start).toISOString(), ...now }, { history });
}

/** The two tickets of step 4, looked at `after` minutes from the start. */
async function kit(at, { rows, after = 8 } = {}) {
  const w = await world();
  const start = Date.parse(at);
  w.time = start;
  await confirm(w, rows);
  const a = add(w, "Checkout is down", start);
  const b = add(w, "Login page is slow", start + MIN, [[2, "status", "1", "2"], [4, "status", "2", "4"]]);
  w.time = start + after * MIN;
  return { w, a, b };
}

const shown = ({ review }) => review.findings.map((f) => [f.ruleId, f.result, f.performanceBps, f.outstandingCents, f.unverifiedCents]);
const AFTER = [["P1_RESPONSE", "PARTLY_CREDITED", 5000, 30000, 0], ["P1_RESOLUTION", "CREDIT_DUE", 5000, 70000, 0]];

test("the contract is the same in the CSV, the web page and the guide, and the app reads it", () => {
  const inHtml = [...html.matchAll(/<tr>(.*?)<\/tr>/g)].map(([, r]) => [...r.matchAll(/<t[hd]>(.*?)<\/t[hd]>/g)].map((c) => c[1]));
  const table = guide.slice(guide.indexOf("| Section |")).split("\n\n")[0].split("\n").filter((l) => !l.startsWith("|--"));
  assert.deepEqual(inHtml, ROWS);
  assert.deepEqual(table.map((l) => l.split("|").slice(1, -1).map((c) => c.trim())), ROWS);
  const [version, ...others] = parseContractTable(ROWS);
  assert.equal(others.length, 0);
  assert.deepEqual([version.effectiveFrom, version.timeZone, version.monthlyFeeCents, version.capBps], ["2027-01-01", "UTC", 1000000, 1200]);
  assert.deepEqual(version.rules.map((r) => [r.id, r.limitMinutes, r.calendar]), [["P1_RESPONSE", 3, "24x7"], ["P1_RESOLUTION", 6, "24x7"]]);
  assert.deepEqual(parseInvoiceCsv(invoice).lines.map((l) => [l.month, l.type, l.clause, l.amountCents]), [["2027-01", "fee", null, 1000000], ["2027-01", "credit", "4.1", -20000]]);
});

test("a met and a missed result within ten minutes, before and after the invoice", async () => {
  const { w, a, b } = await kit(NOON);
  assert.deepEqual(await w.call("getContext").then((c) => [c.months, c.defaultMonth, c.sample]), [["2027-01"], "2027-01", false]);
  const before = await w.call("getReview", JAN);
  assert.equal(before.review.inProgress, true);
  assert.deepEqual(shown(before), [["P1_RESPONSE", "UNVERIFIED", 5000, 0, 50000], ["P1_RESOLUTION", "UNVERIFIED", 5000, 0, 70000]]);
  for (const f of before.review.findings) {
    assert.equal(f.reason, "INVOICE_MISSING");
    assert.deepEqual(Object.fromEntries(f.tickets.map((t) => [t.key, t.outcome])), { [a.key]: "FAILED", [b.key]: "MET" });
  }
  await w.call("importInvoice", { csv: invoice });
  const after = await w.call("getReview", JAN);
  assert.deepEqual(shown(after), AFTER);
  assert.equal(after.review.findings[1].capped, true);
  assert.deepEqual([after.review.totals.outstandingCents, after.review.totals.alreadyCreditedCents], [100000, 20000]);
  await w.call("importInvoice", { csv: invoice });
  assert.deepEqual(shown(await w.call("getReview", JAN)), AFTER, "the same invoice is replaced, not added");
});

test("the same on every day of January 2027, from the first minute to the last quarter of an hour", async () => {
  for (let day = 1; day <= 31; day++) {
    for (const time of ["00:00", "09:30", "23:45"]) {
      const at = `2027-01-${String(day).padStart(2, "0")}T${time}:00.000Z`;
      const { w } = await kit(at);
      await w.call("importInvoice", { csv: invoice });
      const { defaultMonth } = await w.call("getContext");
      assert.equal(defaultMonth, "2027-01", at);
      assert.deepEqual(shown(await w.call("getReview", { month: defaultMonth })), AFTER, at);
    }
  }
});

test("another month works once the Version date and the invoice month are changed", async () => {
  for (const month of ["2026-12", "2027-02"]) {
    const { w } = await kit(`${month}-10T12:00:00.000Z`, { rows: ROWS.map((r) => r.map((c) => (c === "2027-01-01" ? `${month}-01` : c))) });
    await w.call("importInvoice", { csv: invoice.replaceAll(",2027-01,", `,${month},`) });
    assert.equal((await w.call("getContext")).defaultMonth, month);
    assert.deepEqual(shown(await w.call("getReview", { month })), AFTER);
  }
});

test("a ticket without a known priority is missing evidence, and a move straight to Done is a reply too", async () => {
  const w = await world();
  const start = Date.parse(NOON);
  w.time = start;
  await confirm(w);
  const direct = add(w, "Straight to Done", start, [[2, "status", "1", "4"]]);
  const odd = add(w, "Unknown priority name", start, [], { id: "9", name: "Urgent" });
  const none = add(w, "No priority", start, [], null);
  w.time = start + 8 * MIN;
  const { review } = await w.call("getReview", JAN);
  for (const f of review.findings) {
    assert.deepEqual(Object.fromEntries(f.tickets.map((t) => [t.key, t.outcome])), { [direct.key]: "MET", [odd.key]: "UNKNOWN", [none.key]: "UNKNOWN" });
  }
});

test("the edges the guide warns about: before the contract starts, and a limit that runs out in February", async () => {
  const early = await kit("2026-12-31T20:00:00.000Z");
  assert.deepEqual((await early.w.call("getContext")).months, []);
  const { w } = await kit("2027-01-31T23:55:00.000Z");
  const last = (month) => w.call("getReview", { month }).then(({ review }) => review.findings.map((f) => f.counts.failed));
  assert.deepEqual([await last("2027-01"), await last("2027-02")], [[1, 0], [0, 1]]);
});

test("between the two limits only the response target is missed", async () => {
  const { w, a } = await kit(NOON, { after: 5 });
  const { review } = await w.call("getReview", JAN);
  assert.deepEqual(review.findings.map((f) => [f.counts.met, f.counts.failed]), [[1, 1], [1, 0]]);
  const panel = await w.call("getIssue", {}, { extension: { type: "jira:issuePanel", project: { id: "10001", key: "SUP" }, issue: { id: a.id } } });
  assert.deepEqual(panel.measurements.map((m) => m.outcome), ["FAILED", "PENDING"]);
});

test("what counts: priority, first move out of To Do, and a late finish that changes nothing", async () => {
  const w = await world();
  const start = Date.parse(NOON);
  w.time = start;
  await confirm(w);
  add(w, "High is not in this contract", start, [], PRIORITIES[1]);
  add(w, "Medium is never measured", start, [], PRIORITIES[2]);
  const late = add(w, "Finished late", start, [[7, "status", "1", "4"]]);
  const raised = add(w, "Raised later", start, [[10, "priority", "3", "1"], [12, "status", "1", "2"], [15, "status", "2", "4"]], PRIORITIES[2]);
  w.time = start + 20 * MIN;
  const { review } = await w.call("getReview", JAN);
  for (const f of review.findings) {
    assert.deepEqual(Object.fromEntries(f.tickets.map((t) => [t.key, t.outcome])), { [late.key]: "FAILED", [raised.key]: "MET" });
    assert.equal(f.tickets.find((t) => t.key === raised.key).startAt, "2027-01-14T12:10:00.000Z");
  }
});

test("a comment or another edit is not a reply: only status, priority and label changes are read", async () => {
  const { w } = await kit(NOON);
  await w.call("getReview", JAN);
  assert.deepEqual(w.jira.calls.findLast((c) => c.path.endsWith("changelog/bulkfetch")).body.fieldIds, ["status", "priority", "labels"]);
});

test("no draft while the month runs, then a draft of 1,000.00 once it has ended", async () => {
  const { w, a } = await kit(NOON);
  await w.call("importInvoice", { csv: invoice });
  await assert.rejects(w.call("prepareClaim", JAN), { code: "MONTH_IN_PROGRESS" });
  assert.equal((await w.action("draftClaim", { projectKey: "SUP", ...JAN })).error.code, "MONTH_IN_PROGRESS");
  w.time = Date.parse("2027-01-31T23:59:59.000Z");
  await assert.rejects(w.call("prepareClaim", JAN), { code: "MONTH_IN_PROGRESS" });
  w.time = Date.parse("2027-02-01T00:00:00.000Z");
  const draft = await w.call("prepareClaim", JAN);
  assert.deepEqual([draft.state, draft.totalCents, draft.currency, draft.sample], ["Draft", 100000, "USD", false]);
  assert.ok(draft.text.includes(a.key));
  assert.equal((await w.call("changeClaim", { id: draft.id, action: "approve" })).state, "Approved");
});

test("a project with older tickets can draft for a finished month today", async () => {
  const w = await world();
  w.time = Date.parse(NOON);
  await confirm(w, ROWS.map((r) => r.map((c) => (c === "2027-01-01" ? "2026-12-01" : c))));
  const old = Date.parse("2026-12-10T10:00:00.000Z");
  add(w, "From December", old, [[30, "status", "1", "2"], [60, "status", "2", "4"]]);
  await w.call("importInvoice", { csv: invoice.replaceAll("2027-01", "2026-12") });
  assert.equal((await w.call("getContext")).defaultMonth, "2026-12");
  const draft = await w.call("prepareClaim", { month: "2026-12" });
  assert.deepEqual([draft.state, draft.totalCents], ["Draft", 100000]);
});

test("a wrong cell is named and cannot be confirmed, and the sample cannot be mixed in", async () => {
  const w = await world();
  const page = w.confluence.add("Wrong", contractDocument("", ROWS.map((r) => (r[1] === "P1 response" ? r.with(3, "ninety") : r))));
  const read = await w.call("readContract", { pageId: page.id });
  assert.match(read.errors[0], /^Row 10: /);
  await assert.rejects(w.call("confirmContract", { pageId: page.id, pageVersion: 1, sha256: read.sha256 }), { code: "BAD_CONTRACT" });
  await confirm(w);
  await assert.rejects(w.call("loadSample"), { code: "REAL_CONTRACT" });
});

test("the skill names the tools, inputs, rules and endpoint the app really has", async () => {
  const id = /id: ari:cloud:ecosystem::app\/(\S+)/.exec(manifest)[1];
  assert.ok(skill.includes(`https://mcp.atlassian.com/forge/${id}\``), "skills/recourse/SKILL.md must name the app id in manifest.yml. After forge register, change it there too.");
  assert.match(skill, /^---\nname: recourse\ndescription: .+\n---\n/);
  const block = /rovo:mcp:[\s\S]*?tools:\n((?: {8}- .+\n)+)/.exec(manifest)[1];
  const tools = block.trim().split("\n").map((l) => l.trim().slice(2));
  assert.deepEqual([...skill.matchAll(/^\| `([a-z-]+)` \|/gm)].map((m) => m[1]), tools);

  // The order of calls in the skill, on the kit's own project.
  const { w } = await kit(NOON);
  await w.call("importInvoice", { csv: invoice });
  const summary = await w.action("getReviewSummary", { projectKey: "SUP" });
  assert.deepEqual([summary.month, summary.monthStillRunning, summary.sampleData, summary.potentialCredits], ["2027-01", true, false, "1,000.00 USD"]);
  const findings = await w.action("listFindings", { projectKey: "SUP", month: summary.month });
  const explained = await w.action("explainFinding", { projectKey: "SUP", month: summary.month, rule: summary.results[0].rule });
  const missing = await w.action("listMissingEvidence", { projectKey: "SUP", month: summary.month });
  const returned = JSON.stringify([summary, findings, explained, missing]);
  for (const field of ["monthsAvailable", "potentialCredits", "potentialCredit", "alreadyCredited", "unverified", "suspended", "notices", "sampleData", "monthStillRunning", "contractPageChangedSinceConfirmed", "ticketsNotListed", "openInJira", "unverifiedAmount", "suspendedAmount", "ticketsWithMissingEvidence", "missedTickets", "ticketsMissed", "claim"]) {
    assert.ok(returned.includes(`"${field}":`) && skill.includes(`\`${field}`), field);
  }
  for (const [name, input] of [["getReviewSummary", {}], ["getReviewSummary", { projectKey: "NOPE" }], ["getReviewSummary", { projectKey: "SUP", month: "January" }],
    ["getReviewSummary", { projectKey: "SUP", month: "2025-01" }], ["explainFinding", { projectKey: "SUP", rule: "RCA" }]]) {
    const { error } = await w.action(name, input);
    assert.ok(skill.includes(`| \`${error.code}\` |`), error.code);
  }
});
