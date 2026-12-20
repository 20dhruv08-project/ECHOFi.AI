import * as db from './lib/db.js';
import { PLATFORMS, ORDER, DEFAULT_ENABLED, isPage } from './lib/platforms.js';
import { relTime } from './lib/text.js';

const $ = (s) => document.querySelector(s);
let counts = {};
let pendingByPlatform = {};
let state = {};
let enabled = DEFAULT_ENABLED;

const mono = (p) => `<span class="mono" style="--pc:${PLATFORMS[p].color}">${PLATFORMS[p].mark}</span>`;

async function loadCounts() {
  const metas = await db.allMeta();
  counts = {};
  pendingByPlatform = {};
  for (const m of metas) {
    counts[m.platform] = (counts[m.platform] || 0) + 1;
    if (isPage(m.platform) && !m.hasBody) pendingByPlatform[m.platform] = (pendingByPlatform[m.platform] || 0) + 1;
  }
  $('#total').textContent = metas.length ? `${metas.length.toLocaleString()} chats in your vault` : 'Every AI chat you have had, in one place';
}

function visible() {
  // enabled assistants, plus any that already have chats saved
  return ORDER.filter((p) => enabled.includes(p) || counts[p]);
}

function render() {
  const rows = visible().map((p) => {
    const s = state[p] || {};
    const running = s.status === 'running';
    const pct = running && s.total ? Math.min(100, Math.round((s.done / s.total) * 100)) : 0;
    let msg = '';
    let cls = '';
    if (running) msg = s.message || 'Syncing...';
    else if (s.status === 'needs-login') {
      msg = `${s.message || 'Log in first.'} <a data-open="${p}">Open ${PLATFORMS[p].name}</a>`;
      cls = 'warn';
    } else if (s.status === 'error') {
      msg = s.message || 'Something went wrong.';
      cls = 'warn';
    } else if (s.lastDone) msg = 'Synced ' + relTime(s.lastDone);
    else msg = 'Not synced yet';
    let extra = '';
    const pend = pendingByPlatform[p] || 0;
    if (pend && !running) {
      extra = `<div class="msg"><a data-deep="${p}">Save ${Math.min(pend, 15)} in full</a> (${pend} title-only)</div>`;
    }
    return `<li class="row" style="--pc:${PLATFORMS[p].color}"><div class="top">${mono(p)}<span class="pname">${PLATFORMS[p].name}</span><span class="count">${(counts[p] || 0).toLocaleString()} ${counts[p] === 1 ? 'chat' : 'chats'}</span></div>
      <div class="msg ${cls}">${msg}</div>${extra}
      ${running ? `<div class="bar ${s.total ? '' : 'indet'}"><i style="width:${pct}%"></i></div>` : ''}</li>`;
  });
  $('#rows').innerHTML = rows.join('');
  const any = ORDER.some((p) => (state[p] || {}).status === 'running');
  $('#sync').disabled = any;
  $('#sync').textContent = any ? 'Syncing...' : 'Sync all chats';
}

async function init() {
  const st = await chrome.storage.local.get(['syncState', 'settings']);
  state = st.syncState || {};
  const set = st.settings || {};
  enabled = Array.isArray(set.enabled) ? set.enabled : DEFAULT_ENABLED;
  $('#auto').checked = set.autoCapture !== false;
  await loadCounts();
  render();
}

$('#sync').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'sync-all' }));
$('#open').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'open-vault' });
  window.close();
});
$('#addMore').addEventListener('click', async () => {
  await chrome.tabs.create({ url: chrome.runtime.getURL('vault.html#assistants') });
  window.close();
});
$('#find').addEventListener('submit', async (e) => {
  e.preventDefault();
  await chrome.runtime.sendMessage({ type: 'open-vault', q: $('#q').value.trim() });
  window.close();
});
$('#auto').addEventListener('change', async (e) => {
  const { settings = {} } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...settings, autoCapture: e.target.checked } });
});
$('#rows').addEventListener('click', (e) => {
  const open = e.target.closest('[data-open]');
  if (open) chrome.tabs.create({ url: PLATFORMS[open.dataset.open].home });
  const deep = e.target.closest('[data-deep]');
  if (deep) chrome.runtime.sendMessage({ type: 'deep-save', platform: deep.dataset.deep, limit: 15 });
});

chrome.storage.onChanged.addListener(async (ch, area) => {
  if (area !== 'local') return;
  if (ch.syncState) state = ch.syncState.newValue || {};
  if (ch.settings) {
    const set = ch.settings.newValue || {};
    enabled = Array.isArray(set.enabled) ? set.enabled : DEFAULT_ENABLED;
  }
  if (ch.dbTick) await loadCounts();
  render();
});

init();
$('#q').focus();
