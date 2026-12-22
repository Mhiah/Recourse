import { h } from './dom.js';

const line = (d) => h('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.75, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
const ring = () => h('circle', { cx: 10, cy: 10, r: 7.25, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.75 });
const dot = (cx, cy, r = 1.1) => h('circle', { cx, cy, r, fill: 'currentColor' });

const SHAPES = {
  // results: every one has a different outline, so colour is never the only cue
  met: () => [ring(), line('M6.8 10.2l2.2 2.2 4.3-4.6')],
  creditDue: () => [line('M10 2.6l7.4 7.4-7.4 7.4L2.6 10z'), line('M10 6.6v4'), dot(10, 13.1)],
  alreadyCredited: () => [line('M4.5 2.8h11v14.4l-2.2-1.5-2.2 1.5-2.2-1.5-2.2 1.5-2.2-1.5z'), line('M7.3 9l1.9 1.9 3.6-3.8')],
  partlyCredited: () => [ring(), h('path', { d: 'M10 2.75a7.25 7.25 0 0 1 0 14.5z', fill: 'currentColor' })],
  suspended: () => [line('M3 3.5h14v13H3z'), line('M8 7.2v5.6M12 7.2v5.6')],
  unverified: () => [h('circle', { cx: 10, cy: 10, r: 7.25, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.75, 'stroke-dasharray': '3 2.7' }), line('M8 8a2 2 0 1 1 2.8 1.9c-.6.3-.8.6-.8 1.3'), dot(10, 13.6)],
  failed: () => [line('M6.7 2.8h6.6l3.9 3.9v6.6l-3.9 3.9H6.7l-3.9-3.9V6.7z'), line('M7.7 7.7l4.6 4.6M12.3 7.7l-4.6 4.6')],
  pending: () => [ring(), line('M10 6v4.3l2.7 1.6')],
  // claim states
  draft: () => [line('M12.7 3.3l4 4L7 17H3v-4z'), line('M10.8 5.2l4 4')],
  approved: () => [line('M10 2.6l6.2 2.3v4.6c0 3.7-2.5 6.4-6.2 7.9-3.7-1.5-6.2-4.2-6.2-7.9V4.9z'), line('M7.2 9.9l2 2 3.6-3.9')],
  sent: () => [line('M17.2 2.8L2.8 8.4l5.6 3.2 3.2 5.6z'), line('M17.2 2.8l-8.8 8.8')],
  recovered: () => [line('M3 9.2a7 7 0 1 1 1.7 5.3'), line('M2.8 4.6v4.6h4.6'), line('M7.6 10.2l1.9 1.9 3.2-3.5')],
  disputed: () => [line('M3 3.5h14v9.6H9.4L5.8 16.6v-3.5H3z'), line('M10 5.8v3'), dot(10, 10.9)],
  // interface
  clause: () => [line('M10 4.8C8.4 3.7 6 3.3 3 3.5v11.8c3-.2 5.4.2 7 1.3 1.6-1.1 4-1.5 7-1.3V3.5c-3-.2-5.4.2-7 1.3zM10 4.8v11.8')],
  back: () => [line('M12.2 4.5L6.7 10l5.5 5.5')],
  next: () => [line('M7.8 4.5l5.5 5.5-5.5 5.5')],
  down: () => [line('M5 7.8l5 5 5-5')],
  lock: () => [line('M4.5 9h11v8h-11zM6.8 9V6.4a3.2 3.2 0 0 1 6.4 0V9')],
  empty: () => [line('M2.8 11.5l2.4-7h9.6l2.4 7v4.7H2.8zM2.8 11.5h4l1 2h4.4l1-2h4')],
  sample: () => [line('M7.5 2.8h5M8.5 2.8v5L4 15.6c-.4.8.1 1.6 1 1.6h10c.9 0 1.4-.8 1-1.6L11.5 7.8v-5M6 12.6h8')],
  copy: () => [line('M7 7h9.5v9.5H7z'), line('M4.5 13H3.5V3.5H13v1')],
};

export function icon(name, className = '') {
  return h('svg', { viewBox: '0 0 20 20', class: `icon ${className}`.trim(), 'aria-hidden': 'true', focusable: 'false' }, SHAPES[name]());
}

export function brandMark() {
  return h('svg', { viewBox: '0 0 24 24', class: 'brand-mark', 'aria-hidden': 'true', focusable: 'false' },
    h('path', { class: 'mark-sheet', d: 'M3 2h13l5 5v15H3z' }),
    h('path', { class: 'mark-line', d: 'M15.8 9.2A5.2 5.2 0 1 0 17 13.4M17.2 6.8v3.4h-3.5', fill: 'none', 'stroke-width': 2, 'stroke-linecap': 'square' }));
}
