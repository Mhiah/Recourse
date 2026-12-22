import { EngineError } from "./errors.js";

/**
 * Text to integer cents, without going through a float.
 * Accepts 1234, 1,234.56, -500.00 and (500.00). Anything else is refused.
 */
export function parseMoney(text) {
  const raw = String(text ?? "").trim();
  const m = /^(\()?(-)?(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d+))?(\))?$/.exec(raw);
  if (!m || Boolean(m[1]) !== Boolean(m[5]) || (m[1] && m[2])) {
    throw new EngineError("BAD_MONEY", `"${raw}" is not an amount of money`);
  }
  const decimals = m[4] ?? "";
  if (decimals.length > 2) {
    throw new EngineError("BAD_MONEY", `"${raw}" has more than 2 decimal places`);
  }
  const cents = Number(m[3].replaceAll(",", "") + decimals.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents)) throw new EngineError("BAD_MONEY", `"${raw}" is too large`);
  return (m[1] || m[2]) && cents !== 0 ? -cents : cents;
}

/** "95%" or "99.95%" to basis points. */
export function parsePercent(text) {
  const raw = String(text ?? "").trim();
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?\s*%$/.exec(raw);
  const bps = m ? Number(m[1] + (m[2] ?? "").padEnd(2, "0")) : NaN;
  if (!(bps <= 10000)) {
    throw new EngineError("BAD_PERCENT", `"${raw}" is not a percentage between 0% and 100% with at most 2 decimals`);
  }
  return bps;
}

/** Integer cents to "1,234.56". */
export function formatCents(cents) {
  const abs = String(Math.abs(cents)).padStart(3, "0");
  const whole = abs.slice(0, -2).replace(/\B(?=(\d{3})+$)/g, ",");
  return `${cents < 0 ? "-" : ""}${whole}.${abs.slice(-2)}`;
}

/** floor(cents * bps / 10000), exact for any safe integer input. */
export function shareOf(cents, bps) {
  return Number((BigInt(cents) * BigInt(bps)) / 10000n);
}

/**
 * Performance in basis points for display, to the nearest hundredth of a percent. A month that missed its
 * target never shows as meeting it, and any miss shows as less than 100%. Results are decided on the counts.
 */
export function performanceBps(good, total, targetBps) {
  const nearest = Math.floor((good * 20000 + total) / (2 * total));
  if (good * 10000 < targetBps * total) return Math.min(nearest, targetBps - 1);
  return good < total ? Math.min(nearest, 9999) : nearest;
}
