/*
 * The contract table
 * ------------------
 * One table with six columns, filled in by hand on a Confluence page:
 *
 *   Section    | Item                 | Value                    | Target | Credit | Clause
 *   -----------|----------------------|--------------------------|--------|--------|-------
 *   Version    | Original agreement   | 2026-01-01               |        |        |
 *   Setting    | Time zone            | Europe/London            |        |        |
 *   Setting    | Currency             | GBP                      |        |        |
 *   Setting    | Business days        | Mon-Fri                  |        |        |
 *   Setting    | Business hours       | 09:00-17:00              |        |        |
 *   Setting    | Monthly fee          | 20,000.00                |        |        |
 *   Setting    | Monthly cap          | 15%                      |        |        |
 *   Setting    | Pause for customer   | Yes                      |        |        |
 *   Holiday    | Christmas Day        | 2026-12-25               |        |        |
 *   Suspension | Data centre move     | 2026-03-01 to 2026-03-07 |        |        | 9.2
 *   Rule       | P1 response          | 15 minutes 24x7          | 95%    | 5%     | 4.1
 *   Rule       | P2 response          | 4 hours business         | 90%    | 2.5%   | 4.2
 *   Rule       | P1 resolution        | 4 hours 24x7             | 95%    | 10%    | 5.1
 *   Rule       | P2 resolution        | 16 hours business        | 90%    | 5%     | 5.2
 *   Rule       | RCA                  | 5 business days          | 100%   | 2%     | 6.1
 *
 * - A Version row starts a version: Item is its name, Value the date it takes
 *   effect. Every row below belongs to it until the next Version row.
 * - An amendment is a new Version row with ALL its settings, holidays,
 *   suspensions and rules written out. Nothing is carried over from the version
 *   above, so each version can be checked on its own.
 * - Each version may instead have its own table with the same header. Join the
 *   rows of the tables before parsing; repeated headers are skipped.
 * - All seven settings are required, in any order. Business days are day names,
 *   lists and ranges: "Mon-Fri", "Mon, Tue, Thu", "Sun-Thu".
 * - Holiday: Value is one date, or several separated by commas. Optional.
 * - Suspension: Item is the reason, Value "first day to last day", both
 *   included. Clause is required. Optional.
 * - Rule: response and resolution limits say minutes or hours, and "24x7" or
 *   "business". RCA is in business days and applies to P1. At least one rule.
 *   Target, Credit and Clause are required.
 * - Capital letters, spare spaces and blank rows do not matter. Money has no
 *   currency sign. Dates are always YYYY-MM-DD.
 */
import { EngineError } from "./errors.js";
import { assertTimeZone, clockMinutes, isDate } from "./calendar.js";
import { parseMoney, parsePercent } from "./money.js";
import { isClause, withoutInvisible } from "./text.js";
import { RULE_IDS, checkVersion } from "./versions.js";

/** The header of the contract table. */
export const CONTRACT_COLUMNS = ["Section", "Item", "Value", "Target", "Credit", "Clause"];

const DAY_NAMES = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const FULL_DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

const refuse = (message) => { throw new EngineError("BAD_CONTRACT_TABLE", message); };

function clean(cell) {
  return withoutInvisible(String(cell ?? "")).replace(/[\u2010-\u2015\u2212]/g, "-").replace(/\s+/g, " ").trim();
}

function parseDate(text) {
  if (!isDate(text)) refuse(`"${text}" is not a date in the form YYYY-MM-DD`);
  return text;
}

function parseDays(text) {
  const dayOf = (name) => {
    const n = name.trim().toLowerCase();
    const index = Math.max(DAY_NAMES.indexOf(n), FULL_DAYS.indexOf(n));
    return index < 0 ? refuse(`"${name.trim()}" is not a day of the week`) : index;
  };
  const days = new Set();
  for (const part of text.split(",")) {
    const ends = part.split("-");
    if (ends.length > 2) refuse(`"${part.trim()}" is not a range of days`);
    const last = dayOf(ends[ends.length - 1]);
    for (let d = dayOf(ends[0]); ; d = (d + 1) % 7) {
      days.add(d + 1);
      if (d === last) break;
    }
  }
  return [...days].sort();
}

function parseHours(text) {
  const m = /^(\d{1,2}:\d{2}) ?(?:-|to) ?(\d{1,2}:\d{2})$/i.exec(text);
  if (!m) refuse(`"${text}" is not a range of hours such as 09:00-17:00`);
  const [start, end] = [m[1].padStart(5, "0"), m[2].padStart(5, "0")];
  if (!(clockMinutes(start) < clockMinutes(end))) refuse(`"${text}" must be two times of day, with the start before the end`);
  return { start, end };
}

function parseYesNo(text) {
  if (/^yes$/i.test(text)) return true;
  if (/^no$/i.test(text)) return false;
  return refuse(`"${text}" must be Yes or No`);
}

const SETTINGS = {
  "time zone": (v, x) => { assertTimeZone(x); v.timeZone = x; },
  currency: (v, x) => { v.currency = /^[A-Z]{3}$/.test(x) ? x : refuse(`"${x}" is not a three-letter currency code`); },
  "business days": (v, x) => { v.businessHours.days = parseDays(x); },
  "business hours": (v, x) => { Object.assign(v.businessHours, parseHours(x)); },
  "monthly fee": (v, x) => {
    v.monthlyFeeCents = parseMoney(x);
    if (v.monthlyFeeCents < 0) refuse(`the monthly fee "${x}" may not be negative`);
  },
  "monthly cap": (v, x) => { v.capBps = parsePercent(x); },
  "pause for customer": (v, x) => { v.pauseOnCustomerWait = parseYesNo(x); },
};

function parseRule(item, value, target, credit, clause) {
  const id = item.toUpperCase().replace(/ /g, "_");
  if (!RULE_IDS.includes(id)) refuse(`"${item}" is not a rule. Use P1 response, P2 response, P1 resolution, P2 resolution or RCA`);
  if (!isClause(clause)) refuse("the clause is missing");
  const money = { targetBps: parsePercent(target), creditBps: parsePercent(credit), clause };
  if (id === "RCA") {
    const m = /^(\d{1,4}) business days?$/i.exec(value);
    if (!m) refuse(`"${value}" is not a limit such as "5 business days"`);
    if (Number(m[1]) < 1) refuse("the limit must be at least 1 business day");
    return { id, metric: "rca", priority: "P1", calendar: "business", limitBusinessDays: Number(m[1]), ...money };
  }
  const m = /^(\d{1,6}) (minute|hour)s? (24x7|business)$/i.exec(value);
  if (!m) refuse(`"${value}" is not a limit such as "15 minutes 24x7" or "4 hours business"`);
  if (Number(m[1]) < 1) refuse("the limit must be at least 1 minute");
  const [priority, metric] = id.split("_");
  return {
    id, metric: metric.toLowerCase(), priority, calendar: m[3].toLowerCase(),
    limitMinutes: Number(m[1]) * (m[2].toLowerCase() === "hour" ? 60 : 1), ...money,
  };
}

/**
 * Turns the rows of the contract table into contract versions.
 * @param {string[][]} rows header first, cells as plain text
 * @param {{ pageId: string, pageVersion: number, sha256: string }|null} [source] where the table came from
 */
export function parseContractTable(rows, source = null) {
  if (!Array.isArray(rows)) refuse("The contract table has no rows");
  const header = CONTRACT_COLUMNS.join("|").toLowerCase();
  const versions = [];
  let headerSeen = false;
  let current = null;

  const finish = () => {
    if (!current) return;
    const { version, row, settings } = current;
    const missing = Object.keys(SETTINGS).filter((s) => !settings.has(s));
    if (missing.length) refuse(`"${version.label}" has no setting for: ${missing.join(", ")}`);
    if (!version.rules.length) refuse(`"${version.label}" has no rules`);
    checkVersion(version);
    if (versions.some((v) => v.id === version.id)) refuse(`another version already starts on ${version.effectiveFrom}`);
    versions.push(version);
    current = null;
  };

  const readRow = (cells, row) => {
    const [section, item, value, target, credit, clause] = cells;
    if (cells.length > 6 && cells.slice(6).some(Boolean)) refuse("there are more than 6 columns");
    const kind = section.toLowerCase();
    if (kind === "version") {
      if (!item) refuse("the version has no name");
      const effectiveFrom = parseDate(value);
      current = {
        row, settings: new Set(),
        version: {
          id: `v-${effectiveFrom}`, label: item, effectiveFrom, timeZone: null, currency: null,
          businessHours: { days: [], start: null, end: null }, holidays: [], monthlyFeeCents: null, capBps: null,
          pauseOnCustomerWait: null, suspensions: [], rules: [], source,
        },
      };
      return;
    }
    if (!["setting", "holiday", "suspension", "rule"].includes(kind)) {
      refuse(`section "${section}" must be Version, Setting, Holiday, Suspension or Rule`);
    }
    if (!current) refuse("the first row under the header must be a Version row");
    const { version, settings } = current;
    if (kind === "setting") {
      const name = item.toLowerCase();
      if (!Object.hasOwn(SETTINGS, name)) refuse(`setting "${item}" is not known. Use ${Object.keys(SETTINGS).join(", ")}`);
      if (settings.has(name)) refuse(`setting "${item}" was already given for this version`);
      SETTINGS[name](version, value);
      settings.add(name);
    } else if (kind === "holiday") {
      version.holidays.push(...value.split(",").map((d) => parseDate(d.trim())));
    } else if (kind === "suspension") {
      const m = /^(\S+) to (\S+)$/i.exec(value);
      if (!m) refuse(`"${value}" is not a range such as 2026-03-01 to 2026-03-07`);
      if (!item) refuse("the reason for the suspension is missing");
      if (!isClause(clause)) refuse("the clause is missing");
      const [from, to] = [parseDate(m[1]), parseDate(m[2])];
      if (from > to) refuse("the suspension ends before it starts");
      version.suspensions.push({ from, to, clause, reason: item });
    } else {
      const rule = parseRule(item, value, target, credit, clause);
      if (version.rules.some((r) => r.id === rule.id)) refuse(`rule "${item}" was already given for this version`);
      version.rules.push(rule);
    }
  };

  // Every error names the row: the row itself, or the Version row of an incomplete version.
  const at = (row, work) => {
    try {
      work();
    } catch (error) {
      if (!(error instanceof EngineError)) throw error;
      throw new EngineError("BAD_CONTRACT_TABLE", `Row ${row}: ${error.message}`);
    }
  };

  rows.forEach((raw, index) => {
    const row = index + 1;
    const cells = (Array.isArray(raw) ? raw : []).map(clean);
    if (!cells.some(Boolean)) return;
    while (cells.length < 6) cells.push("");
    if (cells.slice(0, 6).join("|").toLowerCase() === header) {
      headerSeen = true;
      return;
    }
    at(row, () => { if (!headerSeen) refuse(`the first row must be the header: ${CONTRACT_COLUMNS.join(", ")}`); });
    if (cells[0].toLowerCase() === "version" && current) at(current.row, finish);
    at(row, () => readRow(cells, row));
  });
  if (current) at(current.row, finish);
  if (!versions.length) refuse("The contract table has no Version row");
  return versions.sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1));
}
