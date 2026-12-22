// The only way the screens reach data: call(name, payload).
//
// Inside Jira it goes to the Forge resolver through @forge/bridge. In a plain browser on
// localhost (or with ?mock=1) it goes to mock.js. Anywhere else it fails loudly, so sample
// data can never stand in for real data by accident.
//
// Every resolver function (src/resolvers.js) returns { ok: true, data } or { ok: false, error: { code, message } }.
// The message is ready to show. The screens act on these codes:
//   FORBIDDEN, NO_TERMS         a locked screen, with the message
//   NO_CONTRACT                 leads to Setup
//   SAMPLE_CONTINUE             loadSample is called again by itself (ui/setup.js)
//   FIGURES_CHANGED             changeClaim "send" can be repeated with confirmed: true
//   EVIDENCE_CHANGED, BAD_STATE, PAGE_CHANGED     a way to look again
// Any other code (BUSY, TOO_SLOW, TICKETS_HIDDEN, SAMPLE_PARTIAL, INVOICE_OVERLAP and so on) shows its message.
//
// Functions and what they return as data:
//   getContext()            { view: "app"|"issue", permissions: { view, approve, setup }, months: ["YYYY-MM", newest first],
//                             defaultMonth, customer, supplier, sample: boolean }
//                             customer and supplier are null with a real contract. The newest month is the one still running.
//   getReview({ month })    { review: <output of reviewMonth>, versions: [every contract version], invoice: <engine input shape>|null,
//                             claim: { id, state, figuresChanged? }|null, sample, notices: [string],
//                             contractPage: "same"|"changed"|"unknown" }
//       claim is null when the evidence has changed since the last draft. figuresChanged: true comes with an Approved
//       claim that is for more than the month now shows.
//       A finding has reason: null, INVOICE_MISSING, EVIDENCE_MISSING, REOPENED_LATER, CREDITS_SUSPENDED, CAP_REACHED or
//       NO_AMOUNT, and hiddenTickets: keys of tickets with missing evidence that may belong to the month.
//       invoice holds only the lines of that month, from one or more invoices, with their ids joined by ", ".
//   prepareClaim({ month }) claim
//   listClaims()            { claims: [{ id, month, state, currency, totalCents, updatedAt, timeZone }] }
//   getClaim({ id })        claim|null
//   changeClaim({ id, action: "approve"|"send"|"recover"|"dispute", note, confirmed })   claim
//       claim = { id, month, state: "Draft"|"Approved"|"Sent"|"Recovered"|"Disputed", currency, totalCents,
//                 lineItems: [{ findingId, ruleId, clause, versionId, amountCents, dueCents, creditedCents, targetBps,
//                               performanceBps, counts, failedTickets }], text,
//                 history: [{ action, from, to, actor: name, at, note? }], createdBy: name, createdAt, timeZone, sample,
//                 evidenceHash, notices: [string], hiddenTickets: number }
//       evidenceHash is there from the draft on: it names the evidence the draft was made from. The evidence itself is
//       kept, frozen, only when the claim is approved, and approval refuses if the hash is no longer the same.
//       hiddenTickets counts tickets this person cannot see; the text and failedTickets say "[ticket you cannot see]".
//   getSetup()              { sampleLoaded, contract: { pageId, title, pageVersion, confirmedBy, confirmedAt, timeZone }|null,
//                             invoices: [{ id, month, currency, lineCount }, one for each month] }
//                             sampleLoaded stays true after a real contract replaces the sample; getContext().sample says which is used.
//   loadSample()            setup. Can take several calls, see SAMPLE_CONTINUE.
//   listPages({ query })    { pages: [{ id, title, space, version, updatedAt }] }
//   readContract({ pageId })  { page: { id, title, version }, sha256, versions: [contract versions], errors: [string] }
//   confirmContract({ pageId, pageVersion, sha256 })   setup
//   importInvoice({ csv })  setup
//   getIssue()              { key, summary, timeZone, sample, measurements: [<ticket entry of a finding> + { ruleId, metric, priority, calendar }] }

const LOCAL = ['localhost', '127.0.0.1', '[::1]'];

const inForge = () => Boolean(globalThis.__bridge?.callBridge);
const mockAllowed = () =>
  LOCAL.includes(location.hostname) || new URLSearchParams(location.search).get('mock') === '1';

export class BackendError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function unwrap(result) {
  if (result && typeof result === 'object' && typeof result.ok === 'boolean') {
    if (result.ok) return result.data;
    throw new BackendError(result.error?.code ?? 'UNKNOWN', result.error?.message ?? 'The request failed.');
  }
  return result;
}

export async function call(name, payload = {}) {
  if (inForge()) {
    const { invoke } = await import('@forge/bridge');
    let answer;
    try {
      answer = await invoke(name, payload);
    } catch {
      // The function was stopped or never reached. Its error text is not written for people.
      throw new BackendError('NO_ANSWER', 'Recourse got no answer from Jira. Reload the page to see what is saved, then try again.');
    }
    return unwrap(answer);
  }
  if (mockAllowed()) {
    const { handle } = await import('./mock.js');
    return unwrap(await handle(name, payload));
  }
  throw new BackendError('NO_BACKEND', 'Open Recourse from inside Jira to see your data.');
}

// Opens a ticket in Jira. Returns false when there is no Jira around the page.
export async function openIssue(key) {
  if (!inForge()) return false;
  const { router } = await import('@forge/bridge');
  await router.open(`/browse/${encodeURIComponent(key)}`);
  return true;
}
