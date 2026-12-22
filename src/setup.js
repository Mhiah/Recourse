// The contract and invoices a project uses.
import { AppError } from "./errors.js";
import { cutOffRun, sourcesFor, usesSample } from "./config.js";
import { requireAdmin, requirePerson, requireView } from "./access.js";
import { findPages, readContractPage } from "./confluence/pages.js";
import { parseInvoiceCsv } from "./engine/index.js";
import { whileLocked } from "./lock.js";
import { takeStray } from "./sample/stray.js";

/** What is saved when a person confirms the terms on a page. */
export function contractRecord({ page, sha256, versions }, person, now, isSample) {
  return {
    pageId: page.id, title: page.title, pageVersion: page.version, sha256, versions, timeZone: versions.at(-1).timeZone,
    confirmedBy: person.name, confirmedById: person.accountId, confirmedAt: now.toISOString(), sample: isSample,
  };
}

export async function describeSetup(app, project) {
  const config = await app.store.config(project.id);
  const c = config.contract;
  const invoices = (await app.store.invoices(project.id)).flatMap(({ month, sources }) => {
    const used = sourcesFor(config, sources);
    if (!used.length) return [];
    return [{ id: used.map((s) => s.id).join(", "), month, currency: used[0].currency, lineCount: used.reduce((n, s) => n + s.lines.length, 0) }];
  });
  return {
    sampleLoaded: config.sample?.loaded === true,
    contract: c ? { pageId: c.pageId, title: c.title, pageVersion: c.pageVersion, confirmedBy: c.confirmedBy, confirmedAt: c.confirmedAt, timeZone: c.timeZone } : null,
    invoices: invoices.sort((a, b) => (a.month < b.month ? 1 : -1)),
  };
}

export async function getSetup(app, project, who) {
  await requireView(app, who, project.id);
  return describeSetup(app, project);
}

export async function listPages(app, project, who, { query }) {
  await requireAdmin(app, who, project.id);
  return { pages: await findPages(app, query) };
}

export async function readContract(app, project, who, { pageId }) {
  await requireAdmin(app, who, project.id);
  const { page, sha256, versions, errors } = await readContractPage(app, pageId);
  return { page, sha256, versions, errors };
}

/** Saves the terms, but only if the page is still exactly what the person was shown. */
export async function confirmContract(app, project, who, { pageId, pageVersion, sha256 }) {
  await requireAdmin(app, who, project.id);
  const person = await requirePerson(app, who);
  const read = await readContractPage(app, pageId);
  if (read.page.version !== Number(pageVersion) || read.sha256 !== sha256) {
    throw new AppError("PAGE_CHANGED", "The page has changed since you read it. Read the terms again, check them, then confirm.");
  }
  if (read.errors.length) throw new AppError("BAD_CONTRACT", read.errors[0]);
  return whileLocked(app, project, async () => {
    const config = await app.store.config(project.id);
    // A sample run that was cut off can have left tickets this app has no record of. They are
    // found first, so made-up tickets are never counted against a real contract.
    if (cutOffRun(config)) await takeStray(app, project, config.sample);
    config.contract = contractRecord(read, person, app.now(), read.page.id === config.sample?.pageId);
    await app.store.saveConfig(project.id, config);
    return describeSetup(app, project);
  });
}

const idsOf = (source) => source.id.split(", ");

/**
 * Saves an invoice file. Importing the same invoice again replaces it, in every month it
 * touches. A different invoice is added beside it, so a late credit note never hides an
 * earlier one.
 */
export async function importInvoice(app, project, who, { csv }) {
  await requireAdmin(app, who, project.id);
  const person = await requirePerson(app, who);
  const parsed = parseInvoiceCsv(csv);
  return whileLocked(app, project, () => addInvoice(app, project, person, parsed));
}

async function addInvoice(app, project, person, parsed) {
  const config = await app.store.config(project.id);
  const sample = usesSample(config);
  const newIds = new Set(idsOf(parsed));
  const contractCurrency = config.contract?.versions.at(-1).currency;
  if (contractCurrency && parsed.currency !== contractCurrency) {
    throw new AppError("CURRENCY_MISMATCH", `The invoice is in ${parsed.currency} but the contract is in ${contractCurrency}. Nothing was imported.`);
  }

  const changed = new Map();
  // The list says which months there are. Each one is then read by its key, which is always current.
  const months = new Set([...(await app.store.invoices(project.id)).map((x) => x.month), ...parsed.lines.map((l) => l.month)]);
  const saved = new Map(await Promise.all([...months].map(async (month) => [month, await app.store.invoice(project.id, month)])));
  for (const [month, sources] of saved) {
    const kept = sources.filter((s) => {
      if (s.sample !== sample || !idsOf(s).some((id) => newIds.has(id))) return true;
      const partly = idsOf(s).find((id) => !newIds.has(id));
      if (partly) {
        throw new AppError("INVOICE_OVERLAP", `Invoice ${idsOf(s).find((id) => newIds.has(id))} was imported before in one file with ${partly}. Import a file that has both. Nothing was imported.`);
      }
      return false;
    });
    if (kept.length !== sources.length) changed.set(month, kept);
  }
  for (const month of new Set(parsed.lines.map((l) => l.month))) {
    const source = {
      id: parsed.id, currency: parsed.currency, sample, lines: parsed.lines.filter((l) => l.month === month),
      importedBy: person.name, importedById: person.accountId, importedAt: app.now().toISOString(),
    };
    changed.set(month, [...(changed.get(month) ?? saved.get(month) ?? []), source]);
  }
  if (changed.size > 25) throw new AppError("TOO_LARGE", "The file covers too many months. Import at most 25 at a time. Nothing was imported.");
  await app.store.saveInvoices(project.id, changed);
  return describeSetup(app, project);
}
