const SVG_NS = 'http://www.w3.org/2000/svg';
const SVG_TAGS = new Set(['svg', 'path', 'rect', 'line', 'circle', 'g']);

// Builds an element. Text is always added as text, never as markup.
export function h(tag, attrs, ...children) {
  const el = SVG_TAGS.has(tag) ? document.createElementNS(SVG_NS, tag) : document.createElement(tag);
  for (const [name, value] of Object.entries(attrs ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (name.startsWith('on')) el.addEventListener(name.slice(2).toLowerCase(), value);
    else if (name === 'value') el.value = value;
    else el.setAttribute(name, value === true ? '' : String(value));
  }
  add(el, children);
  return el;
}

function add(el, children) {
  for (const child of children) {
    if (Array.isArray(child)) add(el, child);
    else if (child !== null && child !== undefined && child !== false) el.append(child);
  }
}

// A heading in two tones: the last word is set apart so the stylesheet can grey it.
export function toned(text) {
  const at = text.lastIndexOf(' ') + 1;
  return at ? [text.slice(0, at), h('span', { class: 'tail' }, text.slice(at))] : text;
}

let liveRegion;
export function announcer() {
  liveRegion = h('p', { class: 'vh', role: 'status', 'aria-live': 'polite' });
  return liveRegion;
}
export function announce(message) {
  if (liveRegion) liveRegion.textContent = message;
}

let seq = 0;
export const uid = (prefix) => `${prefix}-${++seq}`;

// Runs an action from a button: blocks a second press and shows a failure beside the button.
// `help(err)` may give something to do about the failure, shown under the message.
export function actionButton({ label, busyLabel, className = 'btn btn-mark', icon, run, help }) {
  const text = h('span', null, label);
  const problem = h('p', { class: 'field-error', role: 'alert' });
  const way = h('div', { class: 'way-out' });
  const button = h('button', { type: 'button', class: className, onClick: press }, icon, text);
  let busy = false;
  async function press() {
    if (busy) return;
    busy = true;
    button.setAttribute('aria-disabled', 'true');
    text.textContent = busyLabel ?? label;
    problem.textContent = '';
    way.replaceChildren();
    try {
      await run();
    } catch (err) {
      problem.textContent = err?.message || 'That did not work. Try again.';
      add(way, [help?.(err)]);
    } finally {
      busy = false;
      button.removeAttribute('aria-disabled');
      text.textContent = label;
    }
  }
  return h('div', { class: 'action' }, button, problem, way);
}

// Positions are set through the DOM, which the content policy allows; style attributes are not.
export function put(el, styles) {
  for (const [name, value] of Object.entries(styles)) el.style.setProperty(name, value);
  return el;
}

export const pc = (n) => `${Math.round(n * 10000) / 100}%`;

// In Jira the page sits in a frame that can be as tall as its content, so the frame itself never
// scrolls and only bringing an element into view moves the reader.
export const framed = window.parent !== window;
export function toTop(el) {
  if (framed) (document.getElementById('root') ?? el).scrollIntoView({ block: 'start' });
  else scrollTo(0, 0);
}
