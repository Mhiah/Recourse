import { EngineError } from "./errors.js";
import { assertTimeZone, clockMinutes, isDate, localDate, localToUtcMs } from "./calendar.js";
import { isClause } from "./text.js";

export const RULE_IDS = ["P1_RESPONSE", "P2_RESPONSE", "P1_RESOLUTION", "P2_RESOLUTION", "RCA"];

export const ruleIdFor = (metric, priority) => (metric === "rca" ? "RCA" : `${priority}_${metric.toUpperCase()}`);

const fail = (code, message) => { throw new EngineError(code, message); };

function checkInt(value, min, max, code, what) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    fail(code, `${what} must be a whole number${code === "BAD_PERCENT" ? " of basis points from 0 to 10000" : ` of ${min} or more`}, got ${value}`);
  }
}

/** Throws EngineError if a contract version cannot be used. */
export function checkVersion(v) {
  if (!v || typeof v !== "object") fail("BAD_VERSION", "A contract version is missing");
  const name = `Contract version "${v.label ?? v.id}"`;
  if (typeof v.id !== "string" || !v.id) fail("BAD_VERSION", `${name} has no id`);
  if (!isDate(v.effectiveFrom)) fail("BAD_DATE", `${name}: effective date "${v.effectiveFrom}" is not a valid date`);
  assertTimeZone(v.timeZone);
  if (typeof v.currency !== "string" || !/^[A-Z]{3}$/.test(v.currency)) fail("BAD_CURRENCY", `${name}: the currency must be a three-letter code`);
  const h = v.businessHours;
  if (!h || !Array.isArray(h.days) || !h.days.length || h.days.some((d) => !Number.isInteger(d) || d < 1 || d > 7)
    || !(clockMinutes(h.start) < clockMinutes(h.end))) {
    fail("BAD_BUSINESS_HOURS", `${name}: business hours need days 1 to 7 and a start before the end`);
  }
  if (!Array.isArray(v.holidays)) fail("BAD_DATE", `${name} has no holiday list`);
  for (const d of v.holidays) if (!isDate(d)) fail("BAD_DATE", `${name}: holiday "${d}" is not a valid date`);
  checkInt(v.monthlyFeeCents, 0, Infinity, "BAD_MONEY", `${name}: monthly fee in cents`);
  checkInt(v.capBps, 0, 10000, "BAD_PERCENT", `${name}: cap`);
  if (typeof v.pauseOnCustomerWait !== "boolean") fail("BAD_VERSION", `${name}: the customer wait setting must be true or false`);
  if (!Array.isArray(v.suspensions)) fail("BAD_VERSION", `${name} has no suspension list`);
  for (const s of v.suspensions) {
    if (!s || typeof s !== "object") fail("BAD_VERSION", `${name}: a suspension is empty`);
    if (!isDate(s.from) || !isDate(s.to) || s.from > s.to) {
      fail("BAD_DATE", `${name}: suspension "${s.from}" to "${s.to}" is not a valid date range`);
    }
    if (!isClause(s.clause)) fail("BAD_RULE", `${name}: the suspension from ${s.from} has no clause`);
  }
  if (!Array.isArray(v.rules)) fail("BAD_RULE", `${name} has no rules`);
  const seen = new Set();
  for (const r of v.rules) {
    if (!r || typeof r !== "object") fail("BAD_RULE", `${name}: a rule is empty`);
    const what = `${name}, rule ${r.id}`;
    if (seen.has(r.id)) fail("DUPLICATE_RULE", `${name} has rule ${r.id} more than once`);
    seen.add(r.id);
    if (!RULE_IDS.includes(r.id) || !["P1", "P2"].includes(r.priority)
      || !["response", "resolution", "rca"].includes(r.metric) || ruleIdFor(r.metric, r.priority) !== r.id) {
      fail("BAD_RULE", `${what}: id, metric and priority do not agree`);
    }
    if (!isClause(r.clause)) fail("BAD_RULE", `${what} has no clause`);
    if (r.metric === "rca") checkInt(r.limitBusinessDays, 1, 10000, "BAD_RULE", `${what}: limit in business days`);
    else {
      checkInt(r.limitMinutes, 1, 1e8, "BAD_RULE", `${what}: limit in minutes`);
      if (r.calendar !== "24x7" && r.calendar !== "business") fail("BAD_RULE", `${what}: calendar must be 24x7 or business`);
    }
    checkInt(r.targetBps, 0, 10000, "BAD_PERCENT", `${what}: target`);
    checkInt(r.creditBps, 0, 10000, "BAD_PERCENT", `${what}: credit`);
  }
}

/**
 * Checks the versions and puts them in date order with their start instants,
 * rules by id and calendars ready for measuring.
 */
export function prepareVersions(versions) {
  if (!Array.isArray(versions) || !versions.length) fail("NO_VERSION", "No contract version was supplied");
  versions.forEach(checkVersion);
  if (new Set(versions.map((v) => v.id)).size !== versions.length) {
    fail("DUPLICATE_VERSION", "Two contract versions have the same id");
  }
  const list = versions.map((v) => {
    const cal = { timeZone: v.timeZone, businessHours: v.businessHours, holidays: v.holidays };
    return {
      version: v,
      startMs: localToUtcMs(v.effectiveFrom, "00:00", v.timeZone),
      rules: new Map(v.rules.map((r) => [r.id, r])),
      calendars: { "24x7": { ...cal, calendar: "24x7" }, business: { ...cal, calendar: "business" } },
    };
  }).sort((a, b) => a.startMs - b.startMs);
  for (let i = 1; i < list.length; i++) {
    if (list[i].startMs === list[i - 1].startMs) {
      fail("DUPLICATE_VERSION", `Two contract versions start on ${list[i].version.effectiveFrom}`);
    }
  }
  return list;
}

/** The prepared version in force at an instant, or null before the first. */
export function preparedAt(list, ms) {
  for (let i = list.length - 1; i >= 0; i--) if (list[i].startMs <= ms) return list[i];
  return null;
}

/** The contract version in force at an instant (ms), or null before the first one. */
export function versionAt(versions, ms) {
  let best = null;
  let bestStart = -Infinity;
  for (const v of versions) {
    const start = localToUtcMs(v.effectiveFrom, "00:00", v.timeZone);
    if (start <= ms && start > bestStart) [best, bestStart] = [v, start];
  }
  return best;
}

/** The suspension of credits covering an instant, or null. */
export function suspensionAt(version, ms) {
  if (!version.suspensions.length) return null;
  const date = localDate(ms, version.timeZone);
  return version.suspensions.find((s) => s.from <= date && date <= s.to) ?? null;
}
