// IndexedDB storage for the vault. Two stores:
//   chats  - small metadata record per chat (title, dates, keywords, star...)
//   bodies - the messages of each chat, kept apart so listing stays cheap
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
export async function upsert(records) {
  if (!records.length) return { added: 0, updated: 0 };
  const db = await open();
  const tx = db.transaction(['chats', 'bodies'], 'readwrite');
  const done = finish(tx);
  const cs = tx.objectStore('chats');
  const bs = tx.objectStore('bodies');
  let added = 0;
  let updated = 0;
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
    if (rec.messages) {
      meta.hasBody = true;
      meta.bodyAt = rec.meta.updatedAt || Date.now();
      meta.msgCount = rec.messages.length;
      bs.put({ key: meta.key, messages: rec.messages });
    } else {
      meta.hasBody = !!(old && old.hasBody);
      meta.bodyAt = (old && old.bodyAt) || 0;
      meta.msgCount = (old && old.msgCount) || 0;
      meta.keywords = (old && old.keywords) || [];
    }
    cs.put(meta);
  }
  await done;
  return { added, updated };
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

// Restores an ECHOFi backup. Existing chats are overwritten with the backup's copy, stars included.
export async function importAll(data) {
  if (!isBackup(data)) throw new Error('That is not an ECHOFi backup file.');
  const db = await open();
  let n = 0;
  for (let i = 0; i < data.chats.length; i += 100) {
    const tx = db.transaction(['chats', 'bodies'], 'readwrite');
    const done = finish(tx);
    for (const c of data.chats.slice(i, i + 100)) {
      if (!c || !c.meta || !c.meta.key) continue;
      tx.objectStore('chats').put(c.meta);
      if (c.messages) tx.objectStore('bodies').put({ key: c.meta.key, messages: c.messages });
      n++;
    }
    await done;
  }
  return n;
}
