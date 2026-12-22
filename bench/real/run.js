// Runs the engine on real IT tickets: the UCI "Incident management process
// enriched event log" (24,918 anonymised incidents, CC BY 4.0).
//   node bench/real/run.js path/to/incident_event_log.csv [out.json]
// The tickets are real. The contract is NOT: the dataset has no contract or
// invoice, so the made-up sample terms are applied. Amounts mean nothing about
// the company behind the data. check.py works out the same answers separately.
import { readFileSync, writeFileSync } from 'node:fs';
import { reviewMonth } from '../../src/engine/index.js';
import { CONTRACT, MONTHS, AS_OF } from './contract.js';

const [file, out] = process.argv.slice(2);
const [head, ...lines] = readFileSync(file, 'utf8').trim().split(/\r?\n/);
const col = Object.fromEntries(head.split(',').map((h, i) => [h, i]));
const iso = (s) => {
  const [, d, m, y, t] = /^(\d+)\/(\d+)\/(\d+) (\d\d:\d\d)$/.exec(s);
  return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}T${t}:00.000Z`;
};
const STATUS = { New: 'new', Active: 'in_progress', 'Awaiting User Info': 'waiting_customer', Resolved: 'resolved', Closed: 'resolved' };
const groups = Map.groupBy(lines.map((l) => l.split(',')), (r) => r[col.number]);

// strict: a jump in the update counter means the log has lost rows.
export function toTicket(rows, strict) {
  const events = [];
  let state = 'New';
  let priority = rows[0][col.priority][0];
  const first = priority;
  let gap = false;
  rows.forEach((r, i) => {
    const at = iso(r[col.sys_updated_at]);
    if (i && Number(r[col.sys_mod_count]) - Number(rows[i - 1][col.sys_mod_count]) > 1) gap = true;
    if (r[col.incident_state] === '-100') gap = true;
    else if (r[col.incident_state] !== state) {
      state = r[col.incident_state];
      events.push({ at, type: 'status', to: STATUS[state] ?? 'in_progress' });
    }
    if (r[col.priority][0] !== priority) {
      priority = r[col.priority][0];
      events.push({ at, type: 'priority', to: `P${priority}` });
    }
  });
  return { key: rows[0][col.number], summary: '', createdAt: iso(rows[0][col.opened_at]), priority: `P${first}`, historyComplete: !(strict && gap), events };
}

const result = { source: 'UCI dataset 498, doi.org/10.24432/C57S4H, CC BY 4.0', contract: 'made-up sample terms', incidents: groups.size, updates: lines.length, modes: {} };
const cap = Math.floor((CONTRACT.monthlyFeeCents * CONTRACT.capBps) / 10000);
for (const mode of ['asLogged', 'strict']) {
  const tickets = [...groups.values()].map((g) => toTicket(g, mode === 'strict'));
  result.modes[mode] = { incompleteHistories: tickets.filter((t) => !t.historyComplete).length, months: {} };
  for (const month of MONTHS) {
    const invoice = { id: 'none', currency: CONTRACT.currency, lines: [] };
    const review = reviewMonth({ versions: [CONTRACT], tickets, invoice, month, asOf: AS_OF });
    if (review.totals.outstandingCents > cap) throw new Error(`Over the cap in ${month}`);
    result.modes[mode].months[month] = {
      outstandingCents: review.totals.outstandingCents, unverifiedCents: review.totals.unverifiedCents,
      findings: Object.fromEntries(review.findings.map((f) => [f.ruleId, { result: f.result, reason: f.reason, counts: f.counts, dueCents: f.dueCents, decisiveTicket: f.decisiveTicket,
        tickets: f.tickets.map((t) => [t.key, t.outcome, t.outcomeAt]).sort((a, b) => (a[0] < b[0] ? -1 : 1)) }])),
    };
  }
}

// Remove evidence at random from the real tickets: a claim must never go up.
let seed = 7;
const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const base = [...groups.values()].map((g) => toTicket(g, false)).filter((t) => [t.priority, ...t.events.filter((e) => e.type === 'priority').map((e) => e.to)].some((p) => p === 'P1' || p === 'P2'));
let trials = 0;
let raised = 0;
for (let i = 0; i < 200; i++) {
  const share = rand() * 0.3;
  const tickets = base.map((t) => (rand() > share ? t : { ...t, historyComplete: false, priority: rand() < 0.2 ? null : t.priority, events: t.events.filter(() => rand() < 0.5) }));
  for (const month of MONTHS) {
    const r = reviewMonth({ versions: [CONTRACT], tickets, invoice: { id: 'none', currency: CONTRACT.currency, lines: [] }, month, asOf: AS_OF });
    trials++;
    if (r.totals.outstandingCents > result.modes.asLogged.months[month].outstandingCents) raised++;
  }
}
result.evidenceRemoval = { trials, claimsRaised: raised };
if (out) writeFileSync(out, `${JSON.stringify(result)}\n`);
for (const [m, v] of Object.entries(result.modes)) for (const [k, x] of Object.entries(v.months)) console.log(m, v.incompleteHistories, k, x.outstandingCents, x.unverifiedCents, Object.entries(x.findings).map(([r, f]) => `${r}:${f.result}${f.reason ? `/${f.reason}` : ''} ${f.counts.met}/${f.counts.failed}/${f.counts.unknown}`).join(' | '));
console.log(result.evidenceRemoval, base.length);
