import { h, announcer } from './dom.js';
import { icon, brandMark } from './icons.js';

const NAV = [
  { id: 'review', label: 'Monthly review', href: '#/review' },
  { id: 'claims', label: 'Claims', href: '#/claims' },
  { id: 'setup', label: 'Setup', href: '#/setup' },
];

export function createShell(root) {
  const main = h('main', { id: 'main', class: 'main' });
  const who = h('div', { class: 'parties' });
  const links = NAV.map((n) => h('a', { href: n.href, 'data-id': n.id }, n.label));
  const skip = h('button', { type: 'button', class: 'skip', onClick: () => main.querySelector('h1')?.focus() }, 'Skip to content');
  root.replaceChildren(skip, announcer(), h('div', { class: 'app' },
    h('header', { class: 'bar' },
      h('p', { class: 'brand' }, brandMark(), 'Recourse'),
      h('nav', { 'aria-label': 'Main' }, h('ul', { role: 'list' }, links.map((a) => h('li', null, a)))),
      who),
    main));
  return {
    main,
    setActive(id) {
      for (const a of links) {
        if (a.dataset.id === id) a.setAttribute('aria-current', 'page');
        else a.removeAttribute('aria-current');
      }
    },
    setContext(ctx) {
      who.replaceChildren();
      if (ctx.customer && ctx.supplier) who.append(h('p', null, h('strong', null, ctx.supplier), ` for ${ctx.customer}`));
      if (ctx.sample) who.append(h('p', { class: 'sample-tag' }, icon('sample'), 'Sample data'));
    },
  };
}

export function createIssueShell(root) {
  document.documentElement.classList.add('is-issue');
  const main = h('main', { id: 'main', class: 'main-issue' });
  root.replaceChildren(announcer(), main);
  return { main, setActive() {}, setContext() {} };
}
