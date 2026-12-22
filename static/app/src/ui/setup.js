import { h, announce, actionButton, uid } from './dom.js';
import { icon } from './icons.js';
import { call } from '../backend.js';
import { fold, notice } from './parts.js';
import { money, percent, monthName, day, instant, ruleName, limitText } from './format.js';

// Three numbered steps. Only the one that is due (now) carries the main action.
const step = (number, name, { title, status, done, now }, ...content) => h('li', { class: `setup-step setup-${name}${now ? ' is-now' : ''}`, 'aria-current': now ? 'step' : null },
  h('span', { class: 'step-no', 'aria-hidden': 'true' }, number),
  h('div', { class: 'setup-what' }, h('h2', null, title), h('p', { class: `step-status${done ? '' : ' step-open'}` }, icon(done ? 'met' : 'pending'), h('span', null, status))),
  h('div', { class: 'setup-do' }, content));

// The supplier's invoices, month by month. A gap is the one thing here that needs doing.
const RECENT = 6;
const allMonths = (setup, ctx) => [...new Set([...(ctx.months ?? []), ...setup.invoices.map((i) => i.month)])].sort().reverse();
// The newest month is still running, so its invoice is not late yet.
const isRunning = (ctx, month) => month === ctx.months?.[0];
const missingMonths = (setup, ctx) => allMonths(setup, ctx).slice(0, RECENT).filter((m) => !isRunning(ctx, m) && !setup.invoices.some((i) => i.month === m));
const importedWords = (setup, gaps) => (!setup.invoices.length ? 'None imported'
  : [`${setup.invoices.length} imported`, gaps.length > 1 ? `${gaps.length} months missing` : gaps.length && `${monthName(gaps[0]).split(' ')[0]} missing`].filter(Boolean).join(', '));

function invoiceList(setup, ctx) {
  const months = allMonths(setup, ctx);
  if (!months.length) return null;
  const line = (month, value, words, missing) => h('li', { class: missing ? 'is-missing' : null },
    h('span', null, ctx.months?.includes(month) ? h('a', { href: `#/review/${month}` }, monthName(month)) : monthName(month), h('small', null, words)), h('span', { class: 'num' }, value));
  return fold('Invoices by month', h('ul', { class: 'lines', role: 'list' }, months.flatMap((m) => {
    const found = setup.invoices.filter((i) => i.month === m);
    if (found.length) return found.map((i) => line(m, i.id, `${i.lineCount} line${i.lineCount === 1 ? '' : 's'}`));
    return isRunning(ctx, m) ? [line(m, 'Not due yet', 'Still running')] : [line(m, 'Missing', 'Missed targets stay unverified', true)];
  })));
}

const COLUMNS = ['Measure', 'Clause', 'Limit', 'Hours', 'Target', 'Credit'];

function termsTable(v) {
  const calendar = { '24x7': 'Day and night', business: 'Working hours' };
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const fact = (t, d) => h('div', null, h('dt', null, t), h('dd', null, d));
  const facts = h('dl', { class: 'facts' },
      fact('Monthly fee', h('span', { class: 'num' }, money(v.monthlyFeeCents, v.currency))),
      fact('Most credits in a month', `${percent(v.capBps)} of the fee`),
      fact('Working hours', `${v.businessHours.days.map((d) => days[d - 1]).join(', ')}, ${v.businessHours.start} to ${v.businessHours.end}, ${v.timeZone}`),
      fact('Waiting on the customer', v.pauseOnCustomerWait ? 'Pauses the resolution clock' : 'Does not pause the clock'),
      fact('Holidays', v.holidays.length ? v.holidays.map(day).join('; ') : 'None listed'),
      v.suspensions.map((s) => fact(`Credits suspended, clause ${s.clause}`, `${day(s.from)} to ${day(s.to)}. ${s.reason ?? ''}`)));
  return h('section', { class: 'terms' }, h('h3', null, `${v.label}, from ${day(v.effectiveFrom)}`),
    h('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': `Service targets in ${v.label}` },
      // Roles are written out because the narrow layout stops this displaying as a table.
      h('table', { role: 'table' },
        h('thead', { role: 'rowgroup' }, h('tr', { role: 'row' }, COLUMNS.map((t) => h('th', { scope: 'col', role: 'columnheader' }, t)))),
        h('tbody', { role: 'rowgroup' }, v.rules.map((r) => h('tr', { role: 'row' },
          h('th', { scope: 'row', role: 'rowheader' }, ruleName(r)),
          [r.clause, limitText(r), r.metric === 'rca' ? 'Business days' : calendar[r.calendar], percent(r.targetBps), percent(r.creditBps)]
            .map((value, i) => h('td', { role: 'cell', 'data-label': COLUMNS[i + 1] }, value))))))), facts);
}

function contractStep(setup, ctx, done, now) {
  const work = h('div', { class: 'contract-work' });
  const c = setup.contract;

  async function read(page) {
    work.replaceChildren(h('p', { role: 'status' }, `Reading ${page.title}`));
    let parsed;
    try {
      parsed = await call('readContract', { pageId: page.id });
    } catch (err) {
      work.replaceChildren(h('p', { class: 'field-error', role: 'alert' }, err.message), chooser());
      return;
    }
    const title = h('h3', { tabindex: '-1' }, `Terms found in ${parsed.page.title}`);
    if (parsed.errors.length) {
      work.replaceChildren(title, h('div', { class: 'field-error', role: 'alert' }, h('p', null, 'The contract table could not be read. Fix these rows in Confluence, then choose the page again.'), h('ul', null, parsed.errors.map((e) => h('li', null, e)))), chooser());
      title.focus();
      return;
    }
    const boxId = uid('checked');
    const problem = h('p', { class: 'field-error', id: `${boxId}-problem`, role: 'alert' });
    const box = h('input', { type: 'checkbox', id: boxId, 'aria-describedby': `${boxId}-problem`, onChange: () => { problem.textContent = ''; } });
    work.replaceChildren(title,
      h('p', null, 'These are the only terms Recourse will use. Check each one against the signed contract.'),
      ...parsed.versions.map((v) => termsTable(v)),
      h('div', { class: 'check' }, box, h('label', { for: boxId }, 'I have checked these terms against the signed contract')), problem,
      h('div', { class: 'button-row' },
        actionButton({ label: 'Confirm terms', busyLabel: 'Saving', help: (err) => err.code === 'PAGE_CHANGED' && h('button', { type: 'button', class: 'btn', onClick: () => read(page) }, 'Read the terms again'), run: async () => {
          if (!box.checked) { problem.textContent = 'Tick the box once you have checked the terms.'; box.focus(); return; }
          await done(await call('confirmContract', { pageId: parsed.page.id, pageVersion: parsed.page.version, sha256: parsed.sha256 }), 'Contract terms confirmed');
        } }),
        h('button', { type: 'button', class: 'btn', onClick: change }, 'Choose another page')));
    title.focus();
  }

  function chooser() {
    const id = uid('find');
    const results = h('div', { class: 'page-results', 'aria-live': 'polite' });
    const input = h('input', { id, type: 'search', autocomplete: 'off' });
    const search = async () => {
      results.replaceChildren(h('p', { class: 'hint' }, 'Searching'));
      try {
        const { pages } = await call('listPages', { query: input.value.trim() });
        results.replaceChildren(pages.length
          ? h('ul', { class: 'pages', role: 'list' }, pages.map((p) => h('li', null, h('div', null, h('p', { class: 'page-title' }, p.title), h('p', { class: 'hint' }, [p.space, p.version && `page version ${p.version}`].filter(Boolean).join(', '))), h('button', { type: 'button', class: 'btn btn-small', 'aria-label': `Read terms from ${p.title}`, onClick: () => read(p) }, 'Read terms'))))
          : h('p', null, 'No pages match. Check the title, or ask for access to the space.'));
      } catch (err) {
        results.replaceChildren(h('p', { class: 'field-error', role: 'alert' }, err.message));
      }
    };
    return h('form', { class: 'field', onSubmit: (e) => { e.preventDefault(); search(); } },
      h('label', { for: id }, 'Find the Confluence page with the contract table'),
      h('div', { class: 'field-row' }, input, h('button', { type: 'submit', class: 'btn' }, 'Search'), c && h('button', { type: 'button', class: 'btn', onClick: () => work.replaceChildren(...rest()) }, 'Cancel')), results);
  }
  function change() { const f = chooser(); work.replaceChildren(f); f.querySelector('input').focus(); }

  // Once confirmed, the terms are one line, with the table and the way to change them folded under it.
  const again = (cls, label) => h('button', { type: 'button', class: cls, onClick: () => read({ id: c.pageId, title: c.title }) }, label);
  const month = ctx.defaultMonth ?? ctx.months?.[0];
  const moved = h('div', { class: 'page-moved' });
  const inUse = h('div', { class: 'contract-now' });
  const terms = c && fold(month ? `Terms used for ${monthName(month)}` : 'Check or change the contract', inUse,
    h('div', { class: 'button-row' }, again('btn', 'Review the terms'), h('button', { type: 'button', class: 'btn', onClick: change }, 'Use a different page')),
    ctx.sample && h('p', { class: 'hint' }, 'These are the sample terms. To use your own, choose your contract page. The sample then stops counting, and it cannot be loaded in this project again.'));
  const rest = () => (!c ? [chooser()] : [
    h('p', null, `${c.title}, page version ${c.pageVersion}. Confirmed by ${c.confirmedBy} on ${instant(c.confirmedAt, c.timeZone)}.`),
    moved, h('div', { class: 'folds' }, terms)]);

  // The terms are read from the month the review opens on. That can take a while, so the page does not wait.
  async function showTermsInUse() {
    inUse.replaceChildren(h('p', { class: 'hint' }, 'Reading the confirmed terms'));
    try {
      const { review, versions, contractPage } = await call('getReview', { month });
      inUse.replaceChildren(...versions.filter((v) => review.versionIds.includes(v.id)).map(termsTable));
      if (contractPage === 'changed') moved.replaceChildren(notice('changed', h('p', null, h('strong', null, 'The page has changed since these terms were confirmed. '), 'Confirm them again if they are different. ', again('link', 'Read the new page'))));
    } catch (err) {
      inUse.replaceChildren(h('p', { class: 'hint' }, `The confirmed terms could not be shown here. ${err.message}`));
    }
  }
  work.append(...rest());
  if (c && month) showTermsInUse();
  return step(1, 'contract', { title: 'Contract', status: c ? 'Confirmed' : 'Not confirmed', done: Boolean(c), now }, work);
}

const MOST_BYTES = 400 * 1024;
function invoiceStep(setup, ctx, done, now) {
  const gaps = missingMonths(setup, ctx);
  const id = uid('csv');
  const problem = h('p', { class: 'field-error', id: `${id}-problem`, role: 'alert' });
  // Jira refuses a larger message, so a big file is turned down before it is read.
  const tooLarge = (file) => {
    if (!file || file.size <= MOST_BYTES) return false;
    problem.textContent = `This file is ${Math.ceil(file.size / 1024)} KB. Recourse takes files up to 400 KB. Split it by month, or leave out lines for other services.`;
    return true;
  };
  const importing = actionButton({ label: 'Import invoice', busyLabel: 'Importing', run: async () => {
    problem.textContent = '';
    const file = input.files[0];
    if (!file) { problem.textContent = 'Choose a CSV file first.'; input.focus(); return; }
    if (tooLarge(file)) return;
    const next = await call('importInvoice', { csv: await file.text() });
    await done(next, 'Invoice imported');
  } });
  // Importing comes after choosing, so it is only offered once there is a file to import.
  const ready = () => { importing.hidden = !input.files.length || tooLarge(input.files[0]); };
  const input = h('input', { id, type: 'file', accept: '.csv,text/csv', 'aria-describedby': `${id}-hint ${id}-problem`, onChange: () => { problem.textContent = ''; ready(); } });
  ready();
  return step(2, 'invoices', { title: 'Invoices', status: importedWords(setup, gaps), done: setup.invoices.length > 0 && !gaps.length, now },
    h('div', { class: 'field' }, h('label', { for: id }, gaps.length === 1 ? `Add the ${monthName(gaps[0])} invoice` : 'Add a supplier invoice'),
      h('div', { class: 'file-row' }, input, importing), problem),
    h('div', { class: 'folds' },
      fold('What the file needs', h('p', { id: `${id}-hint` }, 'A CSV file of up to 400 KB. The first row must be: ', h('code', null, 'invoice_id, month, line_id, type, clause, description, amount, currency'))),
      invoiceList(setup, ctx)));
}

// Forge stops a call after 25 seconds, so the backend adds the sample in parts and asks to be called again.
const MOST_CALLS = 12;
const MOST_WITHOUT_PROGRESS = 3;
async function addSample(report) {
  let last = null;
  let still = 0;
  for (let calls = 1; ; calls += 1) {
    try {
      return await call('loadSample');
    } catch (err) {
      if (err.code !== 'SAMPLE_CONTINUE') throw err;
      still = err.message === last ? still + 1 : 0;
      last = err.message;
      if (calls >= MOST_CALLS || still >= MOST_WITHOUT_PROGRESS) throw err;
      report(err.message);
    }
  }
}

// Kept while it runs, so going to another screen and back still shows the progress.
let loading = null;
function sampleLoader(done) {
  if (loading) return loading;
  const bar = h('progress', { 'aria-label': 'Sample tickets added' });
  const words = h('span', null);
  const seconds = h('span', { 'aria-hidden': 'true' });
  const progress = h('div', { class: 'progress', hidden: true }, bar, h('p', null, h('span', { role: 'status' }, words), ' ', seconds),
    h('p', { class: 'hint' }, 'This can take over a minute. Keep this page open.'));
  const box = h('div', { class: 'sample-load' }, actionButton({ label: 'Load sample data', busyLabel: 'Loading sample data', run: async () => {
    const start = Date.now();
    const tick = () => { seconds.textContent = `${Math.round((Date.now() - start) / 1000)} s so far.`; };
    const timer = setInterval(tick, 1000);
    tick();
    bar.removeAttribute('value');
    words.textContent = 'Adding the contract page and the first tickets.';
    progress.hidden = false;
    loading = box;
    let next;
    try {
      next = await addSample((message) => {
        const [, have, all] = /(\d+) of (\d+)/.exec(message) ?? [];
        if (all) { bar.max = Number(all); bar.value = Number(have); }
        words.textContent = all ? `${have} of ${all} tickets are in place.` : 'Still adding tickets.';
      });
    } finally {
      clearInterval(timer);
      progress.hidden = true;
      loading = null;
    }
    await done(next, 'Sample data loaded');
  } }), progress);
  return box;
}

// The last step opens the review. Someone starting from nothing is offered the sample here instead.
function lastStep(setup, ctx, done, now) {
  if (!setup.contract && !setup.sampleLoaded) {
    return step(3, 'sample', { title: 'Or try sample data', status: 'Not loaded', now },
      h('p', null, 'Adds a contract page in Confluence, and tickets and invoices for a made-up company and supplier. Everything from it is labelled Sample data.'), sampleLoader(done));
  }
  return step(3, 'sample', { title: 'Review', status: ctx.sample ? 'Sample data loaded' : 'Ready to open', done: true, now },
    h('p', null, h('a', { class: `btn${now ? ' btn-mark' : ''}`, href: '#/review' }, 'Open monthly review')));
}

export async function setupView({ ctx, refresh }) {
  const setup = await call('getSetup');
  const page = (lead, ...content) => ({ title: 'Setup', node: h('div', { class: 'view in view-setup' }, h('header', null, h('h1', { tabindex: '-1' }, 'Setup'), h('p', null, lead)), content) });
  const gaps = missingMonths(setup, ctx);
  if (!ctx.permissions.setup) {
    return page('This is what is in place.',
      notice('locked', h('p', null, h('strong', null, 'Only an administrator of this Jira project can change setup.'))),
      h('dl', { class: 'sum locked' },
        h('div', null, h('dt', null, 'Contract'), h('dd', null, setup.contract ? `${setup.contract.title}, confirmed by ${setup.contract.confirmedBy}` : 'Not confirmed')),
        h('div', null, h('dt', null, 'Invoices'), h('dd', null, importedWords(setup, gaps)))),
      h('div', { class: 'folds' }, invoiceList(setup, ctx)));
  }
  const done = async (next, message) => { await refresh(true); announce(message); };
  const now = !setup.contract ? (setup.sampleLoaded ? 1 : 3) : !ctx.sample && (!setup.invoices.length || gaps.length) ? 2 : 3;
  return page('Recourse compares your Jira tickets with the contract and the invoices.',
    h('ol', { class: 'steps', role: 'list' }, contractStep(setup, ctx, done, now === 1), invoiceStep(setup, ctx, done, now === 2), lastStep(setup, ctx, done, now === 3)));
}
