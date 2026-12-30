import { code128 } from './label.js';

export const barcodeStock = {width:76, height:51};
export const maxSheets = 300;
export const maxStickers = maxSheets * 3;
export const barcodeFormats = [
  {id:'3-up',title:'3-up barcode',size:'50 × 25 mm',slots:3,limit:maxStickers,tabs:['Sheet1','Sheet3']},
  {id:'50x75',title:'Large barcode',size:'50 × 75 mm',slots:1,limit:maxSheets,tabs:['Sheet1']}
];
export function barcodeSpec(layout='3-up') {
  const spec = barcodeFormats.find(f=>f.id===layout);
  if (!spec) throw new Error('Select a barcode format.');
  return spec;
}
const px = (mm,dpi=300) => Math.round(mm * dpi / 25.4);
// Both sticker formats use the 50 mm axis for the bars on the ITPP130.
const printDpi = 203;
const labelDots = px(50,printDpi);
const denseSticker = 'Code too long for a 50 mm sticker at 203 dpi.';

export function barcodeProblem(row, layout) {
  const {limit,slots} = barcodeSpec(layout);
  if (!row.name || !row.itemCode || [row.name,row.hindiName,row.itemCode].some(value=>
    /^(#N\/A|#REF!|#DIV\/0!|#VALUE!|#NAME\?|#NUM!|#ERROR!|#NULL!)$/i.test(value) || /[\x00-\x1f]/.test(value))) return 'Check product and item code.';
  if (!/^\d+(\.\d{1,2})?$/.test(row.price) || !Number.isFinite(Number(row.price))) return 'Check MRP.';
  if (!Number.isInteger(row.copies) || row.copies < 1 || row.copies > limit) return 'Use 1–'+limit+' labels.';
  if ([row.name,row.hindiName,row.itemCode,row.price].some(value=>value?.length>160)) return 'Shorten the product details.';
  try {
    const modules = code128(row.itemCode).length;
    if (slots===3 && modules*2 > labelDots) return denseSticker;
    if (slots===1 && 42 / modules < 0.19) return 'Code too long for a 50 mm label.';
  } catch { return 'Check the barcode characters.'; }
  return '';
}

// Each product starts on fresh stock. An incomplete last page has blank slots.
export function barcodePlan(rows, layout='3-up') {
  const {slots,tabs} = barcodeSpec(layout);
  const pages = [];
  for (const row of rows) {
    if (row.tab && !tabs.includes(row.tab)) throw new Error('Check the source sheet for this barcode format.');
    const error = barcodeProblem(row,layout);
    if (error) throw new Error(error);
    for (let left=row.copies; left>0; left-=slots) {
      if (pages.length >= maxSheets) throw new Error('Select up to '+maxSheets+' sheets at a time.');
      pages.push({row,layout,count:Math.min(slots,left)});
    }
  }
  return pages;
}

function canvas(width,height,dpi) {
  const image = document.createElement('canvas');
  image.width = px(width,dpi);
  image.height = px(height,dpi);
  const ctx = image.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0,0,image.width,image.height);
  ctx.fillStyle = '#000';
  return ctx;
}

const font = (size,bold) => (bold?'bold ':'')+size+'px Arial, "Nirmala UI", Mangal, sans-serif';

function text(ctx,value,x,y,size,align,limit,bold=false) {
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  do {
    ctx.font = font(size,bold);
    if (ctx.measureText(value).width <= limit) break;
  } while (--size >= 19);
  if (size < 19) throw new Error('Shorten the text to fit the 50 mm barcode label.');
  ctx.fillText(value,x,y);
}

export function threeUpBarcodeRuns(code,width=labelDots) {
  const pattern = code128(code);
  // Round pairs of modules to whole dots. At half-dot pitches the edges
  // alternate predictably instead of accumulating rounding errors.
  const dots = Math.floor(2 * labelDots / pattern.length) / 2;
  if (dots < 2) throw new Error(denseSticker);
  return barRuns(pattern,width,dots,dots >= 2.5);
}

export function largeBarcodeRuns(code,width=labelDots) {
  // Code 128 already includes ten blank modules at each end, so only
  // the text needs the extra 4 mm margins.
  const pattern = code128(code);
  const available = labelDots / pattern.length;
  const whole = Math.floor(available);
  // Use equal whole-dot modules when they fill most of the label. Otherwise
  // round each edge independently so long codes retain the available width.
  const dots = whole >= available * 0.9 ? whole : available;
  return barRuns(pattern,width,dots,dots >= 3);
}

function barRuns(pattern,width,dots,trim) {
  const pitch = dots * width / labelDots;
  const left = (width - pattern.length * pitch) / 2;
  const edge = i => Math.round(left + i * pitch);
  // Allow one dot for thermal spread per continuous black bar. Never
  // shave individual modules or reduce a narrow bar below two dots.
  const runs = [];
  for (const match of pattern.matchAll(/1+/g)) {
    const start = edge(match.index);
    const length = edge(match.index + match[0].length) - start;
    const reduction = trim && length > 2 ? 1 : 0;
    runs.push([start,length-reduction]);
  }
  return runs;
}

// Wrap at spaces using the actual font width. Shrink a long word as a unit
// so that Devanagari combining marks stay with their letters.
function wrapName(ctx,value,width,characters) {
  const lines = [];
  for (const word of value.trim().split(/\s+/)) {
    const line = lines.at(-1);
    const candidate = line ? line+' '+word : word;
    if (line && candidate.length<=characters && ctx.measureText(candidate).width<=width) {
      lines[lines.length-1] = candidate;
    } else lines.push(word);
  }
  return lines;
}

function largeSticker(row,dpi) {
  const ctx = canvas(50,75,dpi);
  // Keep the text layout in 300 dpi coordinates for both the PNG and the printer.
  ctx.scale(ctx.canvas.width/px(50),ctx.canvas.height/px(75));
  const center = px(50)/2, pad = px(4), inner = px(50)-2*pad;
  const top = px(6), barTop = px(29);
  // Reserve a fixed band for the barcode and its quiet zones, even for long names.
  let size = 48, lines, step;
  for (;size>=26;size-=2) {
    ctx.font = font(size,true);
    lines = wrapName(ctx,row.name,inner,18).map(value=>({value,bold:true}));
    if (row.hindiName) {
      ctx.font = font(size,false);
      lines.push(...wrapName(ctx,row.hindiName,inner,20).map(value=>({value,bold:false})));
    }
    step = Math.ceil(size*1.24);
    if (lines.length*step<=barTop-top-px(2) && lines.every(({value,bold})=>{
      ctx.font = font(size,bold);
      return ctx.measureText(value).width<=inner;
    })) break;
  }
  if (size<26) throw new Error('Shorten the name to fit the 50 × 75 mm label.');
  lines.forEach(({value,bold},i)=>text(ctx,value,center,top+step*(i+0.5),size,'center',inner,bold));
  text(ctx,row.itemCode,center,px(48),36,'center',inner);
  text(ctx,'MRP: ₹'+Number(row.price).toFixed(2),center,px(64),42,'center',inner,true);
  ctx.resetTransform();
  for (const [start,width] of largeBarcodeRuns(row.itemCode,ctx.canvas.width)) {
    ctx.fillRect(start,px(29,dpi),width,px(15,dpi));
  }
  return ctx.canvas;
}

function sticker(row,layout,dpi) {
  if (layout==='50x75') return largeSticker(row,dpi);
  const ctx = canvas(50,25,dpi);
  const w = px(50), pad = px(2), inner = w - 2*pad;
  const scaleY = ctx.canvas.height/px(25);
  ctx.scale(ctx.canvas.width/w,scaleY);
  text(ctx,row.name,w/2,row.hindiName?39:56,30,'center',inner);
  if (row.hindiName) text(ctx,row.hindiName,w/2,80,36,'center',inner);
  text(ctx,row.itemCode,pad,251,27,'left',inner*0.51);
  text(ctx,'MRP: ₹'+Number(row.price).toFixed(2),w-pad,251,33,'right',inner*0.46,true);
  ctx.resetTransform();
  for (const [start,width] of threeUpBarcodeRuns(row.itemCode,ctx.canvas.width)) {
    ctx.fillRect(start,Math.round(112*scaleY),width,Math.round(106*scaleY));
  }
  return ctx.canvas;
}

// Print and PDF use native dots. PNG export requests its own 300 dpi grid.
export function barcodeImage({row,count,layout}, portrait=false, single=false, dpi=single ? 300 : printDpi) {
  const label = sticker(row,layout,dpi);
  if (single) return label;
  const ctx = portrait ? canvas(51,76,dpi) : canvas(76,51,dpi);
  if (layout==='50x75') {
    if (!portrait) { ctx.translate(0,ctx.canvas.height); ctx.rotate(-Math.PI/2); }
    ctx.drawImage(label,Math.round((px(51,dpi)-label.width)/2),Math.round((px(76,dpi)-label.height)/2));
    return ctx.canvas;
  }
  if (portrait) { ctx.translate(ctx.canvas.width,0); ctx.rotate(Math.PI/2); }
  ctx.imageSmoothingEnabled = false;
  const gap = Math.round(2*dpi/300);
  const x = Math.round((px(76,dpi)-3*label.height-2*gap)/2);
  const y = Math.round((px(51,dpi)-label.width)/2);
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

const clean = value => String(value ?? '').trim();
const key = row => row.tab + '/' + row.row;
function parseRow(tab, row, cells, layout) {
  const [name='',hindiName='',itemCode='',price='',qty=''] = cells.map(clean);
  const number = value => /^\d{1,3}(?:,\d\d)*,\d{3}(?:\.\d+)?$/.test(value) ? value.replaceAll(',','') : value;
  const quantity = number(qty);
  const entry = {tab,row,name,hindiName:hindiName || '',itemCode,
    price:number(price.replace(/^₹\s*/,'')),copies:/^\d+(\.0+)?$/.test(quantity) ? Number(quantity) : 0};
  return {...entry,problem:barcodeProblem(entry,layout)};
}

export function checkPending(selected,latest,layout) {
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
  barcodePlan(verified,layout);
  return verified;
}

export function barcodeQueue(metadata,read,batch) {
  async function load(layout) {
    const {tabs} = barcodeSpec(layout);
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
        rows.push({...parseRow(sheet.title,i+2,cells,layout),status:String(cells[6]),sheetId:sheet.sheetId});
      });
    });
    return {rows,skipped};
  }
  async function check(selected,layout) {
    return checkPending(selected,await load(layout),layout);
  }
  async function complete(selected,layout) {
    const verified = await check(selected,layout);
    const response = await batch(verified.map(row=>({findReplace:{
      find:row.status,replacement:'done',matchCase:true,matchEntireCell:true,includeFormulas:false,
      range:{sheetId:row.sheetId,startRowIndex:row.row-1,endRowIndex:row.row,startColumnIndex:6,endColumnIndex:7}
    }})));
    if (!verified.every((_,i)=>response?.replies?.[i]?.findReplace?.occurrencesChanged===1))
      throw new Error('Check pending statuses in Sheets.');
  }
  return {load,check,complete};
}

export function installPending(load, preview, verifyBeforePreview, currentLayout) {
  const $ = id=>document.getElementById(id);
  const dialog = $('pending-labels'), list = $('pending-list'), all = $('pending-all');
  const refresh = $('pending-refresh'), send = $('pending-print'), state = $('pending-state');
  const format = $('pending-format');
  let rows = [];
  let session = 0;
  dialog.addEventListener('close',()=>{ if (!dialog.open) session++; });
  const checks = () => [...list.querySelectorAll('input:not(:disabled)')];
  const chosen = () => checks().filter(c=>c.checked).map(c=>rows[Number(c.value)]);
  function totals() {
    const selected = chosen();
    all.disabled = !checks().length;
    all.checked = !!selected.length && selected.length===checks().length;
    all.indeterminate = !!selected.length && !all.checked;
    const count = selected.reduce((n,r)=>n+r.copies,0);
    const {slots} = barcodeSpec(format.value);
    const pages = selected.reduce((n,r)=>n+Math.ceil(r.copies/slots),0);
    const large = selected.length>100 || pages>maxSheets;
    $('pending-total').textContent = large ? 'Select up to 100 rows and '+maxSheets+' sheets.' :
      count+(count===1?' label':' labels')+' · '+pages+(pages===1?' sheet':' sheets');
    send.disabled = !count || large;
  }
  async function reload() {
    const current = ++session;
    const {id,slots,tabs} = barcodeSpec(format.value);
    $('pending-hint').textContent = (slots===1 ?
      'Print one 50 × 75 mm label per 76 × 51 mm sheet from Sheet1.' :
      'Print three 50 × 25 mm labels per 76 × 51 mm sheet. Each product starts on a new sheet.') +
      ' Selected rows are marked done in column G after printing is confirmed.';
    refresh.disabled = format.disabled = true;
    list.inert = false;
    state.textContent = 'Reading pending rows from Google Sheets…';
    state.dataset.error = 'false';
    list.replaceChildren();
    totals();
    try {
      const result = await load(id);
      if (session!==current) return;
      rows = result.rows;
      state.textContent = rows.length ? rows.length+(rows.length===1?' pending product':' pending products') :
        'No pending labels. Set column G to pending on '+tabs.join(' or ')+', then refresh.';
      if (result.skipped.length) state.textContent += ' Check column headers on '+result.skipped.join(', ')+'.';
      rows.forEach((row,i)=>{
        if (!row.problem) {
          try { sticker(row,id); } catch (error) { row.problem = error.message; }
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
      if (session!==current) return;
      state.dataset.error = 'true';
      state.textContent = 'Could not read pending labels. Check your sheet access and refresh.';
    } finally {
      if (session===current) { refresh.disabled = format.disabled = false; totals(); }
    }
  }
  list.onchange = totals;
  all.onchange = ()=>{ for (const check of checks()) check.checked = all.checked; totals(); };
  $('open-pending').onclick = ()=>{
    format.value = currentLayout() || '3-up';
    dialog.showModal();
    reload();
  };
  format.onchange = refresh.onclick = reload;
  send.onclick = async ()=>{
    const selected = chosen();
    const layout = format.value;
    if (verifyBeforePreview) {
      const current = session;
      send.disabled = refresh.disabled = format.disabled = all.disabled = list.inert = true;
      state.textContent = 'Checking quantities in Google Sheets…';
      try {
        checkPending(selected,await load(layout),layout);
      } catch {
        if (session!==current) return;
        state.dataset.error = 'true';
        state.textContent = 'Could not verify the selection. Refresh and review the pending rows.';
        return;
      } finally {
        if (session===current) {
          refresh.disabled = format.disabled = list.inert = false;
          totals();
        }
      }
      if (!dialog.open || session!==current) return;
    }
    dialog.close();
    preview(selected,layout);
  };
}
