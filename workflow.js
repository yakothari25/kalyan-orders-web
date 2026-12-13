import { attachWork, jobKey, names, restock, stages, stockKey } from './work-model.js';
import { DAY } from './model.js';

export const schema = {
  jobs: {
    title: 'Job History', table: 'KalyanJobHistory',
    columns: ['Updated (IST)', 'Product', 'Item ID', 'Quantity', 'Order time', 'Workers', 'Status', 'Note', 'Job ID', 'Change ID'],
    widths: [185, 310, 150, 110, 185, 250, 210, 320, 270, 490], options: stages, statusIndex: 6
  },
  stock: {
    title: 'Restock History', table: 'KalyanRestockHistory',
    columns: ['Updated (IST)', 'Product', 'Item ID', 'Restock status', 'Expected date', 'Note', 'Stock ID', 'Change ID'],
    widths: [185, 310, 150, 210, 160, 320, 320, 490], options: restock, statusIndex: 3
  }
};

export class WorkError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
function check(ok, message, status) {
  if (!ok) throw new WorkError(message, status);
}
function field(value, max, label) {
  check(typeof value === 'string' && value.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value),
    'Check ' + label + ' (maximum ' + max + ' characters).');
  return value.trim();
}

export function toCells(kind, e) {
  const updated = new Date(Date.parse(e.version.slice(0,24)) + 19800000).toISOString().slice(0,19).replace('T',' ');
  const list = kind === 'jobs'
    ? [updated, e.name, e.id, e.quantity ?? '', e.ordered, e.workers.join(', '), e.status, e.note, e.key, e.version]
    : [updated, e.name, e.id, e.status, e.expected, e.note, e.key, e.version];
  return { values: list.map(value => ({ userEnteredValue: { stringValue: String(value) } })) };
}

export function decode(kind, values) {
  const { columns, options, statusIndex, title } = schema[kind];
  check(columns.every((c,i) => values[0]?.[i] === c), title + ' headers changed. Restore the dashboard headers before saving.', 409);
  return values.slice(1).flatMap((raw, index) => {
    if (!raw.some(cell => String(cell).trim())) return [];
    const r = columns.map((_, i) => String(raw[i] ?? ''));
    const key = r.at(-2), version = r.at(-1), status = r[statusIndex];
    check(key && Number.isFinite(Date.parse(version.slice(0,24))) && options.includes(status),
      'Check ' + title + ' row ' + (index + 2) + ' before continuing.', 409);
    const shared = { name:r[1], id:r[2], key, version, status };
    return [kind === 'jobs'
      ? { ...shared, quantity:r[3], ordered:r[4], workers:names(r[5].split(',')), note:r[7] }
      : { ...shared, expected:r[4], note:r[5] }];
  });
}

function verifyVersion(expected, actual) {
  check(expected === (actual || ''), 'This record changed in Google Sheets. Refresh and review it before saving again.', 409);
}
const newVersion = prior => new Date(Math.max(Date.now(), prior ? Date.parse(prior.slice(0,24)) + 1 : 0)).toISOString() + '/' + crypto.randomUUID();

export function prepare(data, input) {
  check(input && ['jobs', 'stock'].includes(input.kind), 'Choose a job or stock update.');
  const { stock, directory } = attachWork(data);
  const note = field(input.note ?? '', 500, 'the note');
  if (input.kind === 'stock') {
    const id = field(input.id ?? '', 100, 'the item ID');
    const name = field(input.name, 250, 'the product name').replace(/\s+/g,' ');
    check(name, 'Enter a product name.');
    const key = stockKey(id, name);
    const before = stock.get(key)?.[0];
    verifyVersion(input.version, before?.version);
    check(!input.key || input.key === key, 'The selected product has changed.', 409);
    const product = id && data.rows.find(item => item.id === id);
    check(!id || product || before, 'Choose a product from the orders list.');
    const status = input.status;
    check(restock.includes(status), 'Choose a restock status.');
    const expected = status === 'Restocked' ? '' : field(input.expected ?? '', 10, 'the expected date');
    check(!expected || (/^\d{4}-\d\d-\d\d$/.test(expected) && Number.isFinite(Date.parse(expected))
      && new Date(expected).toISOString().slice(0,10) === expected), 'Enter a valid expected date.');
    check(!before || status !== before.status || expected !== before.expected || note, 'Change the status, expected date or note.');
    return [{ key, name:before?.name || product?.name || name, id, status, note, expected, version:newVersion(before?.version) }];
  }

  const { items, mode, workers = [], status } = input;
  check(Array.isArray(items) && items.length > 0 && items.length <= 100, 'Select between 1 and 100 jobs.');
  check(new Set(items.map(item => item?.key)).size === items.length, 'Select each job only once.');
  check(!status || stages.includes(status), 'Choose a valid job status.');
  check(['keep','replace','add','clear'].includes(mode), 'Choose how to assign workers.');
  check(Array.isArray(workers) && workers.length <= 50, 'Choose up to 50 workers per job.');
  const entered = names(workers.map(w => {
    const name = field(w, 80, 'the worker name');
    check(name && !/[,;\r\n]/.test(name), 'Enter separate worker names.');
    return directory.find(d => d.toLowerCase() === name.toLowerCase()) || name;
  }));
  if (mode === 'add' || mode === 'replace') check(entered.length, 'Enter at least one worker name.');
  const byKey = new Map(data.rows.map(r => [r.key, r]));
  const updates = [];
  for (const target of items) {
    const row = byKey.get(target?.key);
    check(row && !row.ambiguous, 'Order is missing or has a duplicate timestamp and item ID. Refresh and check the source.', 409);
    verifyVersion(target.version, row.version);
    const assigned = mode === 'add' ? names([...row.workers,...entered])
      : mode === 'replace' ? entered : mode === 'clear' ? [] : row.workers;
    check(assigned.length <= 50, 'Choose up to 50 workers per job.');
    const changed = assigned.join(', ') !== row.workers.join(', ');
    if (!changed && (!status || status === row.status) && !note) continue;
    updates.push({
      version:newVersion(row.version), key:row.key, name:row.name, id:row.id, quantity:row.units,
      ordered:new Date(row.time).toISOString().slice(0,19).replace('T',' '), workers:assigned,
      status:status || (row.version ? row.status : stages[0]), note
    });
  }
  check(updates.length, 'Choose workers, change a status or add a note.');
  return updates;
}

function prepareOrder(data, input) {
  const id = field(input.id, 100, 'the item ID').replace(/\s+/g,' ');
  const name = field(input.name, 250, 'the product name').replace(/\s+/g,' ');
  check(id && name && name !== '0', 'Enter an item ID and product name.');
  const product = data.catalog?.find(item => item.id === id);
  check(!product || product.name === name, 'This ID belongs to another product. Choose it from the product list.', 409);
  const {units, price, ordered} = input;
  check(Number.isSafeInteger(units) && units > 0, 'Enter a positive whole quantity.');
  check(Number.isFinite(price) && price > 0 && Math.round(price * 100) / 100 === price &&
    Number.isSafeInteger(Math.round(price * 100) * units), 'Enter a positive unit price with up to two decimal places.');
  check(typeof ordered === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(ordered), 'Enter the order date and time.');
  const time = Date.parse(ordered + 'Z');
  check(Number.isFinite(time) && time >= Date.UTC(1900,0,1) && time < Date.UTC(9999,11,31) &&
    new Date(time).toISOString().slice(0,19) === ordered, 'Enter a valid order date and time.');
  const row = {id, name, units, price, time};
  const key = jobKey(row);
  check(!data.rows.some(r => jobKey(r) === key) && !data.jobs.some(e => e.key === key),
    'An order already exists for this item and time. Check Orders before adding another.', 409);
  // Use the normal assignment validation and a fresh history key, even when unassigned.
  const events = prepare({...data,rows:[row]}, {
    kind:'jobs', items:[{key,version:''}], status:input.status ?? stages[0],
    mode:input.workers?.length ? 'replace' : 'clear', workers:input.workers, note:input.note
  });
  return {row, events};
}

function orderRequest(sheetId, row) {
  const cell = value => ({userEnteredValue:typeof value === 'number' ? {numberValue:value} : {stringValue:value}});
  const date = cell(row.time / DAY + 25569);
  date.userEnteredFormat = {numberFormat:{type:'DATE_TIME',pattern:'dd/mm/yyyy hh:mm:ss'}};
  // Match the source's numeric item codes without dropping meaningful leading zeroes.
  const code = /^(0|[1-9]\d{0,14})$/.test(row.id) ? Number(row.id) : row.id;
  const values = [date, ...[code, row.name, row.units, row.price, 'DataValidation'].map(cell)];
  return {appendCells:{sheetId, rows:[{values}], fields:'userEnteredValue,userEnteredFormat.numberFormat'}};
}

export function historyRequest(table, kind, events) {
  return {appendCells:{...table, rows:events.map(event => toCells(kind,event)), fields:'userEnteredValue'}};
}

// Both transports re-read before writing. An order and its initial job history
// are committed together, then checked by key and version without retrying a POST.
export async function saveToSheet(input, read, send) {
  const {data, tables} = await read();
  const adding = input?.kind === 'order';
  const {row, events} = adding ? prepareOrder(data,input) : {events:prepare(data,input)};
  const kind = adding ? 'jobs' : input.kind;
  const requests = [historyRequest(tables[kind],kind,events)];
  if (adding) requests.unshift(orderRequest(tables.order.sheetId,row));
  await send(requests);
  const confirmed = (await read()).data;
  const versions = new Set(confirmed[kind].map(e => e.version));
  if (!events.every(e => versions.has(e.version))) throw new Error('Unconfirmed update');
  if (adding) {
    const matches = confirmed.rows.filter(r => jobKey(r) === events[0].key);
    if (matches.length !== 1 || !['name','units','price'].every(k => matches[0][k] === row[k])) {
      throw new Error('Unconfirmed order');
    }
  }
  return confirmed;
}
