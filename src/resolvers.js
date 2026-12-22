// The functions the pages call. The project and the user always come from the Forge
// context, never from what the browser sends.
import { permissionsFor, requireView } from "./access.js";
import { AppError, describeError, needsConsent } from "./errors.js";
import { changeClaim } from "./claims/approve.js";
import { claimForReview, getClaim, hasOutdatedDraft, listClaims, prepareClaim } from "./claims/drafts.js";
import { issueLimits, liveReview, monthsFor, partiesFor } from "./claims/live.js";
import { usesSample } from "./config.js";
import { loadSample } from "./sample/load.js";
import { confirmContract, getSetup, importInvoice, listPages, readContract } from "./setup.js";

async function getContext(app, project, who, payload, extension) {
  const held = who.accountId ? await permissionsFor(app, project.id) : { view: false, admin: false };
  const base = {
    view: extension.issue || extension.type === "jira:issuePanel" ? "issue" : "app",
    permissions: { view: held.view, approve: held.admin && !who.actorAccountId, setup: held.admin && !who.actorAccountId },
  };
  if (!held.view) return { ...base, months: [], customer: null, supplier: null, sample: false };
  const config = await app.store.config(project.id);
  return { ...base, ...monthsFor(config, app.now()), ...partiesFor(config), sample: usesSample(config) };
}

async function getReview(app, project, who, { month }) {
  const live = await liveReview(app, project, month, await requireView(app, who, project.id));
  const claim = await claimForReview(app, project, live);
  const { review, contract, invoice, sample, contractPage, notices } = live;
  const outdatedDraft = await hasOutdatedDraft(app, project, live, claim);
  return { review, versions: contract.versions, invoice, claim, outdatedDraft, sample, contractPage, notices };
}

async function getIssue(app, project, who, payload, extension) {
  await requireView(app, who, project.id);
  if (!extension.issue?.id) throw new AppError("BAD_INPUT", "Open this from a Jira ticket.");
  return issueLimits(app, project, extension.issue.id);
}

const FUNCTIONS = {
  getContext, getReview, getIssue, prepareClaim, listClaims, getClaim, changeClaim,
  getSetup, listPages, readContract, confirmContract, importInvoice, loadSample: (app, project, who) => loadSample(app, project, who),
};

/** Handlers by function name, each taking { payload, context } and giving { ok, data } or { ok: false, error }. */
export function createResolvers(app) {
  return Object.fromEntries(Object.entries(FUNCTIONS).map(([name, run]) => [name, async ({ payload, context }) => {
    try {
      const extension = context?.extension ?? {};
      const project = { id: String(extension.project?.id ?? ""), key: extension.project?.key };
      const who = { accountId: context?.accountId, actorAccountId: context?.actorAccountId };
      return { ok: true, data: (await run(app, project, who, payload ?? {}, extension)) ?? null };
    } catch (error) {
      if (needsConsent(error)) throw error;
      return { ok: false, error: describeError(error) };
    }
  }]));
}
