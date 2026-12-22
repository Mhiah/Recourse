// Reads tickets from Jira as the signed-in user.
import { AppError, needsConsent } from "../errors.js";
import { budget, expectOk, path } from "../http.js";
import { toTicket } from "./history.js";

export const SAMPLE_PROPERTY = "recourse.sample";
export const MAX_TICKETS = 1000;
const FIELDS = ["summary", "created", "status", "priority", "labels"];
const SLOW = "Reading the tickets took too long, so no figures are shown. Try again in a minute.";
const DAY = 86400000;

const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

/** Every issue matching a query, or an error. Never a partial list. */
export async function searchAll(app, { jql, fields, properties }, time) {
  const found = new Map();
  const seen = new Set();
  let nextPageToken;
  for (;;) {
    const body = { jql, fields, maxResults: 100, ...(properties && { properties }), ...(nextPageToken && { nextPageToken }) };
    const page = expectOk(await time.run(() => app.jira("POST", "/rest/api/3/search/jql", { body, again: true })), "The tickets in this project");
    for (const issue of page.issues ?? []) found.set(String(issue.id), issue);
    if (found.size > MAX_TICKETS) {
      throw new AppError("TOO_MANY_TICKETS", `More than ${MAX_TICKETS} tickets match this month, which is more than Recourse can check at once. No figures are shown.`);
    }
    if (!page.nextPageToken) {
      if (page.isLast === false) throw new AppError("UPSTREAM", "Jira stopped before listing every ticket. Try again.");
      return [...found.values()];
    }
    if (seen.has(page.nextPageToken)) throw new AppError("UPSTREAM", "Jira repeated a page of tickets. Try again.");
    seen.add(page.nextPageToken);
    nextPageToken = page.nextPageToken;
  }
}

/** The issues with these ids or keys that the user can see. Others are simply left out. */
export async function fetchIssues(app, ids, { fields, properties }, time = budget(20000, SLOW)) {
  const out = [];
  for (const some of chunks(ids, 100)) {
    const body = { issueIdsOrKeys: some.map(String), fields, ...(properties && { properties }) };
    const page = expectOk(await time.run(() => app.jira("POST", "/rest/api/3/issue/bulkfetch", { body, again: true })), "The tickets");
    if (page.issueErrors?.length) throw new AppError("UPSTREAM", "Jira could not return every ticket. Try again.");
    out.push(...(page.issues ?? []));
  }
  return out;
}

async function readStatuses(app, time) {
  const list = expectOk(await time.run(() => app.jira("GET", "/rest/api/3/status")), "The ticket statuses");
  return new Map(list.map((s) => [String(s.id), { name: s.name, category: s.statusCategory?.key }]));
}

// Status, priority and label changes of up to 100 issues, or null if they could not all be read.
async function readHistories(app, ids, time) {
  const byIssue = new Map();
  const seen = new Set();
  let nextPageToken;
  do {
    const body = { issueIdsOrKeys: ids, fieldIds: ["status", "priority", "labels"], maxResults: 1000, ...(nextPageToken && { nextPageToken }) };
    let page;
    try {
      page = expectOk(await time.run(() => app.jira("POST", "/rest/api/3/changelog/bulkfetch", { body, again: true })), "The ticket history");
    } catch (error) {
      if (needsConsent(error) || error.code === "TOO_SLOW" || error.name !== "AppError") throw error;
      return null;
    }
    for (const { issueId, changeHistories } of page.issueChangeLogs ?? []) {
      const id = String(issueId);
      byIssue.set(id, [...(byIssue.get(id) ?? []), ...(changeHistories ?? [])]);
    }
    nextPageToken = page.nextPageToken;
    if (nextPageToken && seen.has(nextPageToken)) return null;
    seen.add(nextPageToken);
  } while (nextPageToken);
  return byIssue;
}

async function withHistory(app, issues, time) {
  if (!issues.length) return [];
  const statuses = await readStatuses(app, time);
  const parts = await Promise.all(chunks(issues, 100).map(async (some) => {
    const histories = await readHistories(app, some.map((i) => String(i.id)), time);
    return some.map((issue) => ({
      issueId: String(issue.id),
      ticket: toTicket(issue, histories?.get(String(issue.id)), statuses, histories !== null),
    }));
  }));
  return parts.flat();
}

/**
 * The real tickets that could count in a month.
 * JQL dates follow the user's own time zone, so the range is two days wider on each side.
 * The engine decides which month each ticket belongs to.
 */
export async function readTickets(app, { projectId, month, versions, sampleIds }) {
  const time = budget(20000, SLOW);
  const [y, m] = month.split("-").map(Number);
  const start = Date.UTC(y, m - 1, 1);
  const end = Date.UTC(y, m, 1);
  // A root cause report can fall due long after the ticket was last touched.
  const reportDays = Math.max(0, ...versions.flatMap((v) => v.rules.map((r) => r.limitBusinessDays ?? 0)));
  const before = dayOf(start - (Math.max(60, reportDays * 2 + 14) + 2) * DAY);
  const jql = `project = ${Number(projectId)} AND created < "${dayOf(end + 2 * DAY)}" AND (updated >= "${dayOf(start - 2 * DAY)}"`
    + ` OR statusCategory != Done OR status CHANGED AFTER "${before}" OR created >= "${before}") ORDER BY created ASC, key ASC`;
  const issues = await searchAll(app, { jql, fields: FIELDS }, time);
  return withHistory(app, issues.filter((i) => !sampleIds.has(String(i.id))), time);
}

/** One sample issue as a ticket, or null if its timeline has been removed. The id must already be known to be ours. */
function sampleTicket(issue) {
  const timeline = issue.properties?.[SAMPLE_PROPERTY]?.ticket;
  if (!timeline) return null;
  const { createdAt, priority, initialStatus, historyComplete, events } = timeline;
  return {
    issueId: String(issue.id),
    ticket: { key: issue.key, summary: issue.fields?.summary ?? "", createdAt, priority, initialStatus, historyComplete, events },
  };
}

/** The sample tickets this app created, with the timeline stored on each. */
export async function readSampleTickets(app, sampleIds) {
  const issues = await fetchIssues(app, [...sampleIds], { fields: ["summary"], properties: [SAMPLE_PROPERTY] });
  return issues.map(sampleTicket).filter(Boolean);
}

/** One ticket for the issue panel. Null when it is not part of what the active contract covers. */
export async function readOneTicket(app, { projectId, issueId, sampleIds, sampleMode }) {
  const isSample = sampleIds.has(String(issueId));
  const answer = await app.jira("GET", path`/rest/api/3/issue/${issueId}?fields=${[...FIELDS, "project"].join(",")}&properties=${SAMPLE_PROPERTY}`);
  if ([401, 403, 404].includes(answer.status)) throw new AppError("FORBIDDEN", "You cannot see this ticket.");
  const issue = expectOk(answer, "This ticket");
  if (String(issue.fields.project?.id) !== String(projectId)) throw new AppError("NOT_FOUND", "This ticket is in another project.");
  const shown = { key: issue.key, summary: issue.fields.summary ?? "" };
  if (isSample !== sampleMode) return { ...shown, ticket: null };
  const [read] = isSample ? [sampleTicket(issue)] : await withHistory(app, [issue], budget(20000, SLOW));
  return { ...shown, ticket: read?.ticket ?? null };
}

/** Which of these issue ids the user can see. */
export async function visibleIds(app, ids) {
  if (!ids.length) return new Set();
  return new Set((await fetchIssues(app, ids, { fields: ["summary"] })).map((i) => String(i.id)));
}

/** A project by id or key, or null when it does not exist or the user cannot see it. */
export async function findProject(app, idOrKey) {
  const answer = await app.jira("GET", path`/rest/api/3/project/${idOrKey}`);
  if ([401, 403, 404].includes(answer.status)) return null;
  const { id, key, projectTypeKey } = expectOk(answer, "This project");
  return { id: String(id), key, type: projectTypeKey };
}
