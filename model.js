// Sheets returns timestamps as serials in the sheet's wall clock.
// Calendar arithmetic uses UTC to preserve the displayed dates and times.
export const DAY = 86400000;
export const iso = ms => new Date(ms).toISOString().slice(0, 10);
export const shift = (day, delta) => iso(Date.parse(day) + delta * DAY);
export const span = (from, to) => 1 + Math.round((Date.parse(to) - Date.parse(from)) / DAY);

function timestamp(raw) {
  if (typeof raw === 'number' && raw >= 1 && raw < 2958465) {
    const seconds = Math.min(86399, Math.round(86400 * (raw % 1)));
    return (Math.floor(raw) - 25569) * DAY + seconds * 1000;
  }
  const text = String(raw).trim();
  const match = text.match(/^(\d\d?)\/(\d\d?)\/(\d{4})(.*)$/);
  const date = match ? [match[3], match[1].padStart(2, '0'), match[2].padStart(2, '0')].join('-') + match[4] : text;
  if (!/^\d{4}-\d\d-\d\d(?:[ T]\d\d?:\d\d(?::\d\d)?)?$/.test(date)) return NaN;
  const value = Date.parse(date + 'Z');
  return Number.isFinite(value) && iso(value) === date.slice(0, 10) ? value : NaN;
}

const clean = value => String(value ?? '').trim().replace(/\s+/g, ' ');
function number(raw) {
  const value = clean(raw).replace(/^₹\s*/, '').replaceAll(',', '');
  return value && Number.isFinite(Number(value)) ? Number(value) : null;
}

// MasterName supplies the current name and MRP. Keep previously ordered items
// searchable even if the catalog is absent or a product was discontinued.
export function orderCatalog(rows, master = []) {
  const byId = new Map();
  for (const {id, name, price, inferred} of rows) {
    if (!id || (inferred && name === 'Unnamed product')) continue;
    const item = byId.get(id);
    if (!item) byId.set(id, {id, name, price:price > 0 ? price : null});
    else if (!item.price && price > 0) item.price = price;
  }
  const header = master[0]?.map(v => clean(v).toLowerCase());
  if (header?.[0] === 'itemcode' && header[1] === 'name' && header[4] === 'defaultmrp') {
    for (const [code, label,, variant, mrp] of master.slice(1)) {
      const id = clean(code), name = clean(label), price = number(mrp);
      if (!id || !name || name === '0') continue;
      const pack = clean(variant);
      byId.set(id, {id, name, price:price > 0 ? price : byId.get(id)?.price ?? null,
        ...(price > 0 && {mrp:price}), ...(pack && {pack})});
    }
  }
  return [...byId.values()];
}

export function normalize(values) {
  const rows = [], names = new Map(), invalidDates = [];
  values.forEach((cells, index) => {
    if (!cells.some(cell => clean(cell))) return;
    const row = index + 2;
    const [date, code, label, quantity, unitPrice] = cells;
    const time = timestamp(date);
    if (!Number.isFinite(time)) {
      invalidDates.push(row);
      return;
    }
    const id = clean(code);
    const name = clean(label) === '0' ? '' : clean(label);
    if (name && id) names.set(id, name);
    const units = number(quantity);
    const price = number(unitPrice) || null;
    const value = units === null || price === null ? null : Math.round(units * price * 100) / 100;
    rows.push({ row, time, day: iso(time), id, name, units, price, value });
  });
  for (const item of rows) {
    if (!item.name) {
      item.name = names.get(item.id) || 'Unnamed product';
      item.inferred = true;
    }
  }
  rows.sort((a, b) => b.time - a.time || b.row - a.row);
  return { rows, invalidDates };
}

export const between = (rows, from, to) => rows.filter(item => item.day >= from && item.day <= to);
export const needsReview = item => item.units === null || item.price === null || !item.id;
export const productKey = item => item.id || item.name;

export function summarize(rows) {
  const products = new Map();
  let units = 0, value = 0, issues = 0;
  for (const item of rows) {
    const key = productKey(item);
    if (!products.has(key)) {
      const { name, id, day, time } = item;
      products.set(key, { name, id, day, time, units: 0, value: 0, lines: 0, issues: 0 });
    }
    const product = products.get(key);
    product.lines++;
    product.units += item.units ?? 0;
    product.value += item.value ?? 0;
    units += item.units ?? 0;
    value += item.value ?? 0;
    if (needsReview(item)) { product.issues++; issues++; }
  }
  const ranked = [...products.values()].sort((a, b) => b.units - a.units || b.value - a.value);
  return { lines: rows.length, units, value, count: products.size, products: ranked, issues };
}

export function series(rows, from, to) {
  const days = span(from, to);
  const hours = days === 1;
  const step = hours ? DAY / 24 : DAY * Math.ceil(days / 60);
  const start = Date.parse(from);
  const buckets = Array.from({ length: Math.ceil(days * DAY / step) }, () => []);
  for (const item of rows) {
    const i = Math.floor((item.time - start) / step);
    if (item.day <= to && buckets[i]) buckets[i].push(item);
  }
  return buckets.map((group, i) => ({
    ...summarize(group), start: start + step * i,
    end: Math.min(Date.parse(to) + DAY, start + step * (i + 1)) - 1, hours
  }));
}

export function asCSV(rows) {
  const quote = value => {
    let cell = String(value ?? '');
    if (typeof value === 'string' && /^[\s]*[=+@-]/.test(cell)) cell = "'" + cell;
    return '"' + cell.replaceAll('"', '""') + '"';
  };
  return '\ufeff' + rows.map(row => row.map(quote).join(',')).join('\r\n');
}
