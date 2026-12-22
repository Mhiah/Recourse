// The month chart. Every ticket the contract measures is a mark on the day its clock stopped, drawn as a
// share of its own limit, so all targets share one limit line. In a crowded month the tickets of one day
// that kept their limit share one mark, and misses keep their own.
import { h, put, pc } from './dom.js';
import { OUTCOMES, minutes, limitText, instant, monthName, ruleName, day as dayName } from './format.js';
import { shareUsed, sharePaused, lengthUsed, MOST } from './parts.js';

const daysIn = (month) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };

// The day of the month, with a fraction for the time, in the contract's time zone.
function dayAt(iso, month, timeZone = 'UTC') {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso));
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  const local = `${p.year}-${p.month}`;
  if (local !== month) return local < month ? 1 : daysIn(month) + 0.99;
  return Number(p.day) + Number(p.hour) / 24 + Number(p.minute) / 1440;
}

const kindOf = (t) => (shareUsed(t) === null ? 'unknown' : t.outcome === 'FAILED' ? (t.suspended ? 'excused' : 'missed') : t.outcome === 'PENDING' ? 'running' : 'met');
const reading = (t) => (shareUsed(t) === null ? 'no record' : Number.isInteger(t.usedMinutes) ? minutes(t.usedMinutes) : OUTCOMES[t.outcome]?.label.toLowerCase());
const HAPPENED = { met: 'within the limit', running: 'still running', missed: 'past the limit', excused: 'past the limit while credits were suspended', unknown: 'with evidence missing' };
const ORDER = ['met', 'running', 'unknown', 'excused', 'missed'];

function groupBy(list, keyOf) {
  const out = new Map();
  for (const item of list) { const k = keyOf(item); if (out.has(k)) out.get(k).push(item); else out.set(k, [item]); }
  return out;
}

// More than this in one day, and single marks get too thin to tell apart.
const CROWD = 8;

// One mark for each ticket and target, or, in a crowded month, one for each day and kind.
function marksFor(entries) {
  const perDay = groupBy(entries, (e) => Math.floor(e.day));
  const crowded = [...perDay.values()].some((list) => list.length > CROWD);
  const single = (list) => ({ list, lead: list.reduce((a, b) => (lengthUsed(b.t) > lengthUsed(a.t) ? b : a)), kind: list[0].kind, day: list[0].day });
  if (!crowded) return { crowded, marks: entries.map((e) => single([e])) };
  const together = (e) => (e.kind === 'met' || e.kind === 'running' ? e.kind : `${e.kind} ${e.f.id}`);
  const marks = [...perDay.values()].flatMap((list) => [...groupBy(list, together).values()].map(single)
    .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)));
  return { crowded, marks };
}

export function monthStrip({ review, versions, onPick }) {
  const { month, findings } = review;
  const used = versions.filter((v) => review.versionIds.includes(v.id));
  const zone = used.at(-1)?.timeZone;
  const zoneOf = (t) => versions.find((v) => v.id === t.versionId)?.timeZone ?? zone;
  const count = daysIn(month);
  const iso = (d) => `${month}-${String(d).padStart(2, '0')}`;
  const at = (d) => pc((d - 1) / count);

  const entries = findings.flatMap((f) => f.tickets.map((t) => ({ f, t, kind: kindOf(t), day: dayAt(t.outcomeAt ?? t.startAt, month, zoneOf(t)) }))).sort((a, b) => a.day - b.day);
  const { crowded, marks } = marksFor(entries);
  const tallest = entries.reduce((most, { t }) => Math.max(most, Math.min(MOST, lengthUsed(t))), 1.5) * 1.06;
  const up = (share) => pc(Math.min(share, tallest) / tallest);

  for (const [d, list] of groupBy(marks, (m) => Math.floor(m.day))) {
    list.forEach((m, i) => { m.x = (d - 1 + 0.06 + (0.88 * (i + 0.5)) / list.length) / count; m.w = `calc(${pc(0.88 / list.length / count)} - 1px)`; });
  }

  const suspensions = used.flatMap((v) => v.suspensions ?? []).filter((s) => s.from <= iso(count) && s.to >= iso(1))
    .map((s) => ({ ...s, first: s.from < iso(1) ? 1 : Number(s.from.slice(8)), last: s.to > iso(count) ? count : Number(s.to.slice(8)) }));

  const ends = h('p', { class: 'readout', 'aria-hidden': 'true' });
  const key = (name, text) => h('li', null, h('i', { class: `key key-${name}` }), text);
  const kinds = new Set(marks.map((m) => m.kind));
  const dates = (s) => (s.first === s.last ? `on ${s.first}` : `from ${s.first} to ${s.last}`);
  const unnamed = h('span', { hidden: true }, ' The white line is the contract limit.');
  const how = h('p', { class: 'how' }, !marks.length ? '' : crowded ? 'Each bar is one day. It shows the longest ticket against its own time limit, and misses have their own bars.' : 'Each bar is one ticket checked against one target, as a share of its time limit.',
    unnamed, suspensions.map((s) => ` Credits were suspended ${dates(s)}, under clause ${s.clause}.`));
  const legend = h('details', { class: 'fold' }, h('summary', null, 'What the marks mean'), h('ul', { class: 'keys', role: 'list' },
    key('met', 'Time used'), kinds.has('missed') && key('missed', 'Past the limit'), kinds.has('excused') && key('excused', 'Past it while credits were suspended'),
    entries.some((e) => e.t.pausedMinutes > 0) && key('paused', 'Waiting on the customer, not counted'), kinds.has('unknown') && key('unknown', 'Evidence missing'),
    entries.some((e) => lengthUsed(e.t) > MOST) && key('cut', `Cut at ${MOST} times the limit`),
    suspensions.length > 0 && key('suspension', 'Days when credits were suspended')));

  const describe = ({ list, lead: { t, f }, kind, day }) => (list.length > 1
    ? `${list.length} results ${HAPPENED[kind]} on ${dayName(iso(Math.floor(day)))}. ${kind === 'unknown' ? 'First' : 'Longest'}: ${t.key}, ${ruleName(f)}`
    : `${t.key}, ${ruleName(f)}, ${kind === 'unknown' ? 'evidence missing' : `${OUTCOMES[t.outcome]?.label ?? t.outcome}, ${reading(t)}`}, limit ${limitText(t)}, ${instant(t.outcomeAt ?? t.startAt, zoneOf(t))}`);

  for (const m of marks) {
    const { t } = m.lead;
    const share = shareUsed(t);
    const paused = sharePaused(t);
    const seg = (name, from, end) => Math.min(end, tallest) > from && put(h('i', { class: `seg seg-${name}` }), { bottom: up(from), height: pc((Math.min(end, tallest) - from) / tallest) });
    m.el = put(h('button', { type: 'button', tabindex: '-1', class: `tick tick-${m.kind}${lengthUsed(t) > MOST ? ' is-cut' : ''}`, 'data-key': t.key, 'aria-label': describe(m) },
      h('span', { class: 'rise' }, share === null ? seg('unknown', 0, 1) : [seg('used', 0, Math.min(1, share) || 0.01), seg('over', 1, share), seg('paused', share, share + paused)])),
    { left: pc(m.x), '--w': m.w, '--d': `${Math.round(m.day * 16)}ms` });
    // Only marks that missed can carry their ticket number.
    if (m.kind !== 'missed' && m.kind !== 'excused') continue;
    m.tag = put(h('span', { class: `tag tag-${m.kind} is-under`, 'aria-hidden': 'true' }, h('b', null, t.key), h('span', null, `${m.list.length > 1 ? ` and ${m.list.length - 1} more,` : ''} ${reading(t)}`)), { '--d': `${Math.round(m.day * 16)}ms` });
  }

  const days = Array.from({ length: count }, (_, i) => i + 1);
  const band = (cls, from, to) => put(h('i', { class: cls }), { left: at(from), width: pc((to - from + 1) / count) });
  const now = review.inProgress ? (dayAt(review.asOf, month, zone) - 1) / count : null;
  const nowName = now !== null && put(h('span', { class: `now${now > 0.8 ? ' tag-left' : ''}` }, 'Now'), { left: pc(now) });

  const limit = put(h('span', { class: 'limit-name', 'aria-hidden': 'true' }, 'Contract limit'), { bottom: up(1) });
  const none = review.inProgress ? 'No ticket has reached its result yet' : 'No tickets were measured this month';
  const plot = h('div', { class: 'plot', role: 'group', 'aria-label': marks.length ? 'Tickets this month against their contract limit. Use the left and right arrow keys, then Enter to open the evidence.' : none, onKeydown: keys, onPointermove: hover, onPointerleave: () => point(null), onClick: press, onFocusin: (e) => point(marks.find((m) => m.el === e.target.closest('.tick'))) },
    h('div', { 'aria-hidden': 'true' }, suspensions.map((s) => band('suspension', s.first, s.last)),
      now !== null && [put(h('i', { class: 'future' }), { left: pc(now) }), nowName]),
    marks.map((m) => m.el), put(h('i', { class: 'limit', 'aria-hidden': 'true' }), { bottom: up(1) }), limit, marks.map((m) => m.tag),
    !marks.length && h('p', { class: 'plot-none' }, none));

  const node = h('section', { class: 'month', 'aria-label': 'The month by day' }, plot,
    h('div', { class: 'axis', 'aria-hidden': 'true' }, days.filter((d) => d % 7 === 1).map((d) => put(h('span', null, d === 1 ? `1 ${monthName(month).slice(0, 3)}` : d), { left: at(d) }))),
    h('div', { class: 'strip-foot' }, h('div', { class: 'says' }, how, ends), marks.length > 0 && legend));

  // Ticket numbers are placed by their real size, the ticket that decided a result first and then the
  // longest. One that finds no room is left out, since its mark still shows and pointing at it reads it out.
  const tagged = marks.filter((m) => m.tag);
  const decides = (m) => m.list.some((e) => e.t.key === e.f.decisiveTicket);
  const byWeight = [...tagged].sort((a, b) => decides(b) - decides(a) || lengthUsed(b.lead.t) - lengthUsed(a.lead.t));
  const LINE = 15;
  const NAMED = 6;
  let sized = false;
  function measure() {
    for (const m of tagged) m.tag.classList.remove('is-brief');
    for (const m of tagged) m.wide = m.tag.offsetWidth;
    for (const m of tagged) m.tag.classList.add('is-brief');
    for (const m of tagged) m.brief = m.tag.offsetWidth;
    sized = true;
  }
  function arrange() {
    const width = plot.clientWidth;
    const height = plot.clientHeight;
    if (!width || !marks.length) return;
    if (!sized) measure();
    const narrow = width < 620;
    const topOf = (m) => height * (1 - Math.min(1, lengthUsed(m.lead.t) / tallest));
    const bars = marks.map((m) => ({ m, left: m.x * width - 8, right: m.x * width + 8, top: topOf(m), bottom: height }));
    const hits = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const clear = (a, own) => !bars.some((b) => b.m !== own && hits(a, b));

    // The line is named at whichever end is clear, else at the clear place nearest the right end, else in the words below.
    const lineAt = height * (1 - 1 / tallest);
    const nameAt = (left) => ({ left, right: left + limit.offsetWidth, top: lineAt - 6 - LINE, bottom: lineAt - 2 });
    const end = width - limit.offsetWidth;
    const ends = tagged.some((m) => m.x < 0.25) ? [end, 0] : [0, end];
    for (let x = end - 10; x > 0; x -= 10) ends.push(x);
    const name = ends.map(nameAt).find((a) => clear(a));
    limit.classList.toggle('is-under', !name);
    unnamed.hidden = Boolean(name);
    if (name) put(limit, { left: `${name.left}px` });

    const box = plot.getBoundingClientRect();
    const taken = name ? [name] : [];
    if (nowName) { const q = nowName.getBoundingClientRect(); taken.push({ left: q.left - box.left, right: q.right - box.left, top: q.top - box.top, bottom: q.bottom - box.top }); }
    const free = (a) => a.left >= 0 && a.right <= width && a.top >= 0 && a.bottom <= height
      && !taken.some((b) => hits(a, { left: b.left - 6, right: b.right + 6, top: b.top - 4, bottom: b.bottom + 4 }));
    const spot = (m) => {
      const x = m.x * width;
      const near = narrow ? 7 : 12;
      // Beside its own bar, from the top down, else just above it.
      const tops = [0, 1, 2, 3, 4, -1, -2].map((n) => Math.min(topOf(m) + 2, height - LINE) + n * (LINE + 1));
      // Clear of every other bar if there is such a place. Only a month with few bars may write across one.
      for (const [brief, apart] of [!narrow && !crowded && [false, true], [true, true], !crowded && [true, false]].filter(Boolean)) {
        const w = brief ? m.brief : m.wide;
        for (const top of tops) for (const left of [x + near, x - near - w, x + near + 8, x + near + 16]) {
          const place = { brief, left, right: left + w, top, bottom: top + LINE };
          if (free(place) && (!apart || clear(place, m))) return place;
        }
      }
      return null;
    };
    const written = new Set();
    for (const m of byWeight) {
      // One ticket can miss two targets on the same day; its number is written once.
      const id = `${m.lead.t.key} ${m.kind} ${Math.floor(m.day)}`;
      const place = written.has(id) || (crowded && written.size >= NAMED) ? null : spot(m);
      m.tag.classList.toggle('is-under', !place);
      if (!place) continue;
      written.add(id);
      taken.push(place);
      m.tag.classList.toggle('is-brief', place.brief);
      put(m.tag, { left: `${place.left}px`, top: `${place.top}px` });
    }
  }
  new ResizeObserver(arrange).observe(plot);
  document.fonts?.ready.then(() => { sized = false; arrange(); });

  function point(m) {
    for (const x of marks) x.el.classList.toggle('is-near', x === m);
    node.classList.toggle('is-reading', Boolean(m));
    if (!m) { ends.replaceChildren(); return; }
    const { t } = m.lead;
    ends.replaceChildren(...(m.list.length > 1 ? [h('b', null, `${m.list.length} results ${HAPPENED[m.kind]}`), m.kind === 'unknown' ? ', first ' : ', longest '] : []), h('b', null, t.key), ' ',
      h('span', null, `${reading(t)} against ${limitText(t)}`), ` ${t.summary}`);
  }
  // Thin marks are easy to hit: the pointer goes to the closest, with a pull towards a miss.
  function nearest(e) {
    const box = plot.getBoundingClientRect();
    const x = (e.clientX - box.left) / box.width;
    const far = (m) => Math.abs(m.x - x) * box.width - (m.kind === 'missed' ? 3 : 0);
    const best = marks.reduce((a, b) => (!a || far(b) < far(a) ? b : a), null);
    return best && far(best) < 26 ? best : null;
  }
  function hover(e) { if (e.pointerType === 'mouse') { const m = nearest(e); plot.classList.toggle('is-hit', Boolean(m)); point(m); } }
  function press(e) {
    const m = e.detail === 0 ? marks.find((x) => x.el === e.target.closest('.tick')) : nearest(e);
    if (!m) return;
    onPick(m.lead.f.id, m.lead.t.key);
  }
  function focusable(m) { for (const x of marks) x.el.tabIndex = x === m ? 0 : -1; }
  function keys(e) {
    const from = marks.findIndex((m) => m.el === document.activeElement);
    const to = { ArrowRight: from + 1, ArrowLeft: from - 1, Home: 0, End: marks.length - 1 }[e.key];
    if (from < 0 || !marks[to]) return;
    e.preventDefault();
    focusable(marks[to]);
    marks[to].el.focus();
  }
  focusable(byWeight[0] ?? marks[0]);
  return node;
}
