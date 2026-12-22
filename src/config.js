// Reading a project's saved setup. Nothing here changes it; see setup.js.
import { AppError } from "./errors.js";

/** True while the made-up contract is the active one. Real and sample data are never used together. */
export const usesSample = (config) => config.contract?.sample === true;

/** The sample run, if it was ever cut off and can have left tickets nobody has a record of. */
export const cutOffRun = (config) => (config.sample?.sending || config.sample?.cutOff ? config.sample : null);

export const sourcesFor = (config, sources) => sources.filter((s) => s.sample === usesSample(config));

/** The invoices of a month as the engine takes them, or null when there are none. */
export function engineInvoice(sources) {
  if (!sources.length) return null;
  const count = new Map();
  for (const s of sources) for (const l of s.lines) count.set(l.id, (count.get(l.id) ?? 0) + 1);
  const currencies = new Set(sources.map((s) => s.currency));
  if (currencies.size > 1) throw new AppError("CURRENCY_MISMATCH", "The invoices for this month use different currencies.");
  return {
    id: sources.map((s) => s.id).join(", "), currency: sources[0].currency,
    // Two invoices can both have a line 1, so the invoice id is added where they clash.
    lines: sources.flatMap((s) => s.lines.map((l) => ({ ...l, id: count.get(l.id) > 1 ? `${s.id}/${l.id}` : l.id }))),
  };
}
