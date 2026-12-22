const LOCALE = 'en-GB';

export function money(cents, currency) {
  if (!Number.isInteger(cents)) return 'Not available';
  return new Intl.NumberFormat(LOCALE, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100);
}

export function percent(bps) {
  if (bps === null || bps === undefined) return 'None measured';
  const whole = Math.floor(bps / 100);
  const part = bps % 100;
  return part === 0 ? `${whole}%` : `${whole}.${String(part).padStart(2, '0')}%`;
}

// Tickets with missing evidence are counted as met in performanceBps, so it is only an upper limit then.
// Tickets that may belong to the month but are not counted can move it either way.
export const actual = (f) => (f.counts.unknown > 0 && !f.hiddenTickets?.length ? `up to ${percent(f.performanceBps)}` : percent(f.performanceBps));

export function minutes(total) {
  if (total === null || total === undefined) return 'Not known';
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (hours === 0) return `${mins} min`;
  return mins === 0 ? `${hours} h` : `${hours} h ${mins} min`;
}

export function limitText(m) {
  if (m.limitBusinessDays) return `${m.limitBusinessDays} business day${m.limitBusinessDays === 1 ? '' : 's'}`;
  return minutes(m.limitMinutes);
}

export function monthName(month) {
  const [year, mon] = month.split('-').map(Number);
  return new Intl.DateTimeFormat(LOCALE, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(year, mon - 1, 1));
}

export function day(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(y, m - 1, d));
}

export function instant(iso, timeZone = 'UTC') {
  if (!iso) return 'Not recorded';
  return new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(new Date(iso));
}

export const METRIC = { response: 'response time', resolution: 'resolution time', rca: 'root cause report' };
export const ruleName = (f) => `${f.priority} ${METRIC[f.metric] ?? f.metric}`;

export const RULE_NAMES = {
  P1_RESPONSE: 'P1 response time', P2_RESPONSE: 'P2 response time', P1_RESOLUTION: 'P1 resolution time', P2_RESOLUTION: 'P2 resolution time', RCA: 'Root cause report',
};

export const RESULTS = {
  MET: { label: 'Met', icon: 'met' },
  CREDIT_DUE: { label: 'Potential credit', icon: 'creditDue' },
  ALREADY_CREDITED: { label: 'Already credited', icon: 'alreadyCredited' },
  PARTLY_CREDITED: { label: 'Partly credited', icon: 'partlyCredited' },
  SUSPENDED: { label: 'Suspended', icon: 'suspended' },
  UNVERIFIED: { label: 'Unverified', icon: 'unverified' },
  MISSED_ONLY: { label: 'Missed, no credit', icon: 'failed' },
};
// A missed target can earn nothing: the cap is used up, or the contract gives no amount for it.
export const shownResult = (f) => (f.result === 'CREDIT_DUE' && f.dueCents === 0 ? 'MISSED_ONLY' : f.result);

export const OUTCOMES = {
  MET: { label: 'Met', icon: 'met' },
  FAILED: { label: 'Missed', icon: 'failed' },
  UNKNOWN: { label: 'Evidence missing', icon: 'unverified' },
  PENDING: { label: 'Still running', icon: 'pending' },
  NOT_MEASURED: { label: 'Not measured', icon: 'suspended' },
};

// The one amount that matters for a finding, copied from the field the backend put it in.
export function headlineAmount(f, currency) {
  switch (shownResult(f)) {
    case 'CREDIT_DUE': return money(f.outstandingCents, currency);
    case 'PARTLY_CREDITED': return money(f.outstandingCents, currency);
    case 'ALREADY_CREDITED': return money(f.creditedCents, currency);
    case 'SUSPENDED': return money(f.suspendedCents, currency);
    case 'UNVERIFIED': return money(f.unverifiedCents, currency);
    default: return 'No credit';
  }
}

const REASONS = {
  INVOICE_MISSING: 'The target was missed, but no invoice has been imported for this month. The credit may already have been given.',
  EVIDENCE_MISSING: 'Some tickets have records missing, and they could change the result. Recourse does not claim this.',
  REOPENED_LATER: 'The month is below target only because a ticket that met its limit was reopened after the month ended. Recourse does not claim this.',
  CREDITS_SUSPENDED: 'The month is below target only because of tickets missed while the contract suspended credits.',
  CAP_REACHED: 'The target was missed, but other credits have used up the monthly cap.',
  NO_AMOUNT: 'The target was missed, but the contract gives no amount for it.',
};
const EXPLAIN = {
  MET: 'The supplier met this target.',
  CREDIT_DUE: 'The target was missed and the invoice shows no credit for it.',
  ALREADY_CREDITED: 'The target was missed and the supplier has already credited it.',
  PARTLY_CREDITED: 'The target was missed and the invoice credits only part of the amount.',
  SUSPENDED: 'The target was missed, but the contract suspends credits for that time.',
  UNVERIFIED: 'Some evidence is missing, so this cannot be counted either way.',
};
export function reasonText(f) {
  if (f.reason && REASONS[f.reason]) return REASONS[f.reason];
  if (f.reason && /\s/.test(f.reason)) return f.reason;
  if (f.capped) return 'The target was missed. The monthly cap leaves only part of the credit.';
  if (f.result === 'MET' && f.counts.total === 0) return 'No tickets were measured against this target.';
  return EXPLAIN[f.result] ?? '';
}

// Engine steps hold result codes, UTC instants and amounts such as "2,100.00 GBP".
// Show all three the way the rest of the page does. Nothing is recalculated here.
const tidy = (text, timeZone) => String(text)
  .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, (iso) => instant(iso, timeZone))
  .replace(/(-?)([\d,]+)\.(\d\d) ([A-Z]{3})\b/g, (_, sign, whole, part, currency) => money(Number(`${sign}${whole.replaceAll(',', '')}${part}`), currency));
export const stepValue = (value, timeZone) => RESULTS[value]?.label ?? tidy(value, timeZone);
export const stepLabel = tidy;

// Large figures shrink to fit their column; styles.css reads the length.
export const lengthOf = (text) => ({ '--len': String(text.length) });

export const CLAIM_STATES = {
  Draft: 'Waiting for approval', Approved: 'Approved, ready to send', Sent: 'With the supplier', Recovered: 'Credited by the supplier', Disputed: 'Disputed by the supplier',
};
