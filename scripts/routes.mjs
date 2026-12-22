// Every route at nine widths, and the issue panel at 300 px, with every <details> open: sideways scroll, page errors, and text that is cut or covered.
// Usage: node scripts/routes.mjs [widths, such as 360,390]
// PLAYWRIGHT can hold the path of the playwright package when it is not installed here.
import { createServer } from 'node:http'; import { readFile } from 'node:fs/promises'; import { createRequire } from 'node:module'; import { extname } from 'node:path';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
const root = new URL('../static/app/', import.meta.url).pathname, T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
const s = createServer(async (q, r) => { const p = new URL(q.url, 'http://x').pathname; try { r.writeHead(200, { 'content-type': T[extname(p === '/' ? '/index.html' : p)] }).end(await readFile(root + (p === '/' ? 'index.html' : p))); } catch { r.writeHead(404).end(); } });
await new Promise((o) => s.listen(0, '127.0.0.1', o)); const base = `http://127.0.0.1:${s.address().port}/`;
const R = ['?setup=new#/setup', '?role=viewer#/setup', '?role=viewer#/claims/s-2026-01', '#/setup', '#/claims', '?view=issue', '?case=other&view=issue', '?state=error#/review', '?state=denied#/review', '?state=empty#/claims'];
for (const m of ['2025-12', '2026-01', '2026-02', '2026-03', '2026-04']) { R.push(`#/review/${m}`); for (const f of ['P1_RESPONSE', 'P2_RESPONSE', 'P1_RESOLUTION', 'P2_RESOLUTION', 'RCA']) R.push(`#/finding/${m}%3A${f}`); }
for (const m of ['2025-09', '2025-10', '2025-11', '2026-01']) R.push(`#/claims/s-${m}`);
for (const m of ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11']) { R.push(`?case=other#/review/${m}`); for (const f of ['P1_RESPONSE', 'P2_RESPONSE', 'P1_RESOLUTION', 'RCA']) R.push(`?case=other#/finding/${m}%3A${f}`); }
R.push('?case=other&page=changed&figures=changed#/review/2026-09', '?case=other&figures=changed#/claims/c-2026-09', '?case=other#/setup', '?hidden=1#/claims/s-2026-01', '?state=noterms#/review');
const b = await chromium.launch(); const bad = new Map(); const note = (what, where) => bad.set(what, [...(bad.get(what) ?? []), where]);
const W = process.argv[2]?.split(',').map(Number) ?? [360, 390, 700, 860, 900, 1000, 1120, 1280, 1920, 300]; let n = 0;
for (const w of W) for (const u of w === 300 ? R.filter((x) => x.includes('view=issue')) : R) {
  const p = await b.newPage({ viewport: { width: w, height: w < 860 ? 844 : 800 }, reducedMotion: 'reduce' }); const at = `${w} ${u}`; n += 1;
  p.on('pageerror', (e) => note(e.message, at)); p.on('console', (m) => m.type() === 'error' && !/favicon/.test(m.location().url) && note(m.text(), at));
  await p.goto(base + u); await p.locator('main h1').first().waitFor({ state: 'attached' });
  for (const x of await p.evaluate(() => { document.querySelectorAll('details').forEach((d) => { d.open = true; }); const out = [];
    if (document.documentElement.scrollWidth > innerWidth) out.push('sideways scroll');
    const text = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
    for (const e of document.querySelectorAll('main *, .bar *')) { if (![...e.childNodes].some((k) => k.nodeType === 3 && k.data.trim()) || e.closest('.vh, .is-under, .ticket:not([open]) .ticket-title, .ticket .outcome, .badge, option, .readout, .axis') || !e.checkVisibility()) continue;
      const q = text(e); if (q.width < 2) continue; for (let g = e; g && g !== document.body; g = g.parentElement) { const c = getComputedStyle(g); if (c.overflowX === 'visible' || c.overflowX === 'auto') continue; const box = g.getBoundingClientRect(); if (q.right > box.right + 1 || q.left < box.left - 1 || q.bottom > box.bottom + 3 || q.top < box.top - 3) out.push(`cut: ${e.textContent.slice(0, 50)}`); } }
    const tags = [...document.querySelectorAll('.tag, .limit-name')].filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => [e.textContent, e.getBoundingClientRect()]).filter(([, q]) => q.width);
    tags.forEach(([x, a], i) => tags.slice(i + 1).forEach(([y, c]) => { if (a.left < c.right && c.left < a.right && a.top + 2 < c.bottom && c.top + 2 < a.bottom) out.push(`overlap: ${x} / ${y}`); }));
    return [...new Set(out)]; })) note(x, at);
  await p.close();
}
console.log(`${R.length} routes at ${W.length} widths, ${n} pages`); for (const [k, v] of bad) console.log('FAIL', k, '|', v.length, v.slice(0, 4).join('; ')); await b.close(); s.close();
