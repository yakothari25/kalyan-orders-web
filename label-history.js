import { barcodeFormats, barcodeStock } from './barcode.js';

// Only printed product details are shared. Keep the rest of the form and CSVs local.
export const historyTitle = 'Label Print History';
const columns = [
  ['time','Recorded (IST)',180], ['name','Product',255], ['itemCode','Item code',125],
  ['batch','Batch',120], ['copies','Copies',85], ['weight','Pack size',105],
  ['price','MRP (₹)',95], ['manufactured','Manufactured',130], ['useBy','Use by',120],
  ['source','Source',125], ['printer','Printer',180], ['orientation','Orientation',120],
  ['width','Width (mm)',115], ['height','Height (mm)',115], ['id','Print ID',325]
];

export function historyFormat(row) {
  return barcodeFormats.find(f=>row?.source==='Desktop · '+f.id || row?.source==='Browser · '+f.id);
}

export function printRecord(values, {copies, printer, orientation, width, height, layout}, now = new Date()) {
  const time = new Date(now.getTime()+19800000).toISOString().slice(0,19).replace('T',' ');
  const field = key => String(values[key] ?? '').trim();
  const landscape = orientation === 'landscape';
  const rotate = printer && landscape !== (width > height);
  const record = {
    id:crypto.randomUUID(), time, name:field('name'), itemCode:field('itemCode'), batch:field('batch'),
    copies, weight:field('weight'), price:field('price'), manufactured:field('manufactured'), useBy:field('useBy'),
    source:(printer ? 'Desktop' : 'Browser') + (layout ? ' · '+layout : ''), printer:printer || '',
    orientation:printer ? (landscape ? 'Landscape' : 'Portrait') : '',
    width:rotate ? height : width, height:rotate ? width : height
  };
  if (!valid(record)) throw new Error('Invalid label print record.');
  return record;
}

function valid(row) {
  const format = historyFormat(row);
  const suffix = format ? ' · '+format.id : '';
  return row && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(row.id) && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(row.time) &&
    Number.isFinite(Date.parse(row.time.replace(' ','T')+'+05:30')) &&
    row.name && row.itemCode && row.price &&
    (format ? Math.min(row.width,row.height)===barcodeStock.height && Math.max(row.width,row.height)===barcodeStock.width :
      row.batch && row.weight && [row.manufactured,row.useBy].every(date=>/^\d{4}-\d\d-\d\d$/.test(date))) &&
    ((row.source === 'Desktop'+suffix && row.printer && ['Landscape','Portrait'].includes(row.orientation)) ||
     (row.source === 'Browser'+suffix && !row.printer && !row.orientation)) &&
    Number.isInteger(row.copies) && row.copies >= 1 && row.copies <= (format?.limit ?? 100) &&
    [row.width,row.height].every(n => Number.isFinite(n) && n>=30 && n<=200) &&
    columns.every(([key]) => ['copies','width','height'].includes(key) ||
      (typeof row[key] === 'string' && row[key].length <= 500 && !/[\x00-\x1f]/.test(row[key])));
}

const rowData = values => ({values:values.map(value=>({
  userEnteredValue:typeof value === 'number' ? {numberValue:value} : {stringValue:value}
}))});
const header = columns.map(([,title])=>title);
function checkHeader(cells) {
  if (!header.every((value,i)=>cells?.[i]===value)) throw new Error('Check the Label Print History headers.');
}

function createSheet(sheetId, rows) {
  const gridProperties = {rowCount:Math.max(500,rows.length+1),columnCount:columns.length,frozenRowCount:1};
  const heading = rowData(header);
  for (const cell of heading.values) cell.userEnteredFormat = {
    backgroundColor:{red:0.03,green:0.39,blue:0.29},
    textFormat:{bold:true,foregroundColor:{red:1,green:1,blue:1}}
  };
  return [
    {addSheet:{properties:{sheetId,title:historyTitle,gridProperties}}},
    {updateCells:{start:{sheetId,rowIndex:0,columnIndex:0},rows:[heading,...rows],fields:'userEnteredValue,userEnteredFormat'}},
    ...columns.map(([, ,pixelSize],i)=>({updateDimensionProperties:{
      range:{sheetId,dimension:'COLUMNS',startIndex:i,endIndex:i+1},properties:{pixelSize},fields:'pixelSize'
    }}))
  ];
}

// History is read on demand, independently of the orders and catalog refreshes.
export function printHistoryStore(metadata, readRanges, batch) {
  const tab = async () => (await metadata()).find(s=>s.properties.title===historyTitle)?.properties;
  const range = cells => "'" + historyTitle + "'!" + cells;
  async function list() {
    const sheet = await tab();
    if (!sheet) return {entries:[]};
    const [values] = await readRanges([range('A1:O'+sheet.gridProperties.rowCount)]);
    checkHeader(values[0]);
    const entries = new Map();
    let skipped = 0;
    for (const cells of values.slice(1)) {
      if (!cells.some(v=>String(v??'').trim())) continue;
      const entry = Object.fromEntries(columns.map(([key],i)=>[key,
        ['copies','width','height'].includes(key) ? Number(cells[i]) : String(cells[i]??'')]));
      if (!valid(entry)) { skipped++; continue; }
      entries.set(entry.id,entry);
    }
    return {entries:[...entries.values()].reverse(),skipped};
  }
  async function append(records) {
    if (!records.length || !records.every(valid)) throw new Error('Invalid label print record.');
    const pending = new Map(records.map(record=>[record.id,record]));
    const sheet = await tab();
    if (sheet) {
      // A timeout after a successful append must not duplicate a job on retry.
      const [head,ids] = await readRanges([range('A1:O1'),range('O1:O'+sheet.gridProperties.rowCount)]);
      checkHeader(head[0]);
      for (const [id] of ids) pending.delete(id);
    }
    if (!pending.size) return;
    const rows = [...pending.values()].map(entry=>rowData(columns.map(([key])=>entry[key])));
    if (!sheet) {
      // Create the tab and its first entries atomically. Never replace an existing tab.
      const id = crypto.getRandomValues(new Uint32Array(1))[0] >>> 1;
      await batch(createSheet(id,rows));
    } else {
      await batch([{appendCells:{sheetId:sheet.sheetId,rows,fields:'userEnteredValue'}}]);
    }
  }
  async function confirm(record, pending, queue) {
    const rows = Array.isArray(record) ? record : [record];
    const format = historyFormat(rows[0]);
    const source = format ? 'Browser · '+format.id : 'Browser';
    if (!rows.length || rows.length>100 || rows.some(r=>r?.source!==source))
      throw new Error('Expected a browser print confirmation.');
    if (pending && (!format || !queue || pending.length!==rows.length || rows.some((r,i)=>!format.tabs.includes(pending[i]?.tab) ||
      ['name','itemCode','price','copies'].some(k=>r[k]!==pending[i][k])))) throw new Error('Incorrect pending labels.');
    await append(rows);
    if (pending) {
      try { await queue.complete(pending,format.id); }
      catch { return {ok:true,queueError:true}; }
    }
    return {ok:true};
  }
  return {list,append,confirm};
}

export function filterPrintHistory(entries, query, day) {
  const terms = query.toLowerCase().trim().split(/\s+/);
  return entries.filter(entry=>{
    if (day && entry.time.slice(0,10)!==day) return false;
    const fields = [entry.name,entry.itemCode,entry.batch,entry.weight,entry.source,entry.printer,historyFormat(entry)?.title].join(' ').toLowerCase();
    return terms.every(term=>fields.includes(term));
  }).sort((a,b)=>b.time.localeCompare(a.time));
}
