import { attachWork, names, normalized, stages, restock, stockKey, stockProducts, stockDefaults, isShortage } from './work-model.js';
import { money, number, dayLabel } from './charts.js';

const $ = selector => document.querySelector(selector);
const dateTime = version => new Date(version.slice(0,24)).toLocaleString('en-IN', {
  day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit',timeZone:'Asia/Kolkata'
});
const statusColors = {
  'Under manufacturing':'blue', 'Under packaging':'purple', 'Ready to deliver':'amber',
  'Completed':'green', 'Shortage':'red', 'Out of stock':'red', 'Ordered':'blue', 'Partially restocked':'amber', 'Restocked':'green'
};

export const jobColumns = [
  ['pick','','pick'], ['name','Job','job-name'], ['units','Qty','num job-qty'],
  ['workers','Workers','assignees'], ['status','Order status','stage'], ['value','Value','num job-value']
];
export const stockColumns = [
  ['name','Product','stock-name'], ['status','Restock status','stage'], ['expected','Expected','eta'],
  ['version','Last updated','last-update'], ['note','Latest note','stock-note']
];

export async function saveLocal(payload) {
  const headers = {'Content-Type':'application/json'};
  const windowId = $('meta[name="kalyan-window"]')?.content;
  if (windowId) headers['X-Kalyan-Window'] = windowId;
  const response = await fetch('/api/work', {method:'POST',headers,body:JSON.stringify(payload)});
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Check your update and try again.');
  return result;
}

export function createWork({ state, esc, icon, pretty, thumb, resetTable, adopt, details, hosted, openLabels }) {
  const chosen = new Map();
  const dialog = $('#editor'), form = $('#work-form');
  let db, filter = '', worker = '', messageTimer, saving = false;
  const badge = label => `<span class="stage-tag ${statusColors[label] || 'neutral'}">${esc(label)}</span>`;
  const pill = (label, count, active) => `<button class="status-filter" data-stage="${esc(label)}" aria-pressed="${active}">
      <span class="stage-dot ${statusColors[label] || 'neutral'}"></span>${esc(label || 'All')} <b>${number(count)}</b></button>`;
  const options = (values, selected) => values.map(v => `<option ${v === selected ? 'selected' : ''}>${esc(v)}</option>`).join('');
  const available = () => !state.data?.offline && Array.isArray(state.data?.jobs) && Array.isArray(state.data?.stock);
  const lookup = row => db.stock.get(stockKey(row.id,row.name))?.[0];
  function notice(text) {
    clearTimeout(messageTimer);
    $('#notice').textContent = text;
    $('#notice').hidden = false;
    messageTimer = setTimeout(() => $('#notice').hidden = true, 4500);
  }
  function attach(data) {
    db = attachWork(data);
    state.inventory = Array.from(db.stock.values(), events => events[0]);
    for (const item of chosen.values()) {
      const fresh = data.rows.find(r => r.key === item.key);
      if (!fresh || fresh.version !== item.version || fresh.ambiguous) {
        chosen.clear();
        notice('Selected jobs changed. Review them and select again.');
        break;
      }
      if (!matches(fresh)) chosen.delete(item.key);
      else chosen.set(item.key,fresh);
    }
  }
  function configure() {
    const jobs = state.page === 'orders', stock = state.page === 'stock';
    $('#workflow-counts').hidden = !jobs && !stock;
    $('#worker-filter').hidden = $('#bulk').hidden = !jobs;
    $('#filter').hidden = stock;
    $('.ranges').hidden = $('#dates').hidden = stock;
    $('#new-stock').hidden = !stock;
    $('#new-stock').disabled = !available();
    $('#new-order').hidden = !(jobs || state.page === 'overview');
    $('#new-order').disabled = !available();
    $('#new-order').title = available() ? 'Add order' : 'Reconnect to Google Sheets to add an order';
    $('#export').classList.toggle('primary', $('#new-order').hidden);
    $('#query').placeholder = jobs ? 'Product, ID or worker' : 'Search product or ID';
    $('#query').setAttribute('aria-label', $('#query').placeholder);
    $('footer span').textContent = jobs ? 'Select jobs to assign workers in bulk. Open a job to see its history.'
      : stock ? 'Stock records cover all dates. Open an item to update its restock status and expected date.'
      : 'Each row represents one order line. Order value is quantity × unit price from the sheet.';
    if (jobs) {
      $('#worker').innerHTML = '<option value="">All workers</option><option value="none">Unassigned</option>'
        + db.directory.map(w => `<option value="worker:${esc(normalized(w))}">${esc(w)}</option>`).join('');
      $('#worker').value = worker;
    }
    if (jobs || stock) {
      const rows = stock ? state.inventory : state.selected;
      const values = stock ? restock : ['No status', 'Shortage', ...stages];
      $('#workflow-counts').innerHTML = ['', ...values].map(s => pill(s, s ? rows.filter(r => r.status === s).length : rows.length, filter === s)).join('');
    }
  }
  function matches(item) {
    if (filter && item.status !== filter) return false;
    return !worker || (worker === 'none' ? !item.workers.length
      : item.workers.some(w => 'worker:' + normalized(w) === worker));
  }
  function clear(resetFilters = false) {
    if (resetFilters) { filter = ''; worker = ''; }
    chosen.clear();
  }
  function rowCell(item,key) {
    if (key === 'pick') {
      return `<input type="checkbox" data-job="${esc(item.key)}" aria-label="Select ${esc(item.name)} row ${item.row}" ${chosen.has(item.key) ? 'checked' : ''} ${item.ambiguous || !available() ? 'disabled' : ''}>`;
    }
    if (key === 'workers') return item.workers.length
      ? `<span class="worker-list" title="${esc(item.workers.join(', '))}">${esc(item.workers.join(', '))}</span>`
      : '<span class="muted">Unassigned</span>';
    if (key === 'status') return badge(item.status);
    if (key === 'version') return esc(dateTime(item.version));
    if (key === 'expected') return item.expected ? esc(dayLabel(item.expected, true)) : '—';
    if (key === 'note') return `<span title="${esc(item.note)}">${esc(item.note || '—')}</span>`;
    if (key === 'name' && ['orders','stock'].includes(state.page)) {
      const job = state.page === 'orders';
      const meta = job ? dayLabel(item.day,true) + ' · ' + new Date(item.time).toISOString().slice(11,19) + ' · #' + item.row
        : item.id ? 'Item ' + item.id : 'Name only';
      const shortage = job && lookup(item);
      return `<button class="product-cell" title="${esc(item.name)}">
        ${thumb(item.name)}<span class="job-title"><span class="product-name">${esc(pretty(item.name))}</span>
        <small>${esc(meta)}</small>
        ${isShortage(shortage) ? '<small class="shortage-label">' + esc(shortage.status) + '</small>' : ''}
        ${job ? '<small class="compact-workers">' + esc(item.workers.join(', ') || 'Unassigned') + '</small>' : ''}
        </span></button>`;
    }
    return null;
  }

  function selection() {
    const jobs = state.page === 'orders';
    $('#selection').hidden = !jobs || !chosen.size;
    if (!jobs) return;
    $('#selection span').textContent = chosen.size + (chosen.size === 1 ? ' job selected' : ' jobs selected');
    $('#bulk').disabled = !chosen.size || !available();
    const selectAll = $('#select-page');
    const boxes = [...document.querySelectorAll('tbody [data-job]:enabled')];
    if (!selectAll) return;
    selectAll.disabled = !boxes.length;
    selectAll.checked = boxes.length > 0 && boxes.every(input => input.checked);
    selectAll.indeterminate = !selectAll.checked && boxes.some(input => input.checked);
    boxes.forEach(box => box.closest('tr').classList.toggle('selected', box.checked));
  }
  $('.table-scroll').addEventListener('change', e => {
    if (e.target.id !== 'select-page' && !e.target.dataset.job) return;
    const boxes = e.target.id === 'select-page' ? document.querySelectorAll('tbody [data-job]:enabled') : [e.target];
    for (const box of boxes) {
      const item = state.filtered[+box.closest('tr').dataset.index];
      if (!e.target.checked) chosen.delete(item.key);
      else if (chosen.size < 100 || chosen.has(item.key)) chosen.set(item.key,item);
      else notice('You can update up to 100 jobs at a time.');
      box.checked = chosen.has(item.key);
    }
    selection();
  });
  $('#selection button').onclick = () => { clear(); resetTable(); };
  $('#bulk').onclick = () => editJobs([...chosen.values()]);
  $('#workflow-counts').onclick = e => {
    const button = e.target.closest('[data-stage]');
    if (!button) return;
    filter = button.dataset.stage;
    clear();
    configure();
    resetTable();
  };
  $('#worker').onchange = e => { worker = e.target.value; clear(); resetTable(); };
  $('#new-stock').onclick = () => editStock();
  $('#new-order').onclick = addOrder;

  function history(events, job) {
    $(job ? '#history' : '#stock-history').innerHTML = `<h3>${job ? 'Assignment & status history' : 'Restock history'}</h3>` +
      (events?.length ? `<ol>${events.map(event => `<li>
        <div>${badge(event.status)}<time>${esc(dateTime(event.version))} IST</time></div>
        ${job ? '<b>' + esc(event.workers.join(', ') || 'Unassigned') + '</b>' : event.expected ? '<b>Expected ' + esc(dayLabel(event.expected,true)) + '</b>' : ''}
        ${event.note ? '<p>' + esc(event.note) + '</p>' : ''}
      </li>`).join('')}</ol>` : '<p class="hint">No changes recorded yet.</p>');
  }
  function intro(row, subtitle) {
    return `<div class="detail-intro">${thumb(row.name)}<div><b>${esc(pretty(row.name))}</b><small>${esc(subtitle)}</small></div></div>`;
  }
  const note = id => `<label>Note <span class="muted">(optional)</span><textarea id="${id}" name="note" maxlength="500" rows="2" placeholder="Add a note to the history"></textarea></label>`;
  const actions = (label,id='save-work') => `<p class="error" role="alert" hidden></p><div class="actions"><button type="button" class="control cancel-edit">Cancel</button>
    <button class="control primary" id="${id}" ${available() ? '' : 'disabled'}>${label}</button></div>`;

  function show(title, getInput, dialog = $('#editor'), onSaved) {
    const form = dialog.querySelector('form');
    dialog.querySelector('h2').textContent = title;
    dialog.oncancel = e => { if (saving) e.preventDefault(); };
    form.querySelector('.cancel-edit').onclick = () => dialog.close();
    form.onsubmit = async e => {
      e.preventDefault();
      if (saving) return;
      const error = form.querySelector('.error'), save = form.querySelector('.actions .primary'), previous = save.textContent;
      if (!available()) {
        error.textContent = 'Reconnect to Google Sheets to save changes.';
        error.hidden = false;
        return;
      }
      error.hidden = true;
      saving = true;
      form.inert = true;
      save.disabled = true;
      save.textContent = 'Saving…';
      dialog.querySelector('[data-close]').disabled = true;
      form.querySelector('.cancel-edit').disabled = true;
      let payload;
      try {
        payload = getInput();
        if (form.elements.note) payload.note = form.elements.note.value.trim();
        const result = hosted ? await hosted.save(payload) : await saveLocal(payload);
        const added = payload.kind === 'order' && result.rows.find(r =>
          r.id === payload.id && r.time === Date.parse(payload.ordered + 'Z'));
        if (!onSaved) clear();
        adopt(result,added);
        dialog.close();
        if (onSaved) onSaved(payload);
        else notice(added ? 'Order added · Sheet row ' + added.row : 'Saved to Google Sheets');
      } catch (err) {
        const target = payload?.kind === 'order' ? 'Orders' : 'the history';
        error.textContent = err instanceof TypeError || err instanceof SyntaxError ? 'Could not confirm the save. Refresh and check ' + target + ' before trying again.' : err.message;
        error.hidden = false;
        error.scrollIntoView({block:'nearest'});
      } finally {
        saving = false;
        form.inert = false;
        save.textContent = previous;
        save.disabled = !available();
        dialog.querySelector('[data-close]').disabled = false;
        form.querySelector('.cancel-edit').disabled = false;
      }
    };
    if (!available()) {
      form.querySelector('.error').textContent = 'Reconnect to Google Sheets to save changes.';
      form.querySelector('.error').hidden = false;
    }
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  }

  function addOrder() {
    if (!available()) return;
    const now = new Date(Date.now() + 330 * 60000).toISOString().slice(0,19);
    const catalog = state.data.catalog || [];
    $('#history').replaceChildren();
    form.innerHTML = `<div class="order-entry">
      <div class="product-label"><label for="order-product">Product</label>
        <button type="button" id="order-mode" class="text-link">Enter manually</button></div>
      <div class="product-search">
        ${icon('Search')}<input id="order-product" autofocus required autocomplete="off"
          placeholder="Search by product name or item ID" role="combobox" aria-autocomplete="list"
          aria-controls="product-options" aria-expanded="false">
        <div id="product-options" role="listbox" aria-label="Products" hidden></div>
      </div>
      <div class="pair" id="manual-product" hidden>
        <label>Item ID<input id="order-id" maxlength="100" autocomplete="off"></label>
        <label>Product name<input id="order-name" maxlength="250" autocomplete="off"></label>
      </div>
      <p class="hint" id="product-hint" role="status" hidden></p>
      <div class="pair">
        <label>Quantity<input id="order-units" type="number" required min="1" step="1" value="1" inputmode="numeric"></label>
        <label>Unit price (₹)<input id="order-price" type="number" required min="0.01" step="0.01" placeholder="0.00" inputmode="decimal"></label>
      </div>
      <div class="order-total">Order total <output for="order-units order-price" id="order-total">—</output></div>
      <label>Date and time (IST)<input id="order-time" type="datetime-local" required step="1" min="1900-01-01T00:00" value="${now}"></label>
      <label>Order status<select id="job-stage">${options(stages,stages[0])}</select></label>
      <label>Workers <span class="muted">(optional)</span><input id="order-workers" autocomplete="off"
        list="worker-names" placeholder="Type names, separated by commas"></label>
      <datalist id="worker-names">${options(db.directory)}</datalist>
      </div>${actions('Save order')}`;
    const search = $('#order-product'), list = $('#product-options'), hint = $('#product-hint');
    const units = $('#order-units'), price = $('#order-price'), manual = $('#manual-product');
    const code = $('#order-id'), name = $('#order-name');
    let product, results = [], active = -1;
    function total() {
      const valid = price.validity.valid && units.validity.valid;
      $('#order-total').textContent = valid ? money(Math.round(price.valueAsNumber * 100) * units.valueAsNumber / 100) : '—';
    }
    units.oninput = price.oninput = total;
    function closeList() {
      list.hidden = true;
      search.setAttribute('aria-expanded','false');
      search.removeAttribute('aria-activedescendant');
      active = -1;
    }
    function choose(item) {
      product = item;
      price.value = item?.price ?? '';
      total();
      hint.hidden = !item;
      if (!item) return;
      closeList();
      search.value = item.name;
      const stock = lookup(item);
      hint.textContent = 'Item ID · ' + item.id + (stock && stock.status !== 'Restocked' ? ' · ' + stock.status : '');
      units.focus();
      units.select();
    }
    function suggest() {
      const query = normalized(search.value);
      const words = query.split(' ');
      const matches = catalog.filter(p => {
        const text = normalized(p.id + ' ' + p.name + ' ' + pretty(p.name));
        return words.every(w => text.includes(w));
      });
      const exact = matches.find(p => normalized(p.id) === query);
      results = (exact ? [exact,...matches.filter(p => p !== exact)] : matches).slice(0,30);
      closeList();
      list.innerHTML = results.map((p,i) => `<div id="order-choice-${i}" role="option" data-index="${i}" aria-selected="false">
        ${thumb(p.name)}<div>${esc(pretty(p.name))}<small>Item ID · ${esc(p.id)}</small></div>
        <b>${p.price ? money(p.price) : '—'}</b></div>`).join('') ||
        '<p class="hint">No matches. Try another name or enter the product manually.</p>';
      list.scrollTop = 0;
      list.hidden = false;
      search.setAttribute('aria-expanded','true');
    }
    search.oninput = () => { choose(null); suggest(); };
    search.onclick = () => { if (product) search.select(); else suggest(); };
    search.onblur = closeList;
    list.onmousedown = e => e.preventDefault();
    list.onclick = e => {
      const option = e.target.closest('[role="option"]');
      if (option) choose(results[+option.dataset.index]);
    };
    search.onkeydown = e => {
      if (e.isComposing) return;
      if (e.key === 'Escape' && !list.hidden) { e.preventDefault(); closeList(); }
      if (e.key === 'Enter' && !list.hidden) {
        e.preventDefault();
        if (results.length) choose(results[Math.max(0,active)]);
      }
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      if (list.hidden) suggest();
      if (!results.length) return;
      if (active >= 0) list.children[active].setAttribute('aria-selected','false');
      active = e.key === 'ArrowDown' ? (active + 1) % results.length : active <= 0 ? results.length - 1 : active - 1;
      const option = list.children[active];
      option.setAttribute('aria-selected','true');
      search.setAttribute('aria-activedescendant',option.id);
      option.scrollIntoView({block:'nearest'});
    };
    $('#order-mode').onclick = e => {
      const entering = manual.hidden;
      manual.hidden = search.required = !entering;
      $('.product-search').hidden = code.required = name.required = entering;
      e.currentTarget.textContent = entering ? 'Search catalog' : 'Enter manually';
      e.currentTarget.previousElementSibling.htmlFor = entering ? 'order-id' : 'order-product';
      choose(null);
      search.value = '';
      (entering ? code : search).focus();
    };
    show('Add order', () => {
      const item = manual.hidden ? product : {id:code.value.trim().replace(/\s+/g,' '),name:name.value.trim()};
      if (!item) throw new Error('Choose a product from the list or enter it manually.');
      const ordered = $('#order-time').value;
      return {kind:'order', id:item.id, name:item.name, units:units.valueAsNumber, price:price.valueAsNumber,
        ordered:ordered.length === 16 ? ordered + ':00' : ordered, status:$('#job-stage').value,
        workers:names($('#order-workers').value.split(/[,;]/))};
    });
  }

  function editJobs(items) {
    if (!items.length) return;
    const single = items.length === 1, row = items[0];
    if (items.some(r => r.ambiguous)) { notice('Duplicate timestamp and item ID. Check the source before assigning this job.'); return; }
    const batch = items.map(({key,version}) => ({key,version}));
    const members = single ? [...row.workers] : [];
    const title = single ? 'Update job' : 'Update ' + items.length + ' jobs';
    const subtitle = single ? 'Row ' + row.row + ' · ' + dayLabel(row.day,true) + ' · Qty ' + (row.units ?? '—') : '';
    const list = single ? intro(row,subtitle) : `<details><summary>Review ${items.length} selected jobs</summary>
      <ul>${items.map(i=>`<li>#${i.row} · ${esc(pretty(i.name))} · Qty ${i.units ?? '—'}</li>`).join('')}</ul></details>`;
    form.innerHTML = list + `<div class="product-label job-status-label">
        <label for="job-stage">Order status</label>
        <button id="job-shortage" class="text-link" type="button" aria-haspopup="dialog" ${available() ? '' : 'disabled'}>${icon('Boxes')} Report shortage</button>
      </div>
      <select id="job-stage">
      ${single ? '' : '<option value="">Keep each status</option>'}
      ${options(stages,single ? row.status : '')}</select>
      <p id="job-stock-info" class="hint" role="status" hidden></p>
      ${single ? '' : `<label>Assignment<select id="assignment-mode">
      <option value="add">Add workers to each job</option><option value="replace">Replace all assigned workers</option>
      <option value="keep">Keep each team</option><option value="clear">Unassign all workers</option></select></label>`}
      <div id="workers-box">
        <label for="worker-name">Workers</label><div id="team"></div>
        <div class="add-worker"><input id="worker-name" placeholder="Type names, separated by commas" autocomplete="off" list="worker-names"><button type="button" class="control" id="add-worker">Add</button></div>
        <datalist id="worker-names">${options(db.directory)}</datalist>
        <div id="suggested"></div>
        <p class="hint">${single ? 'Remove a name to unassign that worker.' : 'Leave the names blank to update status only.'}</p>
      </div>
      ${note('change-note')}${actions(single ? 'Save job' : 'Save ' + items.length + ' jobs')}`;
    const products = stockProducts(items);
    const stockInfo = $('#job-stock-info');
    const current = products.length === 1 && lookup(products[0]);
    if (isShortage(current)) {
      stockInfo.textContent = 'Stock · ' + current.status + (current.expected ? ' · Expected ' + dayLabel(current.expected,true) : '');
      stockInfo.hidden = false;
    }
    $('#job-shortage').onclick = () => {
      if (saving || !available()) return;
      editStock(null,products, saved => {
        stockInfo.textContent = 'Stock saved · ' + saved.name + ' · ' + saved.status;
        stockInfo.hidden = false;
      });
    };
    const input = $('#worker-name');
    function drawTeam() {
      $('#team').innerHTML = members.map((n,i) => `<button type="button" aria-label="Remove ${esc(n)}" data-remove="${i}">${esc(n)} ${icon('X')}</button>`).join('');
      $('#suggested').innerHTML = db.directory.filter(name => !members.some(w => normalized(w) === normalized(name)))
        .slice(0,6).map(name => `<button type="button" data-name="${esc(name)}">+ ${esc(name)}</button>`).join('');
    }
    const add = text => {
      members.splice(0,members.length,...names([...members,...text.split(/[,;\n]/)]));
      input.value = '';
      drawTeam();
    };
    $('#team').onclick = e => {
      const b = e.target.closest('[data-remove]');
      if (b) { members.splice(+b.dataset.remove,1); drawTeam(); }
    };
    $('#suggested').onclick = e => { if (e.target.dataset.name) add(input.value + ',' + e.target.dataset.name); };
    $('#add-worker').onclick = () => { add(input.value); input.focus(); };
    input.onkeydown = e => { if (['Enter',',',';'].includes(e.key) && !e.isComposing) { e.preventDefault(); add(input.value); } };
    if (!single) $('#assignment-mode').onchange = e => { $('#workers-box').hidden = ['clear','keep'].includes(e.target.value); };
    drawTeam();
    if (single) {
      history(db.work.get(row.key),true);
      form.querySelector('.detail-intro').insertAdjacentHTML('afterend',
        '<div class="job-links"><button class="text-link line-details" type="button">Line details</button>' +
        '<button class="text-link make-label" type="button">' + icon('Barcode') + ' Make label</button></div>');
      form.querySelector('.line-details').onclick = () => { if (!saving) { dialog.close(); details(row); } };
      form.querySelector('.make-label').onclick = () => { if (!saving) { dialog.close(); openLabels(row); } };
    }
    else $('#history').innerHTML = '';
    show(title, () => {
      add(input.value);
      let mode = single ? (members.length ? 'replace' : 'clear') : $('#assignment-mode').value;
      if (mode === 'add' && !members.length) mode = 'keep';
      return { kind:'jobs', items:batch, mode, workers:['add','replace'].includes(mode) ? members : [], status:$('#job-stage').value };
    });
  }

  function editStock(item, products, onSaved) {
    const editor = $('#stock-editor'), stockForm = $('#stock-form');
    const choose = products?.length > 1;
    const selected = products?.length === 1 ? products[0] : item;
    const catalog = new Map();
    if (!products && !item) for (const row of state.data.rows) {
      if (row.id) catalog.set(row.name + ' · ' + row.id, row);
    }
    const product = choose ?
      `<label>Product<select id="stock-target" required autofocus>
        <option value="">Choose a product from the selected jobs</option>
        ${products.map((p,i)=>`<option value="${i}">${esc(p.name)}${p.id ? ' · '+esc(p.id) : ''}</option>`).join('')}
      </select></label>` :
      selected ? intro(selected,selected.id ? 'Item ID · ' + selected.id : 'Name only') :
      `<label>Product<input required id="stock-product" list="catalog" autocomplete="off" maxlength="360" placeholder="Choose a product or type a new name"></label>
      <datalist id="catalog">${options([...catalog.keys()])}</datalist>
      <p class="hint">Select a listed item to link its ID to order lines.</p>`;
    stockForm.innerHTML = product +
      (products ? '<p class="hint">This updates Stock for the product. Your job changes stay open until you save them.</p>' : '') +
      `<div id="stock-fields">
        <label>Restock status<select id="restock-status">${options(restock)}</select></label>
        <label id="expect-label">Expected restock date <span class="muted">(optional)</span><input type="date" id="expected"></label>
        ${note('stock-note')}
      </div>${actions('Report shortage','save-stock')}`;
    const stage = $('#restock-status'), target = $('#stock-target');
    let info, current;
    stage.onchange = () => $('#expect-label').hidden = stage.value === 'Restocked';
    function selectProduct() {
      info = choose ? products[target.value] : selected;
      current = info && lookup(info);
      const initial = stockDefaults(current,!!products);
      const picking = choose && !info;
      $('#stock-heading').textContent = initial.title;
      $('#stock-fields').hidden = picking;
      $('#save-stock').disabled = picking || !available();
      $('#save-stock').textContent = initial.title === 'Report shortage' ? initial.title : 'Save update';
      stage.value = initial.status;
      stage.onchange();
      $('#expected').value = initial.expected;
      $('#stock-note').value = '';
      stockForm.querySelector('.error').hidden = true;
      if (picking) $('#stock-history').replaceChildren();
      else history(current && db.stock.get(current.key),false);
    }
    if (target) target.onchange = selectProduct;
    selectProduct();
    show($('#stock-heading').textContent, () => {
      const text = $('#stock-product')?.value.trim() || '';
      const chosen = info || catalog.get(text);
      const name = chosen?.name || text, id = chosen?.id || '';
      if (!current && db.stock.has(stockKey(id,name))) throw new Error('This product is already tracked. Open it on the Stock page to update its status.');
      return { kind:'stock', name, id, key:current?.key, version:current?.version || '', status:stage.value, expected:$('#expected').value };
    },editor,onSaved);
  }

  function extendDetails(item, product) {
    const stock = lookup(item);
    const body = $('#detail-body');
    body.querySelector('.detail-intro').insertAdjacentHTML('beforeend',
      '<button type="button" class="text-link make-label">' + icon('Barcode') + ' Make label</button>');
    body.querySelector('.make-label').onclick = () => {
      $('#details').close();
      openLabels(product ? {id:item.id,name:item.name} : item);
    };
    body.insertAdjacentHTML('beforeend', `<div class="record-actions">
      ${!product ? `<button class="control primary" id="job-edit">${icon('ClipboardList')} Assign / update</button>` : ''}
      <button class="control" id="stock-edit">${icon('Boxes')} ${stock ? 'Update stock' : 'Report shortage'}</button></div>`);
    if (!product) {
      body.querySelector('dl').insertAdjacentHTML('beforeend', `<div><dt>Workers</dt><dd>${esc(item.workers.join(', ') || 'Unassigned')}</dd></div><div><dt>Order status</dt><dd>${badge(item.status)}</dd></div>`);
      $('#job-edit').onclick = () => { $('#details').close(); editJobs([item]); };
    }
    if (stock) body.querySelector('dl').insertAdjacentHTML('beforeend', `<div><dt>Stock</dt><dd>${badge(stock.status)}</dd></div>`);
    $('#stock-edit').onclick = () => { $('#details').close(); editStock(item); };
  }
  return { attach, configure, matches, clear, selection, rowCell, editStock, editJobs, extendDetails, isSaving:() => saving };
}
