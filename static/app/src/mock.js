// Made-up data for viewing the app outside Jira. The figures in mock-data.js and mock-other.js come
// from the real engine, through build-mock.mjs, and the answers have the shape of src/resolvers.js.
//
// Query switches, which can be combined:
//   state=loading|empty|error|denied|noterms|nocontract|busy   role=viewer   setup=new
//   case=other       a busy project with a real contract: other ticket keys, currency and time zone
//   page=changed     the contract page has changed
//   figures=changed  with case=other: a credit note arrived after the September claim was approved
//   hidden=1         tickets behind the claims are hidden from this person
//   sample=partial|stuck|busy   how loading the sample ends (else it takes three calls)
import * as sampleSet from './mock-data.js';

const q = () => new URLSearchParams(location.search);
const ME = 'Ada Okoro';
const HIDDEN = '[ticket you cannot see]';

let db;
let set;
let sampleCalls = 0;
async function seed({ fresh = q().get('setup') === 'new' } = {}) {
  const other = q().get('case') === 'other';
  set = other ? await import('./mock-other.js') : sampleSet;
  const { MONTHS, INVOICES, VERSIONS, CLAIMS } = set;
  const { source, timeZone } = VERSIONS.at(-1);
  db = {
    sample: !other, fresh,
    contract: fresh ? null : { pageId: source.pageId, title: other ? 'Infrastructure Services Master Agreement, Schedule 4' : 'Tidewell IT support contract', pageVersion: source.pageVersion, confirmedBy: ME, confirmedAt: '2026-02-02T09:41:00.000Z', timeZone },
    invoices: fresh ? [] : MONTHS.filter((m) => INVOICES[m]).map((m) => ({ id: INVOICES[m].id, month: m, currency: INVOICES[m].currency, lineCount: INVOICES[m].lines.length })),
    claims: fresh ? [] : structuredClone(CLAIMS),
  };
}

const fail = (code, message) => ({ ok: false, error: { code, message } });
const setup = () => ({ sampleLoaded: db.sample && !db.fresh, contract: db.contract, invoices: [...db.invoices].sort((a, b) => b.month.localeCompare(a.month)) });
const FLOW = { approve: ['Draft', 'Approved'], send: ['Approved', 'Sent'], recover: ['Sent', 'Recovered'], dispute: ['Sent', 'Disputed'] };
const viewer = () => q().get('role') === 'viewer';
const NOT_ADMIN = fail('NOT_ALLOWED', 'Only an administrator of this Jira project can do this.');
const pause = (ms) => new Promise((done) => { setTimeout(done, ms); });

// A claim as someone sees it who cannot open some of its tickets.
function shown(claim) {
  if (!claim || q().get('hidden') !== '1') return claim;
  const [first] = claim.lineItems[0].failedTickets;
  return { ...claim, hiddenTickets: 1, text: claim.text.replaceAll(first, HIDDEN),
    lineItems: claim.lineItems.map((l) => ({ ...l, failedTickets: l.failedTickets.map((k) => (k === first ? HIDDEN : k)) })) };
}

const HANDLERS = {
  getContext: () => {
    const ready = Boolean(db.contract) && q().get('state') !== 'empty';
    const party = db.sample && ready;
    return { view: 'app', permissions: { view: q().get('state') !== 'denied', approve: !viewer(), setup: !viewer() },
      months: ready ? set.MONTHS : [], defaultMonth: ready ? set.DEFAULT_MONTH : undefined,
      customer: party ? set.CUSTOMER : null, supplier: party ? set.SUPPLIER : null, sample: party };
  },
  getReview: ({ month }) => {
    if (!db.contract) return fail('NO_CONTRACT', 'No contract has been confirmed for this project. An administrator can do this on the Setup page.');
    if (!set.REVIEWS[month]) return fail('NOT_FOUND', 'There is no review for that month.');
    const c = db.claims.find((x) => x.month === month);
    const credited = q().get('figures') === 'changed' && set.CREDITED?.month === month ? set.CREDITED : null;
    const changed = credited && c?.state === 'Approved';
    return { review: credited?.review ?? set.REVIEWS[month], versions: set.VERSIONS, invoice: credited?.invoice ?? set.INVOICES[month], claim: c ? { id: c.id, state: c.state, ...(changed && { figuresChanged: true }) } : null,
      sample: db.sample, contractPage: q().get('page') ?? 'same', notices: set.NOTICES?.[month] ?? set.NOTICES?.all ?? [] };
  },
  prepareClaim: ({ month }) => {
    const existing = db.claims.find((x) => x.month === month);
    if (existing) return shown(existing);
    if (!set.DRAFTS[month]) return fail('NOTHING_TO_CLAIM', 'There is nothing to claim for that month.');
    if (q().get('hidden') === '1') return fail('TICKETS_HIDDEN', 'An earlier draft of this month came to less, and counts tickets that are hidden from you or were deleted. Ask someone who can see every ticket to prepare and approve the claim.');
    const claim = { ...structuredClone(set.DRAFTS[month]), createdBy: ME, createdAt: new Date().toISOString() };
    db.claims.unshift(claim);
    return claim;
  },
  listClaims: () => ({ claims: q().get('state') === 'empty' ? [] : db.claims.map((c) => ({ id: c.id, month: c.month, state: c.state, currency: c.currency, totalCents: c.totalCents, updatedAt: c.history.at(-1)?.at ?? c.createdAt, timeZone: c.timeZone })) }),
  getClaim: ({ id }) => shown(db.claims.find((c) => c.id === id)) ?? null,
  changeClaim: ({ id, action, note, confirmed }) => {
    if (viewer()) return NOT_ADMIN;
    const claim = db.claims.find((c) => c.id === id);
    const [from, to] = FLOW[action] ?? [];
    if (!claim || claim.state !== from) return fail('BAD_STATE', 'This claim has changed since you opened it. Reload the page.');
    if (action === 'approve' && q().get('page') === 'changed') return fail('EVIDENCE_CHANGED', 'The tickets, contract or invoice are no longer what this draft was made from. Open the monthly review and check what changed. Someone who can see every ticket of the project can then prepare a new draft.');
    if (action === 'send' && q().get('figures') === 'changed' && set.CREDITED?.month === claim.month && confirmed !== true) return fail('FIGURES_CHANGED', set.CREDITED.message);
    const words = [note, confirmed && 'Marked as sent without comparing it with today\'s figures.'].filter(Boolean).join(' ');
    claim.history.push({ action, from, to, actor: ME, at: new Date().toISOString(), ...(words && { note: words }) });
    claim.state = to;
    return shown(claim);
  },
  getSetup: () => setup(),
  loadSample: async () => {
    if (viewer()) return NOT_ADMIN;
    await pause(q().get('sample') === 'stuck' ? 1500 : 900);
    sampleCalls += 1;
    const wanted = 40;
    const have = q().get('sample') === 'stuck' ? 15 : Math.min(wanted, sampleCalls * 15);
    if (q().get('sample') === 'busy') return fail('BUSY', 'The setup of this project is being changed right now. Nothing was changed by this step. Wait half a minute, then try again.');
    if (q().get('sample') === 'partial' && sampleCalls === 2) return fail('SAMPLE_PARTIAL', `${have} of ${wanted} sample tickets were added. Press the button again to add the rest. Jira said: Field 'summary' is required.`);
    if (have < wanted) return fail('SAMPLE_CONTINUE', `${have} of ${wanted} sample tickets are in place. Press the button again to carry on from here.`);
    history.replaceState(null, '', location.href.replace(/([?&])setup=new&?/, '$1'));
    await seed();
    return setup();
  },
  listPages: ({ query }) => ({ pages: [
    { id: '98314', title: 'Tidewell IT support contract', space: 'Procurement', version: 4, updatedAt: '2026-01-29T12:00:00.000Z' },
    { id: '98377', title: 'Tidewell IT meeting notes', space: 'Procurement', version: 19, updatedAt: '2026-03-30T12:00:00.000Z' },
  ].filter((p) => p.title.toLowerCase().includes(query.toLowerCase())) }),
  readContract: ({ pageId }) => (pageId === '98377'
    ? { page: { id: pageId, title: 'Tidewell IT meeting notes', version: 19 }, sha256: null, versions: [], errors: ['No contract table was found on this page.'] }
    : { page: { id: pageId, title: db.contract?.title ?? 'Tidewell IT support contract', version: set.VERSIONS[0].source.pageVersion }, sha256: set.VERSIONS[0].source.sha256, versions: set.VERSIONS, errors: [] }),
  confirmContract: async () => {
    if (q().get('page') === 'changed') return fail('PAGE_CHANGED', 'The page has changed since you read it. Read the terms again, check them, then confirm.');
    const { invoices, claims } = db;
    await seed({ fresh: false });
    Object.assign(db, { invoices, claims });
    db.contract.confirmedAt = new Date().toISOString();
    return setup();
  },
  importInvoice: ({ csv }) => {
    const rows = csv.trim().split(/\r?\n/);
    if (rows[0]?.replaceAll(' ', '') !== 'invoice_id,month,line_id,type,clause,description,amount,currency') return fail('BAD_INVOICE_CSV', 'Row 1: the header must be invoice_id,month,line_id,type,clause,description,amount,currency');
    if (rows.length < 2) return fail('BAD_INVOICE_CSV', 'The invoice file has no lines');
    const fields = rows[1].split(',');
    const [id, month] = fields;
    db.invoices = [...db.invoices.filter((i) => i.month !== month), { id, month, currency: fields.at(-1), lineCount: rows.length - 1 }];
    return setup();
  },
  getIssue: () => {
    const { ISSUE } = sampleSet;
    return q().get('state') === 'empty' ? { ...ISSUE, measurements: [] } : ISSUE;
  },
};

const STATES = {
  denied: fail('FORBIDDEN', 'You do not have access to this project.'),
  error: fail('UPSTREAM', 'Jira did not answer. Try again.'),
  busy: fail('BUSY', 'Jira is receiving too many requests. Wait a minute, then try again.'),
  noterms: fail('NO_TERMS', 'You cannot open the contract page in Confluence, so its terms and amounts are not shown. Ask the owner of the page for access.'),
  nocontract: fail('NO_CONTRACT', 'No contract has been confirmed for this project. An administrator can do this on the Setup page.'),
};

export async function handle(name, payload) {
  if (!db) await seed();
  const state = q().get('state');
  if (name !== 'getContext') {
    if (state === 'loading') return new Promise(() => {});
    if (STATES[state]) return STATES[state];
  }
  const fn = HANDLERS[name];
  if (!fn) return fail('UNKNOWN_FUNCTION', `No function named ${name}.`);
  return structuredClone(await fn(payload));
}
