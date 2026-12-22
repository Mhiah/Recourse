import { call } from './backend.js';
import { createShell, createIssueShell } from './ui/shell.js';
import { toTop } from './ui/dom.js';
import { loadingState, errorState, deniedState } from './ui/states.js';
import { deskView } from './ui/desk.js';
import { claimsView } from './ui/claims.js';
import { setupView } from './ui/setup.js';
import { issueView } from './ui/issue.js';

const query = new URLSearchParams(location.search);

const ROUTES = {
  review: { nav: 'review', view: (o) => deskView({ ...o, step: 'list' }), loading: 'the monthly review' },
  finding: { nav: 'review', view: (o) => deskView({ ...o, step: 'evidence' }), loading: 'the finding' },
  claims: { nav: 'claims', view: claimsView, loading: 'claims' },
  setup: { nav: 'setup', view: setupView, loading: 'setup' },
  issue: { nav: null, view: issueView, loading: 'contract limits' },
};

let ctx = null;
let shell = null;
let turn = 0;

function safeDecode(part) {
  try { return decodeURIComponent(part); } catch { return part; }
}

function readRoute(isIssue) {
  if (isIssue) return { name: 'issue', params: [] };
  const [name, ...params] = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(safeDecode);
  return ROUTES[name] && name !== 'issue' ? { name, params } : { name: 'review', params: [] };
}

async function show({ moveFocus = true, reloadContext = false, isIssue }) {
  const mine = ++turn;
  const { name, params } = readRoute(isIssue);
  const route = ROUTES[name];
  shell.setActive(route.nav);
  const refresh = (withContext) => show({ reloadContext: withContext === true, isIssue });
  // Only show the placeholder when the answer is not immediate, to avoid a flash.
  const slow = setTimeout(() => { if (mine === turn) shell.main.replaceChildren(loadingState(route.loading)); }, 120);
  let result;
  try {
    if (!ctx || reloadContext) {
      ctx = await call('getContext');
      shell.setContext(ctx);
    }
    result = ctx.permissions.view ? await route.view({ ctx, params, refresh }) : { title: 'No access', node: deniedState() };
  } catch (err) {
    // Until the context is known, trying again also finds out which Jira page this is.
    result = { title: 'Problem', node: errorState(err, () => (ctx ? show({ isIssue }) : start())) };
  }
  clearTimeout(slow);
  if (mine !== turn) return;
  document.title = `${result.title} - Recourse`;
  shell.main.replaceChildren(result.node);
  if (moveFocus && result.arrive) result.arrive();
  else if (moveFocus) {
    shell.main.querySelector('h1')?.focus({ preventScroll: true });
    toTop(shell.main);
  }
}

const follow = () => show({ isIssue: false });

async function start() {
  const root = document.getElementById('root');
  let isIssue = query.get('view') === 'issue';
  if (!isIssue) {
    // The Jira issue panel loads the same page, so the backend says which module it is.
    try {
      ctx = await call('getContext');
      isIssue = ctx.view === 'issue';
    } catch { ctx = null; }
  }
  shell = isIssue ? createIssueShell(root) : createShell(root);
  if (ctx) shell.setContext(ctx);
  removeEventListener('hashchange', follow);
  if (!isIssue) addEventListener('hashchange', follow);
  await show({ moveFocus: false, isIssue });
}

start();
