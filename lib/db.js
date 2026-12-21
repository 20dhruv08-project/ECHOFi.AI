// IndexedDB storage for the vault. Two stores:
//   chats  - small metadata record per chat (title, dates, keywords, star...)
//   bodies - the messages of each chat, kept apart so listing stays cheap
import { judgeBody, fingerprint } from './sync.js';

const DB_NAME = 'echofi';
const VERSION = 1;
let _db = null;

function open() {
  if (_db) return _db;
  _db = new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('chats')) {
        const s = db.createObjectStore('chats', { keyPath: 'key' });
        s.createIndex('platform', 'platform');
        s.createIndex('updatedAt', 'updatedAt');
      }
      if (!db.objectStoreNames.contains('bodies')) db.createObjectStore('bodies', { keyPath: 'key' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => {
      _db = null;
      reject(r.error);
    };
  });
  return _db;
}

const req = (r) =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

const finish = (tx) =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });

export async function allMeta() {
  const db = await open();
  return req(db.transaction('chats').objectStore('chats').getAll());
}

export async function allBodies() {
  const db = await open();
  return req(db.transaction('bodies').objectStore('bodies').getAll());
}

export async function getMeta(key) {
  const db = await open();
  return req(db.transaction('chats').objectStore('chats').get(key));
}

export async function getBody(key) {
  const db = await open();
  const row = await req(db.transaction('bodies').objectStore('bodies').get(key));
  return row ? row.messages : null;
}

// records: [{ meta, messages|null }]. Keeps the user's star and tags on update.
// A body is only replaced when the incoming copy is genuinely better (see judgeBody in sync.js):
// empty reads, stale snapshots and partial page reads never overwrite a good saved chat.
export async function upsert(records, { authoritative = false } = {}) {
  if (!records.length) return { added: 0, updated: 0, kept: 0 };
  const db = await open();
  const tx = db.transaction(['chats', 'bodies'], 'readwrite');
  const done = finish(tx);
  const cs = tx.objectStore('chats');
  const bs = tx.objectStore('bodies');
  let added = 0;
  let updated = 0;
  let kept = 0;
  for (const rec of records) {
    const old = await req(cs.get(rec.meta.key));
    const meta = { ...(old || {}), ...rec.meta };
    if (old) {
      meta.starred = !!old.starred;
      meta.tags = old.tags || [];
      meta.firstSeenAt = old.firstSeenAt || Date.now();
      updated++;
    } else {
      meta.starred = false;
      meta.tags = [];
      meta.firstSeenAt = Date.now();
      added++;
    }
    meta.goneFromSite = false; // we just saw it, so it exists
    const verdict = rec.messages ? judgeBody(old, rec.meta, rec.messages, { authoritative }) : 'none';
    if (verdict === 'write' || verdict === 'skip') {
      meta.hasBody = true;
      meta.bodyAt = rec.meta.updatedAt || Date.now();
      meta.msgCount = rec.messages.length;
      meta.bodyHash = fingerprint(rec.messages);
      if (verdict === 'write') bs.put({ key: meta.key, messages: rec.messages });
      else meta.keywords = (old && old.keywords) || meta.keywords || [];
    } else {
      // no body, or the saved one is better: keep everything about the saved body as it was
      if (verdict === 'keep') {
        kept++;
        for (const f of ['updatedAt', 'createdAt']) if (old && old[f] && !(rec.meta[f] > old[f])) meta[f] = old[f];
      }
      meta.hasBody = !!(old && old.hasBody);
      meta.bodyAt = (old && old.bodyAt) || 0;
      meta.msgCount = (old && old.msgCount) || 0;
      meta.bodyHash = (old && old.bodyHash) || '';
      meta.keywords = (old && old.keywords) || [];
    }
    cs.put(meta);
  }
  await done;
  return { added, updated, kept };
}

// Flag (or unflag) chats that no longer exist on the site. Never deletes anything.
export async function markGone(changes) {
  if (!changes.length) return 0;
  const db = await open();
  const tx = db.transaction('chats', 'readwrite');
  const done = finish(tx);
  const s = tx.objectStore('chats');
  for (const c of changes) {
    const old = await req(s.get(c.key));
    if (old) s.put({ ...old, goneFromSite: !!c.gone });
  }
  await done;
  return changes.length;
}

export async function patchMeta(key, patch) {
  const db = await open();
  const tx = db.transaction('chats', 'readwrite');
  const done = finish(tx);
  const s = tx.objectStore('chats');
  const old = await req(s.get(key));
  if (old) s.put({ ...old, ...patch });
  await done;
}

export async function remove(keys) {
  const db = await open();
  const tx = db.transaction(['chats', 'bodies'], 'readwrite');
  const done = finish(tx);
  for (const k of keys) {
    tx.objectStore('chats').delete(k);
    tx.objectStore('bodies').delete(k);
  }
  await done;
}

export async function clearAll() {
  const db = await open();
  const tx = db.transaction(['chats', 'bodies'], 'readwrite');
  const done = finish(tx);
  tx.objectStore('chats').clear();
  tx.objectStore('bodies').clear();
  await done;
}

// ---- backup ----
export async function exportAll() {
  const [metas, bodies] = await Promise.all([allMeta(), allBodies()]);
  const map = new Map(bodies.map((b) => [b.key, b.messages]));
  return {
    app: 'echofi',
    version: 1,
    exportedAt: new Date().toISOString(),
    chats: metas.map((meta) => ({ meta, messages: map.get(meta.key) || null })),
  };
}

export const isBackup = (d) => !!d && d.app === 'echofi' && Array.isArray(d.chats);

// Restores an ECHOFi backup. It MERGES: a chat already in the vault is only replaced when the backup's
// copy is newer; stars and tags from both sides are combined, so an old backup can never roll anything back.
export async function importAll(data) {
  if (!isBackup(data)) throw new Error('That is not an ECHOFi backup file.');
  const db = await open();
  let n = 0;
  for (let i = 0; i < data.chats.length; i += 100) {
    const tx = db.transaction(['chats', 'bodies'], 'readwrite');
    const done = finish(tx);
    const cs = tx.objectStore('chats');
    const bs = tx.objectStore('bodies');
    for (const c of data.chats.slice(i, i + 100)) {
      if (!c || !c.meta || !c.meta.key) continue;
      const old = await req(cs.get(c.meta.key));
      if (!old) {
        cs.put(c.meta);
        if (c.messages) bs.put({ key: c.meta.key, messages: c.messages });
      } else {
        const newer = (c.meta.bodyAt || c.meta.updatedAt || 0) > (old.bodyAt || 0) + 1000;
        const useBackup = c.messages && c.messages.length && (!old.hasBody || newer);
        const meta = useBackup ? { ...old, ...c.meta } : { ...c.meta, ...old };
        meta.starred = !!(old.starred || c.meta.starred);
        meta.tags = [...new Set([...(old.tags || []), ...(c.meta.tags || [])])];
        meta.goneFromSite = !!old.goneFromSite;
        if (useBackup) {
          meta.hasBody = true;
          meta.msgCount = c.messages.length;
          meta.bodyHash = fingerprint(c.messages);
          bs.put({ key: c.meta.key, messages: c.messages });
        }
        cs.put(meta);
      }
      n++;
    }
    await done;
  }
  return n;
}
