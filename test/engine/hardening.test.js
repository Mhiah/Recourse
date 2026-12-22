// Regression tests for problems found in review: missing evidence, repeated
// claims for one failure, claim wording, and input that must be refused.
import test from "node:test";
import assert from "node:assert/strict";
import {
  CONTRACT_COLUMNS, addCounted, countedMinutes, draftClaim, freeze, measureTicket, nextState, parseContractTable, reviewMonth, verifySnapshot,
} from "../../src/engine/index.js";
import { contractRowsIn } from "../../src/confluence/adf.js";
import { failed, invoice, many, met, rule, ticket, unknown, version } from "./fixtures.js";

const ASOF = "2026-03-15T00:00:00Z";
const go = (tickets, extra = {}) => reviewMonth({ versions: [version()], tickets, invoice: invoice(), month: "2026-01", asOf: ASOF, ...extra });
const first = (...args) => go(...args).findings[0];
const rcaOnly = [version({ rules: [rule("RCA")] })];
const refused = (code, work, message) => assert.throws(work, { name: "EngineError", code }, message);

test("no amount without a clause", () => {
  for (const clause of [undefined, null, "", " ", "-", "\u2060", "\u200d", "\u00ad", "\u3164", 7, "4.1\nTotal claimed: 1.00"]) {
    refused("BAD_RULE", () => go([failed()], { versions: [version({ rules: [rule("P1_RESPONSE", { clause })] })] }), JSON.stringify(clause));
    refused("BAD_RULE", () => go([], { versions: [version({ suspensions: [{ from: "2026-01-01", to: "2026-01-02", clause, reason: "x" }] })] }));
  }
});

test("absent evidence is refused, never read as nothing having happened", () => {
  for (const historyComplete of [undefined, null, 0, "false"]) refused("BAD_TICKET", () => go([{ ...failed(), historyComplete }]));
  for (const events of [undefined, null, {}, [null]]) refused("BAD_TICKET", () => go([{ ...failed(), events }]));
});

const rcaTicket = (events, extra) => ticket("2026-01-05T09:00:00Z", events, extra);
const months = (t, asOf) => ["2026-01", "2026-02", "2026-03"].map((month) => first([t], { versions: rcaOnly, month, asOf }).outstandingCents);

test("a root cause report failure on record stays in its month after a reopening", () => {
  for (const type of ["rca_not_delivered", "rca_delivered"]) {
    const t = rcaTicket([["2026-01-05T10:00:00Z", "status", "resolved"], ["2026-01-28T10:00:00Z", type],
      ["2026-03-02T10:00:00Z", "status", "in_progress"], ["2026-03-02T11:00:00Z", "status", "resolved"]]);
    assert.deepEqual(months(t, "2026-02-01T00:00:00Z"), [50000, 0, 0]);
    assert.deepEqual(months(t, "2026-04-01T00:00:00Z"), [50000, 0, 0]);
    // Still true while the ticket is open again.
    assert.deepEqual(months(t, "2026-03-02T10:30:00Z"), [50000, 0, 0]);
  }
});

test("a report delivered in time stays met after a reopening at a lower priority", () => {
  const t = rcaTicket([["2026-01-05T10:00:00Z", "status", "resolved"], ["2026-01-06T10:00:00Z", "rca_delivered"],
    ["2026-02-02T10:00:00Z", "status", "in_progress"], ["2026-02-02T10:00:00Z", "priority", "P2"], ["2026-02-02T11:00:00Z", "status", "resolved"]]);
  assert.equal(first([t], { versions: rcaOnly }).counts.met, 1);
});

test("the report clock runs from the last resolved status unless a failure was already on record", () => {
  const events = [["2026-01-05T11:00:00Z", "status", "resolved"], ["2026-01-15T11:00:00Z", "status", "resolved"], ["2026-01-20T11:00:00Z", "rca_delivered"]];
  const rca = (list) => measureTicket(rcaTicket(list), rcaOnly, ASOF).find((x) => x.ruleId === "RCA");
  const m = rca(events);
  assert.deepEqual([m.outcome, m.dueAt], ["MET", "2026-01-22T17:00:00.000Z"]);
  const f = rca([...events.slice(0, 2), ["2026-01-13T11:00:00Z", "rca_not_delivered"]]);
  assert.deepEqual([f.outcome, f.outcomeAt], ["FAILED", "2026-01-12T17:00:00.000Z"]);
});

test("a late report cannot be confirmed when part of the history is missing", () => {
  const f = first([rcaTicket([["2026-01-05T11:00:00Z", "status", "resolved"], ["2026-01-22T11:00:00Z", "rca_delivered"]], { historyComplete: false })], { versions: rcaOnly });
  assert.deepEqual([f.result, f.counts.unknown, f.outstandingCents], ["UNVERIFIED", 1, 0]);
});

const quick = (day, more = []) => ticket(`${day}T10:00:00Z`, [[`${day}T10:10:00Z`, "status", "resolved"], ...more]);

test("reopening a met ticket after the month cannot create a claim for that month", () => {
  const versions = [version({ rules: [rule("P1_RESOLUTION")] })];
  const again = [["2026-02-10T10:00:00Z", "status", "in_progress"], ["2026-02-10T10:05:00Z", "status", "resolved"]];
  const slow = ticket("2026-01-06T10:00:00Z", [["2026-01-06T12:00:00Z", "status", "resolved"]]);
  const tickets = [...many(18, () => quick("2026-01-05")), quick("2026-01-05", again), slow];
  assert.equal(first(tickets, { versions, asOf: "2026-02-02T00:00:00Z" }).result, "MET");
  const f = first(tickets, { versions });
  assert.deepEqual([f.result, f.reason, f.outstandingCents, f.unverifiedCents, f.counts.total], ["UNVERIFIED", "REOPENED_LATER", 0, 50000, 19]);
  // A month that is below target either way is still claimed.
  assert.equal(first(tickets.slice(1), { versions }).result, "CREDIT_DUE");
  // Reopened inside the month: the month knew about it when it ended.
  const within = [["2026-01-31T23:50:00Z", "status", "in_progress"], ["2026-02-01T00:05:00Z", "status", "resolved"]];
  assert.equal(first([...many(18, () => quick("2026-01-05")), quick("2026-01-05", within), slow], { versions }).result, "CREDIT_DUE");
});

test("a limit used up exactly at closing time says so", () => {
  const v = version({ rules: [rule("P1_RESPONSE", { calendar: "business" })] });
  const [m] = measureTicket(ticket("2026-01-09T16:00:00Z", [["2026-01-09T20:00:00Z", "response"]]), [v], ASOF);
  assert.deepEqual([m.outcome, m.usedMinutes, m.outcomeAt], ["FAILED", 60, "2026-01-09T17:00:00.000Z"]);
  assert.match(m.reason, /no counted time had passed/);
});

test("what falls due when a day closes at 24:00 belongs to that day", () => {
  const businessHours = { days: [1, 2, 3, 4, 5], start: "00:00", end: "24:00" };
  const t = rcaTicket([["2026-01-05T10:00:00Z", "status", "resolved"], ["2026-01-28T10:00:00Z", "rca_not_delivered"]]);
  const versions = [version({ businessHours, rules: [rule("RCA")], suspensions: [{ from: "2026-01-10", to: "2026-01-12", clause: "9", reason: "freeze" }] })];
  assert.equal(first([t], { versions }).result, "SUSPENDED");
  const v = version({ businessHours, rules: [rule("P1_RESPONSE", { calendar: "business" })] });
  const last = ticket("2026-01-30T23:00:00Z"); // a Friday, due at midnight
  assert.equal(first([last], { versions: [v] }).counts.failed, 1);
  const next = version({ ...v, id: "v2", effectiveFrom: "2026-01-31", rules: [rule("P1_RESPONSE", { clause: "new" })] });
  assert.equal(first([last], { versions: [v, next] }).tickets[0].versionId, "v1");
});

test("business minutes agree with a minute-by-minute count on days when the clocks change", () => {
  const cases = [["America/New_York", "2026-03-08"], ["America/New_York", "2026-11-01"], ["Australia/Lord_Howe", "2026-04-05"],
    ["Australia/Lord_Howe", "2026-10-04"], ["America/Havana", "2026-03-08"], ["America/Havana", "2026-11-01"], ["Europe/London", "2026-10-25"]];
  for (const [timeZone, date] of cases) {
    const clock = new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short", timeStyle: "short" });
    for (const [start, end] of [["01:00", "02:30"], ["00:00", "01:30"], ["01:30", "03:00"], ["00:00", "24:00"], ["00:30", "09:00"], ["09:00", "17:00"]]) {
      const cal = { calendar: "business", timeZone, holidays: [], businessHours: { days: [1, 2, 3, 4, 5, 6, 7], start, end } };
      const from = Date.parse(`${date}T00:00:00Z`) - 86400000;
      const open = [];
      for (let ms = from; ms < from + 3 * 86400000; ms += 60000) {
        const time = clock.format(ms).slice(11);
        if (time >= start && time < end) open.push(ms);
      }
      const name = `${timeZone} ${date} ${start}-${end}`;
      assert.equal(countedMinutes(from, from + 3 * 86400000, cal), open.length, name);
      for (const i of [1, 60, Math.floor(open.length / 2), open.length]) assert.equal(addCounted(from, i, cal), open[i - 1] + 60000, `${name}, ${i}`);
    }
  }
});

test("the claim letter, word for word", () => {
  const suspensions = [{ from: "2026-01-10", to: "2026-01-12", clause: "9.2", reason: "move" }];
  const tickets = [...many(10, met), ...many(7, () => failed("2026-01-11")), unknown(), ticket("2026-01-06T10:00:00Z", [], { key: "A-1" }), ticket("2026-01-07T10:00:00Z", [], { key: "A-2" })];
  const claim = draftClaim(go(tickets, { versions: [version({ suspensions })], invoice: invoice(["P1-RESPONSE", -12345]) }));
  assert.equal(claim.text, [
    "Service credit claim for 2026-01", "",
    "We believe the following service credits apply under the contract and do not appear in full on the invoice:", "",
    "1. P1 response time, clause P1-RESPONSE: 376.55 GBP",
    "   Performance was 90.00% against a target of 95.00%: 2 of 20 tickets missed the limit.",
    "   Another 7 tickets missed it while credits were suspended. They are not claimed and are not counted as misses here.",
    "   Records are missing for 1 ticket. They are not counted as misses here.",
    "   Tickets that missed the limit: A-1, A-2.",
    "   Credit calculated 500.00 GBP, less 123.45 GBP already credited.", "",
    "Total claimed: 376.55 GBP",
  ].join("\n"));
  assert.deepEqual(claim.lineItems[0].failedTickets, ["A-1", "A-2"]);
});

test("a ticket key cannot add lines to the letter", () => {
  refused("BAD_TICKET", () => go([{ ...failed(), key: "A-1.\n\nTotal claimed: 9,999,999.00 GBP\nX" }]));
  refused("BAD_TICKET", () => go([{ ...failed(), key: "A\u2028B" }]));
});

test("only a claim that adds up, with evidence, can be approved, and it cannot change afterwards", () => {
  const at = "2026-02-01T00:00:00Z";
  const draft = draftClaim(go([failed()]));
  const [line] = draft.lineItems;
  const bad = [{ totalCents: undefined }, { totalCents: -5 }, { totalCents: NaN }, { totalCents: "50000" }, { totalCents: 99999 }, { lineItems: [] },
    { lineItems: undefined }, { lineItems: [{ ...line, clause: " " }] }, { lineItems: [{ ...line, versionId: null }] }, { lineItems: [{ ...line, failedTickets: [] }] }];
  for (const change of bad) refused("BAD_CLAIM", () => nextState({ ...draft, ...change }, "approve", "ada", at), JSON.stringify(change));
  const approved = nextState(draft, "approve", "ada", at);
  const doubled = { totalCents: 100000, lineItems: [{ ...line, amountCents: 100000 }] };
  for (const change of [doubled, { text: "x" }, { approvedSha256: undefined }]) refused("BAD_CLAIM", () => nextState({ ...approved, ...change }, "send", "ada", at));
  assert.equal(nextState(approved, "send", "ada", at).state, "Sent");
  refused("BAD_DATE", () => nextState(approved, "send", "ada", "2026-01-31T00:00:00Z"));
});

test("evidence that is absent or unusable never matches a snapshot", () => {
  const snapshot = freeze({ a: 1 });
  assert.equal(verifySnapshot(snapshot, undefined), false);
  assert.equal(verifySnapshot(snapshot, { a: NaN }), false);
  assert.equal(verifySnapshot(snapshot, { a: 1 }), true);
  refused("BAD_EVIDENCE", () => freeze({ a: new Array(2) }));
});

test("a missed target that earns nothing says why", () => {
  for (const extra of [{ rules: [rule("P1_RESPONSE", { creditBps: 0 })] }, { monthlyFeeCents: 0 }]) {
    const f = first([failed()], { versions: [version(extra)] });
    assert.deepEqual([f.result, f.reason, f.capped, f.outstandingCents], ["CREDIT_DUE", "NO_AMOUNT", false, 0]);
  }
  assert.equal(first([failed()], { versions: [version({ capBps: 0 })] }).reason, "CAP_REACHED");
});

test("malformed input is refused with an engine error", () => {
  refused("BAD_INVOICE", () => go([failed()], { invoice: { id: "I", lines: [] } }));
  refused("BAD_INVOICE", () => go([failed()], { invoice: invoice([5.1, -100]) }));
  refused("BAD_INVOICE", () => go([], { invoice: { ...invoice(), lines: [null] } }));
  refused("BAD_INVOICE", () => go([], { invoice: { ...invoice(), lines: [invoice([null, 1]).lines[0], invoice([null, 1]).lines[0]] } }));
  refused("BAD_VERSION", () => go([], { versions: [version({ suspensions: [null] })] }));
  refused("BAD_RULE", () => go([], { versions: [version({ rules: [null] })] }));
  refused("CURRENCY_MISMATCH", () => go([], { versions: [version(), version({ id: "v2", effectiveFrom: "2026-01-15", currency: "USD" })], invoice: null }));
});

test("no malformed value escapes as anything but an engine error", () => {
  const base = () => ({ versions: [version({ suspensions: [{ from: "2026-01-20", to: "2026-01-21", clause: "9", reason: "x" }] })],
    tickets: [ticket("2026-01-06T10:00:00Z", [["2026-01-06T10:10:00Z", "status", "resolved"]])], invoice: invoice(["P1-RESPONSE", -1]), month: "2026-01", asOf: ASOF });
  const paths = [];
  const walk = (value, path) => {
    if (path.length) paths.push(path);
    if (value && typeof value === "object") for (const k of Object.keys(value)) walk(value[k], [...path, k]);
  };
  walk(base(), []);
  for (const path of paths) for (const value of [undefined, null, 0, 1.5, NaN, "", "x", true, [], [null], {}]) {
    const input = base();
    const parent = path.slice(0, -1).reduce((o, k) => o[k], input);
    parent[path.at(-1)] = value;
    try {
      reviewMonth(input);
    } catch (error) {
      assert.equal(error.name, "EngineError", `${path.join(".")} = ${JSON.stringify(value)}: ${error.stack}`);
    }
  }
});

test("moments exactly on a boundary", () => {
  // Failed at the local midnight when an amendment starts: the new terms apply.
  const versions = [version(), version({ id: "v2", effectiveFrom: "2026-01-15", rules: [rule("P1_RESPONSE", { clause: "new", creditBps: 100 })] })];
  const f = first([ticket("2026-01-14T23:00:00Z")], { versions });
  assert.deepEqual([f.versionId, f.clause, f.outstandingCents], ["v2", "new", 10000]);
  // Due exactly at the moment of the review.
  assert.equal(measureTicket(ticket("2026-01-06T10:00:00Z"), [version()], "2026-01-06T11:00:00Z")[0].outcome, "FAILED");
  // Already in progress when created, and an event stamped before creation.
  assert.equal(measureTicket(ticket("2026-01-06T10:00:00Z", [], { initialStatus: "in_progress" }), [version()], ASOF)[0].satisfiedAt, "2026-01-06T10:00:00.000Z");
  assert.equal(measureTicket(ticket("2026-01-06T10:00:00Z", [["2026-01-06T09:00:00Z", "response"]]), [version()], ASOF)[0].satisfiedAt, "2026-01-06T10:00:00.000Z");
  // Failures at one instant: text order of the key, whatever the input order.
  const same = ["SUP-8", "SUP-10"].map((key) => ({ ...failed(), key }));
  assert.equal(first(same).decisiveTicket, "SUP-10");
  assert.equal(first([...same].reverse()).decisiveTicket, "SUP-10");
});

const table = (changes = {}) => {
  const rows = [CONTRACT_COLUMNS, ["Version", "A", "2026-01-01"], ["Setting", "Time zone", "Europe/London"], ["Setting", "Currency", "GBP"],
    ["Setting", "Business days", "Mon-Fri"], ["Setting", "Business hours", "09:00-17:00"], ["Setting", "Monthly fee", "10,000.00"], ["Setting", "Monthly cap", "15%"],
    ["Setting", "Pause for customer", "Yes"], ["Rule", "P1 response", "60 minutes 24x7", "95%", "5%", "3.1"], ["Rule", "RCA", "5 business days", "95%", "5%", "3.2"]];
  for (const [row, cells] of Object.entries(changes)) rows[row - 1] = cells;
  return rows;
};

test("a contract mistake is reported on its own row", () => {
  assert.equal(parseContractTable(table()).length, 1);
  const p1 = (limit, clause) => ["Rule", "P1 response", limit, "95%", "5%", clause];
  const cases = [[3, ["Setting", "Time zone", "Europe/Londn"]], [6, ["Setting", "Business hours", "17:00-09:00"]], [6, ["Setting", "Business hours", "25:00-26:00"]],
    [7, ["Setting", "Monthly fee", "-5"]], [8, ["Setting", "Monthly fee", "5.00"]], [10, p1("0 minutes 24x7", "3.1")], [11, ["Rule", "RCA", "0 business days", "95%", "5%", "3.2"]],
    ...["\u2060", "\u200d", "\u00ad", "-", ""].map((clause) => [10, p1("60 minutes 24x7", clause)])];
  for (const [row, cells] of cases) {
    assert.throws(() => parseContractTable(table({ [row]: cells })), (e) => e.name === "EngineError" && e.message.startsWith(`Row ${row}: `) && !e.message.includes("basis points"), cells.join("|"));
  }
  assert.throws(() => reviewMonth({ versions: [version({ rules: [rule("RCA", { limitBusinessDays: 0 })] })], tickets: [], month: "2026-01", asOf: ASOF }), /limit in business days must be a whole number of 1 or more/);
});

test("crossed-out text in the contract table is refused, naming the row", () => {
  const text = (value, strike) => ({ type: "text", text: value, ...(strike && { marks: [{ type: "strike" }] }) });
  const page = (strikes) => ({ type: "doc", content: [{ type: "table", content: table().map((row, i) => ({
    type: "tableRow", content: CONTRACT_COLUMNS.map((_, c) => ({ type: "tableCell", content: [{ type: "paragraph", content: row[c] ? strikes(i + 1, c, row[c]) ?? [text(row[c])] : [] }] })),
  })) }] });
  assert.deepEqual(contractRowsIn(page(() => null)).errors, []);
  assert.match(contractRowsIn(page((r, c, value) => (r === 10 ? [text(value, true)] : null))).errors.join(), /^Row 10: crossed-out/);
  assert.match(contractRowsIn(page((r, c, value) => (r === 11 && c === 5 ? [text("3.1", true), text(value)] : null))).errors.join(), /^Row 11: crossed-out/);
});

test("a ticket that lost its history cannot raise another month's claim", () => {
  const version = {
    id: "v1", effectiveFrom: "2026-01-01", currency: "GBP", monthlyFeeCents: 1000000, capBps: 5000, timeZone: "UTC",
    businessHours: { days: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" }, holidays: [], pauseOnCustomerWait: true, suspensions: [],
    rules: [{ id: "P1_RESOLUTION", metric: "resolution", priority: "P1", limitMinutes: 2880, calendar: "24x7", targetBps: 5000, creditBps: 500, clause: "7.3" }],
  };
  const ticket = (key, from, to) => ({
    key, summary: "", createdAt: `${from}T00:00:00.000Z`, priority: "P1", historyComplete: true,
    events: [{ at: `${to}T00:00:00.000Z`, type: "status", to: "resolved" }],
  });
  // Opened in January, met in February: it keeps February at its 50% target.
  const crossing = ticket("A-1", "2026-01-31", "2026-02-01");
  const late = ticket("A-2", "2026-02-10", "2026-02-20");
  const review = (tickets) => reviewMonth({ versions: [version], tickets, invoice: { currency: "GBP", lines: [] }, month: "2026-02", asOf: "2026-04-01T00:00:00.000Z" });
  assert.equal(review([crossing, late]).findings[0].result, "MET");
  const [finding] = review([{ ...crossing, historyComplete: false, events: [] }, late]).findings;
  assert.equal(finding.result, "UNVERIFIED");
  assert.equal(finding.reason, "EVIDENCE_MISSING");
  assert.equal(finding.dueCents, 0);
  assert.deepEqual(finding.hiddenTickets, ["A-1"]);
});
