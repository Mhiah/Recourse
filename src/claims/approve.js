// The only code that approves or moves a claim. Imported by the resolver for the page a
// person is looking at, and by nothing an agent or an MCP client can call.
import { AppError } from "../errors.js";
import { requireAdmin, requirePerson } from "../access.js";
import { formatCents, nextState } from "../engine/index.js";
import { visibleIds } from "../jira/tickets.js";
import { slotOf } from "../store.js";
import { loadClaim, presentClaim, refuseHidden } from "./drafts.js";
import { buildEvidence } from "./evidence.js";
import { liveReview } from "./live.js";

const STEP = { approve: "Approved", send: "Sent", recover: "Closed", dispute: "Closed" };
const STALE = "This claim has changed since you opened it. Reload the page.";

// The evidence must be the same now as when the draft was made, and seen by the approver.
async function freezeEvidence(app, project, claim, permissions) {
  const ids = Object.values(claim.issueIds);
  if ((await visibleIds(app, ids)).size < new Set(ids).size) {
    throw new AppError("TICKETS_HIDDEN", "Some tickets behind this claim are hidden from you or were deleted, so you cannot approve it. Ask someone who can see every ticket of the project to approve it, or to prepare a new draft if tickets were deleted. A draft you prepare would leave those tickets out.");
  }
  const live = await liveReview(app, project, claim.month, permissions);
  const { frozen, slot } = buildEvidence(live);
  await refuseHidden(app, project, live, slot);
  if (slot !== slotOf(claim.id) || frozen.sha256 !== claim.evidenceHash) {
    throw new AppError("EVIDENCE_CHANGED", "The tickets, contract or invoice are no longer what this draft was made from. Open the monthly review and check what changed. Someone who can see every ticket of the project can then prepare a new draft.");
  }
  await app.store.saveSnapshot(claim.id, frozen);
  if ((await app.store.snapshot(claim.id))?.sha256 !== claim.evidenceHash) {
    throw new AppError("SNAPSHOT_DAMAGED", "The evidence could not be saved, so the claim was not approved. Try again.");
  }
}

// A credit note can arrive between approval and sending. The person is told once, and can then
// confirm, which is kept with the claim.
async function checkStillOwed(app, project, claim, permissions) {
  const { review, sample } = await liveReview(app, project, claim.month, permissions);
  const now = review.totals.outstandingCents;
  if (sample === claim.sample && now >= claim.totalCents) return;
  const found = sample === claim.sample ? `The month now shows ${formatCents(now)} ${review.currency} outstanding` : "The project now uses another contract";
  throw new AppError("FIGURES_CHANGED", `${found}, but this claim is for ${formatCents(claim.totalCents)} ${claim.currency}. It was not marked as sent. Check the monthly review before you send it.`);
}

export async function changeClaim(app, project, who, { id, action, note, confirmed }) {
  const permissions = await requireAdmin(app, who, project.id);
  const person = await requirePerson(app, who);
  if (!Object.hasOwn(STEP, action)) throw new AppError("BAD_INPUT", "That is not something that can be done to a claim.");
  const claim = await loadClaim(app, project, id);
  if (!claim) throw new AppError("NOT_FOUND", "This claim does not exist.");
  const last = claim.history.at(-1)?.at ?? "";
  const now = app.now().toISOString();
  const at = now > last ? now : last;
  try {
    nextState(claim, action, person.name, at);
  } catch (error) {
    if (error.code === "BAD_TRANSITION") throw new AppError("BAD_STATE", STALE);
    throw error;
  }
  if (action === "approve") await freezeEvidence(app, project, claim, permissions);
  if (action === "send" && confirmed !== true) await checkStillOwed(app, project, claim, permissions);
  const added = action === "send" && confirmed === true ? "Marked as sent without comparing it with today's figures." : "";
  const words = [String(note ?? "").trim().slice(0, 1000), added].filter(Boolean).join(" ");
  // One record per step and month, written once: if two people press at the same time, one of them wins.
  const won = await app.store.addMove(project.id, slotOf(id), STEP[action], {
    claimId: id, action, actor: person.name, actorId: person.accountId, at, ...(words && { note: words }),
  });
  if (!won) throw new AppError("BAD_STATE", STALE);
  return presentClaim(app, await loadClaim(app, project, id));
}
