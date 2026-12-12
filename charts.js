import { iso } from './model.js';

export const number = n => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
export const money = n => '₹' + number(n);
export const dayLabel = (date, year = false) => new Date(date).toLocaleDateString('en-GB', {
  day: 'numeric', month: 'short', year: year ? 'numeric' : undefined, timeZone: 'UTC'
});
export const hourLabel = date => new Date(date).toLocaleTimeString('en-US', {
  hour: 'numeric', timeZone: 'UTC'
});

// Horizontal control points keep the curve inside each pair of observations.
function curve(points) {
  let d = 'M' + points[0].join(',');
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1], [x, y] = points[i];
    const dx = (x - x0) * .4;
    d += ` C${x0 + dx},${y0} ${x - dx},${y} ${x},${y}`;
  }
  return d;
}

export function sparkline(values, key) {
  const lo = Math.min(...values), hi = Math.max(...values);
  const d = curve(values.map((v, i) => [i * 100 / (values.length - 1), 37 - 32 * (v - lo) / (hi - lo || 1)]));
  return `<svg class="spark" aria-hidden="true" viewBox="0 0 100 49" preserveAspectRatio="none">
    <defs><linearGradient id="spark-${key}" x1="0" y1="0" x2="0" y2="1">
      <stop stop-color="currentColor" stop-opacity=".24"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/>
    </linearGradient></defs>
    <path d="${d} V49 H0 Z" fill="url(#spark-${key})"/>
    <path d="${d}" stroke="currentColor" stroke-width="2" fill="none" vector-effect="non-scaling-stroke"/>
  </svg>`;
}

function increment(max) {
  const desired = (max || 4) / 6;
  const base = Math.pow(10, Math.floor(Math.log10(desired)));
  return Math.max(1, [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(n => n * base >= desired) * base);
}

function label(bucket, full = false) {
  if (bucket.hours) return hourLabel(bucket.start);
  let text = dayLabel(bucket.start);
  if (full && iso(bucket.end) !== iso(bucket.start)) text += ' – ' + dayLabel(bucket.end);
  return text;
}

export function renderChart(root, current, previous, key, compare, onSelect) {
  const w = root.clientWidth, h = root.clientHeight;
  if (!w || !h) return;
  const n = current.length;
  const format = key === 'value' ? money : number;
  const compact = v => (key === 'value' ? '₹' : '') + (v >= 1000 ? number(v / 1000) + 'k' : number(v));
  const high = Math.max(...(compare ? current.concat(previous) : current).map(v => v[key]));
  const step = increment(high);
  const ticks = Math.max(3, Math.ceil(high / step));
  const margin = Math.max(24, compact(ticks * step).length * 7 + 11);
  const right = w - (w < 420 ? 18 : 22), bottom = h - 30;
  const x = i => margin + i * (right - margin) / (n - 1);
  const y = val => bottom - (bottom - 10) * val / (ticks * step);
  const points = arr => arr.map((b, i) => [x(i), y(b[key])]);
  const d = curve(points(current));
  const show = Math.min(n, Math.max(3, Math.floor((right - margin) / (w < 420 ? 42 : 65)) + 1));
  const tags = Array.from({ length: show }, (_, i) => Math.round(i * (n - 1) / (show - 1)));
  if (current[0].hours) {
    const every = show >= 8 ? 3 : show >= 6 ? 4 : 6;
    tags.length = 0;
    for (let hour = 0; hour < 24; hour += every) tags.push(hour);
  }
  const color = '#079b6d';
  const axis = Array.from({ length: ticks + 1 }, (_, i) => {
    const py = y(i * step);
    return `<text x="${margin - 12}" y="${py + 4}" text-anchor="end">${compact(i * step)}</text>
      <line x1="${margin}" y1="${py}" x2="${right}" y2="${py}" stroke="#dee6e2" stroke-dasharray="${i === 0 ? 'none' : '4 5'}"/>`;
  }).join('');
  root.innerHTML = `<svg viewBox="0 0 ${w} ${h}" aria-hidden="true">
    <defs><linearGradient id="area" x1="0" y1="0" x2="0" y2="1">
      <stop stop-color="#12b27e" stop-opacity=".23"/><stop offset="1" stop-color="#12b27e" stop-opacity=".012"/>
    </linearGradient></defs>
    ${axis}
    ${tags.map(i => `<text x="${x(i)}" y="${h-5}" text-anchor="middle">${label(current[i])}</text>`).join('')}
    <path d="${d} V${bottom} H${margin} Z" fill="url(#area)"/>
    ${compare ? `<path d="${curve(points(previous))}" stroke="#a6b6bb" fill="none" stroke-width="2" stroke-dasharray="5 6" stroke-linecap="round"/>` : ''}
    <path d="${d}" stroke="${color}" stroke-width="2.8" fill="none" stroke-linecap="round"/>
    ${n <= 15 ? points(current).map(([cx,cy]) => `<circle cx="${cx}" cy="${cy}" r="4.1" fill="#fff" stroke="${color}" stroke-width="2.4"/>`).join('') : ''}
    <g id="cursor" visibility="hidden">
      <line y1="8" y2="${bottom}" stroke="${color}" stroke-dasharray="4 4" opacity=".6"/>
      <circle r="9" fill="${color}" fill-opacity=".16"/><circle r="5" stroke="#fff" stroke-width="2" fill="${color}"/>
    </g>
  </svg><div class="tip" role="status" hidden></div>`;
  const tip = root.querySelector('.tip'), cursor = root.querySelector('#cursor');
  let active = -1;
  function inspect(index) {
    active = Math.max(0, Math.min(n - 1, index));
    const px = x(active), py = y(current[active][key]);
    cursor.setAttribute('visibility','visible');
    cursor.setAttribute('transform', 'translate(' + px + ',0)');
    cursor.querySelectorAll('circle').forEach(dot => dot.setAttribute('cy', py));
    const content = b => `<div>${b.hours ? dayLabel(b.start) + ', ' : ''}${label(b,true)} <strong>${format(b[key])}</strong></div>`;
    tip.innerHTML = content(current[active]) + (compare ? content(previous[active]) : '');
    tip.hidden = false;
    tip.style.left = Math.max(0, Math.min(w - tip.offsetWidth, px + 14 + tip.offsetWidth < w ? px + 14 : px - tip.offsetWidth - 14)) + 'px';
    tip.style.top = Math.max(0, Math.min(bottom - tip.offsetHeight, py - tip.offsetHeight / 2)) + 'px';
  }
  function hide() {
    active = -1;
    cursor.setAttribute('visibility','hidden');
    tip.hidden = true;
  }
  function select() {
    if (!current[0].hours && active >= 0) onSelect(iso(current[active].start), iso(current[active].end));
  }
  root.style.cursor = current[0].hours ? 'crosshair' : 'pointer';
  root.onpointermove = e => inspect(Math.round((e.clientX - root.getBoundingClientRect().left - margin) * (n - 1) / (right - margin)));
  root.onpointerleave = root.onblur = hide;
  root.onclick = e => { root.onpointermove(e); select(); };
  root.onkeydown = e => {
    if (e.key === 'Escape') hide();
    if (e.key === 'Enter') select();
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      inspect(active < 0 ? 0 : active + (e.key === 'ArrowLeft' ? -1 : 1));
    }
  };
}
