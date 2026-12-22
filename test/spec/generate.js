// Seeded random inputs: valid, but messy on purpose.
import { RULE_IDS } from './properties.js';

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const iso = (ms) => new Date(ms).toISOString();
const day = (ms) => iso(ms).slice(0, 10);

export function randomFrom(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  const pick = (list) => list[int(0, list.length - 1)];
  const chance = (p) => next() < p;
  const shuffle = (list) => {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = int(0, i);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  return { int, pick, chance, shuffle };
}

const ZONES = ['UTC', 'Europe/London', 'America/New_York', 'Asia/Kolkata', 'Australia/Lord_Howe', 'Pacific/Auckland', 'Africa/Lagos'];

function makeVersion(r, index, effectiveFrom, timeZone, monthMs) {
  const [start, end] = r.pick([['09:00', '17:00'], ['08:30', '18:15'], ['00:00', '23:59'], ['01:00', '03:00']]);
  let ids = RULE_IDS.filter(() => r.chance(0.8));
  if (!ids.length) ids = [r.pick(RULE_IDS)];
  const rules = ids.map((id) => {
    const metric = id === 'RCA' ? 'rca' : id.endsWith('RESPONSE') ? 'response' : 'resolution';
    return {
      id,
      metric,
      priority: id.startsWith('P2') ? 'P2' : 'P1',
      calendar: metric === 'rca' ? 'business' : r.pick(['24x7', 'business']),
      ...(metric === 'rca' ? { limitBusinessDays: r.int(1, 7) }
        : { limitMinutes: metric === 'response' ? r.pick([15, 60, 240]) : r.pick([60, 240, 960, 2880]) }),
      targetBps: r.pick([10000, 9900, 9500, 9000, 6667, 5000]),
      creditBps: r.pick([0, 1, 333, 500, 1000, 2500]),
      clause: `${index + 1}.${RULE_IDS.indexOf(id) + 1}`,
    };
  });
  const suspensions = [];
  if (r.chance(0.35)) {
    const from = monthMs + r.int(-5, 28) * DAY;
    suspensions.push({ from: day(from), to: day(from + r.int(0, 12) * DAY), clause: `${index + 1}.9`, reason: 'Agreed change freeze' });
  }
  return {
    id: `v${index + 1}`,
    label: `Version ${index + 1}`,
    effectiveFrom,
    timeZone,
    currency: 'GBP',
    businessHours: { days: r.pick([[1, 2, 3, 4, 5], [1, 2, 3, 4, 5, 6, 7], [7, 1, 2, 3, 4], [2]]), start, end },
    holidays: [...new Set(Array.from({ length: r.int(0, 4) }, () => day(monthMs + r.int(-5, 40) * DAY)))],
    monthlyFeeCents: r.pick([0, 1, 99, 1_000_003, 4_250_000, 899_999_999_999]),
    capBps: r.pick([0, 1, 500, 1000, 1500, 10000]),
    pauseOnCustomerWait: r.chance(0.5),
    suspensions,
    rules,
    source: r.chance(0.5) ? null : { pageId: '1', pageVersion: index + 1, sha256: 'a'.repeat(64) },
  };
}

function makeTicket(r, index, versions, monthMs) {
  // Bias towards the ends of the month, where dates go wrong.
  const base = monthMs + r.pick([-1, 0, 0, 27, 28, 30, r.int(-6, 31), r.int(0, 27), r.int(0, 27)]) * DAY;
  const created = base + r.int(0, 1439) * MINUTE + r.pick([0, 0, 1, 59_999]);
  const limits = versions.flatMap((v) => v.rules.map((rule) => rule.limitMinutes)).filter(Boolean);
  const events = [];
  const add = (at, event) => events.push({ at: iso(at), ...event });
  const offset = () => r.pick([
    0, r.int(1, 30) * MINUTE, r.int(1, 600) * MINUTE, r.int(1, 6000) * MINUTE, r.int(1, 25) * DAY,
    (limits.length ? r.pick(limits) : 60) * MINUTE + r.pick([-1, 0, 1]),
  ]);
  // Half the tickets follow a normal life; the rest are noise.
  if (r.chance(0.5)) {
    const responded = created + r.pick([1, 10, 14, 200, 900]) * MINUTE;
    const resolved = responded + r.pick([1, 20, 45, 1000, 9000]) * MINUTE;
    add(responded, r.chance(0.5) ? { type: 'response' } : { type: 'status', to: 'in_progress' });
    add(resolved, { type: 'status', to: 'resolved' });
    if (r.chance(0.7)) add(resolved + r.int(0, 15) * DAY, { type: r.pick(['rca_delivered', 'rca_delivered', 'rca_not_delivered']) });
  }
  for (let i = r.pick([0, 0, 1, 3, 8]); i > 0; i -= 1) {
    add(created + offset(), r.pick([
      { type: 'status', to: r.pick(['new', 'in_progress', 'waiting_customer', 'resolved']) },
      { type: 'status', to: r.pick(['waiting_customer', 'in_progress', 'resolved']) },
      { type: 'priority', to: r.pick(['P1', 'P2', 'P3', 'P4']) },
      { type: 'response' },
      { type: r.pick(['rca_delivered', 'rca_not_delivered']) },
    ]));
  }
  return {
    key: `OPS-${index + 1}`,
    summary: r.pick(['Checkout down', 'Slow "reports", again', '', '<b>VPN</b>']),
    createdAt: iso(created),
    priority: r.pick(['P1', 'P1', 'P1', 'P2', 'P2', 'P2', 'P3', 'P4', r.chance(0.3) ? null : 'P1']),
    ...(r.chance(0.5) ? { initialStatus: 'new' } : {}),
    historyComplete: !r.chance(0.08),
    events: r.shuffle(events),
  };
}

function makeInvoice(r, versions, month) {
  if (r.chance(0.12)) return null;
  const clauses = versions.flatMap((v) => v.rules.map((rule) => rule.clause));
  const lines = [{ id: 'L0', month, type: 'fee', clause: null, description: 'Monthly fee', amountCents: versions[0].monthlyFeeCents }];
  for (let i = r.pick([0, 0, 1, 2, 5]); i > 0; i -= 1) {
    const size = r.pick([0, 1, 5000, 50_000, r.int(1, 200_000), 90_000_000_000]);
    lines.push({
      id: `L${lines.length}`,
      month: r.chance(0.85) ? month : '2025-07',
      type: r.pick(['credit', 'credit', 'credit', 'credit', 'other']),
      clause: r.pick([null, '99.9', ...clauses]),
      description: 'Service credit',
      amountCents: r.chance(0.5) ? -size || 0 : size,
    });
  }
  return { id: 'INV-1', currency: 'GBP', lines };
}

export function makeInput(seed) {
  const r = randomFrom(seed);
  // Months with clock changes, a leap day and a year end are all in range.
  const month = r.pick(['2026-01', '2026-03', '2026-04', '2026-10', '2026-11', '2026-12', '2028-02']);
  const monthMs = Date.parse(`${month}-01T00:00:00Z`);
  const zone = r.pick(ZONES);
  const starts = [day(monthMs - r.pick([400, 400, 400, 2]) * DAY)];
  if (r.chance(0.4)) starts.push(day(monthMs + r.int(1, 14) * DAY));
  if (starts.length === 2 && r.chance(0.3)) starts.push(day(monthMs + r.int(17, 33) * DAY));
  const versions = starts.map((from, i) => makeVersion(r, i, from, r.chance(0.1) ? r.pick(ZONES) : zone, monthMs));
  const count = r.pick([0, 1, 3, 6, 12]);
  return {
    versions,
    tickets: r.shuffle(Array.from({ length: count }, (_, i) => makeTicket(r, i, versions, monthMs))),
    invoice: makeInvoice(r, versions, month),
    month,
    asOf: iso(monthMs + r.pick([r.int(1, 30), 45, 90, 90]) * DAY + r.int(0, 1439) * MINUTE),
  };
}

// Events at the same instant keep their relative order: the sort is stable, so
// that order carries meaning. Everything else moves.
function shuffleEvents(r, events) {
  const queues = new Map();
  for (const e of events) queues.set(e.at, [...(queues.get(e.at) ?? []), e]);
  return r.shuffle(events).map((e) => queues.get(e.at).shift());
}

export function reorder(input, seed) {
  const r = randomFrom(seed);
  return {
    ...input,
    tickets: r.shuffle(input.tickets.map((t) => ({ ...t, events: shuffleEvents(r, t.events) }))),
    invoice: input.invoice && { ...input.invoice, lines: r.shuffle(input.invoice.lines) },
  };
}

const editSome = (input, seed, edit) => {
  const r = randomFrom(seed);
  return { ...input, tickets: input.tickets.map((t) => (r.chance(0.4) ? edit(t) : t)) };
};
export const markIncomplete = (input, seed) => editSome(input, seed, (t) => ({ ...t, historyComplete: false }));
export const eraseHistory = (input, seed) => editSome(input, seed, (t) => ({ ...t, historyComplete: false, events: [] }));
export const eraseRca = (input, seed) => editSome(input, seed, (t) => ({ ...t, events: t.events.filter((e) => !e.type.startsWith('rca_')) }));

export function monthsFrom(month, count) {
  const [year, first] = month.split('-').map(Number);
  return Array.from({ length: count }, (_, i) => new Date(Date.UTC(year, first - 1 + i, 1)).toISOString().slice(0, 7));
}
