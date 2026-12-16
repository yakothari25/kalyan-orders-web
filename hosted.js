import { connectSheet, matchSheet } from './store.js';
import { clientId, sheetDigest, orderDigest } from './config.js';

const $ = selector => document.querySelector(selector);
const editScope = 'https://www.googleapis.com/auth/spreadsheets';
const viewScope = editScope + '.readonly';
let db, token = '', writable = false, deadline = 0, sessionTimer;
let active = false, signing = false;
const hideApp = hidden => {
  for (const selector of ['header','#main','.skip']) $(selector).hidden = hidden;
  $('#connect').hidden = !hidden;
};
function endSession() {
  clearTimeout(sessionTimer);
  const reload = active;
  active = false;
  db = undefined;
  token = '';
  deadline = 0;
  writable = false;
  hideApp(true);
  if (reload) {
    document.querySelectorAll('dialog[open]').forEach(dialog=>dialog.close());
    document.body.replaceChildren();
    location.reload();
  }
}

// Use a short-lived user token. There is no token in URLs, browser storage or cookies.
function authorize(write) {
  if (!window.google?.accounts?.oauth2) throw new Error('Google sign-in could not load. Allow accounts.google.com and reload this page.');
  const scope = write ? editScope : viewScope;
  return new Promise((resolve,reject) => {
    const auth = google.accounts.oauth2.initTokenClient({
      client_id: clientId, scope, include_granted_scopes:false,
      error_callback: () => reject(new Error('Google sign-in was closed or blocked. Allow the popup and try again.')),
      callback: result => {
        if (result.error || !result.access_token || !google.accounts.oauth2.hasGrantedAllScopes(result,scope)) {
          reject(new Error('Permission was not granted. Check your Google account and try again.'));
          return;
        }
        const lifetime = Number(result.expires_in);
        if (!(lifetime > 30)) { reject(new Error('Please reconnect your Google account.')); return; }
        token = result.access_token;
        writable = write;
        deadline = Date.now() + (lifetime-20)*1000;
        clearTimeout(sessionTimer);
        sessionTimer = setTimeout(endSession, deadline-Date.now());
        resolve();
      }
    });
    auth.requestAccessToken({prompt:write ? '' : 'select_account'});
  });
}

export function connected() {
  if (active && Date.now() >= deadline) endSession();
  return active;
}
export function read() {
  if (!connected()) throw new Error('Sign in again.');
  return db.read();
}
export function labels() {
  if (!connected()) throw new Error('Sign in again.');
  return db.labels();
}
export function pendingLabels(layout) {
  if (!connected()) throw new Error('Sign in again.');
  return db.pendingLabels(layout);
}
export function printHistory() {
  if (!connected()) throw new Error('Sign in again.');
  return db.printHistory();
}
export async function save(payload) {
  if (!connected()) throw new Error('Sign in again.');
  if (!writable) await authorize(true);
  return db.save(payload);
}
export function start(adopt) {
  hideApp(true);
  const field = $('#sheet-url'), submit = $('#google-login'), message = $('#connect-message');
  let allowedId = '';
  const status = text => { message.hidden = !text; message.textContent = text; };
  if (window.top !== window.self) {
    $('#login-form').hidden = true;
    status('Open this website in its own tab to sign in.');
    return;
  }
  const sdk = document.createElement('script');
  sdk.async = true;
  sdk.src = 'https://accounts.google.com/gsi/client';
  sdk.onerror = () => status('Could not reach Google sign-in. Check your connection and reload.');
  document.head.append(sdk);
  async function validate() {
    submit.disabled = true;
    allowedId = '';
    const raw = field.value;
    const id = await matchSheet(raw,sheetDigest);
    if (field.value !== raw) return;
    allowedId = id;
    status(raw.trim() && !id ? 'Use the original Google Sheets link for the Kalyan order workbook.' : '');
    submit.disabled = !id || signing;
  }
  field.addEventListener('input',validate);
  $('#login-form').onsubmit = async event => {
    event.preventDefault();
    if (!allowedId || signing) return;
    signing = true;
    field.disabled = submit.disabled = true;
    try {
      status('Waiting for Google sign-in…');
      await authorize(false);
      status('Reading your order sheet…');
      db = connectSheet(allowedId, orderDigest, () => Date.now() < deadline ? token : '',endSession);
      const result = await db.read();
      $('.source').href = db.link();
      active = true;
      field.value = '';
      allowedId = '';
      hideApp(false);
      adopt(result);
      status('');
    } catch (err) {
      endSession();
      status(err instanceof TypeError ? 'Google Sheets could not be reached. Check the connection and try again.' : err.message);
    } finally {
      signing = false;
      field.disabled = false;
      submit.disabled = !allowedId;
    }
  };
  $('#sign-out').onclick = endSession;
  window.addEventListener('pageshow', e => { if (e.persisted) endSession(); });
  window.addEventListener('pagehide', () => { token = ''; hideApp(true); });
  validate();
}
