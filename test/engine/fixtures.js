export const rule = (id, extra = {}) => {
  const [a, b] = id.split("_");
  const base = id === "RCA"
    ? { id, metric: "rca", priority: "P1", calendar: "business", limitBusinessDays: 5, clause: "6.1" }
    : { id, metric: b.toLowerCase(), priority: a, calendar: "24x7", limitMinutes: 60, clause: `${a}-${b}` };
  return { ...base, targetBps: 9500, creditBps: 500, ...extra };
};

export const version = (extra = {}) => ({
  id: "v1", label: "Original", effectiveFrom: "2026-01-01", timeZone: "Europe/London", currency: "GBP",
  businessHours: { days: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" }, holidays: [],
  monthlyFeeCents: 1000000, capBps: 1500, pauseOnCustomerWait: true, suspensions: [],
  rules: [rule("P1_RESPONSE")], source: null, ...extra,
});

let n = 0;
export const ticket = (createdAt, events = [], extra = {}) => ({
  key: `T-${++n}`, summary: "s", createdAt, priority: "P1", historyComplete: true,
  events: events.map(([at, type, to]) => (to ? { at, type, to } : { at, type })), ...extra,
});

export const met = (day = "2026-01-05") => ticket(`${day}T10:00:00Z`, [[`${day}T10:10:00Z`, "response"]]);
export const failed = (day = "2026-01-06") => ticket(`${day}T10:00:00Z`);
export const unknown = (day = "2026-01-07") => ticket(`${day}T10:00:00Z`, [], { historyComplete: false });
export const many = (count, make) => Array.from({ length: count }, () => make());
export const invoice = (...credits) => ({
  id: "INV", currency: "GBP",
  lines: credits.map(([clause, amountCents, extra], i) => ({
    id: `L${i + 1}`, month: "2026-01", type: "credit", clause, description: "", amountCents, ...extra,
  })),
});
