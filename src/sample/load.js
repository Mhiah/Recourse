// Adds the sample contract page, tickets and invoices to a project.
// Every step is saved as soon as it is done, so pressing again carries on where it stopped.
// Forge stops a function called from a page after 25 seconds, so this stops itself before that.
import { randomUUID } from "node:crypto";
import { AppError } from "../errors.js";
import { requireAdmin, requirePerson } from "../access.js";
import { chooseIssueType, createIssues, issueRequest } from "../jira/create.js";
import { SAMPLE_PROPERTY, fetchIssues } from "../jira/tickets.js";
import { contractDocument } from "../confluence/adf.js";
import { createPage, pagesTitled, readContractPage } from "../confluence/pages.js";
import { canonicalJson } from "../engine/index.js";
import { whileLocked } from "../lock.js";
import { contractRecord, describeSetup } from "../setup.js";
import * as sample from "./data.js";
import { take, takeStray } from "./stray.js";

const BATCH = 15;
const BATCH_MS = 9000; // time to allow for one batch and the saving after it

// The page shows this message, and may call again by itself when it sees the code.
function stopIfLate(app, state, wanted) {
  if (app.timeLeft() >= BATCH_MS) return;
  throw new AppError("SAMPLE_CONTINUE", `${Object.keys(state.tickets).length} of ${wanted} sample tickets are in place. Press the button again to carry on from here.`);
}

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

async function addTickets(app, project, state, save) {
  const wanted = new Map(sample.TICKETS_LIST.map((t) => [t.key, t]));
  const left = () => [...wanted.keys()].filter((name) => !state.tickets[name]);
  if (!left().length) return;
  if (state.sending) {
    state.cutOff = true; // searches can lag, so copies nobody has recorded may still turn up
    await takeStray(app, project, state);
    await save();
    if (!left().length) return;
  }
  const type = await chooseIssueType(app, project.id);
  for (let batch = left().slice(0, BATCH); batch.length; batch = left().slice(0, BATCH)) {
    stopIfLate(app, state, wanted.size);
    state.sending = true;
    await save();
    const { created, problems } = await createIssues(app, batch.map((name) => {
      const { key, summary, ...timeline } = wanted.get(name);
      return issueRequest(project.id, type, {
        summary, description: sample.TICKET_NOTE, label: sample.TICKET_LABEL, priority: timeline.priority,
        property: { key: SAMPLE_PROPERTY, value: { sampleKey: key, runId: state.runId, ticket: timeline } },
      });
    }));
    // Read back which ticket is which, instead of trusting the order of the answer.
    if (created.length) take(state, await fetchIssues(app, created.map((i) => i.id), { fields: ["summary"], properties: [SAMPLE_PROPERTY] }));
    // From here every ticket of this batch is accounted for.
    if (created.every((i) => Object.values(state.tickets).some((t) => t.id === i.id))) delete state.sending;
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
  return whileLocked(app, project, async () => {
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
    if (app.timeLeft() < BATCH_MS / 2) stopIfLate(app, state, sample.TICKETS_LIST.length);

    const kept = await app.store.invoices(project.id);
    await app.store.saveInvoices(project.id, new Map(Object.entries(sample.INVOICES_BY_MONTH).map(([month, invoice]) => {
      const others = kept.find((x) => x.month === month)?.sources.filter((s) => !(s.sample && s.id === invoice.id)) ?? [];
      return [month, [...others, { ...invoice, sample: true, importedBy: person.name, importedAt: app.now().toISOString() }]];
    })));

    // Nobody can have confirmed a real contract while this run held the lock. Checked again
    // here because overwriting one would be the worst thing this function could do.
    const active = (await app.store.config(project.id)).contract;
    if (active && !active.sample) throw new AppError("REAL_CONTRACT", "A real contract was confirmed while the sample was being added, so the sample was not put in use.");

    // The app wrote these terms itself, and has just checked that the page still says the same.
    config.contract = contractRecord(read, person, app.now(), true);
    state.loaded = true;
    delete state.sending;
    await save();
    return describeSetup(app, project);
  });
}
