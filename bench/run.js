// Compares the engine and two controls with the answer key.
//   node bench/run.js [--months 1000] [--seed 1] [--year] [--save name]
// Seeds run from --seed upwards. --year adds twelve months of one supplier;
// use --months 0 --year for the year alone.
// --save also writes bench/results/<name>.json, and refuses to replace a file.
// Exit code: 0 pass, 1 differences found, 2 engine not available.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { generateMonth, generateYear, TAGS } from './generator.js';
import { carefulReview, controlReview } from './control.js';

const { values } = parseArgs({
  options: { months: { type: 'string', default: '1000' }, seed: { type: 'string', default: '1' }, year: { type: 'boolean', default: false }, save: { type: 'string' } },
});
const months = Number(values.months);
const seed = Number(values.seed);
if (!Number.isInteger(months) || months < 0 || !Number.isInteger(seed) || months + Number(values.year) === 0) {
  console.error('Usage: node bench/run.js [--months N] [--seed S] [--year]');
  process.exit(1);
}

const saveTo = values.save && new URL(`./results/${values.save}.json`, import.meta.url);
if (saveTo && (!/^[\w-]+$/.test(values.save) || existsSync(saveTo))) {
  console.error(`Cannot save as "${values.save}": use a new name of letters, digits and hyphens`);
  process.exit(1);
}

let reviewMonth = null;
let engineError = null;
try {
  ({ reviewMonth } = await import('../src/engine/index.js'));
  if (typeof reviewMonth !== 'function') throw new Error('src/engine/index.js does not export reviewMonth');
} catch (error) {
  reviewMonth = null;
  engineError = error.message;
}

const blankScore = () => ({
  months: 0, wrongClaims: 0, missedCredits: 0, dollarErrorCents: 0, wrongLabels: 0, wrongLabelsPerRule: {},
  crashes: 0, otherDifferences: 0, runtimeMs: 0, failures: [],
});

const DETAIL = ['clause', 'decisiveTicket', 'dueCents', 'creditedCents', 'outstandingCents', 'unverifiedCents', 'suspendedCents', 'grossCents'];
const TOTALS = ['capCents', 'dueCents', 'unverifiedCents', 'suspendedCents', 'unmatchedCreditCents'];

function engineAnswer(input) {
  const review = reviewMonth(input);
  return { perRule: Object.fromEntries(review.findings.map((f) => [f.ruleId, f])), totalOutstandingCents: review.totals.outstandingCents, totals: review.totals };
}

function score(s, answer, c, name, checkDetail) {
  s.months++;
  const { key } = c;
  let got = { perRule: {}, totalOutstandingCents: 0 };
  let crash = null;
  // Each side gets its own copy, so one cannot disturb the other.
  const input = structuredClone(c.input);
  const began = performance.now();
  try {
    got = answer(input);
  } catch (error) {
    crash = `${error.code ?? error.name}: ${error.message}`;
    s.crashes++;
  }
  s.runtimeMs += performance.now() - began;

  const difference = got.totalOutstandingCents - key.totalOutstandingCents;
  const valid = Number.isInteger(difference);
  const over = !valid || difference > 0;
  if (over) s.wrongClaims++;
  if (difference < 0) s.missedCredits++;
  s.dollarErrorCents += valid ? Math.abs(difference) : key.totalOutstandingCents;
  const labels = [];
  for (const id of new Set([...Object.keys(key.perRule), ...Object.keys(got.perRule)])) {
    const [want, have] = [key.perRule[id]?.result ?? 'absent', got.perRule[id]?.result ?? 'absent'];
    if (want === have) continue;
    labels.push({ ruleId: id, expected: want, got: have });
    s.wrongLabels++;
    s.wrongLabelsPerRule[id] = (s.wrongLabelsPerRule[id] ?? 0) + 1;
  }
  const other = [];
  if (checkDetail && !crash) {
    const compare = (where, want, have) => { if (want !== have) other.push({ where, expected: want, got: have ?? null }); };
    for (const [id, want] of Object.entries(key.perRule)) {
      const have = got.perRule[id];
      if (!have) continue;
      for (const f of DETAIL) compare(`${id}.${f}`, want[f], have[f]);
      for (const f of Object.keys(want.counts)) compare(`${id}.counts.${f}`, want.counts[f], have.counts?.[f]);
    }
    // The key leaves the cap out only when no failure is decisive.
    for (const f of TOTALS) if (key[f] !== null) compare(`totals.${f}`, key[f], got.totals[f]);
    if (other.length) s.otherDifferences++;
  }
  if (crash || !valid || difference || labels.length || other.length) {
    s.failures.push({ ...name, month: c.input.month, differenceCents: valid ? difference : null, crash, labels, other });
  }
}

const cases = function* () {
  for (let i = 0; i < months; i++) yield [{ set: 'months', seed: seed + i }, generateMonth(seed + i)];
  if (values.year) for (const c of generateYear(seed)) yield [{ set: 'year', seed }, c];
};

const startedAt = new Date();
const engine = reviewMonth ? blankScore() : null;
const control = blankScore();
const strongerControl = blankScore();
const coverage = Object.fromEntries(TAGS.map((t) => [t, 0]));
const answers = {};
let tickets = 0;
let correctClaimCents = 0;
for (const [name, c] of cases()) {
  tickets += c.input.tickets.length;
  correctClaimCents += c.key.totalOutstandingCents;
  for (const t of c.tags) coverage[t]++;
  for (const x of Object.values(c.key.perRule)) answers[x.result] = (answers[x.result] ?? 0) + 1;
  if (engine) score(engine, engineAnswer, c, name, true);
  score(control, controlReview, c, name, false);
  score(strongerControl, carefulReview, c, name, false);
}

let commit = null;
try {
  const git = (...args) => execFileSync('git', ['-C', import.meta.dirname, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  commit = git('rev-parse', 'HEAD');
  if (git('status', '--porcelain', '--', '../src/engine', '.', ':!results')) commit += ' with uncommitted changes';
} catch { /* not a repository yet, or no commits */ }

const passed = Boolean(engine) && !engine.failures.length;
for (const s of [engine, control, strongerControl]) if (s) s.runtimeMs = Math.round(s.runtimeMs);
const record = {
  startedAt: startedAt.toISOString(), runtimeMs: Date.now() - startedAt.getTime(), commit, node: process.version,
  seeds: months ? { first: seed, last: seed + months - 1 } : null, yearSeed: values.year ? seed : null,
  tickets, correctClaimCents, passed, engineError, engine, control, strongerControl, coverage, answers,
};
const folder = new URL('./results/', import.meta.url);
mkdirSync(folder, { recursive: true });
const text = `${JSON.stringify(record, null, 2)}\n`;
writeFileSync(new URL('latest.json', folder), text);
writeFileSync(new URL(`run-${record.startedAt.replace(/[:.]/g, '-')}.json`, folder), text);

if (values.save) writeFileSync(saveTo, text, { flag: 'wx' });

const money = (cents) => (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2 });
const line = (label, pick) => [label, engine ? pick(engine) : 'not run', pick(control), pick(strongerControl)].map((x, i) => String(x)[i ? 'padStart' : 'padEnd'](i ? 18 : 34)).join('');
console.log(`${control.months} months, ${tickets} tickets, correct claims ${money(correctClaimCents)}\n`);
console.log(`${''.padEnd(34)}${'Engine'.padStart(18)}${'Control'.padStart(18)}${'Stronger control'.padStart(18)}`);
console.log(line('Wrong claims (too high), months', (s) => s.wrongClaims));
console.log(line('Missed credits (too low), months', (s) => s.missedCredits));
console.log(line('Total dollar error', (s) => money(s.dollarErrorCents)));
console.log(line('Wrong result labels', (s) => s.wrongLabels));
console.log(line('Crashes', (s) => s.crashes));
console.log(line('Runtime, ms', (s) => s.runtimeMs));
if (engine) {
  console.log(`Months with other differences in the engine's working: ${engine.otherDifferences}`);
  for (const f of engine.failures.slice(0, 20)) console.log(`  FAIL ${f.set} seed ${f.seed} ${f.month} ${f.crash ?? JSON.stringify(f.labels.length ? f.labels : f.other.slice(0, 3))}`);
  if (engine.failures.length > 20) console.log(`  and ${engine.failures.length - 20} more, all listed in bench/results/latest.json`);
  console.log(passed ? 'PASS' : `FAIL: ${engine.failures.length} months differ from the answer key`);
} else console.log(`Engine not available: ${engineError}`);
process.exitCode = passed ? 0 : engine ? 1 : 2;
