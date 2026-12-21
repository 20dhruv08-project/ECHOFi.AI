// Storage rules against a fake IndexedDB. Needs: npm i fake-indexeddb (dev only; not bundled in the extension).
// Run: node tests/db.test.mjs     (or FAKE_IDB=/path/to/fake-indexeddb/auto/index.mjs node tests/db.test.mjs)
import assert from 'node:assert/strict';
try {
  await import(process.env.FAKE_IDB || 'fake-indexeddb/auto');
} catch (e) {
  console.log('db tests skipped (install fake-indexeddb to run them)');
  process.exit(0);
}
const db = await import('../lib/db.js');
const M = (id, u, extra = {}) => ({ key: 'claude:' + id, platform: 'claude', id, title: 'T' + id, url: 'u', createdAt: 1, updatedAt: u, ...extra });
const B = (...t) => t.map((x, i) => ({ r: i % 2 ? 'a' : 'u', t: x }));

// good chat saved
await db.upsert([{ meta: M('1', 5000), messages: B('q', 'a', 'q2', 'a2') }], { authoritative: true });
await db.patchMeta('claude:1', { starred: true, tags: ['work'] });

// 1. an empty/failed read does not wipe it
await db.upsert([{ meta: M('1', 6000), messages: [] }], { authoritative: true });
let m = await db.getMeta('claude:1');
assert.equal(m.hasBody, true);
assert.equal(m.msgCount, 4);
assert.equal((await db.getBody('claude:1')).length, 4);
assert.equal(m.starred, true);

// 2. title-only refresh keeps the body and flags
await db.upsert([{ meta: M('1', 6000, { title: 'Renamed' }), messages: null }]);
m = await db.getMeta('claude:1');
assert.equal(m.title, 'Renamed');
assert.equal(m.hasBody, true);
assert.equal(m.bodyAt, 5000, 'body is still the 5000 copy, so the next sync sees 6000 > 5000 and re-downloads');

// 3. stale snapshot (old export) cannot roll back
await db.upsert([{ meta: M('1', 3000), messages: B('old') }], { authoritative: true });
assert.equal((await db.getBody('claude:1')).length, 4);

// 4. real update is written and records hash
await db.upsert([{ meta: M('1', 7000), messages: B('q', 'a', 'q2', 'a2', 'q3') }], { authoritative: true });
m = await db.getMeta('claude:1');
assert.equal(m.msgCount, 5);
assert.equal(m.bodyAt, 7000);
assert.ok(m.bodyHash);

// 5. gone flag: set by markGone, cleared when seen again, never deletes
await db.markGone([{ key: 'claude:1', gone: true }]);
assert.equal((await db.getMeta('claude:1')).goneFromSite, true);
assert.equal((await db.getBody('claude:1')).length, 5);
await db.upsert([{ meta: M('1', 7000), messages: null }]);
assert.equal((await db.getMeta('claude:1')).goneFromSite, false);

// 6. restoring an OLDER backup merges instead of overwriting
const older = { app: 'echofi', version: 1, chats: [
  { meta: { ...M('1', 4000), hasBody: true, bodyAt: 4000, msgCount: 2, starred: false, tags: ['old'] }, messages: B('x', 'y') },
  { meta: { ...M('9', 4000), hasBody: true, bodyAt: 4000, msgCount: 2 }, messages: B('new to vault', 'ok') },
] };
await db.importAll(older);
m = await db.getMeta('claude:1');
assert.equal(m.msgCount, 5, 'newer saved copy survives an old backup');
assert.equal(m.starred, true, 'star kept');
assert.deepEqual([...m.tags].sort(), ['old', 'work'], 'tags merged');
assert.equal((await db.getBody('claude:9')).length, 2, 'chats missing from the vault are restored');

// 7. a NEWER backup does replace
const newer = { app: 'echofi', version: 1, chats: [{ meta: { ...M('1', 9000), hasBody: true, bodyAt: 9000, msgCount: 6 }, messages: B('1', '2', '3', '4', '5', '6') }] };
await db.importAll(newer);
assert.equal((await db.getMeta('claude:1')).msgCount, 6);
assert.equal((await db.getMeta('claude:1')).starred, true);

console.log('db tests passed');
