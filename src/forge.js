// Connects the app to Forge. Every Jira and Confluence call is made as the signed-in user.
import { asUser, assumeTrustedRoute, getAppContext } from "@forge/api";
import { kvs, WhereConditions } from "@forge/kvs";
import resolverModule from "@forge/resolver";
import { client } from "./http.js";
import { storageFrom } from "./kvs.js";
import { createStore } from "./store.js";

// The package is CommonJS, so an ES module gets its exports object as the default import.
const Resolver = resolverModule.default ?? resolverModule;

// Paths are built by the path helper in http.js, which encodes every value.
const app = {
  jira: client((path, options) => asUser().requestJira(assumeTrustedRoute(path), options), "Jira"),
  confluence: client((path, options) => asUser().requestConfluence(assumeTrustedRoute(path), options), "Confluence"),
  store: createStore(storageFrom(kvs, WhereConditions.beginsWith)),
  now: () => new Date(),
  timeLeft: () => getAppContext().invocationRemainingTimeInMillis(),
  pageUrl,
};

const HOME = { software: "software", business: "core", service_desk: "servicedesk" };

/** The address of the app's page in a project, or null if it cannot be worked out. */
async function pageUrl(project) {
  try {
    const { ok, data } = await app.jira("GET", "/rest/api/3/serverInfo");
    const { appAri, environmentAri } = getAppContext();
    const type = HOME[project.type];
    if (!ok || !type) return null;
    return `${data.baseUrl}/jira/${type}/projects/${project.key}/apps/${appAri.appId}/${environmentAri.environmentId}`;
  } catch {
    return null;
  }
}

/**
 * The resolver function for the pages. Forge's own resolver drops actorAccountId, which says
 * that an admin is logged in as this user, so it is taken from the runtime for every call.
 */
export function resolverFor(handlers) {
  return (event, runtime) => {
    const resolver = new Resolver();
    for (const [name, handle] of Object.entries(handlers)) {
      resolver.define(name, ({ payload, context }) => handle({ payload, context: { ...context, actorAccountId: runtime?.actorAccountId } }));
    }
    return resolver.getDefinitions()(event, runtime);
  };
}

export default app;
