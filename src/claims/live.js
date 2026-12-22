// Works out a month from what Jira, Confluence and storage say right now.
import { AppError, needsConsent } from "../errors.js";
import { pageVersion } from "../confluence/pages.js";
import { localDate, measureTicket, reviewMonth } from "../engine/index.js";
import { readOneTicket, readSampleTickets, readTickets } from "../jira/tickets.js";
import { AS_OF, CUSTOMER, DEFAULT_MONTH, MONTHS, SUPPLIER } from "../sample/data.js";
import { engineInvoice, sourcesFor, usesSample } from "../config.js";

const MAX_MONTHS = 24;
const sampleIdsOf = (config) => new Set(Object.values(config.sample?.tickets ?? {}).map((t) => t.id));

const monthBefore = (month) => {
  const [y, m] = month.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};

/** The months that can be reviewed, newest first, and the one to open on. */
export function monthsFor(config, now) {
  if (!config.contract) return { months: [], defaultMonth: undefined };
  if (usesSample(config)) return { months: [...MONTHS], defaultMonth: DEFAULT_MONTH };
  const { versions, timeZone } = config.contract;
  const first = versions.map((v) => v.effectiveFrom.slice(0, 7)).sort()[0];
  const months = [];
  for (let m = localDate(now.getTime(), timeZone).slice(0, 7); m >= first && months.length < MAX_MONTHS; m = monthBefore(m)) months.push(m);
  return { months, defaultMonth: months[1] ?? months[0] };
}

/** The sample is a fixed story, so it is always seen from the same moment. */
export const asOfFor = (config, now) => (usesSample(config) ? AS_OF : now.toISOString());

export const partiesFor = (config) => (usesSample(config) ? { customer: CUSTOMER, supplier: SUPPLIER } : { customer: null, supplier: null });

function checkMonth(config, now, month) {
  if (!config.contract) throw new AppError("NO_CONTRACT", "No contract has been confirmed for this project. An administrator can do this on the Setup page.");
  if (!monthsFor(config, now).months.includes(month)) throw new AppError("NOT_FOUND", "There is no review for that month.");
}

/** The review of a month from live data. The caller has checked the user's permission. */
export async function liveReview(app, project, month) {
  const now = app.now();
  const config = await app.store.config(project.id);
  checkMonth(config, now, month);
  const { contract } = config;
  const sampleIds = sampleIdsOf(config);
  const [read, sources] = await Promise.all([
    contract.sample
      ? readSampleTickets(app, sampleIds)
      : readTickets(app, { projectId: project.id, month, versions: contract.versions, sampleIds }),
    app.store.invoice(project.id, month),
  ]);
  const invoice = engineInvoice(sourcesFor(config, sources));
  const tickets = read.map((r) => r.ticket);
  const review = reviewMonth({ versions: contract.versions, tickets, invoice, month, asOf: asOfFor(config, now) });
  return { contract, sample: contract.sample, tickets, invoice, review, issueIds: new Map(read.map((r) => [r.ticket.key, r.issueId])) };
}

/** Whether the contract page still has the confirmed version: "same", "changed" or "unknown". */
export async function pageStatus(app, contract) {
  try {
    const version = await pageVersion(app, contract.pageId);
    if (version === null) return "unknown";
    return version === contract.pageVersion ? "same" : "changed";
  } catch (error) {
    if (needsConsent(error)) throw error;
    return "unknown";
  }
}

/** What the contract says about one ticket. */
export async function issueLimits(app, project, issueId) {
  const config = await app.store.config(project.id);
  const sample = usesSample(config);
  const { ticket, key, summary } = await readOneTicket(app, { projectId: project.id, issueId, sampleIds: sampleIdsOf(config), sampleMode: sample });
  const base = { key, summary, timeZone: config.contract?.timeZone ?? "UTC", sample };
  if (!config.contract || !ticket) return { ...base, measurements: [] };
  const { versions } = config.contract;
  const measurements = measureTicket(ticket, versions, asOfFor(config, app.now())).filter((m) => m.outcome !== "NOT_MEASURED").map((m) => {
    const rule = versions.find((v) => v.id === m.clockVersionId).rules.find((r) => r.id === m.ruleId);
    return { ...m, clause: m.clause ?? rule.clause, priority: rule.priority, calendar: rule.calendar };
  });
  return { ...base, measurements };
}
