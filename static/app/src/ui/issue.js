import { h, put, pc, toned } from './dom.js';
import { icon } from './icons.js';
import { call } from '../backend.js';
import { clock, reach, outcome, ticketFacts, ticketNotes } from './parts.js';
import { emptyState } from './states.js';
import { ruleName, limitText } from './format.js';

export async function issueView() {
  const issue = await call('getIssue');
  if (!issue?.measurements?.length) return { title: 'Contract limits', node: emptyState('No contract limit applies', 'Either no contract is confirmed for this project, or no clause in it covers this ticket.') };
  const limits = issue.measurements.map((m) => h('li', { class: `measure measure-${m.outcome.toLowerCase()}` },
    h('div', { class: 'measure-head' }, h('h2', null, ruleName(m)), outcome(m)),
    put(h('div', { class: 'clock-solo' }, clock(m), h('p', { class: 'clock-mark', 'aria-hidden': 'true' }, limitText(m))), { '--limit': pc(1 / reach([m])) }),
    ticketFacts(m, { timeZone: issue.timeZone, calendar: m.calendar }),
    ticketNotes(m, false),
    m.clause && h('p', { class: 'measure-clause' }, icon('clause'), `Contract clause ${m.clause}`)));
  return { title: 'Contract limits', node: h('div', { class: 'issue' },
    h('header', { class: 'issue-head' }, h('h1', { tabindex: '-1' }, toned('Contract limits')), issue.sample && h('p', { class: 'sample-tag' }, icon('sample'), 'Sample data')),
    h('ul', { class: 'measures', role: 'list' }, limits)) };
}
