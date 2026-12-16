import { normalize, orderCatalog } from './model.js';
import { readLabelSheets } from './label.js';
import { barcodeQueue } from './barcode.js';
import { printHistoryStore } from './label-history.js';
import { decode, saveToSheet, schema, WorkError } from './workflow.js';

// The build includes a digest, never the spreadsheet URL or the account used on the local PC.
export async function matchSheet(text, digest) {
  let address;
  try { address = new URL(text.trim()); } catch { return ''; }
  if (address.origin !== 'https://docs.google.com' || address.username || address.password) return '';
  const match = address.pathname.match(/^\/spreadsheets\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)(?:\/|$)/);
  if (!match) return '';
  return await fingerprint(match[1]) === digest ? match[1] : '';
}

async function fingerprint(value) {
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,'0')).join('');
}

export function connectSheet(id, orderDigest, getToken, denied, http = fetch) {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('Check the Google Sheet link.');
  const base = 'https://sheets.googleapis.com/v4/spreadsheets/' + id;
  let link = '';
  async function request(path, write) {
    const token = getToken();
    if (!token) throw new Error('Sign in again to open the sheet.');
    const response = await http(base + path, {
      method:write ? 'POST' : 'GET',
      headers:{Authorization:'Bearer ' + token, ...(write && {'Content-Type':'application/json'})},
      body:write ? JSON.stringify(write) : undefined,
      mode:'cors', redirect:'error', credentials:'omit', cache:'no-store',
      referrerPolicy:'no-referrer', signal:AbortSignal.timeout(20000)
    });
    if (!response.ok) {
      if (response.status === 401 || response.status === 404 || (response.status === 403 && !write)) {
        denied();
        throw new Error(response.status === 401 ? 'Your sign-in expired. Connect again.'
          : 'Google denied access. Check the account, sheet sharing and Google Sheets API settings.');
      }
      if (response.status === 403) throw new Error('Google denied this change. Only editors of this sheet can save updates.');
      if (response.status === 429) throw new Error('Google is temporarily limiting requests. Try again in a minute.');
      throw new Error('Google Sheets could not complete the request. Check your connection and try again.');
    }
    return response.json();
  }

  async function readAll() {
    const {sheets} = await request('?fields=sheets(properties(sheetId,title,gridProperties(rowCount)),tables(tableId,name,range))');
    const tabs = await Promise.all(sheets.map(t => fingerprint(id + ':' + t.properties.sheetId)));
    const source = sheets[tabs.indexOf(orderDigest)];
    if (!source) throw new Error('The order tab is missing.');
    const query = new URLSearchParams({valueRenderOption:'UNFORMATTED_VALUE'});
    const add = (tab, address) => query.append('ranges',"'" + tab.properties.title.replaceAll("'","''") + "'!" + address + tab.properties.gridProperties.rowCount);
    add(source,'A2:E');
    const tables = {order:{sheetId:source.properties.sheetId}};
    for (const [kind, spec] of Object.entries(schema)) {
      const tab = sheets.find(t=> t.properties.title === spec.title);
      const found = tab?.tables?.find(t=>t.name === spec.table);
      if (!found || found.range.sheetId !== tab.properties.sheetId) throw new Error('Check the ' + spec.title + ' table.');
      tables[kind] = {sheetId:tab.properties.sheetId,tableId:found.tableId};
      add(tab,kind === 'jobs' ? 'A1:J' : 'A1:H');
    }
    const master = sheets.find(t => t.properties.title === 'MasterName');
    if (master) add(master,'A1:E');
    const result = await request('/values:batchGet?' + query);
    const [raw,jobs,stock,products] = result.valueRanges.map(r=>r.values || []);
    const data = normalize(raw);
    data.catalog = orderCatalog(data.rows,products);
    if (data.invalidDates.length && !data.rows.length) throw new Error('The order dates could not be read.');
    link = 'https://docs.google.com/spreadsheets/d/' + id + '/edit#gid=' + Number(source.properties.sheetId);
    return {tables, data:{...data,jobs:decode('jobs',jobs),stock:decode('stock',stock),synced:new Date().toISOString()}};
  }

  const sheetAccess = [
    async()=> (await request('?fields=sheets(properties(sheetId,title,gridProperties(rowCount)))')).sheets,
    async (ranges,valueRenderOption='UNFORMATTED_VALUE')=>{
      const query = new URLSearchParams({valueRenderOption});
      for (const range of ranges) query.append('ranges',range);
      return (await request('/values:batchGet?'+query)).valueRanges.map(r=>r.values || []);
    },
    requests=>request(':batchUpdate',{requests})
  ];
  const history = printHistoryStore(...sheetAccess);
  const queue = barcodeQueue(...sheetAccess);
  async function save(input) {
    if (input.kind === 'label-print') return history.confirm(input.record,input.pending,queue);
    let sent = false;
    try {
      return await saveToSheet(input, readAll, requests => {
        sent = true;
        return request(':batchUpdate',{requests});
      });
    } catch (err) {
      if (!sent || err instanceof WorkError || err.message.startsWith('Google denied')) throw err;
      if (input.kind === 'order') throw new Error('Could not confirm this order. Refresh and check Orders before trying again.');
      throw new Error('Could not confirm this save. Refresh and check the history before trying again.');
    }
  }
  async function labels() {
    const {sheets} = await request('?fields=sheets(properties(title,gridProperties(rowCount)))');
    return readLabelSheets(sheets, async ranges => {
      const query = new URLSearchParams({valueRenderOption:'FORMATTED_VALUE'});
      for (const range of ranges) query.append('ranges',range);
      const result = await request('/values:batchGet?' + query);
      return result.valueRanges.map(r => r.values || []);
    });
  }
  return {read:async()=>(await readAll()).data, labels, printHistory:history.list, pendingLabels:queue.load, save, link:()=>link};
}
