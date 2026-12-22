// Creates the sample tickets, in whatever project the user has.
import { AppError } from "../errors.js";
import { expectOk, path } from "../http.js";
import { priorityOf } from "./history.js";

export const BATCH = 50; // the most Jira takes in one request
const PREFERRED = ["incident", "[system] incident", "bug", "task", "story"];
const FILLED = new Set(["summary", "project", "issuetype"]);

async function readPages(app, base, field) {
  const out = [];
  for (let startAt = 0; ;) {
    const page = expectOk(await app.jira("GET", `${base}?startAt=${startAt}&maxResults=100`), "The issue types of this project");
    const items = page[field] ?? [];
    out.push(...items);
    startAt += items.length;
    if (!items.length || startAt >= (page.total ?? 0)) return out;
  }
}

/** An issue type whose required fields the app can fill in, with the fields it accepts. */
export async function chooseIssueType(app, projectId) {
  const base = path`/rest/api/3/issue/createmeta/${projectId}/issuetypes`;
  const rank = (t) => { const i = PREFERRED.indexOf(t.name.toLowerCase()); return i < 0 ? PREFERRED.length : i; };
  const types = (await readPages(app, base, "issueTypes"))
    .filter((t) => !t.subtask && (t.hierarchyLevel ?? 0) === 0).sort((a, b) => rank(a) - rank(b));
  if (!types.length) throw new AppError("NO_ISSUE_TYPE", "You cannot create tickets in this project, so the sample tickets were not added.");
  const blocked = new Set();
  for (const type of types) {
    const fields = await readPages(app, base + path`/${type.id}`, "fields");
    // Jira fills in the reporter with the signed-in user.
    const missing = fields.filter((f) => f.required && !f.hasDefaultValue && !FILLED.has(f.fieldId) && f.fieldId !== "reporter");
    if (!missing.length) return { id: String(type.id), fields: new Map(fields.map((f) => [f.fieldId, f])) };
    missing.forEach((f) => blocked.add(f.name));
  }
  throw new AppError("NO_ISSUE_TYPE", `Every issue type in this project needs more fields than the sample has (${[...blocked].join(", ")}). Use a project without extra required fields.`);
}

const note = (text) => ({ type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text }] }] });

/** One entry of the bulk request, using only fields this issue type has. */
export function issueRequest(projectId, type, { summary, description, label, priority, property }) {
  const fields = { project: { id: String(projectId) }, issuetype: { id: type.id }, summary };
  if (type.fields.has("description")) fields.description = note(description);
  if (type.fields.has("labels")) fields.labels = [label];
  const match = (type.fields.get("priority")?.allowedValues ?? []).find((v) => priorityOf(v.name) === priority);
  if (match) fields.priority = { id: String(match.id) };
  return { fields, properties: [property] };
}

/** Creates up to 50 issues. Some can fail while others are made, so both are returned. */
export async function createIssues(app, issueUpdates) {
  if (issueUpdates.length > BATCH) throw new AppError("BAD_INPUT", `At most ${BATCH} tickets can be created at once.`);
  const { status, data } = await app.jira("POST", "/rest/api/3/issue/bulk", { body: { issueUpdates } });
  if (![201, 400].includes(status)) expectOk({ ok: false, status }, "The new tickets");
  const problems = (data?.errors ?? []).flatMap(({ elementErrors: e }) => [...(e?.errorMessages ?? []), ...Object.values(e?.errors ?? {})]);
  if (status === 400) problems.push(...(data?.errorMessages ?? []));
  return { created: (data?.issues ?? []).map((i) => ({ id: String(i.id), key: i.key })), problems: [...new Set(problems)] };
}
