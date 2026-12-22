import { EngineError } from "./errors.js";

/**
 * @typedef {{ calendar: "24x7"|"business", timeZone: string,
 *   businessHours: { days: number[], start: string, end: string }, holidays: string[] }} Calendar
 */

const MINUTE = 60000;
const DAY = 86400000;
const MAX_DAYS = 36600;

// Time-zone offsets. Each UTC day is looked up once per zone: a day either has
// one offset, or two with the instant at which it changes.
const zones = new Map();

function zoneOf(tz) {
  let zone = zones.get(tz);
  if (!zone) {
    let format;
    try {
      if (typeof tz !== "string" || !tz) throw new RangeError();
      format = new Intl.DateTimeFormat("en-US", {
        timeZone: tz, hourCycle: "h23", era: "short", year: "numeric", month: "numeric",
        day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
      });
    } catch {
      throw new EngineError("BAD_TIME_ZONE", `"${tz}" is not a known time zone`);
    }
    zone = { format, days: new Map() };
    zones.set(tz, zone);
  }
  return zone;
}

function lookUpOffset(zone, ms) {
  const p = {};
  for (const { type, value } of zone.format.formatToParts(ms)) p[type] = value;
  const wall = Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return wall - Math.floor(ms / 1000) * 1000;
}

function offsetAt(ms, tz) {
  const zone = zoneOf(tz);
  const day = Math.floor(ms / DAY);
  let entry = zone.days.get(day);
  if (!entry) {
    const from = day * DAY;
    const before = lookUpOffset(zone, from);
    const after = lookUpOffset(zone, from + DAY);
    entry = { before, after, at: from + DAY };
    if (before !== after) {
      let lo = from;
      let hi = from + DAY;
      while (hi - lo > 1000) {
        const mid = lo + Math.floor((hi - lo) / 2000) * 1000;
        if (lookUpOffset(zone, mid) === before) lo = mid;
        else hi = mid;
      }
      entry.at = hi;
    }
    zone.days.set(day, entry);
  }
  return ms < entry.at ? entry.before : entry.after;
}

/** Throws unless the zone name is known. */
export function assertTimeZone(tz) {
  zoneOf(tz);
}

/** True for a real "YYYY-MM-DD" date. */
export function isDate(text) {
  if (typeof text !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const ms = Date.parse(`${text}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === text;
}

/** ISO-8601 instant (with Z or an offset) to milliseconds. */
export function parseInstant(text, what = "instant") {
  const ok = typeof text === "string"
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(text)
    && isDate(text.slice(0, 10));
  const ms = ok ? Date.parse(text) : NaN;
  if (Number.isNaN(ms)) throw new EngineError("BAD_DATE", `${what}: "${text}" is not a valid ISO date and time`);
  return ms;
}

/** "HH:MM" to minutes after midnight, or NaN. "24:00" means the end of the day. */
export function clockMinutes(text) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(text));
  if (!m) return NaN;
  const total = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[2]) < 60 && total <= 1440 ? total : NaN;
}

const dayNumber = (dateStr) => Date.parse(`${dateStr}T00:00:00Z`) / DAY;

// A wall time that happens twice gives the first one. A wall time skipped by
// the clocks going forward is moved forward by the skipped amount.
function wallToUtc(wallMs, tz) {
  const early = offsetAt(wallMs - DAY, tz);
  const late = offsetAt(wallMs + DAY, tz);
  if (offsetAt(wallMs - early, tz) === early) return wallMs - early;
  if (offsetAt(wallMs - late, tz) === late) return wallMs - late;
  return wallMs - early;
}

const localDayNumber = (ms, tz) => Math.floor((ms + offsetAt(ms, tz)) / DAY);

/** Local calendar date of an instant, "YYYY-MM-DD". */
export function localDate(instantMs, tz) {
  return new Date(instantMs + offsetAt(instantMs, tz)).toISOString().slice(0, 10);
}

/** Local date and "HH:MM" to a UTC instant in milliseconds. */
export function localToUtcMs(dateStr, time, tz) {
  const minutes = clockMinutes(time);
  if (!isDate(dateStr) || Number.isNaN(minutes)) {
    throw new EngineError("BAD_DATE", `"${dateStr} ${time}" is not a valid local date and time`);
  }
  return wallToUtc(dayNumber(dateStr) * DAY + minutes * MINUTE, tz);
}

// Opening windows by local day, shared by calendars with the same contents.
const windowCaches = new Map();

function openings(cal) {
  const { days, start, end } = cal.businessHours;
  const key = `${cal.timeZone}|${days}|${start}|${end}|${cal.holidays}`;
  let cache = windowCaches.get(key);
  if (!cache) {
    if (windowCaches.size > 500) windowCaches.clear();
    cache = {
      tz: cal.timeZone, days: new Set(days), start: clockMinutes(start) * MINUTE, end: clockMinutes(end) * MINUTE,
      holidays: new Set(cal.holidays.map(dayNumber)), windows: new Map(),
    };
    if (!(cache.start < cache.end) || !cache.days.size) {
      throw new EngineError("BAD_BUSINESS_HOURS", "Business hours need at least one day and a start before the end");
    }
    windowCaches.set(key, cache);
  }
  return cache;
}

// The instant the clocks change inside [fromMs, toMs), or null.
function changeBetween(fromMs, toMs, tz) {
  for (let day = Math.floor(fromMs / DAY); day * DAY < toMs; day++) {
    offsetAt(day * DAY, tz);
    const { before, after, at } = zoneOf(tz).days.get(day);
    if (before !== after && at >= fromMs && at < toMs) return at;
  }
  return null;
}

// Open stretches of one local day: every instant whose local time is inside
// business hours. One stretch, unless the clocks change during the day.
function stretchesOf(day, { tz, start, end }) {
  const wall = day * DAY;
  const from = wallToUtc(wall, tz);
  const to = wallToUtc(wall + DAY, tz);
  const change = changeBetween(from, to, tz);
  if (change === null) return [[wallToUtc(wall + start, tz), wallToUtc(wall + end, tz)]];
  const [early, late] = [offsetAt(change - 1, tz), offsetAt(change, tz)];
  const first = [Math.max(from, wall + start - early), Math.min(change, wall + end - early)];
  const second = [Math.max(change, wall + start - late), Math.min(to, wall + end - late)];
  if (first[0] < first[1] && first[1] === second[0] && second[0] < second[1]) return [[first[0], second[1]]];
  return [first, second].filter(([a, b]) => a < b);
}

// Open stretches in UTC ms for a local day number, or null on a closed day.
function windowOf(cache, day) {
  let w = cache.windows.get(day);
  if (w === undefined) {
    const weekday = ((((day + 3) % 7) + 7) % 7) + 1; // 1970-01-01 was a Thursday
    w = cache.days.has(weekday) && !cache.holidays.has(day) ? stretchesOf(day, cache) : null;
    if (!w?.length) w = null;
    cache.windows.set(day, w);
  }
  return w;
}

const noOpenDay = () => new EngineError("NO_BUSINESS_DAYS", "The calendar has no business day to count");

/** The instant at which `amountMs` of counted time has passed since `startMs`. */
export function addCountedMs(startMs, amountMs, cal) {
  if (cal.calendar === "24x7" || amountMs <= 0) return startMs + Math.max(0, amountMs);
  const cache = openings(cal);
  let left = amountMs;
  const first = localDayNumber(startMs, cal.timeZone);
  for (let day = first; day < first + MAX_DAYS; day++) {
    const w = windowOf(cache, day);
    for (const [open, close] of w ?? []) {
      const from = Math.max(startMs, open);
      if (from >= close) continue;
      if (left <= close - from) return from + left;
      left -= close - from;
    }
  }
  throw noOpenDay();
}

/** Counted milliseconds between two instants. */
export function countedMs(aMs, bMs, cal) {
  if (bMs <= aMs) return 0;
  if (cal.calendar === "24x7") return bMs - aMs;
  const cache = openings(cal);
  const last = localDayNumber(bMs, cal.timeZone);
  let total = 0;
  for (let day = localDayNumber(aMs, cal.timeZone); day <= last; day++) {
    const w = windowOf(cache, day);
    for (const [open, close] of w ?? []) total += Math.max(0, Math.min(bMs, close) - Math.max(aMs, open));
  }
  return total;
}

/** @param {number} startMs @param {number} minutes @param {Calendar} cal */
export function addCounted(startMs, minutes, cal) {
  return addCountedMs(startMs, minutes * MINUTE, cal);
}

/** Whole counted minutes between two instants, rounded down. @param {Calendar} cal */
export function countedMinutes(aMs, bMs, cal) {
  return Math.floor(countedMs(aMs, bMs, cal) / MINUTE);
}

/** Close of business on the Nth business day after a local date. That date itself never counts. */
export function closeOfNthBusinessDay(dateStr, n, cal) {
  const cache = openings(cal);
  const first = dayNumber(dateStr) + 1;
  let left = n;
  for (let day = first; day < first + MAX_DAYS; day++) {
    const w = windowOf(cache, day);
    if (w && --left <= 0) return w[w.length - 1][1];
  }
  throw noOpenDay();
}
