import test from "node:test";
import assert from "node:assert/strict";
import { measureTicket } from "../../src/engine/index.js";
import { rule, ticket, version } from "./fixtures.js";

const ASOF = "2026-12-01T00:00:00Z";
const run = (t, metric, v, asOf = ASOF) => measureTicket(t, Array.isArray(v) ? v : [v], asOf).find((m) => m.metric === metric);
const at = (hm, day = "05") => `2026-01-${day}T${hm}:00.000Z`;
const res = (extra) => version({ rules: [rule("P1_RESOLUTION", { limitMinutes: 60, ...extra }), rule("P2_RESOLUTION", { limitMinutes: 240 })] });

test("response: the earlier of a response and leaving new", () => {
  const v = version();
  let m = run(ticket(at("10:00"), [[at("10:30"), "response"], [at("10:20"), "status", "in_progress"]]), "response", v);
  assert.deepEqual([m.outcome, m.satisfiedAt, m.usedMinutes, m.dueAt], ["MET", at("10:20"), 20, at("11:00")]);
  m = run(ticket(at("10:00"), [[at("10:05"), "status", "new"], [at("10:30"), "response"]]), "response", v);
  assert.equal(m.satisfiedAt, at("10:30"));
});

test("finishing exactly at the due instant is met, a second later is not", () => {
  assert.equal(run(ticket(at("10:00"), [[at("11:00"), "response"]]), "response", version()).outcome, "MET");
  const late = run(ticket(at("10:00"), [["2026-01-05T11:00:01Z", "response"]]), "response", version());
  assert.deepEqual([late.outcome, late.outcomeAt, late.usedMinutes], ["FAILED", at("11:00"), 60]);
});

test("nothing pauses response, and moving to waiting on the customer answers it", () => {
  const m = run(ticket(at("10:00"), [[at("11:30"), "status", "waiting_customer"], [at("12:30"), "response"]]), "response", version());
  assert.deepEqual([m.outcome, m.satisfiedAt, m.usedMinutes, m.pausedMinutes], ["FAILED", at("11:30"), 90, 0]);
});

test("events after asOf are ignored and open tickets are pending", () => {
  const t = ticket(at("10:00"), [[at("10:30"), "response"]]);
  assert.equal(run(t, "response", version(), at("10:20")).outcome, "PENDING");
  assert.equal(run(t, "response", version(), at("10:30")).outcome, "MET");
  assert.deepEqual(measureTicket(t, [version()], at("09:00")), []);
});

const waited = () => ticket(at("10:00"), [[at("10:10"), "status", "in_progress"], [at("10:20"), "status", "waiting_customer"],
  [at("11:20"), "status", "in_progress"], [at("11:50"), "status", "resolved"]]);

test("resolution pauses while waiting on the customer", () => {
  const m = run(waited(), "resolution", res());
  assert.deepEqual([m.outcome, m.usedMinutes, m.pausedMinutes, m.metOnlyBecausePaused, m.dueAt], ["MET", 50, 60, true, at("12:00")]);
});

test("resolution does not pause when the contract says so", () => {
  const m = run(waited(), "resolution", { ...res(), pauseOnCustomerWait: false });
  assert.deepEqual([m.outcome, m.usedMinutes, m.pausedMinutes, m.dueAt], ["FAILED", 110, 0, at("11:00")]);
});

test("pauses are counted on the rule's own calendar", () => {
  const t = ticket(at("16:00"), [[at("16:30"), "status", "waiting_customer"], [at("09:30", "06"), "status", "in_progress"], [at("09:50", "06"), "status", "resolved"]]);
  const m = run(t, "resolution", res({ calendar: "business" }));
  assert.deepEqual([m.outcome, m.usedMinutes, m.pausedMinutes, m.dueAt], ["MET", 50, 60, at("10:00", "06")]);
});

test("a ticket still waiting has no due instant yet", () => {
  const m = run(ticket(at("10:00"), [[at("10:20"), "status", "waiting_customer"]]), "resolution", res());
  assert.deepEqual([m.outcome, m.dueAt], ["PENDING", null]);
});

test("reopened: resolved time does not count and the clock carries on", () => {
  const base = [[at("10:40"), "status", "resolved"], [at("15:00"), "status", "in_progress"]];
  let m = run(ticket(at("10:00"), [...base, [at("15:15"), "status", "resolved"]]), "resolution", res());
  assert.deepEqual([m.outcome, m.usedMinutes, m.satisfiedAt], ["MET", 55, at("15:15")]);
  m = run(ticket(at("10:00"), [...base, [at("16:00"), "status", "resolved"]]), "resolution", res());
  assert.deepEqual([m.outcome, m.outcomeAt], ["FAILED", at("15:20")]);
});

test("a failure is final after a later resolution or lower priority", () => {
  const m = run(ticket(at("10:00"), [[at("12:00"), "priority", "P4"], [at("13:00"), "status", "resolved"]]), "resolution", res());
  assert.deepEqual([m.outcome, m.outcomeAt, m.ruleId], ["FAILED", at("11:00"), "P1_RESOLUTION"]);
});

test("raised priority starts the stricter clock at the change", () => {
  const t = ticket(at("10:00"), [[at("11:00"), "priority", "P1"], [at("11:50"), "status", "resolved"]], { priority: "P3" });
  const m = run(t, "resolution", res());
  assert.deepEqual([m.outcome, m.ruleId, m.startAt], ["MET", "P1_RESOLUTION", at("11:00")]);
});

test("lowered priority keeps the clock that began at the higher one", () => {
  const t = ticket(at("10:00"), [[at("10:30"), "priority", "P2"], [at("13:30"), "status", "resolved"]]);
  const m = run(t, "resolution", res());
  assert.deepEqual([m.outcome, m.ruleId, m.startAt, m.dueAt], ["MET", "P2_RESOLUTION", at("10:00"), at("14:00")]);
});

test("returning to a priority whose limit has passed fails at the return", () => {
  const t = ticket(at("10:00"), [[at("10:30"), "priority", "P2"], [at("12:00"), "priority", "P1"], [at("12:10"), "status", "resolved"]]);
  const m = run(t, "resolution", res());
  assert.deepEqual([m.outcome, m.ruleId, m.outcomeAt, m.dueAt], ["FAILED", "P1_RESOLUTION", at("12:00"), at("11:00")]);
});

test("satisfied at a priority with no rule is not measured", () => {
  const t = ticket(at("10:00"), [[at("10:30"), "priority", "P3"], [at("10:40"), "status", "resolved"]]);
  assert.equal(run(t, "resolution", res()).outcome, "NOT_MEASURED");
});

test("version for the clock is at the start, version for the money at the failure", () => {
  const v1 = version();
  const v2 = version({ id: "v2", effectiveFrom: "2026-02-01", rules: [rule("P1_RESPONSE", { limitMinutes: 5, clause: "new" })] });
  const m = run(ticket("2026-01-31T23:30:00Z"), "response", [v2, v1]);
  assert.deepEqual([m.dueAt, m.clockVersionId, m.versionId, m.clause, m.month], ["2026-02-01T00:30:00.000Z", "v1", "v2", "new", "2026-02"]);
  assert.equal(run(ticket("2026-01-31T23:30:00Z"), "response", [v1, { ...v2, rules: [rule("RCA")] }]).outcome, "NOT_MEASURED");
  assert.equal(run(ticket("2025-12-31T10:00:00Z"), "response", v1).outcome, "NOT_MEASURED");
});

test("missing history or priority is unknown, never a failure", () => {
  const v = version({ rules: [rule("P1_RESPONSE"), rule("P2_RESPONSE"), rule("P1_RESOLUTION"), rule("P2_RESOLUTION"), rule("RCA")] });
  const none = measureTicket(ticket(at("10:00"), [], { priority: null }), [v], ASOF);
  assert.deepEqual(none.map((m) => m.ruleId), ["P1_RESPONSE", "P2_RESPONSE", "P1_RESOLUTION", "P2_RESOLUTION"]);
  assert.ok(none.every((m) => m.outcome === "UNKNOWN" && m.outcomeAt === at("10:00")));
  const p2 = measureTicket(ticket(at("10:00"), [], { priority: "P2", historyComplete: false }), [v], ASOF);
  assert.deepEqual(p2.map((m) => m.ruleId), ["P2_RESPONSE", "P2_RESOLUTION"]);
  assert.deepEqual(measureTicket(ticket(at("10:00"), [], { priority: "P3", historyComplete: false }), [v], ASOF), []);
  const rca = run(ticket(at("10:00"), [[at("11:00"), "status", "resolved"], [at("12:00"), "rca_delivered"]], { historyComplete: false }), "rca", v);
  assert.equal(rca.outcome, "MET");
});

test("RCA outcomes", () => {
  const v = version({ rules: [rule("RCA", { limitBusinessDays: 2 })], holidays: ["2026-01-06"] });
  const rca = (events, asOf) => run(ticket(at("10:00"), [[at("11:00"), "status", "resolved"], ...events]), "rca", v, asOf);
  const due = at("17:00", "08");
  assert.deepEqual([rca([]).outcome, rca([]).dueAt, rca([]).outcomeAt], ["UNKNOWN", due, due]);
  assert.equal(rca([], at("12:00")).outcome, "PENDING");
  assert.equal(rca([[at("17:00", "08"), "rca_delivered"]]).outcome, "MET");
  assert.equal(rca([[at("17:01", "08"), "rca_delivered"]]).outcome, "FAILED");
  assert.equal(rca([[at("09:00", "07"), "rca_not_delivered"]]).outcome, "FAILED");
  assert.equal(rca([[at("10:30"), "priority", "P2"]]), undefined);
  assert.equal(run(ticket(at("10:00")), "rca", v), undefined);
});

test("bad tickets are refused", () => {
  for (const extra of [{ priority: "High" }, { createdAt: "2026-02-30T00:00:00Z" }, { key: "" }, { initialStatus: "open" }]) {
    assert.throws(() => measureTicket(ticket(at("10:00"), [], extra), [version()], ASOF), { name: "EngineError" });
  }
});
