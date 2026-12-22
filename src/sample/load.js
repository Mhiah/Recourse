// Adds the sample contract page, tickets and invoices to a project.
// Every step is saved as soon as it is done, so pressing again carries on where it stopped.
import { randomUUID } from "node:crypto";
import { AppError } from "../errors.js";
import { requireAdmin, requirePerson } from "../access.js";
import { BATCH, chooseIssueType, createIssues, issueRequest } from "../jira/create.js";
import { SAMPLE_PROPERTY, fetchIssues, searchAll } from "../jira/tickets.js";
import { contractDocument } from "../confluence/adf.js";
import { createPage, pagesTitled, readContractPage } from "../confluence/pages.js";
import { budget } from "../http.js";
import { canonicalJson } from "../engine/index.js";
import { contractRecord, describeSetup } from "../setup.js";
import * as sample from "./data.js";

const sameTerms = (rows) => canonicalJson(rows) === canonicalJson(sample.contractRows());

async function findOrCreatePage(app, who, project, state) {
  if (state.pageId) {
    try {
      const known = await readContractPage(app, state.pageId);
      if (sameTerms(known.rows)) return known;
    } catch (error) {
      if (error.code !== "NO_PAGE") throw error;
    }
  }
  const title = `${sample.PAGE_TITLE} (sample, ${project.key})`;
  const titled = await pagesTitled(app, title);
  const ready = titled.find((p) => sameTerms(p.rows));
  if (ready) return ready;
  // A page with this name but other content belongs to someone, so it is left alone.
  const free = titled.length ? `${title} ${state.runId.slice(0, 8)}` : title;
  return readContractPage(app, await createPage(app, who, free, contractDocument(sample.PAGE_INTRO, sample.contractRows())));
}

// Tickets from an earlier run that stopped before it could save their ids. Only tickets
// made by the person who started that run, and carrying its private id, are taken.
async function findStray(app, project, state) {
  const since = new Date(Date.parse(state.startedAt) - 2 * 86400000).toISOString().slice(0, 10);
  const jql = `project = ${Number(project.id)} AND created >= "${since}" ORDER BY created ASC, key ASC`;
  const issues = await searchAll(app, { jql, fields: ["creator"], properties: [SAMPLE_PROPERTY] }, budget(10000, "Looking for earlier sample tickets took too long. Try again."));
  return issues.filter((i) => i.properties?.[SAMPLE_PROPERTY]?.runId === state.runId && i.fields?.creator?.accountId === state.startedBy);
}

async function addTickets(app, project, state, save) {
  const wanted = new Map(sample.TICKETS_LIST.map((t) => [t.key, t]));
  const take = (issues) => {
    for (const issue of issues) {
      const name = issue.properties?.[SAMPLE_PROPERTY]?.sampleKey;
      if (wanted.has(name) && !state.tickets[name]) state.tickets[name] = { id: String(issue.id), key: issue.key };
    }
  };
  const left = () => [...wanted.keys()].filter((name) => !state.tickets[name]);
  if (!left().length) return;
  if (state.sending) {
    take(await findStray(app, project, state));
    await save();
    if (!left().length) return;
  }
  const type = await chooseIssueType(app, project.id);
  state.sending = true;
  await save();
  for (let batch = left().slice(0, BATCH); batch.length; batch = left().slice(0, BATCH)) {
    const { created, problems } = await createIssues(app, batch.map((name) => {
      const { key, summary, ...timeline } = wanted.get(name);
      return issueRequest(project.id, type, {
        summary, description: sample.TICKET_NOTE, label: sample.TICKET_LABEL, priority: timeline.priority,
        property: { key: SAMPLE_PROPERTY, value: { sampleKey: key, runId: state.runId, ticket: timeline } },
      });
    }));
    // Read back which ticket is which, instead of trusting the order of the answer.
    if (created.length) take(await fetchIssues(app, created.map((i) => i.id), { fields: ["summary"], properties: [SAMPLE_PROPERTY] }));
    await save();
    if (problems.length || !created.length) {
      const why = problems.length ? ` Jira said: ${problems.slice(0, 3).join(" ").slice(0, 300)}` : "";
      throw new AppError("SAMPLE_PARTIAL", `${Object.keys(state.tickets).length} of ${wanted.size} sample tickets were added. Press the button again to add the rest.${why}`);
    }
    if (batch.every((name) => !state.tickets[name])) throw new AppError("SAMPLE_PARTIAL", "The new sample tickets could not be read back. Wait a minute, then press the button again.");
  }
}

export async function loadSample(app, project, who) {
  const permissions = await requireAdmin(app, who, project.id);
  const person = await requirePerson(app, who);
  if (!permissions.create) throw new AppError("NOT_ALLOWED", "You need permission to create tickets in this project to add the sample.");
  if (!(await app.store.lock(project.id, app.now().getTime()))) {
    throw new AppError("BUSY", "The sample is already being added. Wait a minute, then reload the page.");
  }
  try {
    const config = await app.store.config(project.id);
    if (config.contract && !config.contract.sample) {
      throw new AppError("REAL_CONTRACT", "This project already uses a real contract. Add the sample to another project, so the two are never mixed.");
    }
    if (config.sample?.loaded && config.contract) return describeSetup(app, project);

    const state = config.sample ?? { runId: randomUUID(), startedBy: who.accountId, startedAt: app.now().toISOString(), tickets: {} };
    config.sample = state;
    const save = () => app.store.saveConfig(project.id, config);
    await save();

    const read = await findOrCreatePage(app, who, project, state);
    if (read.errors.length || !sameTerms(read.rows)) throw new AppError("BAD_PAGE", "The sample contract page did not come back as it was written. Try again.");
    state.pageId = read.page.id;
    await save();

    await addTickets(app, project, state, save);

    const kept = await app.store.invoices(project.id);
    await app.store.saveInvoices(project.id, new Map(Object.entries(sample.INVOICES_BY_MONTH).map(([month, invoice]) => {
      const others = kept.find((x) => x.month === month)?.sources.filter((s) => !(s.sample && s.id === invoice.id)) ?? [];
      return [month, [...others, { ...invoice, sample: true }]];
    })));

    // The app wrote these terms itself, and has just checked that the page still says the same.
    config.contract = contractRecord(read, person, app.now(), true);
    state.loaded = true;
    delete state.sending;
    await save();
    return describeSetup(app, project);
  } finally {
    await app.store.unlock(project.id);
  }
}
