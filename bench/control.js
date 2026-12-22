// The naive checker: what a spreadsheet would do.
// Latest contract version only, no pauses, no suspension, ignores credits already
// on the invoice, and treats missing evidence as a failure. It does get business
// hours, holidays, time zones and the monthly cap right.
// It reads each ticket's current priority and measures from the day it was opened.
import { MIN, atLocal, nextMonth, addOpen, closeOfNthWorkday, inForce } from './time.js';

//
// With `careful`, it also subtracts the credits printed on the invoice, claims
// nothing without an invoice, and leaves out tickets with missing records.
export const carefulReview = (input) => controlReview(input, true);

export function controlReview({ versions, tickets, invoice, month, asOf }, careful = false) {
  const sorted = [...versions].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1));
  const tz = sorted[0].timeZone;
  const from = atLocal(`${month}-01`, '00:00', tz);
  const to = atLocal(`${nextMonth(month)}-01`, '00:00', tz);
  const v = inForce(sorted, to - 1);
  const now = Date.parse(asOf);
  const tally = Object.fromEntries(v.rules.map((x) => [x.id, { total: 0, failed: 0 }]));
  const count = (rule, at, failed) => {
    if (at < from || at >= to || at > now) return;
    tally[rule.id].total++;
    if (failed) tally[rule.id].failed++;
  };

  for (const t of tickets) {
    const created = Date.parse(t.createdAt);
    const events = t.events.map((e) => ({ ...e, ms: Date.parse(e.at) })).filter((e) => e.ms <= now).sort((a, b) => a.ms - b.ms);
    const priority = events.filter((e) => e.type === 'priority').at(-1)?.to ?? t.priority;
    const missing = !t.historyComplete || !priority;
    if (careful && missing) continue;
    const lastStatus = events.filter((e) => e.type === 'status').at(-1);
    const resolved = lastStatus?.to === 'resolved' ? lastStatus.ms : null;
    const answered = events.find((e) => e.type === 'response' || (e.type === 'status' && e.to !== 'new'))?.ms ?? null;
    for (const rule of v.rules) {
      if (priority && rule.priority !== priority) continue;
      if (rule.metric === 'rca') {
        if (!priority || resolved === null) continue;
        const due = closeOfNthWorkday(resolved, rule.limitBusinessDays, v);
        const sent = events.find((e) => e.type === 'rca_delivered')?.ms ?? null;
        const ok = sent !== null && sent <= due;
        count(rule, ok ? sent : due, !ok);
      } else if (missing) count(rule, created, true);
      else {
        const due = addOpen(created, rule.limitMinutes * MIN, v, rule.calendar);
        const done = rule.metric === 'response' ? answered : resolved;
        const ok = done !== null && done <= due;
        count(rule, ok ? done : due, !ok);
      }
    }
  }

  let left = Math.floor((v.monthlyFeeCents * v.capBps) / 10000);
  const perRule = {};
  let total = 0;
  for (const rule of v.rules) {
    const { total: n, failed } = tally[rule.id];
    const breach = (n - failed) * 10000 < rule.targetBps * n;
    const cents = breach ? Math.min(left, Math.floor((v.monthlyFeeCents * rule.creditBps) / 10000)) : 0;
    left -= cents;
    total += cents;
    perRule[rule.id] = { result: breach ? 'CREDIT_DUE' : 'MET', outstandingCents: cents };
  }
  if (!careful) return { perRule, totalOutstandingCents: total };

  let credits = (invoice?.lines ?? []).filter((l) => l.type === 'credit' && l.month === month).reduce((s, l) => s + Math.abs(l.amountCents), 0);
  for (const x of Object.values(perRule)) {
    if (x.result !== 'CREDIT_DUE') continue;
    if (!invoice) {
      Object.assign(x, { result: 'UNVERIFIED', outstandingCents: 0 });
      continue;
    }
    const used = Math.min(credits, x.outstandingCents);
    credits -= used;
    x.outstandingCents -= used;
    if (used) x.result = x.outstandingCents ? 'PARTLY_CREDITED' : 'ALREADY_CREDITED';
  }
  return { perRule, totalOutstandingCents: Object.values(perRule).reduce((s, x) => s + x.outstandingCents, 0) };
}
