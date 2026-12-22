import { createActions } from "./actions.js";
import app, { resolverFor } from "./forge.js";
import { createResolvers } from "./resolvers.js";

export const resolver = resolverFor(createResolvers(app));

export const { getReviewSummary, listFindings, explainFinding, listMissingEvidence, draftClaim } = createActions(app);
