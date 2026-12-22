import { EngineError } from "./errors.js";
import { addCountedMs, closeOfNthBusinessDay, countedMs, localDate, parseInstant } from "./calendar.js";
import { hasControls } from "./text.js";
import { prepareVersions, preparedAt, ruleIdFor, suspensionAt } from "./versions.js";

const MINUTE = 60000;
const PRIORITIES = ["P1", "P2", "P3", "P4"];
const STATUSES = ["new", "in_progress", "waiting_customer", "resolved"];
const EVENT_TYPES = ["status", "priority", "response", "rca_delivered", "rca_not_delivered"];

const iso = (ms) => (ms === null || ms === undefined ? null : new Date(ms).toISOString());
const bad = (message) => { throw new EngineError("BAD_TICKET", message); };

// Events up to asOf, in time order, plus the priority and status periods they
// make. Periods are half-open, [from, to), and the last one never ends.
function readTicket(ticket, asOfMs) {
  const name = `Ticket ${ticket?.key}`;
  if (!ticket || typeof ticket.key !== "string" || !ticket.key.trim()) bad("A ticket has no key");
  if (hasControls(ticket.key)) bad("A ticket key contains a line break or another control character");
  // Absent evidence must be declared, or it would read as nothing having happened.
  if (typeof ticket.historyComplete !== "boolean") bad(`${name}: historyComplete must be true or false`);
  if (!Array.isArray(ticket.events)) bad(`${name} has no list of events`);
  const created = parseInstant(ticket.createdAt, `${name}, created`);
  const priority = ticket.priority ?? null;
  if (priority !== null && !PRIORITIES.includes(priority)) bad(`${name}: priority "${priority}" is not P1 to P4`);
  const initialStatus = ticket.initialStatus ?? "new";
  if (!STATUSES.includes(initialStatus)) bad(`${name}: status "${initialStatus}" is not known`);

  const events = [];
  for (const e of ticket.events) {
    if (!e || typeof e !== "object") bad(`${name}: an event is empty`);
    if (!EVENT_TYPES.includes(e.type)) bad(`${name}: event type "${e.type}" is not known`);
    if (e.type === "status" && !STATUSES.includes(e.to)) bad(`${name}: status "${e.to}" is not known`);
    if (e.type === "priority" && !PRIORITIES.includes(e.to)) bad(`${name}: priority "${e.to}" is not P1 to P4`);
    const at = parseInstant(e.at, `${name}, event`);
    // An event stamped before the ticket existed is taken as happening at creation.
    if (at <= asOfMs) events.push({ type: e.type, to: e.to, at: Math.max(at, created) });
  }
  events.sort((a, b) => a.at - b.at);

  const periods = (type, first) => {
    const out = [{ from: created, value: first }];
    for (const e of events) {
      const last = out[out.length - 1];
      if (e.type !== type || e.to === last.value) continue;
      if (e.at > last.from) out.push({ from: e.at, value: e.to });
      else {
        // Two changes at one instant: the last one stands.
        last.value = e.to;
        if (out.length > 1 && out[out.length - 2].value === e.to) out.pop();
      }
    }
    out.forEach((p, i) => { p.to = out[i + 1]?.from ?? Infinity; });
    return out;
  };

  let respondedAt = initialStatus === "new" ? null : created;
  for (const e of events) {
    if (respondedAt !== null) break;
    if (e.type === "response" || (e.type === "status" && e.to !== "new")) respondedAt = e.at;
  }
  // Every resolution and the next status event after it, even if that is another
  // resolved status. Of several status events at one instant, the last stands.
  const resolutions = [];
  const statusEvents = [{ at: created, to: initialStatus }, ...events.filter((e) => e.type === "status")];
  statusEvents.filter((e, i) => e.at !== statusEvents[i + 1]?.at).forEach((e, i, all) => {
    if (e.to === "resolved") resolutions.push({ at: e.at, next: all[i + 1]?.at ?? Infinity });
  });
  const statuses = periods("status", initialStatus);
  const lastStatus = statuses[statuses.length - 1];
  return {
    ticket, created, priority, events, statuses, resolutions, respondedAt,
    priorities: periods("priority", priority),
    resolvedAt: lastStatus.value === "resolved" ? lastStatus.from : null,
  };
}

// Stretches of a resolution clock from startMs. A waiting stretch is one the
// contract does not count. Time after the final resolution is treated as
// running, so that a met ticket still has a due instant to show.
function stretches(t, startMs, pause) {
  const out = [];
  for (const s of t.statuses) {
    if (s.to <= startMs) continue;
    const final = s.to === Infinity;
    if (s.value === "resolved" && !final) continue;
    out.push({ from: Math.max(s.from, startMs), to: s.to, waiting: pause && s.value === "waiting_customer" });
  }
  return out;
}

function dueInstant(runs, limitMs, cal, countWaiting) {
  let left = limitMs;
  for (const r of runs) {
    if (r.waiting && !countWaiting) continue;
    if (r.to !== Infinity) {
      const counted = countedMs(r.from, r.to, cal);
      if (counted < left) { left -= counted; continue; }
    }
    return addCountedMs(r.from, left, cal);
  }
  return null; // paused now, so no due instant yet
}

function totalMs(runs, untilMs, cal, waiting) {
  let total = 0;
  for (const r of runs) if (r.waiting === waiting) total += countedMs(r.from, Math.min(r.to, untilMs), cal);
  return total;
}

// A day that closes at 24:00 closes at the first instant of the next date. What
// falls due then belongs to the day that closed.
const judgedInstant = (dueMs, calendar, cal) => (dueMs !== null && calendar === "business" && cal.businessHours.end === "24:00" ? dueMs - 1 : dueMs);

// The clock for one metric at one priority, or null if the version in force
// when it starts has no such rule.
function buildClock(t, metric, priority, list, asOfMs) {
  const started = t.priorities.find((p) => p.value !== null && p.value <= priority);
  if (!started) return null;
  const startMs = started.from;
  const prepared = preparedAt(list, startMs);
  const rule = prepared?.rules.get(ruleIdFor(metric, priority));
  if (!rule) return null;
  const cal = prepared.calendars[rule.calendar];
  const satisfied = metric === "response" ? t.respondedAt : t.resolvedAt;
  const runs = metric === "response"
    ? [{ from: startMs, to: Infinity, waiting: false }]
    : stretches(t, startMs, prepared.version.pauseOnCustomerWait);
  const limitMs = rule.limitMinutes * MINUTE;
  const dueMs = dueInstant(runs, limitMs, cal, false);
  return {
    rule, startMs, dueMs, judgedMs: judgedInstant(dueMs, rule.calendar, cal), clockVersionId: prepared.version.id,
    detail() {
      const until = satisfied ?? asOfMs;
      const pausedMs = totalMs(runs, until, cal, true);
      const usedMs = totalMs(runs, until, cal, false);
      return {
        exactlyUsed: usedMs === limitMs,
        usedMinutes: Math.floor(usedMs / MINUTE),
        pausedMinutes: Math.floor(pausedMs / MINUTE),
        lateIfPausesCounted: pausedMs > 0 && satisfied !== null && dueInstant(runs, limitMs, cal, true) < satisfied,
      };
    },
  };
}

function measurement(t, ruleId, metric, outcome, at, clock, reason, extra = {}) {
  return {
    key: t.ticket.key, summary: t.ticket.summary ?? "", ruleId, metric, outcome,
    suspended: false, suspension: null,
    startAt: iso(clock?.startMs ?? t.created), dueAt: iso(clock?.dueMs), satisfiedAt: null, outcomeAt: iso(at),
    ...(metric === "rca"
      ? { limitBusinessDays: clock?.rule.limitBusinessDays ?? null }
      : { limitMinutes: clock?.rule.limitMinutes ?? null }),
    usedMinutes: null, pausedMinutes: 0, metOnlyBecausePaused: false,
    clause: null, clockVersionId: clock?.clockVersionId ?? null, versionId: null, month: null, reason, ...extra,
  };
}

// Attach the version in force at the outcome: its clause, suspension and the
// month the ticket belongs to. No such rule in that version means not measured.
function settle({ judgedMs, ...m }, list) {
  if (m.outcome === "PENDING" || m.outcome === "NOT_MEASURED") return m;
  const at = judgedMs ?? Date.parse(m.outcomeAt);
  const prepared = preparedAt(list, at);
  const rule = prepared?.rules.get(m.ruleId);
  if (!rule) {
    return { ...m, outcome: "NOT_MEASURED", reason: "The contract in force at that moment has no such rule." };
  }
  const { version } = prepared;
  const suspension = suspensionAt(version, at);
  return {
    ...m, clause: rule.clause, versionId: version.id, month: localDate(at, version.timeZone).slice(0, 7),
    suspended: suspension !== null, suspension,
  };
}

function measureClock(t, metric, list, asOfMs) {
  const satisfied = metric === "response" ? t.respondedAt : t.resolvedAt;
  let ruleId = null;
  for (const period of t.priorities) {
    const { from, to, value: priority } = period;
    const inside = satisfied !== null && satisfied >= from && satisfied < to;
    const clock = priority <= "P2" ? buildClock(t, metric, priority, list, asOfMs) : null;
    if (!clock) {
      if (inside) return measurement(t, ruleId, metric, "NOT_MEASURED", null, null, "No rule covers the ticket's priority at that moment.");
      continue;
    }
    ruleId = clock.rule.id;
    const { dueMs } = clock;
    const result = (outcome, at, reason) => {
      const { lateIfPausesCounted, exactlyUsed, ...used } = clock.detail();
      const onTheDot = outcome === "FAILED" && at === dueMs && satisfied !== null && exactlyUsed;
      const why = onTheDot ? "The time limit was used up at the due time. The ticket was finished later, although no counted time had passed in between." : reason;
      return measurement(t, ruleId, metric, outcome, at, clock, why, {
        ...used, ...(outcome === "FAILED" && at === dueMs ? { judgedMs: clock.judgedMs } : {}), satisfiedAt: iso(satisfied), metOnlyBecausePaused: outcome === "MET" && lateIfPausesCounted,
      });
    };
    if (dueMs !== null && dueMs < from) return result("FAILED", from, `The time limit had already passed when the ticket became ${priority}.`);
    if (inside && satisfied <= dueMs) return result("MET", satisfied, null);
    if (dueMs !== null && dueMs < to && dueMs <= asOfMs) return result("FAILED", dueMs, "The time limit passed.");
    if (to === Infinity) return result("PENDING", null, dueMs === null ? "The clock is paused while waiting on the customer." : "Not due yet.");
  }
  return measurement(t, ruleId, metric, "NOT_MEASURED", null, null, "No rule covers the ticket's priority.");
}

// Each resolution, and each repeated resolved status, starts a new report clock.
// The first one that was settled before the next status event decides for good:
// a report delivered in time, or a failure that was already on record. If none
// was, the last resolution decides.
function measureRca(t, list, asOfMs) {
  const delivered = t.events.find((e) => e.type === "rca_delivered")?.at ?? null;
  const refused = t.events.find((e) => e.type === "rca_not_delivered")?.at ?? null;
  for (const { at: resolved, next } of t.resolutions) {
    const priority = t.priorities.find((p) => resolved >= p.from && resolved < p.to).value;
    const prepared = preparedAt(list, resolved);
    const rule = prepared?.rules.get("RCA");
    if (!rule || rule.priority !== priority) continue;
    const cal = prepared.calendars.business;
    const dueMs = closeOfNthBusinessDay(localDate(resolved, prepared.version.timeZone), rule.limitBusinessDays, cal);
    const inTime = delivered !== null && delivered <= dueMs;
    const settledAt = inTime ? delivered : Math.max(dueMs, delivered ?? refused ?? Infinity);
    if (next !== Infinity && settledAt >= next) continue;

    const clock = { rule, startMs: resolved, dueMs, clockVersionId: prepared.version.id };
    const result = (outcome, at, reason) => measurement(t, "RCA", "rca", outcome, at, clock, reason, {
      satisfiedAt: iso(delivered), usedMinutes: Math.floor(countedMs(resolved, delivered ?? asOfMs, cal) / MINUTE),
      ...(at === dueMs && outcome !== "MET" ? { judgedMs: judgedInstant(dueMs, "business", cal) } : {}),
    });
    if (inTime) return result("MET", delivered, null);
    if (dueMs > asOfMs) return result("PENDING", null, "Not due yet.");
    if (delivered === null && refused === null) return result("UNKNOWN", dueMs, "Nothing records whether the root cause report was delivered.");
    // A lost reopening could have moved the due date, so a failure cannot be confirmed.
    if (!t.ticket.historyComplete) return result("UNKNOWN", dueMs, "The ticket's history is incomplete, so a missed root cause report cannot be confirmed.");
    return result("FAILED", dueMs, delivered !== null ? "The root cause report was delivered late." : "The root cause report was recorded as not delivered.");
  }
  return null;
}

/**
 * Resolutions that met their limit and were reopened later: { ruleId, month, reopenedMonth }.
 * The final outcome counts elsewhere, but the month they were met in must know.
 */
export function metThenReopened(ticket, list, asOfMs) {
  const t = readTicket(ticket, asOfMs);
  if (t.priority === null || !ticket.historyComplete || t.created > asOfMs) return [];
  return t.statuses.filter((s) => s.value === "resolved" && s.to !== Infinity).flatMap((s) => {
    const before = readTicket(ticket, s.to - 1);
    const m = settle(measureClock(before, "resolution", list, s.to - 1), list);
    if (m.outcome !== "MET") return [];
    const { timeZone } = list.find((p) => p.version.id === m.versionId).version;
    return [{ ruleId: m.ruleId, month: m.month, reopenedMonth: localDate(s.to, timeZone).slice(0, 7) }];
  });
}

/**
 * Whether missing evidence could hide an outcome of this ticket for a metric,
 * in any month from its creation on: its history is incomplete, it has no
 * priority, or it was resolved and nothing records a root cause report.
 */
export function mayHideOutcome(ticket, metric, list, asOfMs) {
  const t = readTicket(ticket, asOfMs);
  if (t.created > asOfMs) return false;
  if (t.priority === null || !ticket.historyComplete) return true;
  if (metric !== "rca" || t.events.some((e) => e.type === "rca_delivered" || e.type === "rca_not_delivered")) return false;
  return t.resolutions.some(({ at }) => {
    const priority = t.priorities.find((p) => at >= p.from && at < p.to).value;
    return preparedAt(list, at)?.rules.get("RCA")?.priority === priority;
  });
}

/** As measureTicket, with versions already prepared and asOf in milliseconds. */
export function measurePrepared(ticket, list, asOfMs) {
  const t = readTicket(ticket, asOfMs);
  if (t.created > asOfMs) return [];
  const out = [];
  if (t.priority === null || !ticket.historyComplete) {
    const reason = t.priority === null ? "The ticket has no recorded priority." : "The ticket's history is incomplete.";
    const prepared = preparedAt(list, t.created);
    for (const metric of ["response", "resolution"]) {
      for (const p of t.priority === null ? ["P1", "P2"] : [t.priority]) {
        const rule = p <= "P2" ? prepared?.rules.get(ruleIdFor(metric, p)) : null;
        if (!rule) continue;
        const clock = { rule, startMs: t.created, dueMs: null, clockVersionId: prepared.version.id };
        out.push(measurement(t, rule.id, metric, "UNKNOWN", t.created, clock, reason));
      }
    }
  } else {
    for (const metric of ["response", "resolution"]) out.push(measureClock(t, metric, list, asOfMs));
  }
  const rca = measureRca(t, list, asOfMs);
  if (rca) out.push(rca);
  return out.map((m) => settle(m, list));
}

/**
 * Measures one ticket against every rule that applies to it.
 * Each measurement carries the ticket fields of the review output plus
 * `ruleId`, `metric`, `suspension` and `month` (null when not counted).
 */
export function measureTicket(ticket, versions, asOf) {
  return measurePrepared(ticket, prepareVersions(versions), parseInstant(asOf, "asOf"));
}
