// Finds sample tickets from a run that stopped before it could save their ids.
import { budget } from "../http.js";
import { SAMPLE_PROPERTY, isStray, searchAll } from "../jira/tickets.js";
import { TICKETS_LIST } from "./data.js";

const NAMES = new Set(TICKETS_LIST.map((t) => t.key));

/** Notes the id of each sample issue in the state, by its name in the sample. */
export function take(state, issues) {
  for (const issue of issues) {
    const name = issue.properties?.[SAMPLE_PROPERTY]?.sampleKey;
    if (NAMES.has(name) && !state.tickets[name]) state.tickets[name] = { id: String(issue.id), key: issue.key };
  }
}

export async function takeStray(app, project, state) {
  const since = new Date(Date.parse(state.startedAt) - 2 * 86400000).toISOString().slice(0, 10);
  const jql = `project = ${Number(project.id)} AND created >= "${since}" ORDER BY created ASC, key ASC`;
  const time = budget(app, "Looking for earlier sample tickets took too long. Try again.", 10000);
  const issues = await searchAll(app, { jql, fields: ["creator"], properties: [SAMPLE_PROPERTY] }, time);
  take(state, issues.filter((i) => isStray(i, state)));
}
