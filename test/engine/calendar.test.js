import test from "node:test";
import assert from "node:assert/strict";
import { addCounted, closeOfNthBusinessDay, countedMinutes, localDate, localToUtcMs } from "../../src/engine/index.js";

const LON = "Europe/London";
const NYC = "America/New_York";
const ms = (s) => Date.parse(s);
const iso = (n) => new Date(n).toISOString();
const cal = (timeZone, extra = {}) => ({
  calendar: "business", timeZone, holidays: [], businessHours: { days: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" }, ...extra,
});

test("local dates follow the time zone", () => {
  assert.equal(localDate(ms("2026-06-30T23:30:00Z"), LON), "2026-07-01");
  assert.equal(localDate(ms("2026-01-01T03:00:00Z"), NYC), "2025-12-31");
});

test("local times follow daylight saving in London and New York", () => {
  assert.equal(iso(localToUtcMs("2026-03-28", "09:00", LON)), "2026-03-28T09:00:00.000Z");
  assert.equal(iso(localToUtcMs("2026-03-29", "09:00", LON)), "2026-03-29T08:00:00.000Z");
  assert.equal(iso(localToUtcMs("2026-03-07", "09:00", NYC)), "2026-03-07T14:00:00.000Z");
  assert.equal(iso(localToUtcMs("2026-03-08", "09:00", NYC)), "2026-03-08T13:00:00.000Z");
});

test("a skipped wall time moves forward and a repeated one is the first", () => {
  assert.equal(iso(localToUtcMs("2026-03-29", "01:30", LON)), "2026-03-29T01:30:00.000Z");
  assert.equal(iso(localToUtcMs("2026-10-25", "01:30", LON)), "2026-10-25T00:30:00.000Z");
  assert.equal(iso(localToUtcMs("2026-11-01", "01:30", NYC)), "2026-11-01T05:30:00.000Z");
});

test("offsets agree with Intl around every change of a year", () => {
  for (const tz of [LON, NYC, "Australia/Lord_Howe", "Asia/Kolkata"]) {
    const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz });
    for (let t = ms("2026-01-01T00:00:00Z"); t < ms("2027-01-01T00:00:00Z"); t += 1799000) assert.equal(localDate(t, tz), f.format(t));
  }
});

test("business time skips nights, weekends and holidays", () => {
  const c = cal(LON, { holidays: ["2026-01-12"] });
  const friday = ms("2026-01-09T16:30:00Z");
  assert.equal(iso(addCounted(friday, 60, c)), "2026-01-13T09:30:00.000Z");
  assert.equal(countedMinutes(friday, ms("2026-01-13T09:30:00Z"), c), 60);
  assert.equal(iso(addCounted(friday, 30, c)), "2026-01-09T17:00:00.000Z");
  assert.equal(countedMinutes(ms("2026-01-10T00:00:00Z"), ms("2026-01-12T23:00:00Z"), c), 0);
});

test("business time keeps local hours across a clock change", () => {
  assert.equal(iso(addCounted(ms("2026-03-27T16:00:00Z"), 120, cal(LON))), "2026-03-30T09:00:00.000Z");
  assert.equal(iso(addCounted(ms("2026-10-30T20:00:00Z"), 120, cal(NYC))), "2026-11-02T15:00:00.000Z");
});

test("a business day across the change counts real minutes", () => {
  const c = cal(LON, { businessHours: { days: [7], start: "00:00", end: "24:00" } });
  assert.equal(countedMinutes(ms("2026-03-28T12:00:00Z"), ms("2026-03-30T12:00:00Z"), c), 23 * 60);
  assert.equal(countedMinutes(ms("2026-10-24T12:00:00Z"), ms("2026-10-26T12:00:00Z"), c), 25 * 60);
});

test("24x7 time is real time", () => {
  const c = cal(LON, { calendar: "24x7" });
  assert.equal(addCounted(0, 90, c), 90 * 60000);
  assert.equal(countedMinutes(0, 119999, c), 1);
});

test("the Nth business day never counts the day itself", () => {
  const c = cal(LON, { holidays: ["2026-01-12"] });
  assert.equal(iso(closeOfNthBusinessDay("2026-01-08", 1, c)), "2026-01-09T17:00:00.000Z");
  assert.equal(iso(closeOfNthBusinessDay("2026-01-08", 2, c)), "2026-01-13T17:00:00.000Z");
});
