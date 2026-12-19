export const stages = ['Not started', 'Under manufacturing', 'Under packaging', 'Ready to deliver', 'Completed'];
export const restock = ['Out of stock', 'Ordered', 'Partially restocked', 'Restocked'];
export const jobKey = item => item.time + ':' + item.id;
export const normalized = name => name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
export const stockKey = (id, name) => id ? 'item:' + id : 'name:' + normalized(name);
export const isShortage = item => Boolean(item && item.status !== 'Restocked');

// Multiple jobs can share one stock record. Preserve the same keys used on the Stock tab.
export function stockProducts(items) {
  const products = new Map();
  for (const item of items) {
    const key = stockKey(item.id,item.name);
    if (!products.has(key)) products.set(key,item);
  }
  return [...products.values()];
}

export function stockDefaults(current, reporting) {
  const newShortage = !current || (reporting && !isShortage(current));
  return {
    status:newShortage ? 'Out of stock' : current.status,
    expected:newShortage ? '' : current.expected,
    title:newShortage ? 'Report shortage' : 'Update stock'
  };
}

export function names(list) {
  const seen = new Map();
  for (const part of list) {
    const name = part.trim().replace(/\s+/g, ' ');
    if (name && !seen.has(normalized(name))) seen.set(normalized(name), name);
  }
  return [...seen.values()];
}

export function histories(events = []) {
  const byKey = new Map();
  for (const event of events) {
    if (!byKey.has(event.key)) byKey.set(event.key, []);
    byKey.get(event.key).push(event);
  }
  for (const history of byKey.values()) history.sort((a, b) => b.version.localeCompare(a.version));
  return byKey;
}

export function attachWork(data) {
  const work = histories(data.jobs);
  const stock = histories(data.stock);
  const counts = new Map();
  for (const row of data.rows) counts.set(jobKey(row), (counts.get(jobKey(row)) || 0) + 1);
  for (const row of data.rows) {
    const key = jobKey(row);
    const ambiguous = counts.get(key) > 1;
    const latest = ambiguous ? undefined : work.get(key)?.[0];
    // A shortage fills an unset status only while the product is waiting for stock.
    const product = stock.get(stockKey(row.id,row.name))?.[0];
    Object.assign(row, {
      key, ambiguous, version: latest?.version || '',
      workers: latest?.workers || [], status: latest?.status || (isShortage(product) ? 'Shortage' : 'No status')
    });
  }
  return { work, stock, directory: names((data.jobs || []).flatMap(j => j.workers)).sort((a,b) => a.localeCompare(b)) };
}
