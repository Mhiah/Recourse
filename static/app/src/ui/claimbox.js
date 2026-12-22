// What a month says about its claim: one sentence, and the one step that can be taken.
import { h, actionButton, announce } from './dom.js';
import { call } from '../backend.js';
import { money, monthName, CLAIM_STATES } from './format.js';

export function claimAction({ review }, claim, label = 'Open claim') {
  if (claim) return h('a', { class: 'btn btn-mark', href: `#/claims/${encodeURIComponent(claim.id)}` }, label);
  if (review.totals.outstandingCents <= 0 || review.inProgress) return null;
  return actionButton({
    label: 'Prepare draft claim', busyLabel: 'Preparing draft',
    run: async () => {
      const made = await call('prepareClaim', { month: review.month });
      announce('Draft claim prepared');
      location.hash = `#/claims/${encodeURIComponent(made.id)}`;
    },
  });
}

export function claimWords({ review, outdatedDraft }, claim, ctx) {
  const { totals, inProgress } = review;
  if (claim?.state === 'Draft') return `The claim is a draft. An administrator of this project must approve it. ${ctx.permissions.approve ? 'You are one.' : 'You can only read it.'}`;
  if (claim) {
    // The claim is frozen when approved, so say so when the review has moved on since. A notice does it when the claim is now too high.
    const moved = !claim.figuresChanged && claim.totalCents !== totals.outstandingCents ? ` It was approved at ${money(claim.totalCents, claim.currency)}.` : '';
    return `Claim: ${CLAIM_STATES[claim.state].toLowerCase()}.${moved}`;
  }
  if (totals.outstandingCents <= 0 && totals.unverifiedCents > 0 && !inProgress) return 'Nothing can be claimed until the missing evidence is added.';
  if (totals.outstandingCents <= 0) return inProgress ? 'No potential credits so far.' : `No potential credits were found for ${monthName(review.month)}.`;
  if (inProgress) return 'A claim can be drafted once the month ends.';
  if (outdatedDraft) return 'The earlier draft is out of date, because its figures or evidence have changed. Prepare a new one.';
  return 'No claim is drafted yet. An administrator of this project must approve the draft before it is sent.';
}
