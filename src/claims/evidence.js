// The evidence behind a claim, in a form that only changes when the facts change.
import { draftClaim, freeze } from "../engine/index.js";

// Minutes on a clock that is still running depend on when you look, so they are left out.
function settled(review) {
  const { asOf, ...rest } = review;
  return {
    ...rest,
    findings: review.findings.map((f) => ({
      ...f, tickets: f.tickets.map((t) => (t.satisfiedAt === null ? { ...t, usedMinutes: null, pausedMinutes: null } : t)),
    })),
  };
}

/** @param live from liveReview. Refuses a month that has not finished. */
export function buildEvidence(live) {
  const { contract, invoice, review, sample } = live;
  const { text, totalCents, lineItems } = draftClaim(review);
  const counted = new Set(review.findings.flatMap((f) => f.tickets.map((t) => t.key)));
  const evidence = {
    month: review.month, sample,
    contract: { pageId: contract.pageId, pageVersion: contract.pageVersion, sha256: contract.sha256, versions: contract.versions },
    invoice,
    tickets: live.tickets.filter((t) => counted.has(t.key)).sort((a, b) => (a.key < b.key ? -1 : 1)),
    review: settled(review),
    claim: { text, totalCents, lineItems },
  };
  return { evidence, frozen: freeze(evidence), slot: `${sample ? "s" : "c"}-${review.month}` };
}

/** The id names the evidence, so a claim id can never point at different figures later. */
export const claimIdFor = ({ slot, frozen }) => `${slot}-${frozen.sha256.slice(0, 16)}`;
