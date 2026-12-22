import { createActions } from "./actions.js";
import app, { resolverFor } from "./forge.js";
import { createResolvers } from "./resolvers.js";

export const resolver = resolverFor(createResolvers(app));

// One export per line: the check in "forge lint" does not see names taken out of an object.
const actions = createActions(app);
export const getReviewSummary = actions.getReviewSummary;
export const listFindings = actions.listFindings;
export const explainFinding = actions.explainFinding;
export const listMissingEvidence = actions.listMissingEvidence;
export const draftClaim = actions.draftClaim;
