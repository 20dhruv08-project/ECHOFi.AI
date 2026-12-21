// Coordinates syncing, stores chats sent by the site scripts, and opens the vault.
import * as db from './lib/db.js';
import { keywordsOf } from './lib/text.js';
import { reconcileGone } from './lib/sync.js';

import { PLATFORMS, DEFAULT_ENABLED, isPage } from './lib/platforms.js';

const SITES = PLATFORMS;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const VAULT = () => chrome.runtime.getURL('vault.html');

// ---- sync state (shown live in the popup and the vault) ----
let stateQueue = Promise.resolve();
function patchState(platform, patch) {
  stateQueue = stateQueue
    .then(async () => {
      const { syncState = {} } = await chrome.storage.local.get('syncState');
      syncState[platform] = { ...(syncState[platform] || {}), ...patch, at: Date.now() };
      await chrome.storage.local.set({ syncState });
    })
    .catch(() => {});
  return stateQueue;
}

async function createdTabs() {
  const { createdTabs = {} } = await chrome.storage.session.get('createdTabs');
  return createdTabs;
}
async function setCreated(platform, tabId) {
  const c = await createdTabs();
  if (tabId == null) delete c[platform];
  else c[platform] = tabId;
  await chrome.storage.session.set({ createdTabs: c });
}

function waitComplete(tabId, ms = 30000) {
  return new Promise((resolve) => {
    const to = setTimeout(done, ms);
    function done() {
      clearTimeout(to);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }
    function listener(id, info) {
      if (id === tabId && info.status === 'complete') done();
    }
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then((t) => t.status === 'complete' && done()).catch(done);
  });
}

async function enabledList() {
  const { settings = {} } = await chrome.storage.local.get('settings');
  const list = Array.isArray(settings.enabled) ? settings.enabled : DEFAULT_ENABLED;
  return list.filter((p) => SITES[p]);
}
// Seeing a chat from an assistant you use is enough to switch it on.
async function ensureEnabled(platforms) {
  const { settings = {} } = await chrome.storage.local.get('settings');
  const list = Array.isArray(settings.enabled) ? settings.enabled : [...DEFAULT_ENABLED];
  const add = [...new Set(platforms)].filter((p) => SITES[p] && !list.includes(p));
  if (add.length) await chrome.storage.local.set({ settings: { ...settings, enabled: [...list, ...add] } });
}

async function ensureTab(platform, allowCreate = true) {
  const tabs = await chrome.tabs.query({ url: SITES[platform].match });
  if (tabs.length) return { tab: tabs.find((t) => t.status === 'complete') || tabs[0], created: false };
  if (!allowCreate) return null;
  const tab = await chrome.tabs.create({ url: SITES[platform].home, active: false });
  await waitComplete(tab.id);
  await sleep(2000);
  return { tab, created: true };
}

async function ensureScript(tabId, platform) {
  try {
    const r = await chrome.tabs.sendMessage(tabId, { type: 'echofi:ping' });
    if (r && r.ok) return;
  } catch (e) {}
  await chrome.scripting.executeScript({ target: { tabId }, files: SITES[platform].files });
  await sleep(400);
}

async function syncPlatform(platform, { allowCreate = true } = {}) {
  const { syncState = {} } = await chrome.storage.local.get('syncState');
  const cur = syncState[platform];
  if (cur && cur.status === 'running' && Date.now() - (cur.at || 0) < 120000) return;
  await patchState(platform, { status: 'running', done: 0, total: 0, deep: false, message: 'Opening ' + SITES[platform].name + '...' });
  try {
    const got = await ensureTab(platform, allowCreate);
    if (!got) return patchState(platform, { status: 'idle', message: '' });
    if (got.created) await setCreated(platform, got.tab.id);
    await ensureScript(got.tab.id, platform);
    await chrome.tabs.sendMessage(got.tab.id, { type: 'echofi:sync' });
  } catch (e) {
    await patchState(platform, { status: 'error', message: 'Could not start: ' + (e.message || e) });
  }
}

async function handleProgress(platform, patch) {
  if (patch.status === 'done') patch.lastDone = Date.now();
  await patchState(platform, patch);
  if (['done', 'error', 'needs-login'].includes(patch.status)) {
    const c = await createdTabs();
    const id = c[platform];
    if (id != null) {
      if (patch.status === 'needs-login') chrome.tabs.update(id, { active: true }).catch(() => {});
      else chrome.tabs.remove(id).catch(() => {});
      await setCreated(platform, null);
    }
    chrome.storage.local.set({ dbTick: Date.now() });
  }
}

let deepRunning = false;
async function deepSave(platform, limit = 15) {
  if (deepRunning || !isPage(platform)) return;
  deepRunning = true;
  const name = SITES[platform].name;
  try {
    const metas = (await db.allMeta())
      .filter((m) => m.platform === platform && !m.hasBody)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, limit);
    await patchState(platform, { status: 'running', deep: true, done: 0, total: metas.length, message: `Saving ${name} chats in full...` });
    let ok = 0;
    for (let i = 0; i < metas.length; i++) {
      let tab;
      try {
        tab = await chrome.tabs.create({ url: metas[i].url, active: false });
        await waitComplete(tab.id, 25000);
        await sleep(1500);
        let res = null;
        for (let k = 0; k < 5 && !(res && res.ok); k++) {
          try {
            res = await chrome.tabs.sendMessage(tab.id, { type: 'echofi:capture-deep' });
          } catch (e) {
            await sleep(1500);
          }
        }
        if (res && res.ok) ok++;
      } catch (e) {
      } finally {
        if (tab) chrome.tabs.remove(tab.id).catch(() => {});
      }
      await patchState(platform, { done: i + 1, message: `Saving ${name} chats in full... ${i + 1}/${metas.length}` });
    }
    await patchState(platform, { status: 'done', deep: false, lastDone: Date.now(), message: `Saved ${ok} of ${metas.length} chats in full.` });
    chrome.storage.local.set({ dbTick: Date.now() });
  } finally {
    deepRunning = false;
  }
}

// ---- storing chats ----
async function ingest(records) {
  const prepared = [];
  for (const r of records || []) {
    if (!r || !r.meta || !r.meta.key) continue;
    const meta = { ...r.meta };
    let messages = r.messages || null;
    if (messages) {
      messages = messages.filter((m) => m && typeof m.t === 'string' && m.t.trim());
      if (!messages.length) messages = null; // an empty read is a failed read: never let it replace a saved chat
      else meta.keywords = keywordsOf(meta.title, messages.map((m) => m.t).join('\n'));
    }
    if (isPage(meta.platform) && !meta.updatedAt) {
      // These sites do not expose dates, so use when ECHOFi first saw the chat (and bump it when the chat grows).
      const old = await db.getMeta(meta.key);
      if (old && old.hasBody && messages && messages.length < (old.msgCount || 0)) messages = null; // long chat only partly on screen
      if (old) {
        const grew = messages && old.hasBody && messages.length > (old.msgCount || 0);
        meta.updatedAt = grew ? Date.now() : old.updatedAt;
        meta.createdAt = old.createdAt;
        meta.dateApprox = old.dateApprox && !grew;
      } else {
        meta.createdAt = Date.now();
        meta.updatedAt = Date.now() - (meta.order || 0) * 1000;
        meta.dateApprox = true;
      }
    }
    delete meta.order;
    prepared.push({ meta, messages });
  }
  const res = await db.upsert(prepared, { authoritative: prepared.every((r) => !isPage(r.meta.platform)) });
  ensureEnabled(prepared.map((r) => r.meta.platform));
  chrome.storage.local.set({ dbTick: Date.now() });
  return res;
}

async function knownFor(platform) {
  const known = {};
  for (const m of await db.allMeta()) {
    if (m.platform === platform) known[m.key] = { u: m.updatedAt || 0, b: m.bodyAt || 0, h: !!m.hasBody };
  }
  return known;
}

// After a COMPLETE chat listing, flag saved chats that no longer exist on the site (they stay in the vault).
async function reconcile(platform, keys, complete) {
  if (!SITES[platform] || !Array.isArray(keys)) return { gone: 0 };
  const metas = (await db.allMeta()).filter((m) => m.platform === platform);
  const changes = reconcileGone(metas, keys, { complete: !!complete });
  await db.markGone(changes);
  if (changes.length) chrome.storage.local.set({ dbTick: Date.now() });
  return { gone: changes.filter((c) => c.gone).length };
}

async function openVault(q) {
  const base = VAULT();
  const url = q ? `${base}#q=${encodeURIComponent(q)}` : base;
  const tabs = await chrome.tabs.query({ url: base + '*' });
  if (tabs.length) {
    await chrome.tabs.update(tabs[0].id, { active: true, url: q ? url : undefined });
    await chrome.windows.update(tabs[0].windowId, { focused: true });
  } else await chrome.tabs.create({ url });
}

// ---- messages ----
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || !msg.type) return;
  const run = (p) => p.then((r) => reply(r === undefined ? { ok: true } : r), (e) => reply({ ok: false, error: String(e) }));
  switch (msg.type) {
    case 'progress':
      run(handleProgress(msg.platform, msg.patch || {}));
      return true;
    case 'ingest':
      run(ingest(msg.records));
      return true;
    case 'reconcile':
      run(reconcile(msg.platform, msg.keys, msg.complete));
      return true;
    case 'known':
      run(knownFor(msg.platform).then((known) => ({ known })));
      return true;
    case 'sync-all':
      enabledList().then((list) => Promise.all(list.map((p) => syncPlatform(p))));
      reply({ ok: true });
      return;
    case 'sync-platform':
      syncPlatform(msg.platform);
      reply({ ok: true });
      return;
    case 'deep-save':
      deepSave(msg.platform, msg.limit || 15);
      reply({ ok: true });
      return;
    case 'open-vault':
      run(openVault(msg.q));
      return true;
  }
});

// ---- schedule ----
function setupAlarms() {
  chrome.alarms.create('auto-sync', { periodInMinutes: 120 });
  chrome.alarms.create('watchdog', { periodInMinutes: 1 });
}
chrome.runtime.onInstalled.addListener((d) => {
  setupAlarms();
  if (d.reason === 'install') chrome.tabs.create({ url: VAULT() + '?welcome=1' });
});
chrome.runtime.onStartup.addListener(setupAlarms);

chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name === 'auto-sync') {
    const { settings = {} } = await chrome.storage.local.get('settings');
    if (settings.autoSync === false) return;
    for (const p of await enabledList()) {
      if (SITES[p].autoSync) syncPlatform(p, { allowCreate: false }); // page-based syncs scroll the page, so they only run when you ask
    }
  } else if (a.name === 'watchdog') {
    const { syncState = {} } = await chrome.storage.local.get('syncState');
    for (const [p, s] of Object.entries(syncState)) {
      if (s && s.status === 'running' && Date.now() - (s.at || 0) > 180000 && !deepRunning) {
        await handleProgress(p, { status: 'error', message: 'Sync timed out. Try again.' });
      }
    }
  }
});

chrome.commands.onCommand.addListener((c) => c === 'open-vault' && openVault());