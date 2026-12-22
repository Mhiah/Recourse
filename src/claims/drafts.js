// Drafting and reading claims. Nothing here can approve or move one; see approve.js.
import { AppError } from "../errors.js";
import { requireView, personName } from "../access.js";
import { nextState } from "../engine/index.js";
import { visibleIds } from "../jira/tickets.js";
import { slotOf } from "../store.js";
import { usesSample } from "../config.js";
import { buildEvidence, claimIdFor } from "./evidence.js";
import { liveReview } from "./live.js";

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
  const { issueIds, ...shown } = claim;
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
  return claim && { id: claim.id, state: claim.state };
}

/** Drafts the claim for a month. The same evidence always gives the same draft. */
export async function prepareClaim(app, project, who, { month }) {
  await requireView(app, who, project.id);
  const live = await liveReview(app, project, month);
  const built = buildEvidence(live);
  const id = claimIdFor(built);
  const existing = await standing(app, project, built.slot, id);
  if (existing && existing.state !== "Draft") return presentClaim(app, existing);
  const { text, totalCents, lineItems } = built.evidence.claim;
  if (totalCents <= 0) throw new AppError("NOTHING_TO_CLAIM", "There is nothing to claim for that month.");
  await app.store.addDraft(project.id, existing ? withoutState(existing) : {
    id, month, currency: live.review.currency, totalCents, lineItems, text, sample: live.sample,
    createdBy: await personName(app, who), createdAt: app.now().toISOString(),
    evidenceHash: built.frozen.sha256, timeZone: live.contract.timeZone,
    issueIds: Object.fromEntries(built.evidence.tickets.map((t) => [t.key, live.issueIds.get(t.key)])),
  });
  return presentClaim(app, await loadClaim(app, project, id));
}

const withoutState = ({ state, history, ...draft }) => draft;

export async function getClaim(app, project, who, { id }) {
  await requireView(app, who, project.id);
  const claim = await loadClaim(app, project, id);
  return claim && presentClaim(app, claim);
}

export async function listClaims(app, project, who) {
  await requireView(app, who, project.id);
  const wanted = usesSample(await app.store.config(project.id)) ? "s-" : "c-";
  const drafts = (await app.store.currentDrafts(project.id)).filter((d) => d.slot.startsWith(wanted));
  const claims = (await Promise.all(drafts.map((d) => standing(app, project, d.slot, d.id)))).filter(Boolean);
  return {
    claims: claims.sort((a, b) => (a.month < b.month ? 1 : -1)).map((c) => ({
      id: c.id, month: c.month, state: c.state, currency: c.currency, totalCents: c.totalCents,
      updatedAt: c.history.at(-1)?.at ?? c.createdAt, timeZone: c.timeZone,
    })),
  };
}
