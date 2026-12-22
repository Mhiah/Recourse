import { h, put, announce, actionButton, uid, toned } from './dom.js';
import { icon } from './icons.js';
import { call } from '../backend.js';
import { fold, stateBadge, notice, said } from './parts.js';
import { emptyState } from './states.js';
import { money, monthName, instant, RULE_NAMES, CLAIM_STATES, lengthOf } from './format.js';

// Only money that is still to be asked for is highlighted, and only these claims wait on someone here.
const isOpen = (c) => ['Draft', 'Approved'].includes(c.state);

const caption = (c) => (c.state === 'Recovered' ? 'recorded as recovered' : 'potential credits');

// Who did what, and when.
function track(claim) {
  const last = (state) => (state === 'Draft' ? { actor: claim.createdBy, at: claim.createdAt } : claim.history.findLast((e) => e.to === state));
  const steps = { Draft: ['Draft'], Approved: ['Draft', 'Approved'] }[claim.state] ?? ['Draft', 'Approved', 'Sent', claim.state].filter((s, i, all) => all.indexOf(s) === i);
  return h('ol', { class: 'track', role: 'list', 'aria-label': 'What has happened so far' }, steps.map((state) => {
    const entry = last(state);
    return h('li', { class: 'track-step', 'aria-current': state === claim.state ? 'step' : null }, icon(state.toLowerCase()),
      h('div', null, h('p', { class: 'track-name' }, state === 'Draft' ? 'Drafted' : state),
        h('p', null, entry ? `${entry.actor}, ${instant(entry.at, claim.timeZone)}` : 'Not recorded'),
        entry?.note && h('p', { class: 'track-note' }, entry.note)));
  }));
}

const MOVES = {
  approve: { label: 'Approve claim', ask: 'Approve this claim?', body: 'Recourse checks that nothing has changed since the draft, then freezes the evidence. Your name and the time are recorded with it. Approving does not send anything, and it cannot be withdrawn.', done: 'Claim approved' },
  send: { label: 'Mark as sent', ask: 'Have you sent this claim?', body: 'Recourse does not contact the supplier. Copy the text, send it yourself, then record it here.', done: 'Claim marked as sent' },
  recover: { label: 'Mark as recovered', ask: 'Has the supplier credited this claim?', body: 'Only record this once the credit shows on an invoice or in writing.', done: 'Claim marked as recovered' },
  dispute: { label: 'Mark as disputed', ask: 'Has the supplier disputed this claim?', body: 'The evidence stays as it was when the claim was approved.', done: 'Claim marked as disputed', note: 'What did the supplier say?' },
};

const NEXT = {
  Approved: 'Copy the text, send it to the supplier, then record it here.', Sent: 'Record what the supplier says.', Recovered: 'Nothing more to do.', Disputed: 'The evidence stays as it was when this was approved.',
};
const READ_ONLY = {
  Approved: 'Only an administrator of this Jira project can record that it was sent. You can read it.', Sent: 'Only an administrator of this Jira project can record what the supplier says. You can read it.',
};

// The one thing to do next. Asking to confirm opens in the same place.
function nextStep(claim, ctx, refresh) {
  const review = h('a', { class: 'btn', href: `#/review/${claim.month}` }, `Open the ${monthName(claim.month)} review`);
  const mayApprove = ctx.permissions.approve && !claim.hiddenTickets;
  const moves = { Draft: claim.hiddenTickets ? [] : ['approve'], Approved: ['send'], Sent: ['recover', 'dispute'] }[claim.state] ?? [];
  // The backend takes every step from an administrator only.
  const available = ctx.permissions.approve ? moves : [];
  const total = money(claim.totalCents, claim.currency);
  const box = h('section', { class: 'next', 'aria-label': 'What to do next' });
  const showButtons = (focus) => {
    const buttons = available.map((a, i) => h('button', { type: 'button', class: i === 0 ? 'btn btn-mark' : 'btn', onClick: () => confirm(a) }, MOVES[a].label));
    box.replaceChildren(h('h2', null, claim.state === 'Draft' ? 'Needs approval' : CLAIM_STATES[claim.state]),
      h('p', null, claim.state !== 'Draft' ? (moves.length && !available.length ? READ_ONLY[claim.state] : NEXT[claim.state]) : mayApprove ? 'You administer this project, so you can approve it. Read the claim text first.' : ctx.permissions.approve ? 'An administrator who can see every ticket of the project must do it.' : 'Only an administrator of this Jira project can approve it. You can read it.'),
      ...(buttons.length ? [h('div', { class: 'button-row' }, buttons)] : []));
    if (focus) buttons[0].focus();
  };
  const confirm = (action) => {
    const m = MOVES[action];
    const titleId = uid('ask');
    const noteId = uid('note');
    const note = m.note && h('textarea', { id: noteId, rows: 3, maxlength: 1000 });
    const title = h('h2', { id: titleId, tabindex: '-1' }, m.ask);
    const change = async (more) => {
      await call('changeClaim', { id: claim.id, action, note: note?.value.trim() || null, ...more });
      await refresh();
      announce(m.done);
    };
    // What can be done about the failures the backend gives a person a choice in.
    const wayOut = (err) => {
      if (err.code === 'FIGURES_CHANGED') return [review, actionButton({ label: 'Mark as sent anyway', busyLabel: 'Saving', className: 'btn', run: () => change({ confirmed: true }), help: wayOut })];
      if (err.code === 'EVIDENCE_CHANGED') return review;
      if (err.code === 'BAD_STATE' || err.code === 'NO_ANSWER') return h('button', { type: 'button', class: 'btn', onClick: () => refresh() }, 'Reload this claim');
      return null;
    };
    box.replaceChildren(h('section', { class: 'confirm', 'aria-labelledby': titleId, onKeydown: (e) => { if (e.key === 'Escape') showButtons(true); } },
      h('div', { class: 'confirm-words' }, title,
        h('p', null, h('strong', null, total), ` in potential credits for ${monthName(claim.month)}. ${m.body}`),
        ['approve', 'send'].includes(action) && claim.notices?.map((n) => h('p', { class: 'hint' }, n)),
        note && h('div', { class: 'field' }, h('label', { for: noteId }, m.note), note)),
      h('div', { class: 'button-row' },
        actionButton({ label: m.label, busyLabel: action === 'recover' || action === 'dispute' ? 'Saving' : 'Checking the month again', run: () => change(), help: wayOut }),
        h('button', { type: 'button', class: 'btn', onClick: () => showButtons(true) }, 'Cancel'))));
    title.focus();
  };
  showButtons(false);
  return box;
}

function claimText(claim) {
  const pre = h('pre', { class: 'claim-text', tabindex: '0', role: 'region', 'aria-label': 'Claim text' }, claim.text);
  const label = h('span', null, 'Copy text');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(claim.text);
      label.textContent = 'Copied';
      announce('Claim text copied');
    } catch {
      getSelection().selectAllChildren(pre);
      label.textContent = 'Text selected, press Ctrl or Cmd and C';
    }
  };
  return h('section', { class: 'letter' }, h('div', { class: 'letter-head' }, h('h2', null, 'Claim text'), h('button', { type: 'button', class: 'link', onClick: copy }, icon('copy'), label)), pre,
    claim.hiddenTickets > 0 && isOpen(claim) && h('p', { class: 'letter-say' }, h('strong', null, 'Some ticket numbers are left out of this text. '), 'Ask someone who can see every ticket to copy and send it.'),
    claim.state !== 'Recovered' && h('p', { class: 'letter-say' }, 'The amounts stay potential credits until the supplier credits them.'));
}

// A draft only remembers which evidence it was made from. The evidence is kept when a person approves.
function proof(claim) {
  const draft = claim.state === 'Draft';
  return fold(draft ? 'Evidence, not frozen yet' : 'Frozen evidence',
    h('p', null, draft ? 'Approving freezes the tickets, contract version and invoice. It is refused if they no longer match the fingerprint of this draft.'
      : 'The tickets, contract version and invoice were frozen when this was approved. Any later change would give a different fingerprint.'),
    claim.evidenceHash && h('p', { class: 'hash' }, 'SHA-256 ', h('code', null, claim.evidenceHash)));
}

const claimNotices = (claim) => [
  claim.figuresChanged && claim.state === 'Approved' && notice('changed', h('p', null, h('strong', null, 'This claim is for more than the month now shows. '), 'Check the ', h('a', { href: `#/review/${claim.month}` }, 'monthly review'), ' before you send it.')),
  claim.hiddenTickets > 0 && notice('locked', h('p', null, h('strong', null, `${claim.hiddenTickets} ticket${claim.hiddenTickets === 1 ? '' : 's'} behind this claim ${claim.hiddenTickets === 1 ? 'is' : 'are'} hidden from you or deleted. `),
    claim.state === 'Draft' ? 'You cannot approve it. Someone who can see every ticket of the project can.' : 'Their numbers are not shown.'))].filter(Boolean);

// One claim on its own page: the letter to read, and beside it the amount and the one thing to do.
function claimPage(claim, ctx, refresh) {
  const amount = money(claim.totalCents, claim.currency);
  const covers = claim.lineItems.map((l) => {
    const name = RULE_NAMES[l.ruleId] ?? l.ruleId;
    return h('li', null,
      h('span', null, ctx.months?.includes(claim.month) ? h('a', { href: `#/finding/${encodeURIComponent(l.findingId)}` }, name) : name, h('small', null, `Clause ${l.clause}`)),
      h('span', { class: 'num' }, money(l.amountCents, claim.currency)));
  });
  const notices = h('div', { class: 'notices' }, claimNotices(claim));
  // Only the review compares an approved claim with today's figures. The page does not wait for it.
  if (claim.state === 'Approved' && ctx.months?.includes(claim.month)) {
    call('getReview', { month: claim.month }).then((now) => {
      if (now.claim?.id === claim.id && now.claim.figuresChanged) notices.replaceChildren(...claimNotices({ ...claim, figuresChanged: true }));
    }).catch(() => {}); // marking it as sent checks again, and says so if that fails
  }
  return h('div', { class: 'view in view-claim' },
    h('div', { class: 'page-top' }, h('a', { class: 'back', href: '#/claims' }, icon('back'), 'All claims')),
    h('header', { class: 'claim-title' }, h('h1', { tabindex: '-1' }, toned(`${monthName(claim.month)} claim`))),
    notices,
    h('div', { class: 'claim' },
      h('div', { class: 'claim-side' },
        h('div', { class: 'claim-sum' }, put(h('p', { class: `figure${isOpen(claim) ? ' figure-claim' : ''}` }, amount), lengthOf(amount)),
          h('p', null, h('span', null, caption(claim)), stateBadge(claim.state))),
        nextStep(claim, ctx, refresh),
        h('section', { class: 'covers' }, h('h2', null, 'What it covers'), h('ul', { class: 'lines', role: 'list' }, covers), said(claim.notices)),
        h('div', { class: 'folds' },
          fold('History', track(claim)),
          proof(claim))),
      claimText(claim)));
}

const STAGES = [['Waiting for approval', ['Draft']], ['Approved, ready to send', ['Approved']], ['With the supplier', ['Sent']], ['Answered', ['Recovered', 'Disputed']]];
const linkTo = (c) => `#/claims/${encodeURIComponent(c.id)}`;

// Every claim stands at the stage it has reached, from draft to answer.
function stages(claims) {
  const row = (c) => h('li', null, h('a', { class: `row slip slip-${c.state.toLowerCase()}`, href: linkTo(c) },
    h('span', { class: 'row-name' }, monthName(c.month), h('small', null, h('span', { class: 'vh' }, 'Last changed '), instant(c.updatedAt, c.timeZone).replace(/,? \d\d:\d\d$/, ''))),
    stateBadge(c.state), h('span', { class: 'row-amount' }, money(c.totalCents, c.currency)), icon('next')));
  return STAGES.map(([name, states]) => {
    const here = claims.filter((c) => states.includes(c.state));
    return h('section', { class: `stage${here.length ? '' : ' stage-none'}`, 'aria-label': name }, h('h2', null, name), here.length ? h('ul', { class: 'rows', role: 'list' }, here.map(row)) : h('p', null, 'None'));
  });
}

export async function claimsView({ ctx, params, refresh }) {
  if (params[0]) {
    const claim = await call('getClaim', { id: params[0] });
    if (!claim) return { title: 'Claim', node: emptyState('This claim does not exist', 'It may have been removed, or the link is wrong.', h('a', { class: 'btn btn-mark', href: '#/claims' }, 'All claims')) };
    return { title: `${monthName(claim.month)} claim`, node: claimPage(claim, ctx, refresh) };
  }
  const { claims } = await call('listClaims');
  if (!claims.length) {
    return { title: 'Claims', node: emptyState('No claims yet', 'When a finished month has potential credits, you can prepare a draft claim from its review.', h('a', { class: 'btn btn-mark', href: '#/review' }, 'Open monthly review')) };
  }
  const waiting = claims.find(isOpen);
  return { title: 'Claims', node: h('div', { class: 'view in view-claims' },
    h('header', { class: 'results-head' }, h('div', null, h('h1', { tabindex: '-1' }, 'Claims'), h('p', null, 'A person approves each claim, sends it, then records the answer.')),
      waiting && h('a', { class: 'btn btn-mark', href: linkTo(waiting) }, waiting.state === 'Draft' ? `Read the ${monthName(waiting.month).split(' ')[0]} draft` : `Send the ${monthName(waiting.month).split(' ')[0]} claim`)),
    stages(claims)) };
}
