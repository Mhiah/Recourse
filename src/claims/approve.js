// The only code that approves or moves a claim. Imported by the resolver for the page a
// person is looking at, and by nothing an agent or an MCP client can call.
import { AppError } from "../errors.js";
import { requireAdmin, requirePerson } from "../access.js";
import { nextState } from "../engine/index.js";
import { slotOf } from "../store.js";
import { loadClaim, presentClaim } from "./drafts.js";
import { buildEvidence } from "./evidence.js";
import { liveReview } from "./live.js";

const STEP = { approve: "Approved", send: "Sent", recover: "Closed", dispute: "Closed" };
const STALE = "This claim has changed since you opened it. Reload the page.";

// The evidence must be the same now as when the draft was made, and seen by the approver.
async function freezeEvidence(app, project, claim) {
  const live = await liveReview(app, project, claim.month);
  const { frozen, slot } = buildEvidence(live);
  if (slot !== slotOf(claim.id) || frozen.sha256 !== claim.evidenceHash) {
    throw new AppError("EVIDENCE_CHANGED", "The tickets, contract or invoice are no longer what this draft was made from, or you cannot see all of them. Open the monthly review and prepare a new draft.");
  }
  await app.store.saveSnapshot(claim.id, frozen);
  if ((await app.store.snapshot(claim.id))?.sha256 !== claim.evidenceHash) {
    throw new AppError("SNAPSHOT_DAMAGED", "The evidence could not be saved, so the claim was not approved. Try again.");
  }
}

export async function changeClaim(app, project, who, { id, action, note }) {
  await requireAdmin(app, who, project.id);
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
  if (action === "approve") await freezeEvidence(app, project, claim);
  const words = String(note ?? "").trim().slice(0, 1000);
  // One record per step and month, written once: if two people press at the same time, one of them wins.
  const won = await app.store.addMove(project.id, slotOf(id), STEP[action], {
    claimId: id, action, actor: person.name, actorId: person.accountId, at, ...(words && { note: words }),
  });
  if (!won) throw new AppError("BAD_STATE", STALE);
  return presentClaim(app, await loadClaim(app, project, id));
}
