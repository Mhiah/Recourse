// Turns a Jira ticket and its change history into the engine's ticket shape.

const CATEGORY = { new: "new", indeterminate: "in_progress", done: "resolved" };
const WAITING = /\b(wait\w*|await\w*|pending)\b.*\b(customer|client|reporter)\b/i;
// Jira files this first status of a service request under "In progress", but nobody has answered yet.
const UNANSWERED = /\bwait\w*\b.*\bsupport\b/i;
const RCA_LABELS = { "rca-delivered": "rca_delivered", "rca-not-delivered": "rca_not_delivered" };

/** Jira priority name to P1..P4, or null when the name says nothing about severity. */
export function priorityOf(name) {
  const text = String(name ?? "").trim().toLowerCase();
  const direct = /^p([1-4])\b/.exec(text);
  if (direct) return `P${direct[1]}`;
  if (["highest", "critical", "blocker"].includes(text)) return "P1";
  if (["high", "major"].includes(text)) return "P2";
  if (text === "medium") return "P3";
  if (["low", "lowest", "minor", "trivial"].includes(text)) return "P4";
  return null;
}

/** Status to the engine's four states, or null when its category is not known. */
export function stateOf(status) {
  const state = CATEGORY[status?.category] ?? null;
  if (!state || state === "resolved") return state;
  if (WAITING.test(status.name)) return "waiting_customer";
  return UNANSWERED.test(status.name) ? "new" : state;
}

/** Bulk history gives epoch numbers and other endpoints give text. Returns milliseconds or NaN. */
export function instantOf(created) {
  if (typeof created !== "number") return Date.parse(created);
  return created < 1e11 ? created * 1000 : created;
}

// Every object has a toString function, so only a value Jira sent counts.
const newText = (item) => (typeof item.toString === "string" ? item.toString : null);
const labelsOf = (text) => String(text ?? "").split(/\s+/).filter(Boolean);

/**
 * @param issue from Jira, with summary, created, status, priority and labels
 * @param histories the issue's changes to status, priority and labels
 * @param {Map<string, {name, category}>} statuses by status id
 * @param {boolean} readFully false when some of the history could not be read
 */
export function toTicket(issue, histories, statuses, readFully) {
  const { fields } = issue;
  const createdAt = new Date(fields.created).toISOString();
  let complete = readFully;

  const changes = (histories ?? [])
    .map((entry) => ({ ms: instantOf(entry.created), id: Number(entry.id), items: entry.items ?? [] }))
    .sort((a, b) => a.ms - b.ms || a.id - b.id);
  if (changes.some((c) => !Number.isFinite(c.ms))) complete = false;
  const itemsFor = (field) => changes.filter((c) => Number.isFinite(c.ms))
    .flatMap((c) => c.items.filter((i) => (i.fieldId ?? i.field) === field).map((i) => ({ ...i, at: new Date(c.ms).toISOString() })));

  // Each change must start where the one before it ended, and the last must end at the
  // value the ticket has now. Anything else means a change is missing.
  const unbroken = (items, current) => {
    let value = items[0]?.from;
    for (const item of items) {
      if ((item.from ?? null) !== (value ?? null)) return false;
      value = item.to;
    }
    return !items.length || (value ?? null) === (current ?? null);
  };

  const events = [];
  const statusItems = itemsFor("status");
  if (!unbroken(statusItems, fields.status?.id)) complete = false;
  const firstStatus = statusItems.length
    ? stateOf(statuses.get(String(statusItems[0].from)))
    : stateOf(statuses.get(String(fields.status?.id)) ?? { name: fields.status?.name, category: fields.status?.statusCategory?.key });
  if (!firstStatus) complete = false;
  for (const item of statusItems) {
    const to = stateOf(statuses.get(String(item.to)));
    if (to) events.push({ at: item.at, type: "status", to });
    else complete = false;
  }

  const priorityItems = itemsFor("priority");
  if (!unbroken(priorityItems, fields.priority?.id)) complete = false;
  const priority = priorityOf(priorityItems.length ? priorityItems[0].fromString : fields.priority?.name);
  for (const item of priorityItems) {
    const to = priorityOf(newText(item));
    if (to) events.push({ at: item.at, type: "priority", to });
    else complete = false;
  }

  // A label counts from when it was first added, as long as it is still there. With a gap in
  // the history nobody can say when that was, or when the ticket was resolved, so the report
  // is then left as unknown instead of late or missing.
  const labelItems = itemsFor("labels");
  for (const label of complete ? fields.labels ?? [] : []) {
    const type = RCA_LABELS[String(label).toLowerCase()];
    if (!type) continue;
    const added = labelItems.find((i) => labelsOf(newText(i)).includes(label) && !labelsOf(i.fromString).includes(label));
    events.push({ at: added?.at ?? createdAt, type });
  }

  return {
    key: issue.key, summary: fields.summary ?? "", createdAt, priority,
    initialStatus: firstStatus ?? "new", historyComplete: complete, events,
  };
}
