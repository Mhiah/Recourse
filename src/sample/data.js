// The sample contract, tickets and invoices. Larkmere Foods and Tidewell IT are made up.
// The same source data as static/app/build-mock.mjs, so the app shows the same months as the mock.
import { CONTRACT_COLUMNS, formatCents } from "../engine/index.js";

export const CUSTOMER = "Larkmere Foods";
export const SUPPLIER = "Tidewell IT";
export const DEFAULT_MONTH = "2026-01";
export const PAGE_TITLE = "Tidewell IT support contract";
export const PAGE_INTRO = "Sample data. Larkmere Foods and Tidewell IT are made up. Recourse made this page so you can try it out.";
export const TICKET_NOTE = "Sample data made by Recourse. Jira does not let an app backdate a ticket, so the made-up timeline is stored in the ticket property recourse.sample. This is not a real incident.";
export const TICKET_LABEL = "recourse-sample";

const CURRENCY = "GBP";
const TZ = "Europe/London";
const MIN = 60000;

const rule = (id, metric, priority, calendar, limit, targetBps, creditBps, clause) => ({
  id, metric, priority, calendar, ...(metric === "rca" ? { limitBusinessDays: limit } : { limitMinutes: limit }), targetBps, creditBps, clause,
});
const rules = (resolutionLimit) => [
  rule("P1_RESPONSE", "response", "P1", "24x7", 15, 9500, 500, "7.2(a)"),
  rule("P2_RESPONSE", "response", "P2", "business", 60, 9500, 200, "7.2(b)"),
  rule("P1_RESOLUTION", "resolution", "P1", "24x7", resolutionLimit, 9000, 500, "7.3(a)"),
  rule("P2_RESOLUTION", "resolution", "P2", "business", 960, 9000, 200, "7.3(b)"),
  rule("RCA", "rca", "P1", "business", 5, 9000, 100, "7.5"),
];
const shared = {
  timeZone: TZ, currency: CURRENCY, businessHours: { days: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" },
  capBps: 1500, pauseOnCustomerWait: true,
};
export const VERSIONS = [
  { id: "v1", label: "Version 1", effectiveFrom: "2025-07-01", ...shared, holidays: ["2025-12-25", "2025-12-26", "2026-01-01"], monthlyFeeCents: 4200000, suspensions: [], rules: rules(240) },
  { id: "v2", label: "Version 2", effectiveFrom: "2026-02-01", ...shared, holidays: ["2026-04-03", "2026-04-06"], monthlyFeeCents: 4400000,
    suspensions: [{ from: "2026-02-09", to: "2026-02-13", clause: "9.4", reason: "Agreed move to the new data centre." }], rules: rules(240) },
];

// at, minutes to respond, minutes to resolve (counted), minutes waiting on the customer, options
const t = (key, summary, at, respond, resolve, paused = 0, more = {}) => ({ key, summary, at: Date.parse(at), respond, resolve, paused, rca: "met", ...more });

const TICKETS = {
  "2025-12": {
    P1: [
      t("SUP-131", "Warehouse scanners cannot reach the stock system", "2025-12-02T08:14:00Z", 6, 118),
      t("SUP-136", "Card terminals offline at three shops", "2025-12-05T11:40:00Z", 9, 204, 95),
      t("SUP-140", "Payroll export stops halfway", "2025-12-09T14:05:00Z", 4, 171),
      t("SUP-149", "Order site returns an error at checkout", "2025-12-14T19:22:00Z", 13, 226),
    ],
    P2: [
      t("SUP-133", "New starters missing from the directory", "2025-12-03T10:00:00Z", 21, 260),
      t("SUP-138", "Label printer queue stuck in dispatch", "2025-12-08T09:30:00Z", 35, 180),
      t("SUP-144", "Shared mailbox rejects large files", "2025-12-10T13:15:00Z", 48, 190),
      t("SUP-151", "Slow login on the finance laptops", "2025-12-16T09:05:00Z", 17, 330),
    ],
  },
  "2026-01": {
    P1: [
      t("SUP-160", "Card terminals offline in the Leeds shop", "2026-01-05T09:12:00Z", 8, 146),
      t("SUP-163", "Stock system unavailable overnight", "2026-01-07T02:31:00Z", 41, 212),
      t("SUP-167", "Email delivery stopped for all staff", "2026-01-08T07:55:00Z", 5, 97),
      t("SUP-171", "Order site down during a deploy", "2026-01-12T16:20:00Z", 11, 391),
      t("SUP-174", "Cold store sensors not reporting", "2026-01-13T21:04:00Z", 12, 188, 74),
      t("SUP-178", "VPN refuses every connection", "2026-01-14T06:48:00Z", 7, 133),
      t("SUP-181", "Supplier portal shows blank pages", "2026-01-15T10:10:00Z", 14, 205),
      t("SUP-185", "Invoices stuck in the outbound queue", "2026-01-19T13:37:00Z", 9, 164),
      t("SUP-188", "Warehouse Wi-Fi down on the night shift", "2026-01-20T23:15:00Z", 10, 229, 0, { rca: "missing" }),
    ],
    P2: [
      t("SUP-161", "Two shops cannot print shelf labels", "2026-01-05T10:20:00Z", 26, 215),
      t("SUP-164", "Report scheduler runs an hour late", "2026-01-07T09:10:00Z", 94, 300),
      t("SUP-166", "Password resets not arriving", "2026-01-08T09:45:00Z", 12, 140),
      t("SUP-169", "Finance share asks for a login twice", "2026-01-09T11:30:00Z", 51, 260),
      t("SUP-172", "Meeting room screens lose signal", "2026-01-13T09:00:00Z", 33, 410),
      t("SUP-176", "Handheld app logs drivers out", "2026-01-14T09:20:00Z", 40, 890, 210),
      t("SUP-180", "Duplicate rows in the stock report", "2026-01-15T14:00:00Z", 22, 160),
      t("SUP-183", "Slow file sync between offices", "2026-01-16T10:05:00Z", 58, 350),
      t("SUP-187", "Supplier import rejects one file", "2026-01-20T09:15:00Z", 19, 240),
      t("SUP-192", "Desk phones show the wrong names", "2026-01-22T13:00:00Z", 44, 175),
    ],
  },
  "2026-02": {
    P1: [
      t("SUP-203", "Order site rejects new customers", "2026-02-03T08:40:00Z", 6, 131),
      t("SUP-209", "Stock system down after the hardware move", "2026-02-10T05:18:00Z", 10, 517),
      t("SUP-214", "Payment file not sent to the bank", "2026-02-12T15:02:00Z", 8, 176),
      t("SUP-218", "Email delayed by several hours", "2026-02-16T09:33:00Z", 12, 208, 41),
      t("SUP-221", "Till software cannot reach the server", "2026-02-18T12:09:00Z", 5, 92),
    ],
    P2: [
      t("SUP-204", "Scanner batteries report as flat", "2026-02-03T10:00:00Z", 30, 220),
      t("SUP-207", "Staff rota page loads without data", "2026-02-05T09:30:00Z", 132, 340),
      t("SUP-212", "Two laptops fail the security check", "2026-02-11T11:00:00Z", 18, 145),
      t("SUP-216", "Shared calendar out of step", "2026-02-13T09:10:00Z", 47, 300),
      t("SUP-223", "Delivery notes print in the wrong order", "2026-02-19T13:20:00Z", 25, 190),
    ],
  },
  "2026-03": {
    P1: [
      t("SUP-231", "Order site times out at checkout", "2026-03-03T18:12:00Z", 27, 158),
      t("SUP-236", "Cold store alarm not sent", "2026-03-09T03:44:00Z", 9, 201),
      t("SUP-240", "Card terminals offline in two shops", "2026-03-12T10:25:00Z", 7, 119),
    ],
    P2: [
      t("SUP-233", "New shop missing from the stock report", "2026-03-04T10:15:00Z", 36, 230),
      t("SUP-238", "Archive mailbox cannot be opened", "2026-03-10T09:40:00Z", 28, 280, 0, { gap: true }),
      t("SUP-242", "Supplier import runs twice", "2026-03-13T11:05:00Z", 45, 190),
    ],
  },
  "2026-04": {
    P1: [t("SUP-251", "Warehouse scanners cannot sign in", "2026-04-07T07:20:00Z", 11, 187, 32)],
    P2: [t("SUP-253", "Price labels show last week's offer", "2026-04-08T09:00:00Z", 23, 260)],
  },
};

const INVOICES = {
  "2025-12": [["fee", null, "Managed service, December 2025", 4200000]],
  "2026-01": [["fee", null, "Managed service, January 2026", 4200000], ["credit", "7.2(b)", "Service credit, P2 response", -84000], ["credit", "7.3(a)", "Goodwill credit, order site outage", -100000]],
  "2026-02": [["fee", null, "Managed service, February 2026", 4400000]],
  "2026-03": null,
  "2026-04": [["fee", null, "Managed service, April 2026", 4400000]],
};
export const AS_OF = "2026-04-14T09:00:00.000Z";
export const MONTHS = Object.keys(TICKETS).sort().reverse();

function invoiceFor(month) {
  const lines = INVOICES[month];
  if (!lines) return null;
  const id = `TW-${month}`;
  return { id, currency: CURRENCY, lines: lines.map(([type, clause, description, amountCents], i) => ({ id: `${i + 1}`, month, type, clause, description, amountCents })) };
}

const later = (ms, minutes) => new Date(ms + minutes * MIN).toISOString();

// Adds minutes inside 09:00 to 17:00, Monday to Friday, London time, so a P2 ticket can be
// written down as working minutes and still get plausible clock times.
function addWorking(startMs, count) {
  let ms = startMs;
  for (let left = count; left > 0;) {
    const offset = ms >= Date.parse("2026-03-29T01:00:00Z") ? 60 : 0;
    const local = new Date(ms + offset * MIN);
    const mins = local.getUTCHours() * 60 + local.getUTCMinutes();
    if (local.getUTCDay() % 6 !== 0 && mins >= 540 && mins < 1020) {
      const step = Math.min(left, 1020 - mins);
      ms += step * MIN;
      left -= step;
    } else ms += MIN;
  }
  return ms;
}

function engineTicket(x, priority) {
  const at = (minutes) => new Date(priority === "P1" ? x.at + minutes * MIN : addWorking(x.at, minutes)).toISOString();
  const events = [{ at: at(x.respond), type: "response" }, { at: at(x.respond), type: "status", to: "in_progress" }];
  if (x.paused) {
    const from = x.respond + Math.floor((x.resolve - x.respond) / 2);
    events.push({ at: at(from), type: "status", to: "waiting_customer" }, { at: at(from + x.paused), type: "status", to: "in_progress" });
  }
  events.push({ at: at(x.resolve + x.paused), type: "status", to: "resolved" });
  if (priority === "P1" && x.rca === "met") events.push({ at: later(x.at, 2 * 24 * 60 + 190), type: "rca_delivered" });
  return { key: x.key, summary: x.summary, createdAt: new Date(x.at).toISOString(), priority, initialStatus: "new", historyComplete: !x.gap, events };
}

/** Every sample ticket, with its name in the sample as `key`. */
export const TICKETS_LIST = Object.values(TICKETS)
  .flatMap(({ P1, P2 }) => [...P1.map((x) => engineTicket(x, "P1")), ...P2.map((x) => engineTicket(x, "P2"))]);

export const INVOICES_BY_MONTH = Object.fromEntries(MONTHS.map((m) => [m, invoiceFor(m)]).filter(([, invoice]) => invoice));

const percent = (bps) => `${bps / 100}%`;
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const RULE_ITEMS = { P1_RESPONSE: "P1 response", P2_RESPONSE: "P2 response", P1_RESOLUTION: "P1 resolution", P2_RESOLUTION: "P2 resolution", RCA: "RCA" };

/** The versions written out as the rows of the contract table. */
export function contractRows(versions = VERSIONS) {
  const setting = (item, value) => ["Setting", item, value, "", "", ""];
  return [CONTRACT_COLUMNS, ...versions.flatMap((v) => [
    ["Version", v.label, v.effectiveFrom, "", "", ""],
    setting("Time zone", v.timeZone),
    setting("Currency", v.currency),
    setting("Business days", v.businessHours.days.map((d) => DAY_NAMES[d - 1]).join(", ")),
    setting("Business hours", `${v.businessHours.start}-${v.businessHours.end}`),
    setting("Monthly fee", formatCents(v.monthlyFeeCents)),
    setting("Monthly cap", percent(v.capBps)),
    setting("Pause for customer", v.pauseOnCustomerWait ? "Yes" : "No"),
    ...v.holidays.map((d) => ["Holiday", "Public holiday", d, "", "", ""]),
    ...v.suspensions.map((s) => ["Suspension", s.reason, `${s.from} to ${s.to}`, "", "", s.clause]),
    ...v.rules.map((r) => ["Rule", RULE_ITEMS[r.id],
      r.metric === "rca" ? `${r.limitBusinessDays} business days` : `${r.limitMinutes} minutes ${r.calendar}`,
      percent(r.targetBps), percent(r.creditBps), r.clause]),
  ])];
}
