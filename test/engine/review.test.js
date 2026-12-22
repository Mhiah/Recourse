import test from "node:test";
import assert from "node:assert/strict";
import { reviewMonth, versionAt } from "../../src/engine/index.js";
import { failed, invoice, many, met, rule, ticket, unknown, version } from "./fixtures.js";

const go = (tickets, extra = {}) => reviewMonth({
  versions: [version()], tickets, invoice: invoice(), month: "2026-01", asOf: "2026-03-01T00:00:00Z", ...extra,
});
const first = (...args) => go(...args).findings[0];

test("versionAt changes at local midnight", () => {
  const v = [version(), version({ id: "v2", effectiveFrom: "2026-07-01" })];
  assert.equal(versionAt(v, Date.parse("2026-06-30T22:59:59Z")).id, "v1");
  assert.equal(versionAt(v, Date.parse("2026-06-30T23:00:00Z")).id, "v2");
  assert.equal(versionAt(v, 0), null);
});

test("at target is met, below target is a credit", () => {
  assert.equal(first([...many(19, met), failed()]).result, "MET");
  const f = first([...many(18, met), failed()]);
  assert.deepEqual([f.result, f.grossCents, f.outstandingCents, f.performanceBps], ["CREDIT_DUE", 50000, 50000, 9474]);
  assert.deepEqual(f.counts, { total: 19, met: 18, failed: 1, suspended: 0, unknown: 0 });
});

test("no tickets is met", () => {
  const f = first([]);
  assert.deepEqual([f.result, f.performanceBps, f.counts.total], ["MET", null, 0]);
});

test("the decisive failure's version supplies the money", () => {
  const versions = [version({ rules: [rule("P1_RESPONSE", { targetBps: 5000 })] }),
    version({ id: "v2", effectiveFrom: "2026-01-15", monthlyFeeCents: 333333, rules: [rule("P1_RESPONSE", { clause: "7", creditBps: 777 })] })];
  const f = first([met(), met(), met(), failed("2026-01-06"), failed("2026-01-20")], { versions });
  assert.deepEqual([f.versionId, f.clause, f.grossCents, f.targetBps], ["v2", "7", 25899, 9500]);
  assert.equal(f.decisiveTicket, f.tickets.at(-1).key);
  assert.deepEqual(go([], { versions }).versionIds, ["v1", "v2"]);
});

test("missing evidence that could change the result is unverified", () => {
  const f = first([met(), unknown()]);
  assert.deepEqual([f.result, f.reason, f.unverifiedCents, f.grossCents, f.performanceBps], ["UNVERIFIED", "EVIDENCE_MISSING", 50000, 0, 10000]);
  assert.equal(first([...many(19, met), unknown()]).result, "MET");
});

test("failures while credits are suspended give no claim", () => {
  const versions = [version({ suspensions: [{ from: "2026-01-06", to: "2026-01-07", clause: "9", reason: "Move" }] })];
  const f = first([met(), failed("2026-01-06")], { versions });
  assert.deepEqual([f.result, f.suspendedCents, f.outstandingCents, f.counts.suspended, f.tickets[1].suspended], ["SUSPENDED", 50000, 0, 1, true]);
  assert.equal(first([met(), failed("2026-01-08")], { versions }).result, "CREDIT_DUE");
  // Unknown inside the suspension only matters once suspended failures are added.
  assert.equal(first([met(), unknown("2026-01-07")], { versions }).result, "UNVERIFIED");
  assert.equal(first([met(), unknown("2026-01-07"), failed("2026-01-06")], { versions }).result, "SUSPENDED");
});

test("month end: opened on the 31st and due on the 1st counts in the next month", () => {
  const t = [ticket("2026-01-31T23:30:00Z")];
  assert.equal(first(t).counts.total, 0);
  assert.equal(first(t, { month: "2026-02" }).counts.failed, 1);
});

test("month end follows local time", () => {
  const versions = [version({ timeZone: "America/New_York" })];
  const t = [ticket("2026-02-01T03:00:00Z")];
  assert.equal(first(t, { versions }).counts.failed, 1);
  assert.equal(go([], { versions, asOf: "2026-02-01T04:59:59Z" }).inProgress, true);
  assert.equal(go([], { versions, asOf: "2026-02-01T05:00:00Z" }).inProgress, false);
});

const both = [version({ capBps: 700, rules: [rule("RCA"), rule("P2_RESPONSE", { clause: "B" }), rule("P1_RESPONSE", { clause: "A" })] })];
const bothFail = () => [failed(), ticket("2026-01-06T10:00:00Z", [], { priority: "P2" }),
  ticket("2026-01-05T10:00:00Z", [["2026-01-05T10:01:00Z", "status", "resolved"], ["2026-01-05T11:00:00Z", "rca_not_delivered"]])];

test("the monthly cap is shared in rule order", () => {
  const r = go(bothFail(), { versions: both });
  assert.deepEqual(r.findings.map((f) => [f.ruleId, f.dueCents, f.capped, f.result]), [
    ["P1_RESPONSE", 50000, false, "CREDIT_DUE"], ["P2_RESPONSE", 20000, true, "CREDIT_DUE"], ["RCA", 0, true, "CREDIT_DUE"]]);
  assert.deepEqual([r.totals.capCents, r.totals.grossCents, r.totals.dueCents, r.totals.outstandingCents], [70000, 150000, 70000, 70000]);
});

test("invoice credits go to their clause first, then in order", () => {
  const r = go(bothFail(), { versions: both, invoice: invoice(["B", -25000], [null, 10000], ["B", 99, { month: "2026-02" }], ["A", 99, { type: "other" }]) });
  assert.deepEqual(r.findings.map((f) => [f.creditedCents, f.outstandingCents, f.result, f.creditLineIds]), [
    [15000, 35000, "PARTLY_CREDITED", ["L1", "L2"]], [20000, 0, "ALREADY_CREDITED", ["L1"]], [0, 0, "CREDIT_DUE", []]]);
  assert.equal(r.totals.alreadyCreditedCents, 35000);
});

test("the order of invoice lines does not change which lines are used", () => {
  const lines = invoice([null, 40000], [null, 30000], ["B", 5000]);
  const tickets = bothFail();
  const a = go(tickets, { versions: both, invoice: lines });
  const b = go(tickets, { versions: both, invoice: { ...lines, lines: [...lines.lines].reverse() } });
  assert.deepEqual(a, b);
  assert.deepEqual(a.findings.map((f) => f.creditLineIds), [["L1", "L2"], ["L3", "L2"], []]);
});

test("the cap shown when no credit is due is the latest version's", () => {
  const versions = [version(), version({ id: "v2", effectiveFrom: "2026-01-15", capBps: 1000 })];
  assert.equal(go([], { versions }).totals.capCents, 100000);
});

test("credits larger than what is due are reported as unmatched", () => {
  const r = go([failed()], { invoice: invoice(["P1-RESPONSE", -60000]) });
  assert.deepEqual([r.findings[0].result, r.totals.outstandingCents, r.totals.unmatchedCreditCents], ["ALREADY_CREDITED", 0, 10000]);
});

test("no invoice makes a due credit unverified", () => {
  const r = go([failed()], { invoice: null });
  const f = r.findings[0];
  assert.deepEqual([f.result, f.reason, f.outstandingCents, f.unverifiedCents], ["UNVERIFIED", "INVOICE_MISSING", 0, 50000]);
  assert.equal(r.totals.unverifiedCents, 50000);
});

test("the order of tickets and events does not matter", () => {
  const long = ticket("2026-01-05T10:00:00Z", [["2026-01-05T10:20:00Z", "status", "in_progress"], ["2026-01-05T10:30:00Z", "priority", "P2"], ["2026-01-05T10:50:00Z", "status", "resolved"]]);
  const t = [...many(5, met), failed(), failed("2026-01-20"), unknown(), long];
  const turned = [...t].reverse().map((x) => ({ ...x, events: [...x.events].reverse() }));
  assert.deepEqual(go(t), go(turned));
});

test("bad input is refused with a code", () => {
  const code = (c, extra, tickets = []) => assert.throws(() => go(tickets, extra), { name: "EngineError", code: c });
  code("BAD_MONEY", { versions: [version({ monthlyFeeCents: 10.5 })] });
  code("BAD_MONEY", { invoice: invoice([null, 1.5]) });
  code("BAD_DATE", { month: "2026-13" });
  code("BAD_DATE", { asOf: "yesterday" });
  code("BAD_DATE", { versions: [version({ holidays: ["2026-02-30"] })] });
  code("NO_VERSION", { month: "2025-12" });
  code("NO_VERSION", { versions: [] });
  code("DUPLICATE_RULE", { versions: [version({ rules: [rule("RCA"), rule("RCA")] })] });
  code("BAD_TIME_ZONE", { versions: [version({ timeZone: "Mars/Base" })] });
  code("CURRENCY_MISMATCH", { invoice: { ...invoice(), currency: "USD" } });
  const t = met();
  code("BAD_TICKET", {}, [t, t]);
});

test("a thousand months of forty tickets run quickly", () => {
  const versions = [version({ rules: ["P1_RESPONSE", "P1_RESOLUTION", "RCA"].map((id) => rule(id, id === "RCA" ? {} : { calendar: "business" })) })];
  const started = Date.now();
  for (let i = 0; i < 1000; i++) {
    go(many(40, () => ticket("2026-01-05T10:00:00Z", [["2026-01-05T10:20:00Z", "status", "waiting_customer"], ["2026-01-09T10:20:00Z", "status", "resolved"]])), { versions });
  }
  assert.ok(Date.now() - started < 20000);
});
