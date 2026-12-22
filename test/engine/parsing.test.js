import test from "node:test";
import assert from "node:assert/strict";
import { CONTRACT_COLUMNS, parseContractTable, parseInvoiceCsv, parseMoney, reviewMonth } from "../../src/engine/index.js";

const HEAD = "invoice_id,month,line_id,type,clause,description,amount,currency\n";

test("money is read exactly", () => {
  const good = { "1,234.56": 123456, "-500.00": -50000, "(500.00)": -50000, 7: 700, "0.1": 10, "1234567.89": 123456789, "0.00": 0 };
  for (const [text, cents] of Object.entries(good)) assert.equal(parseMoney(text), cents);
  for (const text of ["1.234", "", "abc", "1,23.00", "(5", "(-5)", "1e3", "$5", ".5", "5.", "99999999999999999"]) {
    assert.throws(() => parseMoney(text), { code: "BAD_MONEY" }, text);
  }
});

test("invoice CSV with quotes, line breaks and Windows endings", () => {
  const r = parseInvoiceCsv(`\uFEFF${HEAD.trim()}\r\nI1,2026-01,1,fee,,"Fee, ""monthly""\nJanuary","12,000.00",GBP\r\nI1,2026-01,2,credit,4.1,,(500.00),GBP\r\n\r\n`);
  assert.equal(r.id, "I1");
  assert.equal(r.currency, "GBP");
  assert.deepEqual(r.lines, [
    { id: "1", month: "2026-01", type: "fee", clause: null, description: 'Fee, "monthly"\nJanuary', amountCents: 1200000 },
    { id: "2", month: "2026-01", type: "credit", clause: "4.1", description: "", amountCents: -50000 }]);
});

test("invoice CSV errors name the row", () => {
  const ok = "I1,2026-01,1,fee,,x,5.00,GBP\n";
  const bad = ["I1,2026-01,2,fee,,x,5.001,GBP", "I1,2026-1,2,fee,,x,5,GBP", "I1,2026-01,1,fee,,x,5,GBP", "I1,2026-01,2,tax,,x,5,GBP",
    "I1,2026-01,2,fee,,x,1,234.00,GBP", "I1,2026-01,2,fee,,x,5,USD", 'I1,2026-01,2,fee,,"x,5,GBP', "I1,2026-01"];
  for (const line of bad) assert.throws(() => parseInvoiceCsv(HEAD + ok + line), { name: "EngineError", message: /^Row 3: / }, line);
  assert.throws(() => parseInvoiceCsv("a,b\n"), /^EngineError: Row 1: /);
  assert.throws(() => parseInvoiceCsv(HEAD), { code: "BAD_INVOICE_CSV" });
});

const block = (label, from) => [
  ["Version", label, from], ["Setting", "Time zone", "Europe/London"], ["Setting", "Currency", "GBP"],
  ["Setting", "Business days", "Mon\u2013Thu, Fri"], ["setting", "business hours", "9:00 - 17:00"], ["Setting", "Monthly fee", "20,000.00"],
  ["Setting", "Monthly cap", "15%"], ["Setting", "Pause for customer", "Yes"], ["Holiday", "Christmas", "2026-12-25, 2026-12-28"],
  ["Suspension", "Move", "2026-03-01 to 2026-03-07", "", "", "9.2"], ["Rule", "P1 response", "15 minutes 24x7", "99.5%", "5%", "4.1"],
  ["Rule", "P2 resolution", "4 hours business", "90%", "2.5%", "5.2"], ["Rule", "RCA", "5 business days", "100%", "2%", "6.1"],
];

test("contract table to versions", () => {
  const source = { pageId: "1", pageVersion: 2, sha256: "x" };
  const v = parseContractTable([CONTRACT_COLUMNS, ...block("Amended", "2026-06-01"), ["", "\u00a0"], CONTRACT_COLUMNS, ...block("Original", "2026-01-01")], source);
  assert.deepEqual(v.map((x) => x.id), ["v-2026-01-01", "v-2026-06-01"]);
  assert.deepEqual(v[0], {
    id: "v-2026-01-01", label: "Original", effectiveFrom: "2026-01-01", timeZone: "Europe/London", currency: "GBP",
    businessHours: { days: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" }, holidays: ["2026-12-25", "2026-12-28"],
    monthlyFeeCents: 2000000, capBps: 1500, pauseOnCustomerWait: true,
    suspensions: [{ from: "2026-03-01", to: "2026-03-07", clause: "9.2", reason: "Move" }],
    rules: [
      { id: "P1_RESPONSE", metric: "response", priority: "P1", calendar: "24x7", limitMinutes: 15, targetBps: 9950, creditBps: 500, clause: "4.1" },
      { id: "P2_RESOLUTION", metric: "resolution", priority: "P2", calendar: "business", limitMinutes: 240, targetBps: 9000, creditBps: 250, clause: "5.2" },
      { id: "RCA", metric: "rca", priority: "P1", calendar: "business", limitBusinessDays: 5, targetBps: 10000, creditBps: 200, clause: "6.1" }],
    source,
  });
  assert.equal(reviewMonth({ versions: v, tickets: [], invoice: null, month: "2026-06", asOf: "2026-07-02T00:00:00Z" }).findings.length, 3);
});

test("contract table errors name the row", () => {
  const change = (index, row) => { const b = block("A", "2026-01-01"); b[index] = row; return [CONTRACT_COLUMNS, ...b]; };
  const cases = [
    [2, change(0, ["Version", "A", "1 Jan 2026"])], [3, change(1, ["Setting", "Time zon", "x"])], [4, change(2, ["Setting", "Currency", "pounds"])],
    [6, change(4, ["Setting", "Business hours", "nine to five"])], [7, change(5, ["Setting", "Monthly fee", "1.234"])],
    [11, change(9, ["Suspension", "Move", "2026-03-01 to 2026-03-07"])], [12, change(10, ["Rule", "P1 response", "15 minutes", "95%", "5%", "4.1"])],
    [13, change(11, ["Rule", "P1 response", "15 minutes 24x7", "95%", "5%", "4.1"])], [14, change(12, ["Rule", "RCA", "5 business days", "101%", "5%", "4.1"])],
    [14, change(12, ["Other", "x"])], [2, change(1, [])], [2, [CONTRACT_COLUMNS, ["Setting", "Currency", "GBP"]]], [1, block("A", "2026-01-01")],
    [15, [CONTRACT_COLUMNS, ...block("A", "2026-01-01"), ...block("B", "2026-01-01")]],
  ];
  for (const [row, rows] of cases) assert.throws(() => parseContractTable(rows), { name: "EngineError", message: new RegExp(`^Row ${row}: `) });
  assert.throws(() => parseContractTable([CONTRACT_COLUMNS]), { code: "BAD_CONTRACT_TABLE" });
});
