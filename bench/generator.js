// Seeded answer-key generator. It picks each ticket's outcome first, then builds
// a timeline that produces it. It never imports the engine.
import {
  MIN, HOUR, DAY, offsetAt, dateOf, atLocal, plusDays, nextMonth, isWorkday,
  addOpen, openBetween, closeOfNthWorkday, startOf, inForce,
} from './time.js';

export const RULE_IDS = ['P1_RESPONSE', 'P2_RESPONSE', 'P1_RESOLUTION', 'P2_RESOLUTION', 'RCA'];
export const RESULTS = ['MET', 'CREDIT_DUE', 'PARTLY_CREDITED', 'ALREADY_CREDITED', 'SUSPENDED', 'UNVERIFIED'];
export const TAGS = [
  'business_hours', 'holiday', 'clock_change', 'customer_wait', 'wait_not_paused', 'saved_by_pause', 'stuck_waiting',
  'reopened', 'reopened_after_month', 'credit_withheld_for_gap', 'priority_raised', 'priority_lowered', 'failed_then_lowered', 'lowered_out_of_scope',
  'back_after_due', 'swing_after_due', 'cross_month_in', 'cross_month_out', 'mid_month_amendment', 'clock_and_money_versions_differ',
  'amendment_at_month_start', 'future_version', 'rule_added', 'rule_removed', 'before_contract',
  'suspension', 'failed_while_suspended', 'incomplete_history', 'null_priority', 'rca_unknown', 'rca_not_delivered',
  'invoice_missing', 'no_credit', 'full_credit', 'partial_credit', 'excess_credit', 'unlabelled_credit',
  'unknown_clause_credit', 'other_month_credit', 'cap_reached', 'cap_used_up', 'in_progress', 'future_events',
  'exact_due', 'one_second_late', 'odd_seconds', 'unsorted_events', 'no_tickets',
];

const ZONES = ['America/New_York', 'Europe/London', 'Africa/Lagos', 'Asia/Kolkata', 'Australia/Sydney',
  'America/Los_Angeles', 'Asia/Kathmandu', 'Pacific/Auckland'];

export function makeRandom(seed) {
  let s = (Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ (seed >>> 7)) >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const int = (a, b) => a + Math.floor(next() * (b - a + 1));
  const chance = (p) => next() < p;
  const pick = (list) => list[int(0, list.length - 1)];
  const shuffle = (list) => {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
      const j = int(0, i);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  // A whole number of minutes, in ms, inside [a, b].
  const minutes = (a, b) => int(Math.ceil(a / MIN), Math.max(Math.ceil(a / MIN), Math.floor(b / MIN))) * MIN;
  return { next, int, chance, pick, shuffle, minutes };
}

const iso = (ms) => new Date(ms).toISOString();
const ruleOf = (v, id) => (v ? v.rules.find((r) => r.id === id) : undefined);
const isSuspended = (v, ms) => {
  const d = dateOf(ms, v.timeZone);
  return v.suspensions.some((s) => s.from <= d && d <= s.to);
};

// ---- contract ----

function makeRules(r, section) {
  const p1Resolution = r.pick(['24x7', '24x7', 'business']);
  const p1Response = p1Resolution === 'business' ? 'business' : '24x7';
  // Both P2 rules share a calendar, so a late answer can still precede the fix.
  const p2 = r.chance(0.15) ? '24x7' : 'business';
  const target = () => r.pick([7500, 8000, 8500, 9000, 9500, 9900]);
  const credit = () => r.pick([250, 333, 500, 750, 1000, 1250]);
  const make = (id, metric, priority, calendar, limit) => ({
    id, metric, priority, calendar, ...limit, targetBps: target(), creditBps: credit(),
    clause: `${section}.${RULE_IDS.indexOf(id) + 1}`,
  });
  return [
    make('P1_RESPONSE', 'response', 'P1', p1Response, { limitMinutes: r.pick([15, 30, 60]) }),
    make('P2_RESPONSE', 'response', 'P2', p2, { limitMinutes: r.pick([60, 120, 240]) }),
    make('P1_RESOLUTION', 'resolution', 'P1', p1Resolution, { limitMinutes: r.pick([240, 360, 480]) }),
    make('P2_RESOLUTION', 'resolution', 'P2', p2, { limitMinutes: r.pick([960, 1440, 1920]) }),
    make('RCA', 'rca', 'P1', 'business', { limitBusinessDays: r.int(2, 6) }),
  ];
}

function makeVersion(r, n, from, common) {
  const [days, start, end] = r.pick([
    [[1, 2, 3, 4, 5], '09:00', '17:00'], [[1, 2, 3, 4, 5], '08:30', '18:00'],
    [[1, 2, 3, 4, 5, 6], '08:00', '16:30'], [[1, 2, 3, 4, 7], '09:00', '17:30'],
  ]);
  return {
    id: `v${n}`, label: n === 1 ? 'Original' : `Amendment ${n - 1}`, effectiveFrom: from,
    timeZone: common.timeZone, currency: common.currency, businessHours: { days, start, end },
    holidays: [...common.holidays], monthlyFeeCents: r.int(100000, 4000000), capBps: r.pick([500, 1000, 1500, 2500]),
    pauseOnCustomerWait: r.chance(0.75), suspensions: [],
    rules: makeRules(r, n + 3), source: null,
  };
}

// ---- ticket timelines ----

// Builds the resolution clock for one rule: `start` is where the clock starts and
// nothing may interrupt it before `notBefore`. Returns null if the shape cannot fit.
function runClock(r, { start, v, rule, outcome, notBefore = start, tags }) {
  const cal = rule.calendar;
  const limit = rule.limitMinutes * MIN;
  const events = [];
  const status = (at, to) => events.push({ at, type: 'status', to });
  let used = openBetween(start, notBefore, v, cal);
  let now = notBefore;
  if (used > limit - 10 * MIN) return null;
  let goal = limit;
  if (outcome === 'MET' && !r.chance(0.12)) goal = used + r.minutes(5 * MIN, limit - used - MIN);
  if (outcome === 'MET' && goal === limit) tags.add('exact_due');
  if (cal === 'business') tags.add('business_hours');

  let paused = 0;
  const early = []; // closed in time, then reopened
  const stops = outcome === 'STUCK' ? 1 : r.pick([0, 0, 1, 1, 2]);
  for (let i = 0; i < stops && goal - used > 6 * MIN; i++) {
    const step = r.minutes(MIN, (goal - used) / 2);
    const from = addOpen(now, step, v, cal);
    used += step;
    const gap = r.minutes(10 * MIN, r.pick([3 * HOUR, DAY, 3 * DAY]));
    if (outcome === 'STUCK' || r.chance(0.6)) {
      status(from, 'waiting_customer');
      tags.add('customer_wait');
      if (outcome === 'STUCK') {
        tags.add('stuck_waiting');
        return { events, early, dueAt: null, resolvedAt: null, satisfiedAt: null };
      }
      now = from + gap;
      if (v.pauseOnCustomerWait) paused += openBetween(from, now, v, cal);
      else {
        // The clock keeps running, so the wait has to fit in what is left.
        tags.add('wait_not_paused');
        let spent = openBetween(from, now, v, cal);
        if (spent > goal - used - 2 * MIN) {
          spent = r.minutes(MIN, (goal - used) / 2);
          now = addOpen(from, spent, v, cal);
        }
        used += spent;
      }
    } else {
      status(from, 'resolved');
      tags.add('reopened');
      now = from + gap;
      early.push({ ruleId: rule.id, at: from, reopened: now });
    }
    status(now, 'in_progress');
  }

  if (outcome === 'MET') {
    let at = addOpen(now, goal - used, v, cal);
    const extra = r.minutes(10 * MIN, 14 * HOUR);
    if (goal < limit && v.pauseOnCustomerWait && r.chance(0.12)) {
      // Closed straight from waiting on the customer.
      status(at, 'waiting_customer');
      tags.add('customer_wait');
      paused += openBetween(at, at + extra, v, cal);
      at += extra;
    } else if (r.chance(0.2) && goal + openBetween(at, at + extra, v, cal) < limit) at += extra;
    status(at, 'resolved');
    if (paused && openBetween(start, at, v, cal) > limit) tags.add('saved_by_pause');
    return { events, early, dueAt: null, satisfiedAt: at, resolvedAt: at };
  }

  const dueAt = addOpen(now, limit - used, v, cal);
  let resolvedAt = null;
  if (r.chance(0.75)) {
    const close = r.chance(0.2);
    if (close) tags.add('one_second_late');
    resolvedAt = dueAt + (close ? 1000 : r.minutes(MIN, 3 * DAY));
    status(resolvedAt, 'resolved');
    if (r.chance(0.15)) {
      tags.add('reopened');
      status(resolvedAt + 2 * HOUR, 'in_progress');
      resolvedAt += 2 * HOUR + r.minutes(MIN, DAY);
      status(resolvedAt, 'resolved');
    }
  }
  return { events, early, dueAt, satisfiedAt: null, resolvedAt };
}

// Response instant for the wanted outcome, not before `notBefore`.
function respond(r, { start, v, rule, outcome, notBefore = start, tags }) {
  const limit = rule.limitMinutes * MIN;
  const dueAt = addOpen(start, limit, v, rule.calendar);
  if (outcome === 'MET') {
    const spent = openBetween(start, notBefore, v, rule.calendar);
    if (spent > limit - 3 * MIN) return null;
    const exact = r.chance(0.1);
    if (exact) tags.add('exact_due');
    const at = exact ? dueAt : addOpen(notBefore, r.minutes(MIN, limit - spent - MIN), v, rule.calendar);
    return { at, outcomeAt: at };
  }
  if (dueAt <= notBefore) return null;
  const close = r.chance(0.25);
  if (close) tags.add('one_second_late');
  const at = close ? dueAt + 1000 : addOpen(dueAt, r.minutes(MIN, limit), v, rule.calendar) + MIN;
  return { at, outcomeAt: dueAt };
}

function responseEvents(r, at) {
  const how = r.int(0, 2);
  if (how === 0) return [{ at, type: 'response' }];
  if (how === 1) return [{ at, type: 'status', to: 'in_progress' }];
  return [{ at, type: 'response' }, { at: at + 20000, type: 'status', to: 'in_progress' }];
}

function addRca(r, world, ticket, resolvedAt, outcome) {
  const v = inForce(world.versions, resolvedAt);
  const rule = ruleOf(v, 'RCA');
  if (!rule) return;
  const dueAt = closeOfNthWorkday(resolvedAt, rule.limitBusinessDays, v);
  if (outcome === 'MET') {
    const at = r.chance(0.15) ? dueAt : resolvedAt + r.minutes(MIN, dueAt - resolvedAt - MIN);
    if (at === dueAt) ticket.tags.add('exact_due');
    ticket.events.push({ at, type: 'rca_delivered' });
    ticket.truth.push({ ruleId: 'RCA', outcome, at, resolvedAt, startAt: resolvedAt });
  } else if (outcome === 'FAILED') {
    const told = r.chance(0.4);
    const at = told ? resolvedAt + r.minutes(HOUR, dueAt - resolvedAt + 2 * DAY)
      : dueAt + (r.chance(0.3) ? 1000 : r.minutes(MIN, 6 * DAY));
    if (told) ticket.tags.add('rca_not_delivered');
    ticket.events.push({ at, type: told ? 'rca_not_delivered' : 'rca_delivered' });
    ticket.truth.push({ ruleId: 'RCA', outcome, at: dueAt, resolvedAt, recordedAt: at, startAt: resolvedAt });
  } else {
    ticket.tags.add('rca_unknown');
    ticket.truth.push({ ruleId: 'RCA', outcome: 'UNKNOWN', at: dueAt, resolvedAt, startAt: resolvedAt });
  }
}

const blank = (createdAt, priority) => ({ createdAt, priority, events: [], truth: [], early: [], tags: new Set(), historyComplete: true });

function plainTicket(r, world, createdAt, want) {
  const { priority } = want;
  const v = inForce(world.versions, createdAt);
  if (!v) return null;
  const t = blank(createdAt, priority);
  const responseRule = ruleOf(v, `${priority}_RESPONSE`);
  const rule = ruleOf(v, `${priority}_RESOLUTION`);
  // Never touched at all: both clocks run out.
  if (want.response === 'FAILED' && want.resolution === 'FAILED' && responseRule && r.chance(0.2)) {
    for (const x of [responseRule, rule]) {
      t.truth.push({ ruleId: x.id, outcome: 'FAILED', at: addOpen(createdAt, x.limitMinutes * MIN, v, x.calendar), startAt: createdAt });
    }
    return t;
  }
  const reply = respond(r, {
    start: createdAt, v, rule: responseRule ?? { limitMinutes: 60, calendar: rule.calendar },
    outcome: want.response, tags: t.tags,
  });
  if (!reply) return null;
  t.events.push(...responseEvents(r, reply.at));
  if (responseRule) t.truth.push({ ruleId: responseRule.id, outcome: want.response, at: reply.outcomeAt, startAt: createdAt });
  const run = runClock(r, { start: createdAt, v, rule, outcome: want.resolution, notBefore: reply.at + 20000, tags: t.tags });
  if (!run) return null;
  t.events.push(...run.events);
  t.early.push(...run.early);
  if (want.resolution === 'STUCK') {
    if (!v.pauseOnCustomerWait) t.truth.push({ ruleId: rule.id, outcome: 'FAILED', at: addOpen(createdAt, rule.limitMinutes * MIN, v, rule.calendar), startAt: createdAt });
  } else t.truth.push({ ruleId: rule.id, outcome: want.resolution, at: run.satisfiedAt ?? run.dueAt, startAt: createdAt });
  if (priority === 'P1' && run.resolvedAt) addRca(r, world, t, run.resolvedAt, want.rca);
  return t;
}

// Missing evidence: the events that survive never decide response or resolution.
function unknownTicket(r, world, createdAt, want) {
  const t = plainTicket(r, world, createdAt, want);
  if (!t) return null;
  const rca = t.truth.filter((x) => x.ruleId === 'RCA');
  const priorities = r.chance(0.35) ? ['P1', 'P2'] : [want.priority];
  if (priorities.length === 2) {
    t.priority = null;
    t.tags.add('null_priority');
    t.historyComplete = r.chance(0.5);
  } else {
    t.historyComplete = false;
    t.events = t.events.filter((e) => e.type !== 'response');
  }
  if (!t.historyComplete) t.tags.add('incomplete_history');
  t.truth = priorities.flatMap((p) => ['RESPONSE', 'RESOLUTION'].map((m) => ({ ruleId: `${p}_${m}`, outcome: 'UNKNOWN', at: createdAt, startAt: createdAt })));
  t.early = [];
  // With a gap in the history a missed report cannot be confirmed.
  if (t.priority) t.truth.push(...rca.map((x) => (x.outcome === 'FAILED' ? { ...x, outcome: 'UNKNOWN' } : x)));
  return t;
}

const HOPS = ['raise', 'raise', 'lower', 'lower', 'fail_then_lower', 'out_of_scope', 'back', 'swing'];

function hopTicket(r, world, createdAt, want) {
  const { versions } = world;
  const v = inForce(versions, createdAt);
  if (!v) return null;
  const kind = want.hop;
  const early = r.chance(0.5); // answered before the priority changed
  const rule = (ver, p, m) => ruleOf(ver, `${p}_${m}`);
  const change = (t, at, to) => t.events.push({ at, type: 'priority', to });
  const truth = (t, x, outcome, at, startAt = createdAt) => t.truth.push({ ruleId: x.id, outcome, at, startAt });

  if (kind === 'raise') {
    const [low, high] = r.pick([['P2', 'P1'], ['P2', 'P1'], ['P3', 'P1'], ['P3', 'P2'], ['P4', 'P1']]);
    const t = blank(createdAt, low);
    t.tags.add('priority_raised');
    const lowReply = rule(v, low, 'RESPONSE');
    const lowFix = rule(v, low, 'RESOLUTION');
    if (low === 'P2' && !lowReply) return null;
    let at;
    let answered = null;
    if (early) {
      if (low === 'P2') {
        answered = respond(r, { start: createdAt, v, rule: lowReply, outcome: 'MET', tags: t.tags });
        truth(t, lowReply, 'MET', answered.at);
        at = addOpen(createdAt, r.minutes(MIN, (lowFix.limitMinutes - 5) * MIN), v, lowFix.calendar);
      } else {
        answered = { at: createdAt + r.minutes(MIN, 5 * HOUR) };
        at = answered.at + r.minutes(MIN, 2 * DAY);
      }
      if (at <= answered.at + 30000) return null;
    } else {
      at = low === 'P2' ? addOpen(createdAt, r.minutes(MIN, (lowReply.limitMinutes - 5) * MIN), v, lowReply.calendar)
        : createdAt + r.minutes(MIN, 2 * DAY);
    }
    change(t, at, high);
    const v2 = inForce(versions, at);
    if (!early) {
      const highReply = rule(v2, high, 'RESPONSE');
      if (!highReply) return null;
      answered = respond(r, { start: at, v: v2, rule: highReply, outcome: want.response, tags: t.tags });
      if (!answered) return null;
      truth(t, highReply, want.response, answered.outcomeAt, at);
    }
    t.events.push(...responseEvents(r, answered.at));
    const fix = rule(v2, high, 'RESOLUTION');
    const run = runClock(r, { start: at, v: v2, rule: fix, outcome: want.resolution, notBefore: Math.max(at + 20000, answered.at + 20000), tags: t.tags });
    if (!run) return null;
    t.events.push(...run.events);
    t.early.push(...run.early);
    truth(t, fix, want.resolution, run.satisfiedAt ?? run.dueAt, at);
    if (high === 'P1' && run.resolvedAt) addRca(r, world, t, run.resolvedAt, want.rca);
    return t;
  }

  if (kind === 'lower') {
    const t = blank(createdAt, 'P1');
    t.tags.add('priority_lowered');
    const [r1, f1, r2, f2] = [rule(v, 'P1', 'RESPONSE'), rule(v, 'P1', 'RESOLUTION'), rule(v, 'P2', 'RESPONSE'), rule(v, 'P2', 'RESOLUTION')];
    if (!r2) return null;
    let at;
    let answered;
    if (early) {
      answered = respond(r, { start: createdAt, v, rule: r1, outcome: 'MET', tags: t.tags });
      truth(t, r1, 'MET', answered.at);
      at = addOpen(createdAt, r.minutes(MIN, (f1.limitMinutes - 5) * MIN), v, f1.calendar);
      if (at <= answered.at + 30000) return null;
    } else {
      at = addOpen(createdAt, r.minutes(MIN, (r1.limitMinutes - 5) * MIN), v, r1.calendar);
      // The P2 clock has been running since the ticket was opened.
      answered = respond(r, { start: createdAt, v, rule: r2, outcome: want.response, notBefore: at, tags: t.tags });
      if (!answered || answered.at <= at) return null;
      truth(t, r2, want.response, answered.outcomeAt);
    }
    change(t, at, 'P2');
    t.events.push(...responseEvents(r, answered.at));
    const run = runClock(r, { start: createdAt, v, rule: f2, outcome: want.resolution, notBefore: Math.max(at, answered.at) + 20000, tags: t.tags });
    if (!run) return null;
    t.events.push(...run.events);
    t.early.push(...run.early);
    truth(t, f2, want.resolution, run.satisfiedAt ?? run.dueAt);
    return t;
  }

  if (kind === 'fail_then_lower') {
    const t = blank(createdAt, 'P1');
    t.tags.add('failed_then_lowered');
    const [reply, fix] = [rule(v, 'P1', 'RESPONSE'), rule(v, 'P1', 'RESOLUTION')];
    const answered = respond(r, { start: createdAt, v, rule: reply, outcome: 'MET', tags: t.tags });
    t.events.push(...responseEvents(r, answered.at));
    truth(t, reply, 'MET', answered.at);
    const dueAt = addOpen(createdAt, fix.limitMinutes * MIN, v, fix.calendar);
    truth(t, fix, 'FAILED', dueAt);
    const at = dueAt + r.minutes(MIN, 8 * HOUR);
    change(t, at, r.pick(['P2', 'P3']));
    t.events.push({ at: at + r.minutes(MIN, DAY), type: 'status', to: 'resolved' });
    return t;
  }

  // The rest start as P2, answered in time.
  const [reply, fix] = [rule(v, 'P2', 'RESPONSE'), rule(v, 'P2', 'RESOLUTION')];
  if (!reply) return null;
  const t = blank(createdAt, 'P2');
  const answered = respond(r, { start: createdAt, v, rule: reply, outcome: 'MET', tags: t.tags });
  t.events.push(...responseEvents(r, answered.at));
  truth(t, reply, 'MET', answered.at);
  const dueAt = addOpen(createdAt, fix.limitMinutes * MIN, v, fix.calendar);

  if (kind === 'out_of_scope') {
    const at = addOpen(createdAt, r.minutes(MIN, (fix.limitMinutes - 5) * MIN), v, fix.calendar);
    if (at <= answered.at + 30000) return null;
    t.tags.add('lowered_out_of_scope');
    change(t, at, r.pick(['P3', 'P4']));
    t.events.push({ at: at + r.minutes(MIN, 6 * DAY), type: 'status', to: 'resolved' });
    return t;
  }
  let first;
  let second;
  if (kind === 'back') {
    first = addOpen(createdAt, r.minutes(MIN, (fix.limitMinutes - 5) * MIN), v, fix.calendar);
    second = dueAt + r.minutes(MIN, 3 * DAY);
    t.tags.add('back_after_due');
    change(t, first, 'P3');
  } else {
    first = dueAt - r.minutes(MIN, 2 * HOUR);
    const v2 = inForce(versions, first);
    const p1 = rule(v2, 'P1', 'RESOLUTION');
    second = dueAt + r.minutes(MIN, HOUR);
    if (addOpen(first, p1.limitMinutes * MIN, v2, p1.calendar) <= second) return null;
    t.tags.add('swing_after_due');
    change(t, first, 'P1');
  }
  if (first <= answered.at + 30000) return null;
  change(t, second, 'P2');
  truth(t, fix, 'FAILED', second);
  if (r.chance(0.7)) t.events.push({ at: second + r.minutes(MIN, 2 * DAY), type: 'status', to: 'resolved' });
  return t;
}

// ---- the month plan ----

function planCount(r, label, n, targetBps) {
  const allowed = Math.floor((n * (10000 - targetBps)) / 10000);
  if (label === 'met') return { bad: r.int(0, allowed), suspended: false };
  if (label === 'credit') return { bad: Math.min(n, allowed + 1 + r.int(0, 2)), suspended: false };
  if (label === 'suspended') return { bad: Math.min(n, allowed + 1 + r.int(0, 1)), suspended: true };
  return { bad: 0, suspended: false };
}

function fillMonth(r, world, month) {
  const tz = world.timeZone;
  const from = atLocal(`${month}-01`, '00:00', tz);
  const to = atLocal(`${nextMonth(month)}-01`, '00:00', tz);
  const v = inForce(world.versions, from) ?? world.versions[0];
  const labels = world.labels[month];

  const createdAt = () => {
    const x = r.next();
    let at = x < 0.76 ? from + r.minutes(0, to - from - MIN) : x < 0.88 ? from - r.minutes(MIN, 6 * DAY) : to - r.minutes(MIN, 3 * DAY);
    if (r.chance(0.6)) {
      // Most tickets are opened in the working day.
      const d = dateOf(at, tz);
      at = atLocal(d, '08:00', tz) + r.minutes(0, 10 * HOUR);
    }
    return r.chance(0.15) ? at + r.int(1, 25) * 1000 : at;
  };
  const place = (build, want) => {
    let spare = null;
    for (let i = 0; i < 60; i++) {
      const at = createdAt();
      const t = build(r, world, at, want);
      if (!t || !inForce(world.versions, at)) continue;
      spare = t;
      const right = t.truth.every((x) => {
        const plan = want.plan?.[x.ruleId];
        if (x.outcome !== 'FAILED' || !plan) return true;
        const money = inForce(world.versions, x.at);
        return money && isSuspended(money, x.at) === plan.suspended && x.at >= from && x.at < to;
      });
      if (right) break;
    }
    if (!spare) return;
    if (spare.createdAt % MIN) spare.tags.add('odd_seconds');
    world.tickets.push(spare);
  };

  if (world.empty) return;
  for (const priority of ['P1', 'P2']) {
    const n = priority === 'P1' ? r.int(3, 11) : r.int(4, 14);
    const ids = priority === 'P1' ? ['P1_RESPONSE', 'P1_RESOLUTION', 'RCA'] : ['P2_RESPONSE', 'P2_RESOLUTION'];
    const plan = {};
    const outcomes = {};
    let unknown = 0;
    for (const id of ids) {
      const target = ruleOf(v, id)?.targetBps ?? 9000;
      plan[id] = planCount(r, labels[id], n, target);
      const badLabel = id === 'RCA' && labels[id] === 'unverified' ? 'UNKNOWN' : 'FAILED';
      if (badLabel === 'UNKNOWN') plan[id].bad = Math.min(n, Math.floor((n * (10000 - target)) / 10000) + 1);
      else if (labels[id] === 'unverified') unknown = Math.max(unknown, Math.floor((n * (10000 - target)) / 10000) + r.int(1, 2));
      outcomes[id] = r.shuffle(Array.from({ length: n }, (_, i) => (i < plan[id].bad ? badLabel : 'MET')));
    }
    for (let i = 0; i < n; i++) {
      place(plainTicket, {
        priority, plan, response: outcomes[ids[0]][i], resolution: outcomes[ids[1]][i], rca: outcomes.RCA?.[i],
      });
    }
    for (let i = 0; i < unknown; i++) place(unknownTicket, { priority, response: 'MET', resolution: r.pick(['MET', 'FAILED']), rca: 'MET' });
  }
  const mostly = () => (r.chance(0.75) ? 'MET' : 'FAILED');
  for (let i = r.pick([0, 0, 1, 2, 3]); i > 0; i--) {
    place(hopTicket, { hop: r.pick(HOPS), response: mostly(), resolution: mostly(), rca: r.pick(['MET', 'MET', 'MET', 'FAILED', 'UNKNOWN']) });
  }
  if (r.chance(0.1)) place(plainTicket, { priority: r.pick(['P1', 'P2']), response: 'MET', resolution: 'STUCK' });
  if (r.chance(0.12)) place(unknownTicket, { priority: r.pick(['P1', 'P2']), response: 'MET', resolution: 'MET', rca: r.pick(['MET', 'FAILED', 'UNKNOWN']) });
  // Low-priority noise that no rule measures.
  for (let i = r.int(0, 3); i > 0; i--) {
    const t = blank(createdAt(), r.pick(['P3', 'P4']));
    t.events.push({ at: t.createdAt + r.minutes(HOUR, 9 * DAY), type: 'status', to: 'resolved' });
    world.tickets.push(t);
  }
}

function makeWorld(r, months, year) {
  const timeZone = r.pick(ZONES);
  const first = months[0];
  const last = months.at(-1);
  const holidays = new Set();
  for (let i = -1; i <= months.length; i++) {
    const m = nextMonth(first, i);
    for (let k = r.int(0, 2); k > 0; k--) holidays.add(`${m}-${String(r.int(1, 28)).padStart(2, '0')}`);
  }
  const common = { timeZone, currency: r.pick(['USD', 'EUR', 'GBP']), holidays: [...holidays].sort() };
  const world = { timeZone, months, versions: [], tickets: [], labels: {}, tags: new Set(), empty: !year && r.chance(0.02) };
  const day = (a, b) => String(r.int(a, b)).padStart(2, '0');

  const lateStart = !year && r.chance(0.06);
  world.versions.push(makeVersion(r, 1, lateStart ? `${first}-${day(4, 12)}` : `${nextMonth(first, -r.int(3, 20))}-01`, common));
  const amend = (from) => world.versions.push(makeVersion(r, world.versions.length + 1, from, common));
  if (year) {
    amend(`${months[r.int(2, 4)]}-${day(5, 24)}`);
    amend(`${months[r.int(6, 7)]}-01`);
    amend(`${months[r.int(9, 10)]}-${day(5, 24)}`);
  } else {
    const x = r.next();
    if (!lateStart && x < 0.4) amend(`${first}-${day(3, 26)}`);
    else if (!lateStart && x < 0.5) amend(`${first}-01`);
    if (r.chance(0.1)) amend(`${nextMonth(last)}-${day(3, 26)}`);
  }
  if (world.versions.length > 1 && r.chance(0.2)) {
    if (r.chance(0.5)) world.versions[0].rules = world.versions[0].rules.filter((x) => x.id !== 'RCA');
    else {
      const gone = r.pick(['RCA', 'P2_RESPONSE']);
      world.versions.at(-1).rules = world.versions.at(-1).rules.filter((x) => x.id !== gone);
    }
  }
  if (r.chance(0.1)) world.versions.at(-1).holidays = world.versions.at(-1).holidays.slice(1);

  const deck = ['met', 'met', 'met', 'credit', 'credit', 'suspended', 'unverified'];
  for (const month of months) {
    world.labels[month] = Object.fromEntries(RULE_IDS.map((id) => [id, r.pick(deck)]));
    const wanted = Object.values(world.labels[month]).includes('suspended');
    if (wanted || r.chance(0.08)) {
      const a = r.int(1, 14);
      const from = `${month}-${String(a).padStart(2, '0')}`;
      const s = { from, to: plusDays(from, r.int(4, 16)), clause: '9.1', reason: 'Customer payment overdue' };
      for (const v of world.versions) if (r.chance(0.92)) v.suspensions.push({ ...s });
    }
  }
  for (const month of months) fillMonth(r, world, month);

  if (lateStart) {
    // Opened, answered and closed before the contract began.
    const begin = startOf(world.versions[0]);
    for (let i = r.int(1, 3); i > 0; i--) {
      const t = blank(begin - r.minutes(30 * HOUR, 60 * HOUR), 'P2');
      t.events.push({ at: t.createdAt + HOUR, type: 'response' }, { at: t.createdAt + 20 * HOUR, type: 'status', to: 'resolved' });
      t.tags.add('before_contract');
      world.tickets.push(t);
    }
  }
  world.tickets.sort((a, b) => a.createdAt - b.createdAt);
  world.tickets.forEach((t, i) => {
    t.key = `SUP-${i + 1}`;
    t.events.sort((a, b) => a.at - b.at);
    if (t.events.length > 1 && r.chance(0.15) && new Set(t.events.map((e) => e.at)).size === t.events.length) {
      t.events = r.shuffle(t.events);
      t.tags.add('unsorted_events');
    }
  });
  return world;
}

// ---- the answer key ----

// What was knowable at `asOf` about a ticket built to end a certain way.
export function truthAt(ticket, asOf) {
  const out = [];
  if (ticket.createdAt > asOf) return out;
  for (const x of ticket.truth) {
    if (x.at > asOf) continue;
    if (x.ruleId === 'RCA' && x.resolvedAt > asOf) continue;
    const unseen = x.ruleId === 'RCA' && x.outcome === 'FAILED' && x.recordedAt > asOf;
    out.push(unseen ? { ...x, outcome: 'UNKNOWN' } : x);
  }
  return out;
}

const resolvedThenReopened = (t, asOf) => {
  const s = t.events.filter((e) => e.type === 'status').sort((a, b) => a.at - b.at);
  return s.some((e, i) => e.to === 'resolved' && e.at <= asOf && s[i + 1] && s[i + 1].at > asOf);
};

function countMonth(world, month, asOf) {
  const { versions, timeZone: tz } = world;
  const from = atLocal(`${month}-01`, '00:00', tz);
  const to = atLocal(`${nextMonth(month)}-01`, '00:00', tz);
  const live = versions.filter((v, i) => startOf(v) < to && (i + 1 === versions.length || startOf(versions[i + 1]) > from));
  const rows = [];
  let reopenedLater = false;
  let evidenceGap = false;
  for (const id of RULE_IDS) {
    const holders = live.filter((v) => ruleOf(v, id));
    if (!holders.length) continue;
    const c = { total: 0, met: 0, failed: 0, suspended: 0, unknown: 0 };
    let unknownOpen = 0;
    const fails = [];
    for (const t of world.tickets) {
      for (const x of truthAt(t, asOf)) {
        if (x.ruleId !== id || x.at < from || x.at >= to) continue;
        const v = inForce(versions, x.at);
        if (!v || !ruleOf(v, id)) continue;
        const off = isSuspended(v, x.at);
        c.total++;
        if (x.outcome === 'MET') c.met++;
        else if (x.outcome === 'UNKNOWN') {
          c.unknown++;
          if (!off) unknownOpen++;
        } else if (off) c.suspended++;
        else {
          c.failed++;
          fails.push({ at: x.at, v, key: t.key });
        }
      }
    }
    // Same instant: text order of the key.
    fails.sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1));
    // Closed in time this month, reopened after it: counted elsewhere now, but
    // the credit must still stand with the ticket put back as met.
    const movedOut = world.tickets.filter((t) => t.early.some((x) => {
      const v = inForce(versions, x.at);
      return x.ruleId === id && x.at >= from && x.at < to && x.reopened >= to && x.reopened <= asOf && v && ruleOf(v, id);
    })).length;
    // Evidence is missing, so the ticket may really belong here: put it back too.
    // For reports: a P1 closed at least once under a contract with the rule, and
    // no word yet on its report.
    const reported = (t) => t.events.some((e) => e.type.startsWith('rca_') && e.at <= asOf);
    const priorityAt = (t, at) => t.events.filter((e) => e.type === 'priority' && e.at <= at).sort((x, y) => x.at - y.at).at(-1)?.to ?? t.priority;
    const wasResolvedP1 = (t) => t.events.some((e) => {
      if (e.type !== 'status' || e.to !== 'resolved' || e.at > asOf || priorityAt(t, e.at) !== 'P1') return false;
      const v = inForce(versions, e.at);
      return Boolean(v && ruleOf(v, 'RCA'));
    });
    const mayBeHere = world.tickets.filter((t) => {
      if (t.createdAt >= to || t.createdAt > asOf) return false;
      const gap = !t.historyComplete || t.priority === null || (id === 'RCA' && wasResolvedP1(t) && !reported(t));
      return gap && !truthAt(t, asOf).some((x) => {
        const v = inForce(versions, x.at);
        return x.ruleId === id && x.at >= from && x.at < to && v && ruleOf(v, id);
      });
    }).length;
    // A breach means more misses than the target allows: misses / total > 1 - target.
    const breach = (misses, bps, all = c.total) => BigInt(misses) * 10000n > BigInt(all) * BigInt(10000 - bps);
    const lastV = holders.at(-1);
    const t = ruleOf(lastV, id).targetBps;
    const firstBreach = (all) => fails.findIndex((f, i) => breach(i + 1, ruleOf(f.v, id).targetBps, all));
    const doubt = c.unknown + movedOut + mayBeHere > 0;
    let hit = firstBreach(c.total + movedOut + mayBeHere);
    const worth = (v) => share(v.monthlyFeeCents, ruleOf(v, id).creditBps);
    if (hit >= 0 && doubt && holders.some((v) => startOf(v) < startOf(fails[hit].v) && worth(v) < worth(fails[hit].v))) hit = -1;
    const onlyWithout = hit < 0 && doubt && firstBreach(c.total) >= 0;
    if (onlyWithout && movedOut && firstBreach(c.total + movedOut) < 0) reopenedLater = true;
    else if (onlyWithout) evidenceGap = true;
    let verdict = 'MET';
    if (hit >= 0) verdict = 'CREDIT';
    else if (onlyWithout || breach(c.failed + unknownOpen, t)) verdict = 'UNVERIFIED';
    else if (breach(c.failed + c.suspended, t)) verdict = 'SUSPENDED';
    else if (breach(c.failed + c.suspended + c.unknown, t)) verdict = 'UNVERIFIED';
    rows.push({ id, doubt, verdict, counts: c, v: hit >= 0 ? fails[hit].v : lastV, decisive: hit >= 0 ? fails[hit].key : null });
  }
  return { rows, live, from, to, reopenedLater, evidenceGap };
}

// Integer share in basis points, rounded down.
const share = (cents, bps) => Number((BigInt(cents) * BigInt(bps)) / 10000n);

function addMoney(rows, invoice, month, live) {
  const due = rows.filter((x) => x.verdict === 'CREDIT');
  const capFrom = rows.some((x) => x.doubt) ? live : due.map((x) => x.v);
  const cap = due.length ? Math.min(...capFrom.map((v) => share(v.monthlyFeeCents, v.capBps))) : 0;
  let room = cap;
  for (const x of rows) {
    const gross = share(x.v.monthlyFeeCents, ruleOf(x.v, x.id).creditBps);
    x.clause = ruleOf(x.v, x.id).clause;
    Object.assign(x, { grossCents: 0, dueCents: 0, creditedCents: 0, outstandingCents: 0, unverifiedCents: 0, suspendedCents: 0, result: x.verdict });
    if (x.verdict === 'UNVERIFIED') x.unverifiedCents = gross;
    if (x.verdict === 'SUSPENDED') x.suspendedCents = gross;
    if (x.verdict === 'CREDIT') {
      x.grossCents = gross;
      x.dueCents = Math.min(gross, room);
      room -= x.dueCents;
    }
  }
  let given = 0;
  if (invoice) {
    const credits = invoice.lines.filter((l) => l.type === 'credit' && l.month === month);
    given = credits.reduce((s, l) => s + Math.abs(l.amountCents), 0);
    let pool = given;
    for (const x of due) {
      const own = credits.filter((l) => l.clause === x.clause).reduce((s, l) => s + Math.abs(l.amountCents), 0);
      x.creditedCents = Math.min(own, x.dueCents);
      pool -= x.creditedCents;
    }
    for (const x of due) {
      const more = Math.min(pool, x.dueCents - x.creditedCents);
      x.creditedCents += more;
      pool -= more;
    }
  }
  for (const x of due) {
    if (!invoice) {
      x.result = 'UNVERIFIED';
      // An unverified finding shows nothing due; the amount moves across.
      x.unverifiedCents = x.dueCents;
      x.dueCents = x.grossCents = 0;
      continue;
    }
    x.outstandingCents = x.dueCents - x.creditedCents;
    x.result = x.creditedCents === 0 ? 'CREDIT_DUE' : x.outstandingCents === 0 ? 'ALREADY_CREDITED' : 'PARTLY_CREDITED';
  }
  const sum = (k) => rows.reduce((s, x) => s + x[k], 0);
  return {
    perRule: Object.fromEntries(rows.map((x) => [x.id, {
      result: x.result, counts: x.counts, decisiveTicket: x.decisive, clause: x.clause, grossCents: x.grossCents, dueCents: x.dueCents,
      creditedCents: x.creditedCents, outstandingCents: x.outstandingCents, unverifiedCents: x.unverifiedCents, suspendedCents: x.suspendedCents,
    }])),
    capCents: due.length ? cap : null, dueCents: sum('dueCents'), creditedCents: sum('creditedCents'), outstandingCents: sum('outstandingCents'),
    unverifiedCents: sum('unverifiedCents'), suspendedCents: sum('suspendedCents'),
    totalOutstandingCents: invoice ? Math.max(0, sum('dueCents') - given) : 0,
    unmatchedCreditCents: given - sum('creditedCents'),
  };
}

function makeInvoice(r, world, month, rows, live, tags) {
  if (r.chance(0.1)) {
    tags.add('invoice_missing');
    return null;
  }
  const id = `INV-${month}`;
  const lines = [];
  const line = (type, clause, description, amountCents, m = month) => lines.push({ id: `L${lines.length + 1}`, month: m, type, clause, description, amountCents });
  const credit = (clause, cents, m) => cents > 0 && line('credit', clause, 'Service credit', r.chance(0.7) ? -cents : cents, m);
  line('fee', null, 'Monthly service fee', live.at(-1).monthlyFeeCents);
  if (r.chance(0.3)) line('other', null, 'On-site visit', r.int(1000, 90000));
  if (r.chance(0.12)) {
    credit(r.pick(rows)?.clause ?? null, r.int(1000, 80000), nextMonth(month, r.pick([-1, 1])));
    tags.add('other_month_credit');
  }
  const due = rows.filter((x) => x.dueCents > 0);
  const total = due.reduce((s, x) => s + x.dueCents, 0);
  const mode = r.pick(['none', 'none', 'full', 'full', 'partial', 'partial', 'excess', 'unlabelled', 'unknown', 'mixed']);
  if (!due.length) {
    if (r.chance(0.08)) credit(null, r.int(500, 50000));
    return { id, currency: live.at(-1).currency, lines };
  }
  if (mode === 'none') tags.add('no_credit');
  if (mode === 'full') {
    tags.add('full_credit');
    for (const x of due) {
      const part = r.chance(0.3) ? Math.floor(x.dueCents / 3) : 0;
      credit(x.clause, part);
      credit(x.clause, x.dueCents - part);
    }
  }
  if (mode === 'partial') {
    tags.add('partial_credit');
    for (const x of due) if (r.chance(0.7)) credit(x.clause, r.int(1, x.dueCents));
  }
  if (mode === 'excess') {
    tags.add('excess_credit');
    credit(due[0].clause, due[0].dueCents + r.int(1, total));
  }
  if (mode === 'unlabelled') {
    tags.add('unlabelled_credit');
    credit(null, r.int(1, Math.floor(total * 1.2) + 1));
  }
  if (mode === 'unknown') {
    tags.add('unknown_clause_credit');
    credit(r.pick(['99.9', '3.7']), r.int(1, total));
  }
  if (mode === 'mixed') {
    tags.add('unlabelled_credit');
    credit(r.pick(rows).clause, r.int(1, total));
    credit(null, r.int(1, Math.ceil(total / 2)));
  }
  return { id, currency: live.at(-1).currency, lines: r.shuffle(lines) };
}

function changesOffset(from, to, tz) {
  return offsetAt(from, tz) !== offsetAt(to, tz);
}

function reviewCase(r, world, month, { inProgress }) {
  const { versions, timeZone: tz } = world;
  const from = atLocal(`${month}-01`, '00:00', tz);
  const to = atLocal(`${nextMonth(month)}-01`, '00:00', tz);
  let asOf = (inProgress ? from + r.int(9, 25) * DAY : to + r.int(1, 40) * DAY) + r.int(0, 23) * HOUR + 37000;
  // Look only at moments when no ticket sits between a closure and a reopening.
  for (let i = 0; i < 48 && world.tickets.some((t) => resolvedThenReopened(t, asOf)); i++) asOf += HOUR;
  const tickets = world.tickets.filter((t) => t.createdAt <= asOf && !resolvedThenReopened(t, asOf));
  const seen = { ...world, tickets };
  const { rows, live, reopenedLater, evidenceGap } = countMonth(seen, month, asOf);
  const tags = new Set(world.tags);
  if (reopenedLater) tags.add('reopened_after_month');
  if (evidenceGap) tags.add('credit_withheld_for_gap');
  addMoney(rows, { lines: [] }, month, live);
  const invoice = makeInvoice(r, world, month, rows, live, tags);
  const key = addMoney(rows, invoice, month, live);

  if (inProgress) tags.add('in_progress');
  if (!tickets.length) tags.add('no_tickets');
  if (changesOffset(from, to, tz)) tags.add('clock_change');
  if (live.some((v) => startOf(v) > from) && live.length > 1) tags.add('mid_month_amendment');
  if (versions.slice(1).some((v) => v.effectiveFrom === `${month}-01`)) tags.add('amendment_at_month_start');
  if (versions.some((v) => startOf(v) >= to)) tags.add('future_version');
  for (let i = 1; i < live.length; i++) {
    const [a, b] = [live[i - 1].rules.map((x) => x.id), live[i].rules.map((x) => x.id)];
    if (b.some((x) => !a.includes(x))) tags.add('rule_added');
    if (a.some((x) => !b.includes(x))) tags.add('rule_removed');
  }
  if (live.some((v) => v.suspensions.some((s) => s.from < `${nextMonth(month)}-01` && s.to >= `${month}-01`))) tags.add('suspension');
  if (rows.some((x) => x.counts.suspended)) tags.add('failed_while_suspended');
  if (live.some((v) => v.holidays.some((d) => d.startsWith(month) && !isWorkday(d, v) && isWorkday(d, { ...v, holidays: [] })))) tags.add('holiday');
  if (rows.some((x) => x.verdict === 'CREDIT' && x.dueCents < x.grossCents)) tags.add('cap_reached');
  if (rows.some((x) => x.verdict === 'CREDIT' && x.dueCents === 0)) tags.add('cap_used_up');
  for (const t of tickets) {
    if (t.events.some((e) => e.at > asOf)) tags.add('future_events');
    const inMonth = truthAt(t, asOf).filter((x) => x.at >= from && x.at < to);
    const opened = t.createdAt >= from && t.createdAt < to;
    if (inMonth.length || opened) for (const g of t.tags) tags.add(g);
    if (inMonth.length && t.createdAt < from) tags.add('cross_month_in');
    if (opened && t.truth.some((x) => x.at >= to)) tags.add('cross_month_out');
    if (inMonth.some((x) => inForce(versions, x.startAt) !== inForce(versions, x.at))) tags.add('clock_and_money_versions_differ');
  }

  const input = {
    versions: structuredClone(versions),
    tickets: tickets.map((t) => ({
      key: t.key, summary: `Service problem ${t.key}`, createdAt: iso(t.createdAt), priority: t.priority,
      initialStatus: 'new', historyComplete: t.historyComplete, events: t.events.map((e) => ({ ...e, at: iso(e.at) })),
    })),
    invoice, month, asOf: iso(asOf),
  };
  // `expected` holds each ticket's designed outcome, for the self-check.
  const expected = Object.fromEntries(tickets.map((t) => [t.key, truthAt(t, asOf)
    .map((x) => ({ ruleId: x.ruleId, outcome: x.outcome, at: iso(x.at) }))]));
  return { input, key, tags: [...tags].sort(), expected };
}

const monthsFrom = (first, n) => Array.from({ length: n }, (_, i) => nextMonth(first, i));

export function generateMonth(seed) {
  const r = makeRandom(seed);
  // Lean towards the months when clocks change.
  const m = r.chance(0.35) ? r.pick([3, 4, 9, 10, 11]) : r.int(1, 12);
  const month = `${r.int(2024, 2026)}-${String(m).padStart(2, '0')}`;
  const world = makeWorld(r, [month], false);
  // A half-finished month may not hold an amendment that has not started yet.
  const inProgress = world.versions.every((v) => !v.effectiveFrom.startsWith(month) || v.effectiveFrom <= `${month}-08`) && r.chance(0.12);
  return { seed, ...reviewCase(r, world, month, { inProgress }) };
}

export function generateYear(seed) {
  const r = makeRandom(seed ^ 0x5bd1e995);
  const months = monthsFrom(`${r.int(2024, 2025)}-${String(r.int(1, 12)).padStart(2, '0')}`, 12);
  const world = makeWorld(r, months, true);
  return months.map((month) => ({ seed, ...reviewCase(r, world, month, { inProgress: false }) }));
}
