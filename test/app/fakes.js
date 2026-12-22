// Stand-ins for Jira, Confluence and Forge storage. They answer in the shapes of the
// published API descriptions, and enforce the limits the app has to respect.
import { client } from "../../src/http.js";
import { storageFrom } from "../../src/kvs.js";
import { createStore } from "../../src/store.js";

const reply = (status, data) => ({ status, headers: new Map(), json: async () => { if (data === undefined) throw new Error("empty"); return structuredClone(data); } });

export const USERS = {
  ada: { accountId: "ada", displayName: "Ada Okoro", permissions: ["BROWSE_PROJECTS", "ADMINISTER_PROJECTS", "CREATE_ISSUES"] },
  ben: { accountId: "ben", displayName: "Ben Price", permissions: ["BROWSE_PROJECTS", "ADMINISTER_PROJECTS", "CREATE_ISSUES"] },
  tom: { accountId: "tom", displayName: "Tom Hale", permissions: ["BROWSE_PROJECTS"] },
  eve: { accountId: "eve", displayName: "Eve Stone", permissions: [] },
};

export const STATUSES = [
  { id: "1", name: "To Do", statusCategory: { key: "new" } },
  { id: "2", name: "In Progress", statusCategory: { key: "indeterminate" } },
  { id: "3", name: "Waiting for customer", statusCategory: { key: "indeterminate" } },
  { id: "4", name: "Done", statusCategory: { key: "done" } },
];
export const PRIORITIES = [{ id: "1", name: "Highest" }, { id: "2", name: "High" }, { id: "3", name: "Medium" }, { id: "4", name: "Low" }];

export class FakeJira {
  constructor() {
    this.user = USERS.ada;
    this.project = { id: "10001", key: "SUP", projectTypeKey: "software" };
    this.issues = new Map(); // id -> { id, key, fields, properties, hiddenFrom }
    this.histories = new Map(); // id -> changelog entries
    this.issueTypes = [{ id: "9", name: "Epic", hierarchyLevel: 1 }, { id: "10", name: "Task", hierarchyLevel: 0 }, { id: "11", name: "Subtask", subtask: true, hierarchyLevel: -1 }];
    this.fields = { 10: this.standardFields() };
    this.pageSize = 100;
    this.calls = [];
    this.fail = null; // (method, path, body) => response to send instead, or it can throw
    this.next = 1;
  }
  standardFields() {
    return [
      { fieldId: "summary", name: "Summary", required: true }, { fieldId: "issuetype", name: "Issue type", required: true },
      { fieldId: "project", name: "Project", required: true }, { fieldId: "reporter", name: "Reporter", required: true },
      { fieldId: "description", name: "Description", required: false }, { fieldId: "labels", name: "Labels", required: false },
      { fieldId: "priority", name: "Priority", required: false, hasDefaultValue: true, allowedValues: PRIORITIES },
    ];
  }
  sees(issue) { return this.user.permissions.includes("BROWSE_PROJECTS") && !issue.hiddenFrom?.includes(this.user.accountId); }
  add(fields, { properties = {}, history = [] } = {}) {
    const id = String(20000 + this.next);
    const issue = {
      id, key: `${this.project.key}-${this.next++}`, properties,
      fields: { summary: "A ticket", created: "2026-01-05T09:00:00.000+0000", labels: [], status: STATUSES[0], priority: PRIORITIES[0], project: this.project, creator: { accountId: this.user.accountId }, ...fields },
    };
    this.issues.set(id, issue);
    this.histories.set(id, history);
    return issue;
  }
  shape(issue, fields, properties) {
    return {
      id: issue.id, key: issue.key, fields: Object.fromEntries(fields.map((f) => [f, issue.fields[f]])),
      ...(properties && { properties: Object.fromEntries(properties.filter((p) => issue.properties[p]).map((p) => [p, issue.properties[p]])) }),
    };
  }
  request = async (path, { method, body }) => {
    const data = body && JSON.parse(body);
    this.calls.push({ method, path, body: data });
    const instead = this.fail?.(method, path, data);
    if (instead) return reply(instead.status, instead.data);
    const url = new URL(path, "https://jira.test");
    const route = `${method} ${url.pathname.replace("/rest/api/3/", "")}`;
    const q = url.searchParams;
    if (route === "GET mypermissions") {
      if (q.get("projectId") !== this.project.id || !this.user.permissions.length) return reply(404, {});
      return reply(200, { permissions: Object.fromEntries(q.get("permissions").split(",").map((p) => [p, { havePermission: this.user.permissions.includes(p) }])) });
    }
    if (route === "GET myself") return reply(200, { accountId: this.user.accountId, displayName: this.user.displayName });
    if (route === "GET status") return reply(200, STATUSES);
    if (/^GET project\//.test(route)) {
      const asked = route.slice("GET project/".length);
      return this.user.permissions.length && [this.project.id, this.project.key].includes(asked) ? reply(200, this.project) : reply(404, {});
    }
    if (route === "POST search/jql") {
      if (data.maxResults > 5000) return reply(400, {});
      const all = [...this.issues.values()].filter((i) => this.sees(i));
      const from = Number(data.nextPageToken ?? 0);
      const end = from + Math.min(this.pageSize, data.maxResults);
      return reply(200, { issues: all.slice(from, end).map((i) => this.shape(i, data.fields, data.properties)), isLast: end >= all.length, ...(end < all.length && { nextPageToken: String(end) }) });
    }
    if (route === "POST issue/bulkfetch") {
      if (data.issueIdsOrKeys.length > 100) return reply(400, {});
      const found = data.issueIdsOrKeys.map((x) => this.issues.get(x)).filter((i) => i && this.sees(i));
      return reply(200, { issues: found.map((i) => this.shape(i, data.fields, data.properties)), issueErrors: [] });
    }
    if (route === "POST changelog/bulkfetch") {
      if (data.fieldIds.length > 10) return reply(400, {});
      const all = data.issueIdsOrKeys.flatMap((id) => (this.histories.get(id) ?? []).map((entry) => ({ id, entry })));
      const from = Number(data.nextPageToken ?? 0);
      const some = all.slice(from, from + this.pageSize);
      return reply(200, {
        issueChangeLogs: [...new Set(some.map((x) => x.id))].map((id) => ({ issueId: id, changeHistories: some.filter((x) => x.id === id).map((x) => x.entry) })),
        nextPageToken: from + this.pageSize < all.length ? String(from + this.pageSize) : null,
      });
    }
    if (route === `GET issue/createmeta/${this.project.id}/issuetypes`) return reply(200, { issueTypes: this.issueTypes, total: this.issueTypes.length });
    const meta = /^GET issue\/createmeta\/\d+\/issuetypes\/(\d+)$/.exec(route);
    if (meta) return reply(200, { fields: this.fields[meta[1]], total: this.fields[meta[1]].length });
    if (route === "POST issue/bulk") {
      if (data.issueUpdates.length > 50) return reply(400, { errorMessages: ["Too many issues"] });
      const allowed = new Set(this.fields[data.issueUpdates[0].fields.issuetype.id].map((f) => f.fieldId));
      const issues = [];
      const errors = [];
      data.issueUpdates.forEach(({ fields, properties }, i) => {
        const refused = Object.keys(fields).find((f) => !allowed.has(f)) ?? (this.refuse?.(i) ? "summary" : null);
        if (refused) return errors.push({ status: 400, failedElementNumber: i, elementErrors: { errorMessages: [], errors: { [refused]: `${refused} was refused.` } } });
        const made = this.add({ summary: fields.summary, labels: fields.labels ?? [] }, { properties: Object.fromEntries(properties.map((p) => [p.key, p.value])) });
        issues.push({ id: made.id, key: made.key });
      });
      const answer = this.loseAnswer ? { status: 502, data: {} } : { status: issues.length ? 201 : 400, data: { issues, errors } };
      this.loseAnswer = false;
      return reply(answer.status, answer.data);
    }
    const one = /^GET issue\/(\d+)$/.exec(route);
    if (one) {
      const issue = this.issues.get(one[1]);
      return issue && this.sees(issue) ? reply(200, this.shape(issue, q.get("fields").split(","), q.get("properties")?.split(","))) : reply(404, {});
    }
    throw new Error(`The fake Jira has no ${route}`);
  };
}

export class FakeConfluence {
  constructor() {
    this.spaces = [{ id: "5", key: "PROC", name: "Procurement", type: "global" }];
    this.pages = new Map();
    this.next = 98314;
    this.readOnly = new Set(); // space ids that refuse new pages
    this.calls = [];
    this.connected = true;
  }
  add(title, doc, spaceId = "5") {
    const page = { id: String(this.next++), title, spaceId, version: { number: 1 }, doc };
    this.pages.set(page.id, page);
    return page;
  }
  edit(id, change) {
    const page = this.pages.get(id);
    change(page.doc);
    page.version = { number: page.version.number + 1 };
  }
  // Confluence makes up new ids for tables each time it serves a page.
  shape(page, withBody) {
    const doc = structuredClone(page.doc);
    for (const node of doc.content ?? []) if (node.type === "table") node.attrs = { ...node.attrs, localId: `id-${Math.random()}` };
    const { id, title, spaceId, version } = page;
    return { id, title, spaceId, version, ...(withBody && { body: { atlas_doc_format: { representation: "atlas_doc_format", value: JSON.stringify(doc) } } }) };
  }
  request = async (path, { method, body }) => {
    const data = body && JSON.parse(body);
    const url = new URL(path, "https://confluence.test");
    const q = url.searchParams;
    this.calls.push({ method, path, body: data });
    const instead = this.fail?.(method, path);
    if (instead) return reply(instead.status, instead.data);
    if (!this.connected) return reply(403, {});
    const route = `${method} ${url.pathname}`;
    if (route === "GET /wiki/api/v2/spaces") return reply(200, { results: this.spaces });
    if (route === "GET /wiki/api/v2/pages") return reply(200, { results: [...this.pages.values()].filter((p) => p.title === q.get("title")).map((p) => this.shape(p, true)) });
    if (route === "POST /wiki/api/v2/pages") {
      if (this.readOnly.has(data.spaceId)) return reply(404, {});
      if ([...this.pages.values()].some((p) => p.title === data.title && p.spaceId === data.spaceId)) return reply(400, {});
      return reply(200, this.shape(this.add(data.title, JSON.parse(data.body.value), data.spaceId), true));
    }
    if (route === "GET /wiki/rest/api/content/search") {
      this.cql = q.get("cql");
      return reply(200, { results: [...this.pages.values()].map((p) => ({ id: p.id, title: p.title, space: { name: "Procurement" }, version: { number: p.version.number, when: "2026-01-29T12:00:00.000Z" } })) });
    }
    const one = /^GET \/wiki\/api\/v2\/pages\/(\d+)$/.exec(route);
    if (one) return this.pages.has(one[1]) ? reply(200, this.shape(this.pages.get(one[1]), q.has("body-format"))) : reply(404, {});
    throw new Error(`The fake Confluence has no ${route}`);
  };
}

/** Behaves like the kvs object of @forge/kvs, with its key, size and page limits. */
export class FakeKvs {
  constructor() { this.data = new Map(); }
  check(key, value) {
    if (!/^(?!\s+$)[a-zA-Z0-9:._\s\-#]+$/.test(key) || key.length > 500) throw new Error(`Bad key ${key}`);
    if (Buffer.byteLength(JSON.stringify(value)) > 240 * 1024) throw new Error("Value too large");
  }
  async get(key) { return this.data.has(key) ? structuredClone(this.data.get(key)) : undefined; }
  async set(key, value, options) {
    this.check(key, value);
    if (options?.keyPolicy === "FAIL_IF_EXISTS" && this.data.has(key)) throw Object.assign(new Error("Key already exists"), { code: "KEY_ALREADY_EXISTS" });
    this.data.set(key, structuredClone(value));
  }
  async delete(key) { this.data.delete(key); }
  query() {
    const state = { limit: 10, cursor: 0, prefix: "" };
    const q = {
      where: (_, { values }) => { state.prefix = values[0]; return q; },
      limit: (n) => { if (n > 100) throw new Error("Limit too high"); state.limit = n; return q; },
      cursor: (c) => { state.cursor = Number(c); return q; },
      getMany: async () => {
        const all = [...this.data].filter(([k]) => k.startsWith(state.prefix)).sort(([a], [b]) => (a < b ? -1 : 1));
        const end = state.cursor + state.limit;
        return { results: all.slice(state.cursor, end).map(([key, value]) => ({ key, value: structuredClone(value) })), ...(end < all.length && { nextCursor: String(end) }) };
      },
    };
    return q;
  }
  transact() {
    const work = [];
    const t = {
      set: (k, v) => { work.push(() => this.data.set(k, structuredClone(v))); this.check(k, v); return t; },
      delete: (k) => { work.push(() => this.data.delete(k)); return t; },
      execute: async () => { if (work.length > 25) throw new Error("Too many operations"); work.forEach((w) => w()); },
    };
    return t;
  }
}

/** The app wired to fakes, and `call(name, payload, who)` to use it as a person would. */
export async function world() {
  const [{ createResolvers }, { createActions }] = await Promise.all([import("../../src/resolvers.js"), import("../../src/actions.js")]);
  const jira = new FakeJira();
  const confluence = new FakeConfluence();
  const kvs = new FakeKvs();
  const w = { jira, confluence, kvs, time: Date.parse("2026-04-20T09:00:00.000Z") };
  const app = {
    jira: client(jira.request, "Jira"), confluence: client(confluence.request, "Confluence"),
    store: createStore(storageFrom(kvs, (value) => ({ condition: "BEGINS_WITH", values: [value] }))),
    now: () => new Date(w.time), timeLeft: () => w.timeLeft?.() ?? 25000, pageUrl: async (p) => `https://site.test/jira/software/projects/${p.key}/apps/a/e`,
  };
  const resolvers = createResolvers(app);
  const actions = createActions(app);
  w.app = app;
  w.as = (name) => { jira.user = USERS[name]; return w; };
  w.raw = (name, payload, { extension = {}, ...context } = {}) => resolvers[name]({
    payload, context: { accountId: jira.user.accountId, extension: { type: "jira:projectPage", project: { id: jira.project.id, key: jira.project.key }, ...extension }, ...context },
  });
  w.call = async (name, payload, context) => {
    const { ok, data, error } = await w.raw(name, payload, context);
    if (!ok) throw Object.assign(new Error(error.message), { code: error.code });
    return data;
  };
  w.action = (name, payload = {}, context = {}) => actions[name](payload, { principal: { accountId: jira.user.accountId }, ...context });
  return w;
}
