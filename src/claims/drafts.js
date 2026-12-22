// Drafting and reading claims. Nothing here can approve or move one; see approve.js.
import { AppError } from "../errors.js";
import { requirePerson, requireView } from "../access.js";
import { nextState } from "../engine/index.js";
import { visibleIds } from "../jira/tickets.js";
import { slotOf } from "../store.js";
import { usesSample } from "../config.js";
import { buildEvidence, claimIdFor } from "./evidence.js";
import { CLAIM_COVERAGE, liveReview, requireTerms } from "./live.js";

const HIDDEN = "[ticket you cannot see]";

/** A claim with its state worked out from the recorded moves, or null. */
export async function loadClaim(app, project, id) {
  const draft = await app.store.claim(project.id, id);
  if (!draft) return null;
  let claim = { ...draft, state: "Draft", history: [] };
  for (const move of await app.store.moves(project.id, slotOf(id))) {
    if (!move || move.claimId !== id) break;
    claim = nextState(claim, move.action, move.actor, move.at);
    if (move.note) claim.history.at(-1).note = move.note;
  }
  return claim;
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The claim as this user may see it: tickets they cannot open in Jira are not named. */
export async function presentClaim(app, claim) {
  const { issueIds, ...rest } = claim;
  const shown = { ...rest, notices: claim.sample ? [] : [CLAIM_COVERAGE] };
  const visible = await visibleIds(app, Object.values(issueIds));
  const hidden = Object.keys(issueIds).filter((key) => !visible.has(issueIds[key]));
  if (!hidden.length) return { ...shown, hiddenTickets: 0 };
  const names = new RegExp(`(?<![A-Za-z0-9_-])(?:${hidden.map(escape).join("|")})(?![0-9])`, "g");
  const cover = (text) => text.replace(names, HIDDEN);
  return {
    ...shown,
    text: cover(claim.text),
    lineItems: claim.lineItems.map((l) => ({ ...l, failedTickets: l.failedTickets.map((k) => (hidden.includes(k) ? HIDDEN : k)) })),
    history: claim.history.map((h) => (h.note ? { ...h, note: cover(h.note) } : h)),
    hiddenTickets: hidden.length,
  };
}

/** The claim that stands for a month: the approved one if there is one, else the draft of today's evidence. */
async function standing(app, project, slot, liveId) {
  const [approved] = await app.store.moves(project.id, slot);
  return loadClaim(app, project, approved?.claimId ?? liveId);
}

/** { id, state } of the claim for a reviewed month. A draft whose evidence has changed no longer counts. */
export async function claimForReview(app, project, live) {
  if (live.review.inProgress) return null;
  const built = buildEvidence(live);
  const claim = await standing(app, project, built.slot, claimIdFor(built));
  if (!claim) return null;
  const changed = claim.state === "Approved" && live.review.totals.outstandingCents < claim.totalCents;
  return { id: claim.id, state: claim.state, ...(changed && { figuresChanged: true }) };
}

/** True when a month has a draft that no longer counts, so that the page can say why it is not shown. */
export async function hasOutdatedDraft(app, project, live, claim) {
  if (claim || live.review.inProgress) return false;
  const { slot } = buildEvidence(live);
  return (await app.store.currentDrafts(project.id)).some((d) => d.slot === slot);
}

/**
 * Stops a claim that is higher only because the person cannot see some tickets. Jira does not
 * say when tickets are hidden, so this compares with what is known: the list of sample tickets,
 * and earlier drafts of the month that came out lower and name a ticket this person cannot see.
 */
export async function refuseHidden(app, project, live, slot) {
  if (live.missing) {
    throw new AppError("TICKETS_HIDDEN", "Some sample tickets are hidden from you or were deleted, so a claim cannot be prepared or approved from what you see. Ask someone who can see them all.");
  }
  const total = live.review.totals.outstandingCents;
  const lower = (await app.store.drafts(project.id, slot)).filter((d) => d.totalCents < total);
  const ids = [...new Set(lower.flatMap((d) => Object.values(d.issueIds)))];
  const visible = await visibleIds(app, ids);
  if (ids.some((id) => !visible.has(id))) {
    throw new AppError("TICKETS_HIDDEN", "An earlier draft of this month came to less, and counts tickets that are hidden from you or were deleted. Ask someone who can see every ticket to prepare and approve the claim.");
  }
}

/** Drafts the claim for a month. The same evidence always gives the same draft. */
export async function prepareClaim(app, project, who, { month }) {
  const permissions = await requireView(app, who, project.id);
  const person = await requirePerson(app, who);
  const live = await liveReview(app, project, month, permissions);
  const built = buildEvidence(live);
  const id = claimIdFor(built);
  const existing = await standing(app, project, built.slot, id);
  if (existing && existing.state !== "Draft") return presentClaim(app, existing);
  const { text, totalCents, lineItems } = built.evidence.claim;
  if (totalCents <= 0) throw new AppError("NOTHING_TO_CLAIM", "There is nothing to claim for that month.");
  await refuseHidden(app, project, live, built.slot);
  await app.store.addDraft(project.id, existing ? withoutState(existing) : {
    id, month, currency: live.review.currency, totalCents, lineItems, text, sample: live.sample,
    createdBy: person.name, createdAt: app.now().toISOString(),
    evidenceHash: built.frozen.sha256, timeZone: live.contract.timeZone,
    issueIds: Object.fromEntries(built.evidence.tickets.map((t) => [t.key, live.issueIds.get(t.key)])),
  });
  return presentClaim(app, await loadClaim(app, project, id));
}

const withoutState = ({ state, history, ...draft }) => draft;

// The same rule as for the review: a claim holds amounts and clauses of the contract.
async function mayRead(app, project, who) {
  const permissions = await requireView(app, who, project.id);
  const config = await app.store.config(project.id);
  if (config.contract) await requireTerms(app, config.contract, permissions);
  return config;
}

export async function getClaim(app, project, who, { id }) {
  await mayRead(app, project, who);
  const claim = await loadClaim(app, project, id);
  return claim && presentClaim(app, claim);
}

export async function listClaims(app, project, who) {
  const wanted = usesSample(await mayRead(app, project, who)) ? "s-" : "c-";
  const drafts = (await app.store.currentDrafts(project.id)).filter((d) => d.slot.startsWith(wanted));
  const claims = (await Promise.all(drafts.map((d) => standing(app, project, d.slot, d.id)))).filter(Boolean);
  return {
    claims: claims.sort((a, b) => (a.month < b.month ? 1 : -1)).map((c) => ({
      id: c.id, month: c.month, state: c.state, currency: c.currency, totalCents: c.totalCents,
      updatedAt: c.history.at(-1)?.at ?? c.createdAt, timeZone: c.timeZone,
    })),
  };
}
