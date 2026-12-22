// Calendar arithmetic for the answer key and the control. Written separately from the engine.

export const MIN = 60000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

const formatters = new Map();
const offsets = new Map();

function formatter(tz) {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    formatters.set(tz, f);
  }
  return f;
}

// Local time minus UTC, in ms. Real zones only change offset on a quarter hour.
export function offsetAt(ms, tz) {
  const slot = Math.floor(ms / (15 * MIN));
  let byTz = offsets.get(tz);
  if (!byTz) offsets.set(tz, (byTz = new Map()));
  let off = byTz.get(slot);
  if (off === undefined) {
    const at = slot * 15 * MIN;
    const p = {};
    for (const part of formatter(tz).formatToParts(at)) p[part.type] = Number(part.value);
    off = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - at;
    byTz.set(slot, off);
  }
  return off;
}

export const dateOf = (ms, tz) => new Date(ms + offsetAt(ms, tz)).toISOString().slice(0, 10);

export function atLocal(date, hhmm, tz) {
  const wall = Date.parse(`${date}T${hhmm}:00Z`);
  const guess = wall - offsetAt(wall, tz);
  return wall - offsetAt(guess, tz);
}

export const plusDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

export function nextMonth(month, n = 1) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

export function isWorkday(date, v) {
  const iso = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
  return v.businessHours.days.includes(iso) && !v.holidays.includes(date);
}

// Earliest instant at which `amount` ms of counted time has passed since `start`.
export function addOpen(start, amount, v, calendar) {
  if (calendar === '24x7' || amount <= 0) return start + Math.max(0, amount);
  let day = dateOf(start, v.timeZone);
  for (let left = amount, i = 0; i < 2000; i++, day = plusDays(day, 1)) {
    if (!isWorkday(day, v)) continue;
    const from = Math.max(start, atLocal(day, v.businessHours.start, v.timeZone));
    const room = atLocal(day, v.businessHours.end, v.timeZone) - from;
    if (room <= 0) continue;
    if (left <= room) return from + left;
    left -= room;
  }
  throw new Error('calendar has no open time');
}

export function openBetween(a, b, v, calendar) {
  if (b <= a) return 0;
  if (calendar === '24x7') return b - a;
  let sum = 0;
  const last = dateOf(b, v.timeZone);
  for (let day = dateOf(a, v.timeZone); day <= last; day = plusDays(day, 1)) {
    if (!isWorkday(day, v)) continue;
    const from = Math.max(a, atLocal(day, v.businessHours.start, v.timeZone));
    const to = Math.min(b, atLocal(day, v.businessHours.end, v.timeZone));
    if (to > from) sum += to - from;
  }
  return sum;
}

export function closeOfNthWorkday(fromMs, n, v) {
  let day = dateOf(fromMs, v.timeZone);
  for (let left = n; left > 0;) {
    day = plusDays(day, 1);
    if (isWorkday(day, v)) left--;
  }
  return atLocal(day, v.businessHours.end, v.timeZone);
}

export const startOf = (v) => atLocal(v.effectiveFrom, '00:00', v.timeZone);

// `versions` must be in date order. Null before the first one.
export function inForce(versions, ms) {
  let found = null;
  for (const v of versions) if (startOf(v) <= ms) found = v;
  return found;
}
