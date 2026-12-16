import { code128 } from './label.js';

export const barcodeStock = {width:76, height:51};
export const maxSheets = 300;
export const maxStickers = maxSheets * 3;
const px = mm => Math.round(mm * 300 / 25.4);

export function barcodeProblem(row) {
  if (!row.name || !row.itemCode || [row.name,row.hindiName,row.itemCode].some(value=>
    /^(#N\/A|#REF!|#DIV\/0!|#VALUE!|#NAME\?|#NUM!|#ERROR!|#NULL!)$/i.test(value) || /[\x00-\x1f]/.test(value))) return 'Check product and item code.';
  if (!/^\d+(\.\d{1,2})?$/.test(row.price) || !Number.isFinite(Number(row.price))) return 'Check MRP.';
  if (!Number.isInteger(row.copies) || row.copies < 1 || row.copies > maxStickers) return 'Use 1–'+maxStickers+' labels.';
  if ([row.name,row.hindiName,row.itemCode,row.price].some(value=>value?.length>160)) return 'Shorten the product details.';
  try {
    if (46 / code128(row.itemCode).length < 0.19) return 'Code too long for a 50 mm label.';
  } catch { return 'Check the barcode characters.'; }
  return '';
}

// Each product starts on fresh stock. An incomplete last page has blank slots.
export function barcodePlan(rows) {
  const pages = [];
  for (const row of rows) {
    const error = barcodeProblem(row);
    if (error) throw new Error(error);
    for (let left=row.copies; left>0; left-=3) {
      if (pages.length >= maxSheets) throw new Error('Select up to '+maxSheets+' sheets at a time.');
      pages.push({row, count:Math.min(3,left)});
    }
  }
  return pages;
}

function canvas(width,height) {
  const image = document.createElement('canvas');
  image.width = px(width);
  image.height = px(height);
  const ctx = image.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0,0,image.width,image.height);
  ctx.fillStyle = '#000';
  return ctx;
}

function sticker(row) {
  const ctx = canvas(50,25);
  const w = ctx.canvas.width, pad = px(2), inner = w - 2*pad;
  function text(value,x,y,size,align,limit,bold=false) {
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    do {
      ctx.font = (bold?'bold ':'')+size+'px Arial, "Nirmala UI", Mangal, sans-serif';
      if (ctx.measureText(value).width <= limit) break;
    } while (--size >= 19);
    if (size < 19) throw new Error('Shorten the text to fit the 50 mm barcode label.');
    ctx.fillText(value,x,y);
  }
  text(row.name,w/2,row.hindiName?39:56,30,'center',inner);
  if (row.hindiName) text(row.hindiName,w/2,80,36,'center',inner);
  const bars = code128(row.itemCode);
  const unit = inner/bars.length;
  for (let i=0;i<bars.length;i++) {
    if (bars[i]==='1') ctx.fillRect(pad+Math.round(i*unit),112,Math.round((i+1)*unit)-Math.round(i*unit),106);
  }
  text(row.itemCode,pad,251,27,'left',inner*0.51);
  text('MRP: ₹'+Number(row.price).toFixed(2),w-pad,251,33,'right',inner*0.46,true);
  return ctx.canvas;
}

// Render directly in 300 dpi printer coordinates, with 2 px cut lines.
export function barcodeImage({row,count}, portrait=false, single=false) {
  const label = sticker(row);
  if (single) return label;
  const ctx = portrait ? canvas(51,76) : canvas(76,51);
  if (portrait) { ctx.translate(ctx.canvas.width,0); ctx.rotate(Math.PI/2); }
  const gap = 2;
  const x = Math.round((px(76)-3*label.height-2*gap)/2);
  const y = Math.round((px(51)-label.width)/2);
  for (let i=0;i<3;i++) {
    const left = x + i*(label.height+gap);
    if (i<count) {
      ctx.save();
      ctx.translate(left,y+label.width);
      ctx.rotate(-Math.PI/2);
      ctx.drawImage(label,0,0);
      ctx.restore();
    }
    if (i<2) ctx.fillRect(left+label.height,y,gap,label.width);
  }
  return ctx.canvas;
}

const tabs = ['Sheet1','Sheet3'];
const clean = value => String(value ?? '').trim();
const key = row => row.tab + '/' + row.row;
function parseRow(tab, row, cells) {
  const [name='',hindiName='',itemCode='',price='',qty=''] = cells.map(clean);
  const number = value => /^\d{1,3}(?:,\d\d)*,\d{3}(?:\.\d+)?$/.test(value) ? value.replaceAll(',','') : value;
  const quantity = number(qty);
  const entry = {tab,row,name,hindiName:hindiName || '',itemCode,
    price:number(price.replace(/^₹\s*/,'')),copies:/^\d+(\.0+)?$/.test(quantity) ? Number(quantity) : 0};
  return {...entry,problem:barcodeProblem(entry)};
}

export function checkPending(selected,latest) {
  if (!Array.isArray(selected) || !selected.length || selected.length>100 ||
      new Set(selected.map(key)).size!==selected.length) throw new Error('Select 1–100 different products.');
  const current = new Map(latest.rows.map(r=>[key(r),r]));
  const verified = selected.map(row=>{
    const actual = current.get(key(row));
    if (!actual || actual.problem || ['tab','row','sheetId','name','hindiName','itemCode','price','copies'].some(k=>row[k]!==actual[k])) {
      throw new Error('The pending list changed. Refresh and review it before printing.');
    }
    return actual;
  });
  barcodePlan(verified);
  return verified;
}

export function barcodeQueue(metadata,read,batch) {
  async function load() {
    const book = await metadata();
    const sheets = tabs.map(title=>book.find(t=>t.properties.title===title)?.properties).filter(Boolean);
    if (!sheets.length) throw new Error('Barcode sheet missing.');
    const data = await read(sheets.map(s=>"'"+s.title+"'!A1:G"+s.gridProperties.rowCount),'FORMATTED_VALUE');
    const rows = [], skipped = [];
    sheets.forEach((sheet,index)=>{
      const [header=[],...items] = data[index];
      const h = header.map(v=>clean(v).toLowerCase().replace(/\s/g,''));
      if (!['name','productname'].includes(h[0]) || !['itemcode','barcode'].includes(h[2]) ||
          !['defaultmrp','mrp'].includes(h[3]) || !['quantity','qty'].includes(h[4]) || !['done','status'].includes(h[6])) {
        skipped.push(sheet.title);
        return;
      }
      items.forEach((cells,i)=>{
        if (clean(cells[6]).toLowerCase() !== 'pending') return;
        rows.push({...parseRow(sheet.title,i+2,cells),status:String(cells[6]),sheetId:sheet.sheetId});
      });
    });
    return {rows,skipped};
  }
  async function check(selected) {
    return checkPending(selected,await load());
  }
  async function complete(selected) {
    const verified = await check(selected);
    const response = await batch(verified.map(row=>({findReplace:{
      find:row.status,replacement:'done',matchCase:true,matchEntireCell:true,includeFormulas:false,
      range:{sheetId:row.sheetId,startRowIndex:row.row-1,endRowIndex:row.row,startColumnIndex:6,endColumnIndex:7}
    }})));
    if (!verified.every((_,i)=>response?.replies?.[i]?.findReplace?.occurrencesChanged===1))
      throw new Error('Check pending statuses in Sheets.');
  }
  return {load,check,complete};
}

export function installPending(load, preview, verifyBeforePreview) {
  const $ = id=>document.getElementById(id);
  const dialog = $('pending-labels'), list = $('pending-list'), all = $('pending-all');
  const refresh = $('pending-refresh'), send = $('pending-print'), state = $('pending-state');
  let rows = [];
  let session = 0;
  dialog.addEventListener('close',()=>{ session++; });
  const checks = () => [...list.querySelectorAll('input:not(:disabled)')];
  const chosen = () => checks().filter(c=>c.checked).map(c=>rows[Number(c.value)]);
  function totals() {
    const selected = chosen();
    all.disabled = !checks().length;
    all.checked = !!selected.length && selected.length===checks().length;
    all.indeterminate = !!selected.length && !all.checked;
    const count = selected.reduce((n,r)=>n+r.copies,0);
    const pages = selected.reduce((n,r)=>n+Math.ceil(r.copies/3),0);
    const large = selected.length>100 || pages>maxSheets;
    $('pending-total').textContent = large ? 'Select up to 100 rows and '+maxSheets+' sheets.' :
      count+(count===1?' label':' labels')+' · '+pages+(pages===1?' sheet':' sheets');
    send.disabled = !count || large;
  }
  async function reload() {
    if (refresh.disabled) return;
    refresh.disabled = true;
    state.textContent = 'Reading pending rows from Google Sheets…';
    state.dataset.error = 'false';
    list.replaceChildren();
    totals();
    try {
      const result = await load();
      rows = result.rows;
      state.textContent = rows.length ? rows.length+(rows.length===1?' pending product':' pending products') :
        'No pending labels. Set column G to pending on Sheet1 or Sheet3, then refresh.';
      if (result.skipped.length) state.textContent += ' Check column headers on '+result.skipped.join(', ')+'.';
      rows.forEach((row,i)=>{
        if (!row.problem) {
          try { sticker(row); } catch (error) { row.problem = error.message; }
        }
        const label = document.createElement('label'), check = document.createElement('input');
        check.type = 'checkbox';
        check.value = i;
        check.disabled = !!row.problem;
        check.checked = !row.problem;
        const info = document.createElement('span'), detail = document.createElement('small');
        info.textContent = row.name + (row.hindiName ? ' · '+row.hindiName : '');
        detail.textContent = row.tab+' · Row '+row.row+' · '+row.itemCode+' · ₹'+row.price;
        info.append(detail);
        if (row.problem) {
          const problem = document.createElement('small');
          problem.dataset.error = 'true';
          problem.textContent = row.problem;
          info.append(problem);
        }
        const qty = document.createElement('b');
        qty.textContent = row.copies + (row.copies===1?' label':' labels');
        label.append(check,info,qty);
        list.append(label);
      });
    } catch {
      state.dataset.error = 'true';
      state.textContent = 'Could not read pending labels. Check your sheet access and refresh.';
    } finally { refresh.disabled = false; totals(); }
  }
  list.onchange = totals;
  all.onchange = ()=>{ for (const check of checks()) check.checked = all.checked; totals(); };
  $('open-pending').onclick = ()=>{ dialog.showModal(); reload(); };
  refresh.onclick = reload;
  send.onclick = async ()=>{
    const selected = chosen();
    if (verifyBeforePreview) {
      const current = session;
      send.disabled = refresh.disabled = all.disabled = list.inert = true;
      state.textContent = 'Checking quantities in Google Sheets…';
      try {
        checkPending(selected,await load());
      } catch {
        state.dataset.error = 'true';
        state.textContent = 'Could not verify the selection. Refresh and review the pending rows.';
        return;
      } finally {
        refresh.disabled = list.inert = false;
        totals();
      }
      if (!dialog.open || session!==current) return;
    }
    dialog.close();
    preview(selected);
  };
}
