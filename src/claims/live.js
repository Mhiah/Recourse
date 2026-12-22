// Works out a month from what Jira, Confluence and storage say right now.
import { AppError, needsConsent } from "../errors.js";
import { pageVersion } from "../confluence/pages.js";
import { localDate, measureTicket, reviewMonth } from "../engine/index.js";
import { readOneTicket, readSampleTickets, readTickets } from "../jira/tickets.js";
import { AS_OF, CUSTOMER, DEFAULT_MONTH, MONTHS, SUPPLIER } from "../sample/data.js";
import { cutOffRun, engineInvoice, sourcesFor, usesSample } from "../config.js";

const MAX_MONTHS = 24;
// Issue id to the ticket's name in the sample.
const sampleIdsOf = (config) => new Map(Object.entries(config.sample?.tickets ?? {}).map(([name, t]) => [t.id, name]));

export const COVERAGE = "These figures count only the tickets you can see in Jira. Jira does not say when tickets are hidden from you, and hidden tickets can change the result.";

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

/** Whether the contract page still has the confirmed version: "same", "changed", "denied" or "unknown". */
async function pageStatus(app, contract) {
  try {
    const version = await pageVersion(app, contract.pageId);
    if (version === null) return "denied";
    return version === contract.pageVersion ? "same" : "changed";
  } catch (error) {
    if (needsConsent(error)) throw error;
    return "unknown";
  }
}

/**
 * Fees, clauses and invoices come from the contract page, so they are only for people who can
 * open that page, and for the project administrators who confirm it here. The sample is made
 * up, so anyone in the project can see it.
 */
export async function requireTerms(app, contract, permissions) {
  const page = await pageStatus(app, contract);
  if (contract.sample || permissions.admin || page === "same" || page === "changed") return page;
  if (page === "denied") throw new AppError("NO_TERMS", "You cannot open the contract page in Confluence, so its terms and amounts are not shown. Ask the owner of the page for access.");
  throw new AppError("UPSTREAM", "Confluence did not say whether you may see the contract, so nothing is shown. Try again.");
}

/** Said with every claim from a real contract. */
export const CLAIM_COVERAGE = "This claim counts only the tickets that the people who prepared and approved it could see in Jira. Tickets hidden from them are not in it, and could change the amount.";

// Time waiting on the customer is found by the name of a status. If the contract excludes that
// time and no status was read that way, a person has to check.
const PAUSE_LIKE = /hold|pending|wait|pause|block/i;
function waitingNotice(versions, review, statuses) {
  if (!versions.some((v) => review.versionIds.includes(v.id) && v.pauseOnCustomerWait)) return [];
  const working = [...new Set(statuses.filter((s) => s.state === "in_progress").map((s) => s.name))].sort();
  if (statuses.some((s) => s.state === "waiting_customer")) {
    const unclear = working.filter((name) => PAUSE_LIKE.test(name));
    return unclear.length ? [`The contract leaves out time spent waiting on the customer. These statuses were not read that way and count as the supplier's time: ${unclear.join(", ")}. If one of them means waiting on the customer, give it a name such as "Waiting for customer" in Jira before you claim.`] : [];
  }
  if (!working.length) return [];
  return [`The contract leaves out time spent waiting on the customer, but none of these tickets was in a status read that way. Counted as the supplier's time: ${working.join(", ")}. If one of these means waiting on the customer, give it a name such as "Waiting for customer" in Jira before you claim.`];
}

/**
 * The review of a month from live data.
 * @param permissions the user's own, from requireView or requireAdmin
 */
export async function liveReview(app, project, month, permissions) {
  const now = app.now();
  const config = await app.store.config(project.id);
  checkMonth(config, now, month);
  const { contract } = config;
  const sampleIds = sampleIdsOf(config);
  const [page, { tickets: read, statuses = [], missing = 0 }, sources] = await Promise.all([
    requireTerms(app, contract, permissions),
    contract.sample
      ? readSampleTickets(app, sampleIds)
      : readTickets(app, { projectId: project.id, month, versions: contract.versions, sampleIds, unfinished: cutOffRun(config) }),
    app.store.invoice(project.id, month),
  ]);
  const invoice = engineInvoice(sourcesFor(config, sources));
  const tickets = read.map((r) => r.ticket);
  const review = reviewMonth({ versions: contract.versions, tickets, invoice, month, asOf: asOfFor(config, now) });
  const notices = contract.sample ? [] : [COVERAGE, ...waitingNotice(contract.versions, review, statuses)];
  if (missing) notices.push(`These figures are incomplete: ${missing} sample ticket${missing === 1 ? " is" : "s are"} hidden from you or deleted. No claim can be made from them.`);
  return {
    contract, sample: contract.sample, tickets, invoice, review, missing, notices,
    contractPage: page === "denied" ? "unknown" : page, issueIds: new Map(read.map((r) => [r.ticket.key, r.issueId])),
  };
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
