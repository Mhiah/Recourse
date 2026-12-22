// Checks the generator without the engine: node bench/selfcheck.js [seeds]
// A second evaluator steps each ticket through time a minute at a time and must
// reach the outcome the generator designed.
import assert from 'node:assert/strict';
import { generateMonth, generateYear, RULE_IDS, RESULTS, TAGS } from './generator.js';
import { addOpen, openBetween, closeOfNthWorkday, atLocal, dateOf } from './time.js';

const clocks = new Map();
const cells = new Map();
// Local weekday, date and minute of day, read straight from Intl for each minute.
function local(ms, tz) {
  const minute = Math.floor(ms / 60000);
  const id = `${tz}${Math.floor(minute / 15)}`;
  let c = cells.get(id);
  if (!c) {
    if (!clocks.has(tz)) {
      clocks.set(tz, new Intl.DateTimeFormat('sv-SE', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' }));
    }
    const [date, time] = clocks.get(tz).format(Math.floor(minute / 15) * 900000).split(' ');
    const [h, m] = time.split(':').map(Number);
    c = { date, minute: h * 60 + m, weekday: new Date(`${date}T12:00:00Z`).getUTCDay() || 7 };
    if (cells.size > 400000) cells.clear();
    cells.set(id, c);
  }
  return { ...c, minute: c.minute + (minute % 15) };
}
const clockMinutes = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
const workday = (l, v) => v.businessHours.days.includes(l.weekday) && !v.holidays.includes(l.date);
function open(ms, v, calendar) {
  if (calendar === '24x7') return true;
  const l = local(ms, v.timeZone);
  return workday(l, v) && l.minute >= clockMinutes(v.businessHours.start) && l.minute < clockMinutes(v.businessHours.end);
}
const versionOn = (versions, ms) => versions.filter((v) => v.effectiveFrom <= local(ms, v.timeZone).date).at(-1);
const severity = (p) => ({ P1: 1, P2: 2, P3: 3, P4: 4 })[p];

function stepThrough(ticket, versions, asOf) {
  const found = [];
  const start = Date.parse(ticket.createdAt);
  const events = ticket.events.map((e) => ({ ...e, ms: Date.parse(e.at) })).filter((e) => e.ms <= asOf).sort((a, b) => a.ms - b.ms);
  const put = (ruleId, outcome, ms) => found.push({ ruleId, outcome, at: new Date(ms).toISOString() });
  const statuses = events.filter((e) => e.type === 'status');
  const closed = statuses.at(-1)?.to === 'resolved' ? statuses.at(-1).ms : null;
  const answered = events.find((e) => e.type === 'response' || (e.type === 'status' && e.to !== 'new'))?.ms ?? null;

  if (!ticket.historyComplete || ticket.priority === null) {
    for (const p of ticket.priority ? [ticket.priority] : ['P1', 'P2']) {
      if (severity(p) > 2) continue;
      put(`${p}_RESPONSE`, 'UNKNOWN', start);
      put(`${p}_RESOLUTION`, 'UNKNOWN', start);
    }
  } else {
    const done = {};
    const timers = {};
    let priority = ticket.priority;
    let status = 'new';
    let now = start;
    let i = 0;
    while (now <= asOf && !(done.RESPONSE && done.RESOLUTION)) {
      for (; i < events.length && events[i].ms <= now; i++) {
        if (events[i].type === 'priority') priority = events[i].to;
        if (events[i].type === 'status') status = events[i].to;
      }
      for (const p of ['P1', 'P2']) {
        for (const m of ['RESPONSE', 'RESOLUTION']) {
          const id = `${p}_${m}`;
          if (!timers[id] && severity(priority) <= severity(p)) {
            const v = versionOn(versions, now);
            timers[id] = { v, rule: v?.rules.find((x) => x.id === id), used: 0, dueAt: null };
          }
          const k = timers[id];
          if (k?.rule && k.dueAt === null && k.used >= k.rule.limitMinutes * 60000) k.dueAt = now;
        }
      }
      for (const m of ['RESPONSE', 'RESOLUTION']) {
        if (done[m]) continue;
        const id = `${priority}_${m}`;
        const k = timers[id];
        const satisfied = now === (m === 'RESPONSE' ? answered : closed);
        const verdict = !k?.rule ? null : k.dueAt !== null && k.dueAt < now ? 'FAILED' : satisfied ? 'MET' : k.dueAt !== null ? 'FAILED' : null;
        if (verdict) put(id, verdict, now);
        if (verdict || satisfied) done[m] = true;
      }
      // Next stop: the minute mark, the next event, or a limit being reached.
      let next = Math.min((Math.floor(now / 60000) + 1) * 60000, events[i]?.ms ?? Infinity);
      const running = Object.entries(timers).filter(([id, k]) => k.rule && k.dueAt === null && open(now, k.v, k.rule.calendar)
        && (id.endsWith('RESPONSE') || !(status === 'resolved' || (status === 'waiting_customer' && k.v.pauseOnCustomerWait))));
      for (const [, k] of running) next = Math.min(next, now + k.rule.limitMinutes * 60000 - k.used);
      for (const [, k] of running) k.used += next - now;
      now = next;
    }
  }

  const priorityThen = closed === null ? null : events.filter((e) => e.type === 'priority' && e.ms <= closed).at(-1)?.to ?? ticket.priority;
  if (priorityThen === 'P1') {
    const v = versionOn(versions, closed);
    const rule = v?.rules.find((x) => x.id === 'RCA');
    if (rule) {
      // Walk minute by minute to the last open minute of the Nth working day.
      const day0 = local(closed, v.timeZone).date;
      const days = new Set();
      let due = null;
      for (let ms = Math.floor(closed / 60000) * 60000; due === null; ms += 60000) {
        const l = local(ms, v.timeZone);
        if (l.date === day0 || !workday(l, v)) continue;
        days.add(l.date);
        if (days.size === rule.limitBusinessDays && l.minute === clockMinutes(v.businessHours.end)) due = ms;
      }
      const sent = events.find((e) => e.type === 'rca_delivered')?.ms;
      const refused = events.some((e) => e.type === 'rca_not_delivered');
      if (sent <= due) put('RCA', 'MET', sent);
      else if (due <= asOf) put('RCA', (sent || refused) && ticket.historyComplete ? 'FAILED' : 'UNKNOWN', due);
    }
  }
  return found;
}

const byRule = (list) => [...list].sort((a, b) => (a.ruleId < b.ruleId ? -1 : 1));
function checkCase(c, name) {
  const asOf = Date.parse(c.input.asOf);
  const first = c.input.versions[0].effectiveFrom;
  for (const t of c.input.tickets) {
    if (local(Date.parse(t.createdAt), c.input.versions[0].timeZone).date < first) continue;
    assert.deepEqual(byRule(stepThrough(t, c.input.versions, asOf)), byRule(c.expected[t.key]),
      `${name} ${t.key}: ${JSON.stringify(t)}`);
  }
  assert.equal(c.key.outstandingCents, c.key.totalOutstandingCents, `${name}: money does not add up`);
  assert.ok(c.key.capCents === null || c.key.dueCents <= c.key.capCents, `${name}: due is over the cap`);
}

// Worked by hand.
const v = {
  timeZone: 'Africa/Lagos', holidays: ['2026-01-01'],
  businessHours: { days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00' },
};
const show = (ms) => new Date(ms).toISOString();
// Friday 16:00 Lagos plus two working hours is Monday 10:00 Lagos.
assert.equal(show(addOpen(Date.parse('2026-01-09T15:00:00Z'), 120 * 60000, v, 'business')), '2026-01-12T09:00:00.000Z');
// Reaching the limit at closing time is due at closing time, not next morning.
assert.equal(show(addOpen(Date.parse('2026-01-09T15:00:00Z'), 60 * 60000, v, 'business')), '2026-01-09T16:00:00.000Z');
// New Year's Day is a holiday: 31 Dec 16:00 to 2 Jan 10:00 holds two hours.
assert.equal(openBetween(Date.parse('2025-12-31T15:00:00Z'), Date.parse('2026-01-02T09:00:00Z'), v, 'business'), 120 * 60000);
assert.equal(show(closeOfNthWorkday(Date.parse('2025-12-31T10:00:00Z'), 2, v)), '2026-01-05T16:00:00.000Z');
// New York moves to summer time on 8 March 2026, so 09:00 shifts from 14:00Z to 13:00Z.
const ny = { ...v, timeZone: 'America/New_York' };
assert.equal(show(addOpen(Date.parse('2026-03-06T21:00:00Z'), 120 * 60000, ny, 'business')), '2026-03-09T14:00:00.000Z');
assert.equal(show(atLocal('2026-03-01', '00:00', 'Australia/Sydney')), '2026-02-28T13:00:00.000Z');
assert.equal(dateOf(Date.parse('2026-01-31T23:30:00Z'), 'Africa/Lagos'), '2026-02-01');

const seeds = Number(process.argv[2] ?? 1000);
const tagCounts = Object.fromEntries(TAGS.map((t) => [t, 0]));
const labels = {};
let tickets = 0;
for (let seed = 1; seed <= seeds; seed++) {
  const c = generateMonth(seed);
  checkCase(c, `seed ${seed}`);
  tickets += c.input.tickets.length;
  for (const t of c.tags) {
    assert.ok(t in tagCounts, `unlisted tag ${t}`);
    tagCounts[t]++;
  }
  for (const [id, x] of Object.entries(c.key.perRule)) {
    labels[id] ??= {};
    labels[id][x.result] = (labels[id][x.result] ?? 0) + 1;
  }
}
assert.deepEqual(generateMonth(7), generateMonth(7), 'the same seed must give the same month');
for (let seed = 1; seed <= 3; seed++) generateYear(seed).forEach((c, i) => checkCase(c, `year ${seed} month ${i + 1}`));
const year = generateYear(1);
assert.equal(year.length, 12);
assert.ok(year.filter((c) => c.tags.includes('cross_month_in')).length >= 6, 'the year needs tickets that cross month ends');

console.log(`${seeds} months, ${tickets} tickets, every designed outcome confirmed minute by minute`);
console.table(labels);
console.table(tagCounts);
if (seeds >= 1000) {
  for (const [t, n] of Object.entries(tagCounts)) assert.ok(n >= (t === 'reopened_after_month' ? 1 : 5), `tag ${t} is covered only ${n} times`); // that one is rare
  for (const id of RULE_IDS) for (const x of RESULTS) assert.ok(labels[id][x] >= 5, `${id} ${x} is covered ${labels[id][x] ?? 0} times`);
}
console.log('Self-check passed');
