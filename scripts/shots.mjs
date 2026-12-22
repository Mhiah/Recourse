// Serves static/app/ and photographs every screen in every theme at two widths.
// Usage: node scripts/shots.mjs [--only=text] [--theme=a]
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = fileURLToPath(new URL('../static/app/', import.meta.url));
const out = fileURLToPath(new URL('../docs/shots/', import.meta.url));
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
// Stricter than Forge, so anything inline fails here first.
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'";
const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
  const file = join(root, path === sep ? 'index.html' : path);
  if (!file.startsWith(root)) return res.writeHead(403).end();
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-security-policy': CSP }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}/`;

const finding = (id) => `#/finding/${encodeURIComponent(id)}`;
const button = (name) => (page) => page.getByRole('button', { name, exact: true }).click();
const SCREENS = [
  ['01-review', '', '#/review/2026-01'],
  ['02-review-suspended', '', '#/review/2026-02'],
  ['03-review-no-invoice', '', '#/review/2026-03'],
  ['04-review-all-met', '', '#/review/2025-12'],
  ['05-review-running', '', '#/review/2026-04'],
  ['06-finding-credit', '', finding('2026-01:P1_RESPONSE')],
  ['07-finding-partly', '', finding('2026-01:P1_RESOLUTION')],
  ['08-finding-already', '', finding('2026-01:P2_RESPONSE')],
  ['09-finding-suspended', '', finding('2026-02:P1_RESOLUTION')],
  ['10-finding-unverified', '', finding('2026-01:RCA')],
  ['11-claims', '', '#/claims'],
  ['12-claim-draft', '', '#/claims/c-2026-01'],
  ['13-claim-approving', '', '#/claims/c-2026-01', button('Approve claim')],
  ['14-claim-not-approver', 'role=viewer', '#/claims/c-2026-01'],
  ['15-claim-recovered', '', '#/claims/c-2025-09'],
  ['16-claim-disputed', '', '#/claims/c-2025-10'],
  ['17-setup-new', 'setup=new', '#/setup'],
  ['18-setup-done', '', '#/setup'],
  ['19-setup-terms', '', '#/setup', async (page) => { await button('Review the terms')(page); await page.getByRole('button', { name: 'Confirm terms' }).waitFor(); }],
  ['20-issue-panel', 'view=issue', ''],
];
for (const [name, hash, view] of [['review', '#/review', ''], ['finding', finding('2026-01:P1_RESPONSE'), ''], ['claims', '#/claims', ''], ['setup', '#/setup', ''], ['issue', '', 'view=issue']]) {
  for (const state of ['loading', 'empty', 'error', 'denied']) {
    if (state === 'empty' && (name === 'finding' || name === 'setup')) continue;
    SCREENS.push([`state-${name}-${state}`, [`state=${state}`, view].filter(Boolean).join('&'), hash]);
  }
}
SCREENS.push(['state-finding-empty', '', finding('2026-01:NONE')]);

await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const faults = [];
let count = 0;
try {
  for (const theme of ['a', 'b', 'c'].filter((t) => !arg('theme') || t === arg('theme'))) {
    for (const width of [1280, 390]) {
      const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 800 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
      for (const [name, query, hash, act] of SCREENS) {
        if (arg('only') && !name.includes(arg('only'))) continue;
        const id = `${theme}-${name}-${width}`;
        const page = await context.newPage();
        page.on('pageerror', (e) => faults.push(`${id}: ${e.message}`));
        page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.location().url)) faults.push(`${id}: ${m.text()}`); });
        await page.goto(`${base}?theme=${theme}${query ? `&${query}` : ''}${hash}`);
        await page.locator(name.endsWith('-loading') ? '.loading' : 'main h1').first().waitFor();
        await act?.(page);
        await page.evaluate(() => document.fonts.ready);
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        if (wide > 0) faults.push(`${id}: page is ${wide}px too wide`);
        await page.screenshot({ path: join(out, `${id}.png`), fullPage: true });
        await page.close();
        count += 1;
      }
      await context.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}
console.log(`${count} screenshots written to docs/shots`);
if (faults.length) {
  console.error(faults.join('\n'));
  process.exitCode = 1;
}
