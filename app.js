import { shift, span, summarize, series, between, needsReview, productKey, asCSV } from './model.js';
import { money, number, dayLabel, sparkline, renderChart } from './charts.js';
import { createWork, jobColumns, stockColumns, saveLocal } from './work.js';
import { createLabels } from './labels.js';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const icon = name => `<svg class="icon" aria-hidden="true"><use href="icons.svg#${name}"/></svg>`;
$$('[data-icon]').forEach(node => node.outerHTML = icon(node.dataset.icon));

const timeLabel = (ms, seconds = false) => new Date(ms).toLocaleTimeString('en-US', {
  timeZone: 'UTC', hour: 'numeric', minute: '2-digit', second: seconds ? '2-digit' : undefined
});
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' });
function periodLabel(from, to) {
  if (from === to) return dayLabel(to, true);
  if (from.slice(0,7) === to.slice(0,7)) return Number(from.slice(-2)) + ' – ' + dayLabel(to, true);
  return dayLabel(from, from.slice(0,4) !== to.slice(0,4)) + ' – ' + dayLabel(to, true);
}

function pretty(text) {
  return text.toLowerCase().replace(/\b[a-z]/g, l => l.toUpperCase())
    .replace(/(\d)\s*(?:grams?|gm|gr|g)\b/ig, '$1 g')
    .replace(/(\d)\s*(kg|ml|ltr)\b/ig, (_, n, unit) => n + ' ' + unit.toLowerCase())
    .replace(/\s+\)/g, ')').replace(/\)(?=\d)/g, ') ').replace(/([a-z])(?=\d+(?:\.\d+)? (g|kg|ml|ltr)\b)/ig, '$1 ');
}

// Category illustrations, not package photos. Unrecognized items get a box icon.
const images = [
  [/futana/i, 8],
  [/kali mirch|masala|clove|long\b|elaichi|jaifal/i, 6],
  [/hing\b/i, 1], [/mirch.*(?:175|powder)/i, 4], [/mirch/i, 0],
  [/jaggery|gud\b/i, 7], [/haldi|turmeric/i, 9], [/papad/i, 11],
  [/aata|atta|flour|maida|sattu|besan|powder/i, 5], [/moong.*whole|matki/i, 10],
  [/dal|chana|futana/i, 8], [/jawar|jowar|millet|bajar|bajra|wheat|grain/i, 2],
  [/jeera|fennel|ajwain|dana|coriander/i, 12], [/oil|tail\b/i, 13],
  [/almond|badam|kaju|cashew|walnut/i, 14], [/rice|poha/i, 15]
];
function thumb(name) {
  const tile = /jaggery.*powder|gud powder/i.test(name) ? 3 : images.find(([test]) => test.test(name))?.[1];
  if (tile === undefined) return `<span aria-hidden="true" class="thumb generic">${icon('Package')}</span>`;
  return `<span aria-hidden="true" class="thumb" style="background-position:${(tile%4)*100/3}% ${Math.floor(tile/4)*100/3}%"></span>`;
}

const navPage = () => ['orders', 'products', 'stock', 'labels'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'overview';
const defaultSort = page => ({products:'units',stock:'version'})[page] || 'time';
const emptyFilters = () => ({ min: null, max: null, review: false, product: null });
const state = {
  page: navPage(), from: '', to: '', preset: 7, data: null, selected: [], summary: null,
  compare: true, series: [], earlier: [], filtered: [], pageNo: 1,
  sort: defaultSort(navPage()), direction: -1, filters: emptyFilters()
};
const hosted = document.querySelector('meta[name="kalyan-pages"]') ? await import('./hosted.js') : null;
const work = createWork({ state, esc, icon, pretty, thumb, resetTable, adopt, details, hosted, openLabels });
const labels = createLabels(async () => {
  if (hosted) return hosted.labels();
  const response = await fetch('/api/labels',{cache:'no-store'});
  if (!response.ok) throw new Error('Label data unavailable');
  return response.json();
}, {
  async list() {
    if (hosted) return hosted.printHistory();
    const response = await fetch('/api/label-history',{cache:'no-store'});
    if (!response.ok) throw new Error('Print history unavailable.');
    return response.json();
  },
  async pending(layout) {
    if (hosted) return hosted.pendingLabels(layout);
    const response = await fetch('/api/pending-labels?layout='+encodeURIComponent(layout),{cache:'no-store'});
    if (!response.ok) throw new Error('Pending labels unavailable.');
    return response.json();
  },
  save(record,pending) {
    const input = {kind:'label-print',record,pending};
    return hosted ? hosted.save(input) : saveLocal(input);
  }
});
const pageSize = 12;
const metrics = [
  ['value','Order value','IndianRupee','#0b9c6e','#e1f7ee'],
  ['lines','Order lines','ClipboardList','#3984e9','#e8f1ff'],
  ['units','Units ordered','Package','#ec8c28','#fff0dc'],
  ['count','Unique products','Layers3','#8c63dc','#f1ebff']
];

function renderMetrics(prior, days, hasHistory) {
  $('#cards').innerHTML = metrics.map(([key, name, symbol, accent, tint]) => {
    const value = state.summary[key], base = prior[key];
    const pct = base ? (value - base) * 100 / base : 0;
    const comparison = days === 1 ? 'vs previous day' : `vs <span class="previous">previous ${days} days</span><span class="short-period">prior ${days}d</span>`;
    const change = !hasHistory ? 'Limited history' : !base ? 'No previous data' : `<span class="delta ${pct < 0 ? 'down' : ''}">${pct ? icon(pct < 0 ? 'ArrowDownRight' : 'ArrowUpRight') : ''}${number(Math.round(Math.abs(pct)*10)/10)}%</span><span>${comparison}</span>`;
    const display = key === 'value' ? money(value) : number(value);
    return `<article class="panel stat" style="--accent:${accent};--tint:${tint}">
      <div class="stat-title"><span class="stat-icon">${icon(symbol)}</span>${name}</div>
      <strong>${display}</strong>
      ${display.length <= 10 ? sparkline(state.series.map(s => s[key]),key) : ''}
      <div class="change" title="Previous period · ${key === 'value' ? money(base) : number(base)}">${change}</div>
    </article>`;
  }).join('');
}

function drawChart() {
  if (state.page !== 'overview' || !state.series.length) return;
  const compare = $('#compare');
  compare.setAttribute('aria-pressed', state.compare);
  renderChart($('#chart'), state.series, state.earlier, $('#metric').value, state.compare && !compare.hidden, setRange);
}
function leaders() {
  const top = state.summary.products.slice(0, 5);
  $('#leaders').innerHTML = top.map((p, i) => `
    <button class="leader" data-leader="${i}" title="View ${esc(p.name)}">
      ${thumb(p.name)}
      <span class="bar-detail">
        <span class="bar-label">
          <span class="product-name">${esc(pretty(p.name))}</span>
          <span class="total"><b>${number(p.units)}</b> ${p.units === 1 ? 'unit' : 'units'}</span>
        </span>
        <span class="track"><span style="width:${Math.max(0, p.units / (top[0].units || 1) * 100)}%"></span></span>
      </span>
    </button>`).join('') || '<div class="placeholder">No products in this period</div>';
}
function showMessage() {
  const lines = [];
  if (state.data?.offline) lines.push('Google Sheets is unavailable. Showing the last successful sync from ' + new Date(state.data.synced).toLocaleString('en-IN') + '.');
  if (state.data?.warning) lines.push(esc(state.data.warning));
  const showOrders = !['stock','labels'].includes(state.page);
  if (showOrders && state.data?.invalidDates.length) lines.push('Skipped rows with invalid dates (' + state.data.invalidDates.join(', ') + ').');
  const n = showOrders && state.summary?.issues;
  if (n) lines.push(`${n} order ${n === 1 ? 'line needs' : 'lines need'} review. Order value includes only lines with a quantity and a nonzero price. ${state.page === 'orders' && state.filters.review ? '' : '<button id="review-items">Review lines</button>'}`);
  $('#message').innerHTML = lines.join('<br>');
  $('#message').hidden = !lines.length;
}

function render() {
  if (!state.data) return;
  const { from, to, page, data } = state;
  $('#period').textContent = periodLabel(from, to);
  $$('[data-days]').forEach(button => button.setAttribute('aria-pressed', state.preset === +button.dataset.days));
  $$('nav a').forEach(a => a.hash === '#' + page ? a.setAttribute('aria-current','page') : a.removeAttribute('aria-current'));
  $('#main h1').textContent = { overview: 'Daily orders', orders: 'Orders', products: 'Products', stock:'Stock & restocking', labels:'Product labels' }[page];
  document.title = $('#main h1').textContent + ' · Kalyan';
  $('#labels').hidden = page !== 'labels';
  $('#show-print-history').hidden = page !== 'labels';
  $('.toolbar').hidden = $('#dashboard').hidden = page === 'labels';
  $('#main').dataset.page = page;
  if (page === 'labels') {
    showMessage();
    labels.open(data.catalog,state.labelItem);
    state.labelItem = null;
    return;
  }
  $('#table-label').textContent = { overview: 'Recent orders', orders: 'Order jobs', products: 'Product summary', stock:'Stock register' }[page];
  $('#summary').hidden = page !== 'overview';
  state.selected = between(data.rows, from, to);
  state.summary = summarize(state.selected);
  work.configure();
  showMessage();
  if (page === 'overview') {
    const days = span(from, to);
    const priorFrom = shift(from, -days), priorTo = shift(from, -1);
    const prior = between(data.rows, priorFrom, priorTo);
    const hasHistory = Boolean(data.rows.length && priorFrom >= data.rows.at(-1).day);
    state.series = series(state.selected, from, to);
    state.earlier = series(prior, priorFrom, priorTo);
    $('#compare').hidden = !hasHistory;
    $('#compare').title = 'Compare with ' + periodLabel(priorFrom, priorTo);
    renderMetrics(summarize(prior), days, hasHistory);
    drawChart();
    leaders();
  }
  renderTable();
}

function setRange(from, to, preset = 0) {
  work.clear();
  Object.assign(state, { from, to, preset, pageNo: 1 });
  render();
}
function quick(days) {
  const end = days === 1 ? today() : state.data?.rows[0]?.day || today();
  setRange(shift(end, 1 - days), end, days);
}

const recordColumns = [
  ['name','Product',''], ['id','Item ID','secondary'], ['time','Date & time','time'],
  ['units','Qty','num'], ['price','Unit price','num price'], ['value','Line total','num amount']
];
const productColumns = [
  ['name','Product',''], ['id','Item ID','secondary'], ['time','Last ordered','time'],
  ['lines','Lines','num price'], ['units','Units','num'], ['value','Value','num amount']
];
const columns = () => ({products:productColumns, orders:jobColumns, stock:stockColumns})[state.page] || recordColumns;
function filterRows() {
  const { min, max, review, product } = state.filters;
  const words = $('#query').value.toLowerCase().trim().split(/\s+/);
  const products = state.page === 'products';
  const data = state.page === 'stock' ? state.inventory : products ? state.summary.products : state.selected;
  const filtered = data.filter(item => {
    if (!work.matches(item)) return false;
    if (product && productKey(item) !== product.key) return false;
    if (review && !(products ? item.issues : needsReview(item))) return false;
    if (min !== null && (item.units === null || item.units < min)) return false;
    if (max !== null && (item.units === null || item.units > max)) return false;
    const field = [item.name,pretty(item.name),item.id,item.workers?.join(' '),item.status,item.note].join(' ').toLowerCase();
    return words.every(word => field.includes(word));
  });
  const key = state.sort;
  return filtered.sort((a, b) => {
    if (key === 'workers') return state.direction * a.workers.join(', ').localeCompare(b.workers.join(', '));
    if (a[key] === null || b[key] === null) return Number(a[key] === null) - Number(b[key] === null);
    const order = typeof a[key] === 'string' ? a[key].localeCompare(b[key], 'en', { numeric: true }) : a[key] - b[key];
    return state.direction * order;
  });
}
const issue = text => `<span class="issue">${text}</span>`;
function cell(item, key) {
  const workCell = work.rowCell(item,key);
  if (workCell !== null) return workCell;
  const value = item[key];
  if (key === 'name') return `<button class="product-cell" title="${esc(item.name)}">${thumb(item.name)}<span class="product-name">${esc(pretty(item.name))}</span></button>`;
  if (key === 'id') return esc(value) || '—';
  if (key === 'time') return dayLabel(item.day, true) + ' · ' + timeLabel(value);
  if (value === null) return key === 'value' ? '—' : issue('Missing');
  if (key === 'price' || key === 'value') return money(value);
  return number(value);
}
function renderTable() {
  if (!state.data) return;
  const { sort, direction, filters } = state;
  const cols = columns();
  $('thead').innerHTML = '<tr>' + cols.map(([key, label, css]) => key === 'pick'
    ? '<th class="pick"><input type="checkbox" id="select-page" aria-label="Select jobs on this page"></th>'
    : `<th scope="col" class="${css}" ${sort === key ? 'aria-sort="' + (direction < 0 ? 'descending' : 'ascending') + '"' : ''}><button data-sort="${key}">${label}${icon(sort === key ? direction < 0 ? 'ArrowDown' : 'ArrowUp' : 'ArrowUpDown')}</button></th>`).join('') + '<th class="arrow" aria-label="Details"></th></tr>';
  const rows = state.filtered = filterRows();
  const size = rows.length, pages = Math.max(1, Math.ceil(size / pageSize));
  state.pageNo = Math.min(state.pageNo, pages);
  const start = (state.pageNo-1) * pageSize, end = Math.min(start + pageSize, size);
  $('#count').textContent = number(size);
  $('#export').disabled = !size;
  $('#export').title = 'Export all ' + number(size) + ' matching rows';
  $('#filter').classList.toggle('active', filters.review || filters.min !== null || filters.max !== null);
  const active = [filters.product?.name, filters.review && 'Data issues', filters.min !== null && 'Qty ≥ ' + filters.min, filters.max !== null && 'Qty ≤ ' + filters.max].filter(Boolean);
  $('#applied').hidden = !active.length;
  $('#applied').innerHTML = `<button aria-label="Clear active filters">${esc(active.join(' · '))}${icon('X')}</button>`;
  $('tbody').innerHTML = rows.slice(start, end).map((item, i) => `<tr data-index="${start+i}">
    ${cols.map(([key,,css]) => `<td class="${css}">${cell(item,key)}</td>`).join('')}
    <td class="arrow">${icon('ChevronRight')}</td></tr>`).join('');
  $('#empty').hidden = size > 0;
  work.selection();
  $('#empty').innerHTML = state.selected.length ? 'No matches. <button id="clear-search">Clear search and filters</button>' : 'No orders recorded in this period. <button id="show-all">Show all dates</button>';
  if (state.page === 'stock') $('#empty').innerHTML = 'No matching stock records. <button id="clear-search">Clear search and filters</button>';
  $('#page-label').textContent = size ? `Showing ${number(start+1)}–${number(end)} of ${number(size)}` : 'No results';
  $('#page-number').textContent = 'Page ' + state.pageNo + ' of ' + pages;
  $('#prev').disabled = state.pageNo <= 1;
  $('#next').disabled = state.pageNo >= pages;
}

function details(item) {
  const product = item.row === undefined;
  $('#detail-heading').textContent = product ? 'Product details' : 'Order line';
  const fields = product
    ? [['Period', periodLabel(state.from, state.to)], ['Order lines', number(item.lines)], ['Units ordered', number(item.units)], ['Order value', money(item.value)]]
    : [['Date', dayLabel(item.day, true)], ['Time', timeLabel(item.time, true)], ['Quantity', cell(item,'units')], ['Unit price', cell(item,'price')], ['Line total', cell(item, 'value')]];
  const source = $('.source').href + '&range=A' + item.row + ':E' + item.row;
  $('#detail-body').innerHTML = `<div class="detail-intro">${thumb(item.name)}<div><b>${esc(item.name)}</b><small>Item ID · ${esc(item.id) || 'Missing'}</small></div></div>
    <dl>${fields.map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join('')}</dl>
    ${item.inferred ? '<p class="hint">Name matched from another line with this item ID.</p>' : ''}
    ${item.issues ? '<p class="hint">Some order lines have incomplete data.</p>' : ''}
    <div class="actions">
      ${!product ? `<a class="control" href="${esc(source)}" rel="noopener noreferrer" target="_blank">Sheet row ${item.row} ${icon('ExternalLink')}</a>` : ''}
      <button class="control primary" id="item-orders">View order lines ${icon('ArrowRight')}</button>
    </div>`;
  $('#item-orders').onclick = () => {
    $('#details').close();
    openOrders({ product: { key: productKey(item), name: pretty(item.name) } });
  };
  work.extendDetails(item,product);
  $('#details').showModal();
}

function resetTable() {
  state.pageNo = 1;
  work.clear();
  showMessage();
  renderTable();
}
function changePage(filters = {}) {
  work.clear(true);
  state.page = navPage();
  state.sort = defaultSort(state.page);
  state.direction = -1;
  state.pageNo = 1;
  state.filters = { ...emptyFilters(), ...filters };
  $('#query').value = '';
  render();
  window.scrollTo(0, 0);
}
function openOrders(filters) {
  if (state.page !== 'orders') history.pushState(null, '', '#orders');
  changePage(filters);
}
function openLabels(item) {
  state.labelItem = item;
  history.pushState(null, '', '#labels');
  changePage();
}
window.addEventListener('hashchange', () => changePage());
$$('nav a, .brand').forEach(a => a.onclick = e => {
  if (a.hash === '#' + state.page) { e.preventDefault(); changePage(); }
});
$$('[data-days]').forEach(button => button.onclick = () => quick(+button.dataset.days));
$('#metric').onchange = drawChart;
$('#compare').onclick = () => { state.compare = !state.compare; drawChart(); };
new ResizeObserver(drawChart).observe($('#chart'));
$('#leaders').onclick = e => {
  const button = e.target.closest('[data-leader]');
  if (button) details(state.summary.products[+button.dataset.leader]);
};
$('#message').onclick = e => { if (e.target.id === 'review-items') openOrders({ review: true }); };
$('#query').oninput = resetTable;
$('thead').onclick = e => {
  const key = e.target.closest('[data-sort]')?.dataset.sort;
  if (!key) return;
  state.direction = key === state.sort ? -state.direction : key === 'name' || key === 'id' ? 1 : -1;
  state.sort = key;
  resetTable();
};
$('tbody').onclick = e => {
  const tr = e.target.closest('[data-index]');
  if (!tr || e.target.closest('.pick')) return;
  const item = state.filtered[+tr.dataset.index];
  if (state.page === 'stock') work.editStock(item);
  else if (state.page === 'orders') work.editJobs([item]);
  else details(item);
};
$('#empty').onclick = e => {
  if (e.target.id === 'clear-search') changePage();
  if (e.target.id === 'show-all') setRange(state.data.rows.at(-1)?.day || today(), state.data.rows[0]?.day || today());
};
function pageBy(direction) {
  state.pageNo += direction;
  renderTable();
  $('.records').scrollIntoView({ block: 'start' });
}
$('#prev').onclick = () => pageBy(-1);
$('#next').onclick = () => pageBy(1);
$$('[data-close]').forEach(button => button.onclick = () => button.closest('dialog').close());
$$('dialog').forEach(dialog => dialog.addEventListener('click', e => {
  if (e.target !== dialog || work.isSaving()) return;
  const { top, bottom, left, right } = dialog.getBoundingClientRect();
  if (e.clientY < top || e.clientY > bottom || e.clientX < left || e.clientX > right) dialog.close();
}));

const from = $('#from'), to = $('#to');
$('#dates').onclick = () => {
  from.value = state.from;
  to.value = state.to;
  to.setCustomValidity('');
  const dates = state.data?.rows;
  $('#available').textContent = dates?.length ? 'Available dates · ' + periodLabel(dates.at(-1).day, dates[0].day) : '';
  $('#calendar').showModal();
};
$$('[data-period]').forEach(button => button.onclick = () => {
  const key = button.dataset.period;
  if (key === 'all') {
    from.value = state.data?.rows.at(-1)?.day || today();
    to.value = state.data?.rows[0]?.day || today();
  } else if (key === 'month') {
    from.value = today().slice(0,8) + '01';
    to.value = today();
  } else {
    from.value = to.value = shift(today(), -1);
  }
  to.setCustomValidity('');
});
$('#date-form').oninput = () => to.setCustomValidity('');
$('#date-form').onsubmit = e => {
  e.preventDefault();
  if (from.value > to.value) {
    to.setCustomValidity('End date must be on or after the start date.');
    return to.reportValidity();
  }
  $('#calendar').close();
  setRange(from.value, to.value);
};
const minimum = $('#minimum'), maximum = $('#maximum');
$('#filter').onclick = () => {
  minimum.value = state.filters.min;
  maximum.value = state.filters.max;
  maximum.setCustomValidity('');
  $('#review').checked = state.filters.review;
  $('#filters').showModal();
};
$('#filter-form').oninput = () => maximum.setCustomValidity('');
$('#filter-form').onsubmit = e => {
  e.preventDefault();
  const min = minimum.value === '' ? null : +minimum.value;
  const max = maximum.value === '' ? null : +maximum.value;
  if (min !== null && max !== null && min > max) {
    maximum.setCustomValidity('Maximum quantity must be at least the minimum.');
    return maximum.reportValidity();
  }
  state.filters = { ...state.filters, min, max, review: $('#review').checked };
  $('#filters').close();
  resetTable();
};
$('#reset').onclick = $('#applied').onclick = () => {
  state.filters = emptyFilters();
  $('#filters').close();
  resetTable();
};

$('#export').onclick = () => {
  const cols = recordColumns;
  const items = state.page === 'products';
  const stock = state.page === 'stock';
  const fields = stock ? [...stockColumns,['id','Item ID']] : items ? productColumns : [...cols,['workers','Workers'],['status','Status']];
  const records = state.filtered.map(item => [
    ...fields.map(([key]) => key === 'time' ? new Date(item.time).toISOString().slice(0,19).replace('T', ' ') :
      key === 'workers' ? item.workers.join(', ') : key === 'version' ? item.version.slice(0,24) : item[key]),
    ...(stock ? [] : items ? [item.issues] : [item.row, item.inferred ? 'Name matched by ID' : '', needsReview(item) ? 'Check quantity, price or ID' : ''])
  ]);
  const csv = asCSV([[...fields.map(([,label]) => label), ...(stock ? [] : items ? ['Lines to review'] : ['Sheet row','Name note','Review'])], ...records]);
  const file = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = file;
  link.download = stock ? 'kalyan-stock-' + today() + '.csv' : `kalyan-${items ? 'products' : 'orders'}-${state.from}-to-${state.to}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(file), 10000);
};

let busy = false;
async function load(force = false) {
  if (busy || work.isSaving() || (hosted && !hosted.connected())) return;
  const prior = state.data;
  busy = true;
  $('#refresh').disabled = true;
  let fresh;
  try {
    if (hosted) fresh = await hosted.read();
    else {
      const response = await fetch('/api/orders' + (force ? '?refresh=1' : ''), { cache: 'no-store' });
      if (response.ok) fresh = await response.json();
    }
  } catch { /* Keep the last visible report if the local connection is interrupted. */ }
  busy = false;
  $('#refresh').disabled = false;
  if (prior !== state.data || work.isSaving() || (hosted && !hosted.connected())) return;
  if (!fresh && !state.data) {
    $('#sync').textContent = 'Offline';
    $('#sync').classList.add('offline');
    $('#loading').innerHTML = location.protocol === 'file:' ? 'Open Start Dashboard.cmd in the project folder.' : 'Could not reach Google Sheets. Check the connection and sheet access. <button id="retry">Try again</button>';
    if ($('#retry')) $('#retry').onclick = () => load(true);
    return;
  }
  adopt(fresh || { ...state.data, offline: true });
}

function adopt(data, added) {
  state.data = data;
  work.attach(data);
  const { offline, synced } = state.data;
  const when = new Date(synced);
  $('#sync').textContent = offline ? 'Saved copy' : 'Synced at ' + when.toLocaleTimeString('en-US', { hour:'numeric', minute:'2-digit' });
  $('#sync').title = when.toLocaleString('en-IN') + ' · Refreshes every 5 minutes while visible';
  $('#sync').classList.toggle('offline', Boolean(offline));
  $('#loading').hidden = true;
  $('#dashboard').hidden = false;
  if (added) {
    const day = added.day;
    if (day < state.from || day > state.to) Object.assign(state,{from:day,to:day,preset:day === today() ? 1 : 0});
    openOrders();
    const index = state.filtered.indexOf(added);
    if (index >= pageSize) {
      state.pageNo = 1 + Math.floor(index / pageSize);
      renderTable();
    }
    const row = $('tbody tr[data-index="' + index + '"]');
    row?.classList.add('just-added');
    row?.scrollIntoView({block:'nearest'});
    return;
  }
  const anchor = state.preset === 1 ? today() : state.data.rows[0]?.day || today();
  if (state.preset && state.to !== anchor) quick(state.preset);
  else render();
}

$('#refresh').onclick = () => load(true);
if (hosted) hosted.start(adopt);
else load();
setInterval(() => { if (document.visibilityState === 'visible') load(); }, 300000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && (!state.data || Date.now() - Date.parse(state.data.synced) > 300000)) load();
});
