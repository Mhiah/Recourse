import test from "node:test";
import assert from "node:assert/strict";
import { FakeKvs, world } from "./fakes.js";
import { confirmTerms, invoice, realWorld } from "./real.js";
import { contractDocument, contractRowsIn } from "../../src/confluence/adf.js";
import { storageFrom } from "../../src/kvs.js";
import { AS_OF, INVOICES_BY_MONTH, MONTHS, TICKETS_LIST, VERSIONS, contractRows } from "../../src/sample/data.js";
import { parseContractTable, reviewMonth } from "../../src/engine/index.js";
import { REVIEWS } from "../../static/app/src/mock-data.js";

const HEAD = "invoice_id,month,line_id,type,clause,description,amount,currency";
const csv = (...rows) => [HEAD, ...rows].join("\n");
const bare = ({ id, source, ...rest }) => rest;

test("the sample contract table reads back as the sample terms", () => {
  assert.deepEqual(parseContractTable(contractRows()).map(bare), VERSIONS.map(bare));
});

test("the sample gives the same results as the screens, with every result label", () => {
  const labels = new Set();
  for (const month of MONTHS) {
    const review = reviewMonth({ versions: VERSIONS, tickets: TICKETS_LIST, invoice: INVOICES_BY_MONTH[month] ?? null, month, asOf: AS_OF });
    assert.deepEqual(review.findings.map((f) => [f.id, f.result, f.outstandingCents]), REVIEWS[month].findings.map((f) => [f.id, f.result, f.outstandingCents]));
    review.findings.forEach((f) => labels.add(f.result));
  }
  assert.deepEqual([...labels].sort(), ["ALREADY_CREDITED", "CREDIT_DUE", "MET", "PARTLY_CREDITED", "SUSPENDED", "UNVERIFIED"]);
});

test("loading the sample sets up the page, tickets and invoices", async () => {
  const w = await world();
  const setup = await w.call("loadSample");
  assert.equal(setup.sampleLoaded, true);
  assert.deepEqual([setup.contract.confirmedBy, setup.contract.timeZone, setup.contract.pageVersion], ["Ada Okoro", "Europe/London", 1]);
  assert.deepEqual(setup.invoices.map((i) => i.month), ["2026-04", "2026-02", "2026-01", "2025-12"]);
  assert.equal(w.jira.issues.size, TICKETS_LIST.length);
  const bulk = w.jira.calls.filter((c) => c.path.endsWith("issue/bulk"));
  assert.ok(bulk.every((c) => c.body.issueUpdates.length <= 50 && c.body.issueUpdates.every((i) => i.properties[0].key === "recourse.sample")));
  assert.match(JSON.stringify([...w.confluence.pages.values()][0].doc), /"type":"table"/);
  const context = await w.call("getContext");
  assert.deepEqual([context.customer, context.supplier, context.sample, context.defaultMonth], ["Larkmere Foods", "Tidewell IT", true, "2026-01"]);
});

test("pressing twice adds nothing, even at the same time", async () => {
  const w = await world();
  const both = await Promise.all([w.raw("loadSample"), w.raw("loadSample")]);
  assert.deepEqual(both.map((r) => r.ok).sort(), [false, true]);
  assert.equal(both.find((r) => !r.ok).error.code, "BUSY");
  await w.call("loadSample");
  assert.deepEqual([w.jira.issues.size, w.confluence.pages.size], [TICKETS_LIST.length, 1]);
});

test("a run that failed part way carries on with only what is missing", async () => {
  const w = await world();
  w.jira.refuse = (i) => i % 3 === 0;
  await assert.rejects(w.call("loadSample"), (e) => e.code === "SAMPLE_PARTIAL" && /10 of 45/.test(e.message));
  assert.equal((await w.call("getSetup")).sampleLoaded, false);
  assert.deepEqual((await w.call("getContext")).months, []);
  w.jira.refuse = null;
  assert.equal((await w.call("loadSample")).sampleLoaded, true);
  assert.deepEqual([w.jira.issues.size, w.confluence.pages.size], [TICKETS_LIST.length, 1]);
});

test("tickets made just before a lost answer are found again, not made twice", async () => {
  const w = await world();
  w.jira.loseAnswer = true;
  await assert.rejects(w.call("loadSample"), { code: "UPSTREAM" });
  assert.equal(w.jira.issues.size, 15);
  const mine = [...w.jira.issues.values()][0];
  w.as("tom").jira.add({}, { properties: mine.properties });
  w.as("ada");
  await w.call("loadSample");
  assert.equal(w.jira.issues.size, TICKETS_LIST.length + 1);
  const { sample } = await w.app.store.config("10001");
  assert.equal(new Set(Object.values(sample.tickets).map((t) => t.id)).size, TICKETS_LIST.length);
});

test("a lock left by a run that was cut off is taken over", async () => {
  const w = await world();
  await w.app.store.lock("10001", w.time - 120000);
  assert.equal((await w.call("loadSample")).sampleLoaded, true);
});

test("the lock belongs to whoever took it, and an old one is taken over by one caller only", async () => {
  const { app: { store } } = await world();
  const first = await store.lock("1", 0);
  assert.equal(await store.lock("1", 29000), null);
  const taken = (await Promise.all([1, 2, 3].map(() => store.lock("1", 40000)))).filter(Boolean);
  assert.equal(taken.length, 1);
  await store.unlock("1", first);
  assert.equal(await store.lock("1", 41000), null, "the first run may not remove the lock of the second");
  await store.unlock("1", taken[0]);
  assert.ok(await store.lock("1", 42000));
});

test("two invoices imported at once: none is lost without a message", async () => {
  const w = await realWorld();
  const files = ["CN1,2026-01,1,credit,4.1,x,-500.00,GBP", "CN2,2026-01,1,credit,4.1,x,-10.00,GBP"].map((l) => ({ csv: invoice(l) }));
  const both = await Promise.all(files.map((f) => w.raw("importInvoice", f)));
  assert.deepEqual(both.map((r) => r.ok || r.error.code).sort(), ["BUSY", true]);
  await w.call("importInvoice", files[both.findIndex((r) => !r.ok)]);
  const { invoice: stored } = await w.call("getReview", { month: "2026-01" });
  assert.deepEqual(stored.id.split(", ").sort(), ["CN1", "CN2", "FEE"]);
  const [source] = await w.app.store.invoice("10001", "2026-01");
  assert.deepEqual([source.importedBy, source.importedAt], ["Ada Okoro", "2026-04-20T09:00:00.000Z"]);
});

test("a real contract cannot be confirmed while the sample is being added", async () => {
  const w = await world();
  let during;
  w.jira.fail = (method, path) => {
    if (path.includes("createmeta")) during ??= confirmTerms(w).then(() => "saved", (e) => e.code);
    return null;
  };
  await w.call("loadSample");
  assert.equal(await during, "BUSY");
  assert.equal((await w.call("getContext")).sample, true);
});

test("sample tickets from a run that was cut off are never counted with a real contract", async () => {
  for (const lagging of [false, true]) {
    const w = await world();
    w.jira.loseAnswer = true;
    await assert.rejects(w.call("loadSample"), { code: "UPSTREAM" });
    const made = [...w.jira.issues.values()];
    assert.equal(made.length, 15);
    if (lagging) w.jira.fail = (method, path) => (path.endsWith("search/jql") ? { status: 200, data: { issues: [] } } : null);
    await confirmTerms(w);
    w.jira.fail = null;
    // A real ticket by someone else with the same property still counts.
    const real = w.as("tom").jira.add({}, { properties: made[0].properties });
    const { review } = await w.as("ada").call("getReview", { month: "2026-04" });
    const { review: january } = await w.call("getReview", { month: "2026-01" });
    const keys = new Set([review, january].flatMap((r) => r.findings.flatMap((f) => f.tickets.map((t) => t.key))));
    assert.deepEqual([...keys], [real.key]);
  }
});

test("loading stops itself before Forge would, and carries on when called again", async () => {
  const w = await world();
  let left = 25000;
  w.timeLeft = () => left;
  w.jira.fail = (method, path) => { if (path.endsWith("issue/bulk")) left -= 9000; return null; };
  await assert.rejects(w.call("loadSample"), (e) => e.code === "SAMPLE_CONTINUE" && /30 of 45/.test(e.message));
  left = 25000;
  assert.equal((await w.call("loadSample")).sampleLoaded, true);
  assert.equal(w.jira.issues.size, TICKETS_LIST.length);
});

test("editing the property of a sample ticket changes nothing", async () => {
  const w = await world();
  await w.call("loadSample");
  const before = (await w.call("getReview", { month: "2026-01" })).review;
  [...w.jira.issues.values()].forEach((i, n) => { i.properties["recourse.sample"].ticket.events = n % 2 ? [] : 5; });
  assert.deepEqual((await w.call("getReview", { month: "2026-01" })).review, before);
});

test("the sample copes with other issue types and fields", async () => {
  const w = await world();
  w.jira.issueTypes = [{ id: "20", name: "Bug", hierarchyLevel: 0 }, { id: "21", name: "Request", hierarchyLevel: 0 }];
  const [summary, type, project] = w.jira.standardFields();
  w.jira.fields = { 20: [summary, type, project, { fieldId: "customfield_1", name: "Severity", required: true }], 21: [summary, type, project] };
  await w.call("loadSample");
  const sent = w.jira.calls.find((c) => c.path.endsWith("issue/bulk")).body.issueUpdates[0].fields;
  assert.deepEqual([sent.issuetype.id, Object.keys(sent).sort()], ["21", ["issuetype", "project", "summary"]]);

  const stuck = await world();
  stuck.jira.issueTypes = [w.jira.issueTypes[0]];
  stuck.jira.fields = w.jira.fields;
  await assert.rejects(stuck.call("loadSample"), (e) => e.code === "NO_ISSUE_TYPE" && /Severity/.test(e.message));
});

test("the sample page goes to a space that accepts it and never replaces another page", async () => {
  const w = await world();
  w.confluence.spaces.unshift({ id: "4", name: "Locked", type: "global" });
  w.confluence.readOnly.add("4");
  const theirs = w.confluence.add("Tidewell IT support contract (sample, SUP)", contractDocument("Not ours", []));
  await w.call("loadSample");
  assert.equal(w.confluence.pages.size, 2);
  assert.equal(theirs.version.number, 1);
  const off = await world();
  off.confluence.connected = false;
  await assert.rejects(off.call("loadSample"), { code: "NO_CONFLUENCE" });
  assert.equal(off.jira.issues.size, 0);
});

test("a project with a real contract does not take the sample", async () => {
  const w = await world();
  const page = w.confluence.add("Real", contractDocument("", contractRows()));
  const read = await w.call("readContract", { pageId: page.id });
  await w.call("confirmContract", { pageId: page.id, pageVersion: 1, sha256: read.sha256 });
  await assert.rejects(w.call("loadSample"), { code: "REAL_CONTRACT" });
  assert.equal(w.jira.issues.size, 0);
});

test("a page that changed between reading and confirming is refused", async () => {
  const w = await world();
  const page = w.confluence.add("Real", contractDocument("", contractRows()));
  const read = await w.call("readContract", { pageId: page.id });
  assert.deepEqual([read.errors, read.versions.length], [[], 2]);
  assert.equal((await w.call("readContract", { pageId: page.id })).sha256, read.sha256, "ids made up by Confluence do not change the hash");
  const cell = page.doc.content[1].content[6].content[2].content[0].content[0];
  const before = cell.text;
  const confirm = (more) => w.call("confirmContract", { pageId: page.id, pageVersion: read.page.version, sha256: read.sha256, ...more });
  cell.text = "99,000.00"; // same version number, other content
  await assert.rejects(confirm(), { code: "PAGE_CHANGED" });
  cell.text = before;
  w.confluence.edit(page.id, () => {}); // other version number, same content
  await assert.rejects(confirm(), { code: "PAGE_CHANGED" });
  assert.equal((await w.call("getSetup")).contract, null);
  assert.equal((await confirm({ pageVersion: 2 })).contract.pageVersion, 2);
  w.confluence.edit(page.id, () => { cell.text = "1.00"; });
  const { contractPage, versions } = await w.call("getReview", { month: "2026-01" });
  assert.deepEqual([contractPage, versions[0].monthlyFeeCents], ["changed", 4200000], "the confirmed terms are still used");
});

test("problems in the contract table are reported and cannot be confirmed", async () => {
  const w = await world();
  const none = w.confluence.add("Notes", contractDocument("Hello", [["A", "B"], ["1", "2"]]));
  assert.deepEqual((await w.call("readContract", { pageId: none.id })).errors, ["No contract table was found on this page."]);
  const rows = contractRows();
  rows[6] = ["Setting", "Monthly fee", "lots", "", "", ""];
  const bad = w.confluence.add("Bad", contractDocument("", rows));
  const read = await w.call("readContract", { pageId: bad.id });
  assert.match(read.errors[0], /^Row 7:/);
  await assert.rejects(w.call("confirmContract", { pageId: bad.id, pageVersion: 1, sha256: read.sha256 }), { code: "BAD_CONTRACT" });
  await assert.rejects(w.call("readContract", { pageId: "../5" }), { code: "BAD_INPUT" });
  await assert.rejects(w.call("readContract", { pageId: "404404" }), { code: "NO_PAGE" });
});

test("dates, breaks and merged cells in a table", () => {
  const doc = contractDocument("", [["Section", "Item", "Value", "Target", "Credit", "Clause"], ["Version", "First", "x", "", "", ""]]);
  const cells = doc.content[1].content[1].content;
  cells[2].content[0].content = [{ type: "date", attrs: { timestamp: String(Date.parse("2026-01-01")) } }];
  cells[1].content[0].content = [{ type: "text", text: "First" }, { type: "hardBreak" }, { type: "text", text: "terms", marks: [{ type: "strong" }] }];
  assert.deepEqual(contractRowsIn(doc).rows[1].slice(0, 3), ["Version", "First terms", "2026-01-01"]);
  cells[0].attrs.colspan = 2;
  assert.match(contractRowsIn(doc).errors[0], /^Row 2: merged/);
});

test("a page search cannot change the query", async () => {
  const w = await world();
  const { pages } = await w.call("listPages", { query: 'x" or space = "HR' });
  assert.equal(w.confluence.cql, 'type = page and title ~ "x or space HR*" order by lastmodified desc');
  assert.deepEqual(pages, []);
  w.confluence.add("Support contract", contractDocument("", []));
  assert.deepEqual((await w.call("listPages", {})).pages[0], { id: "98314", title: "Support contract", space: "Procurement", version: 1, updatedAt: "2026-01-29T12:00:00.000Z" });
});

test("importing an invoice again replaces it, and another invoice is added beside it", async () => {
  const w = await world();
  await w.call("loadSample");
  const march = async () => (await w.call("getReview", { month: "2026-03" })).invoice;
  assert.equal(await march(), null);
  await w.call("importInvoice", { csv: csv("A,2026-03,1,fee,,Fee,\"44,000.00\",GBP", "A,2026-02,2,credit,7.3(a),Late credit,-10.00,GBP") });
  assert.equal((await march()).lines.length, 1);
  const setup = await w.call("importInvoice", { csv: csv("B,2026-03,1,credit,7.2(a),Credit note,-5.00,GBP") });
  assert.deepEqual(setup.invoices.find((i) => i.month === "2026-03"), { id: "A, B", month: "2026-03", currency: "GBP", lineCount: 2 });
  assert.deepEqual((await march()).lines.map((l) => l.id), ["A/1", "B/1"]);
  await w.call("importInvoice", { csv: csv("A,2026-03,1,fee,,Fee,\"44,000.00\",GBP") });
  const february = (await w.call("getReview", { month: "2026-02" })).invoice;
  assert.deepEqual([february.id, (await march()).lines.length], ["TW-2026-02", 2], "the replaced invoice left February too");
  await assert.rejects(w.call("importInvoice", { csv: "nonsense" }), { code: "BAD_INVOICE_CSV" });
  await assert.rejects(w.call("importInvoice", { csv: csv("C,2026-03,1,fee,,Fee,1.00,EUR") }), { code: "CURRENCY_MISMATCH" });
  await w.call("importInvoice", { csv: csv("D,2026-03,1,other,,x,1.00,GBP", "E,2026-03,2,other,,x,1.00,GBP") });
  await assert.rejects(w.call("importInvoice", { csv: csv("D,2026-03,1,other,,x,1.00,GBP") }), { code: "INVOICE_OVERLAP" });
});

test("storage: write once, page through keys, refuse large values", async () => {
  const kvs = new FakeKvs();
  const storage = storageFrom(kvs, (v) => ({ values: [v] }));
  assert.deepEqual([await storage.create("a:1", { n: 1 }), await storage.create("a:1", { n: 2 }), await storage.get("a:1")], [true, false, { n: 1 }]);
  for (let i = 0; i < 250; i++) await storage.set(`b:${i}`, i);
  assert.equal((await storage.list("b:")).length, 250);
  await assert.rejects(storage.set("c", "x".repeat(210 * 1024)), { code: "TOO_LARGE" });
  kvs.set = async () => { throw new Error("storage is down"); };
  await assert.rejects(storage.create("d", 1), /storage is down/);
});
