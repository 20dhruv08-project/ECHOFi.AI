// Sync-accuracy rules. Run: node tests/sync.test.mjs
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { fingerprint, judgeBody, planTodo, reconcileGone, backoffMs } from '../lib/sync.js';

const msgs = (...t) => t.map((x, i) => ({ r: i % 2 ? 'a' : 'u', t: x }));

// ---- judgeBody: what may replace a saved chat ----
const saved = { hasBody: true, bodyAt: 5000, msgCount: 4, bodyHash: fingerprint(msgs('a', 'b', 'c', 'd')) };
assert.equal(judgeBody(saved, { updatedAt: 6000 }, [], {}), 'keep', 'empty read never replaces');
assert.equal(judgeBody(saved, { updatedAt: 6000 }, null, {}), 'keep');
assert.equal(judgeBody(null, { updatedAt: 1 }, msgs('x'), {}), 'write', 'new chat');
assert.equal(judgeBody({ hasBody: false }, { updatedAt: 1 }, msgs('x'), {}), 'write', 'title-only chat gets its body');
assert.equal(judgeBody(saved, { updatedAt: 6000 }, msgs('a', 'b', 'c', 'd'), {}), 'skip', 'identical content is not rewritten');
assert.equal(judgeBody(saved, { updatedAt: 3000 }, msgs('old', 'copy'), { authoritative: true }), 'keep', 'stale backup cannot roll back');
assert.equal(judgeBody(saved, { updatedAt: 9000 }, msgs('a', 'b'), {}), 'keep', 'partial page read cannot shrink a saved chat');
assert.equal(judgeBody(saved, { updatedAt: 9000 }, msgs('a', 'b'), { authoritative: true }), 'write', 'API says the chat is shorter: believe it');
assert.equal(judgeBody(saved, { updatedAt: 9000 }, msgs('a', 'b', 'c', 'd', 'e'), {}), 'write', 'chat grew');
assert.notEqual(fingerprint(msgs('a', 'b')), fingerprint(msgs('a', 'c')));
assert.notEqual(fingerprint([{ r: 'u', t: 'ab' }]), fingerprint([{ r: 'u', t: 'a' }, { r: 'a', t: 'b' }]));

// ---- planTodo ----
const it = (k, u) => ({ meta: { key: k, updatedAt: u } });
let plan = planTodo(
  [it('c:1', 100), it('c:2', 5000), it('c:3', 7000), it('c:4', 100)],
  { 'c:1': { h: true, b: 100 }, 'c:2': { h: true, b: 100 }, 'c:3': { h: false, b: 0 } },
);
assert.deepEqual(plan.todo.map((x) => x.meta.key), ['c:2', 'c:3', 'c:4']);
assert.equal(plan.added, 1);
assert.equal(planTodo([it('c:1', 100)], { 'c:1': { h: true, b: 100 } }, { force: true }).todo.length, 1);

// ---- reconcileGone ----
const metas = ['a', 'b', 'c'].map((k) => ({ key: k }));
assert.deepEqual(reconcileGone(metas, ['a', 'b'], {}), [{ key: 'c', gone: true }]);
assert.deepEqual(reconcileGone(metas, ['a', 'b'], { complete: false }), [], 'partial listing never flags');
assert.deepEqual(reconcileGone(metas, [], {}), [], 'empty listing never flags');
assert.deepEqual(reconcileGone([{ key: 'a', goneFromSite: true }, { key: 'b' }], ['a', 'b']), [{ key: 'a', gone: false }], 'came back');
const many = Array.from({ length: 40 }, (_, i) => ({ key: 'k' + i }));
assert.deepEqual(reconcileGone(many, ['k1', 'k2', 'k3']), [], 'list suddenly shrank by >50%: treat as glitch');
assert.equal(reconcileGone(many, many.slice(0, 35).map((m) => m.key)).length, 5);

// ---- backoff ----
assert.equal(backoffMs(0), 1500);
assert.equal(backoffMs(2), 6000);
assert.equal(backoffMs(9), 30000);
assert.equal(backoffMs(0, '7'), 7250, 'honours Retry-After');
assert.equal(backoffMs(0, '99999'), 1500, 'ignores absurd Retry-After');

// ---- Claude: only the visible branch is saved ----
function load(file, extra = {}) {
  const sandbox = { console, setTimeout, clearTimeout, setInterval: () => 0, Date, Math, URL, ...extra };
  sandbox.globalThis = sandbox;
  sandbox.location = { origin: 'https://claude.ai', pathname: '/', href: 'https://claude.ai/' };
  sandbox.document = { addEventListener() {}, body: {}, hidden: true };
  sandbox.MutationObserver = class { observe() {} };
  sandbox.chrome = { runtime: { sendMessage() {}, onMessage: { addListener() {} } }, storage: { local: { get: async () => ({}) } } };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(new URL('../content/common.js', import.meta.url), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(new URL('../content/' + file, import.meta.url), 'utf8'), sandbox);
  return sandbox;
}
const claude = load('claude.js').__echofiClaudeParse;
const R = '00000000-0000-4000-8000-000000000000';
const conv = {
  current_leaf_message_uuid: 'm4b',
  chat_messages: [
    { uuid: 'm1', parent_message_uuid: R, sender: 'human', text: 'question' },
    { uuid: 'm2', parent_message_uuid: 'm1', sender: 'assistant', text: 'first answer (retried away)' },
    { uuid: 'm2b', parent_message_uuid: 'm1', sender: 'assistant', text: 'second answer' },
    { uuid: 'm3', parent_message_uuid: 'm2b', sender: 'human', text: 'follow up' },
    { uuid: 'm4', parent_message_uuid: 'm3', sender: 'assistant', text: 'abandoned reply' },
    { uuid: 'm4b', parent_message_uuid: 'm3', sender: 'assistant', text: 'final reply' },
  ],
};
assert.deepEqual(Array.from(claude.parseConversation(conv), (m) => m.t), ['question', 'second answer', 'follow up', 'final reply']);
// no branch info -> falls back to everything, never loses messages
const flat = { chat_messages: [{ sender: 'human', text: 'a' }, { sender: 'assistant', text: 'b' }] };
assert.equal(claude.parseConversation(flat).length, 2);
const noUuid = { current_leaf_message_uuid: 'x', chat_messages: [{ uuid: 'q', sender: 'human', text: 'a' }, { sender: 'assistant', text: 'b' }] };
assert.equal(claude.parseConversation(noUuid).length, 2);
const badLeaf = { current_leaf_message_uuid: 'nope', chat_messages: [{ uuid: 'q', sender: 'human', text: 'a' }] };
assert.equal(claude.parseConversation(badLeaf).length, 1);

// ---- common.js: signature changes when ANY message changes (old one only looked at count + last length) ----
const C = load('claude.js').EchoCommon;
assert.notEqual(C.sigOf('x', msgs('a', 'b', 'c')), C.sigOf('x', msgs('a', 'B', 'c')));
assert.equal(C.sigOf('x', msgs('a', 'b')), C.sigOf('x', msgs('a', 'b')));

// ---- syncFlow: retries, deleted chats, summary ----
{
  const sent = [];
  const sb = load('claude.js', {});
  const send = async (m) => {
    sent.push(m);
    if (m.type === 'known') return { known: { 'p:1': { u: 1, b: 1, h: true } } };
    if (m.type === 'reconcile') return { gone: 2 };
    return { ok: true };
  };
  sb.chrome.runtime.sendMessage = (m, cb) => send(m).then(cb);
  let calls = { flaky: 0 };
  const items = [1, 2, 3, 4, 5].map((n) => ({ meta: { key: 'p:' + n, platform: 'p', id: '' + n, updatedAt: n === 1 ? 1 : 10 } }));
  sb.setTimeout = (f) => f(); // no real waiting in the test
  const fn = vm.runInContext(`(async (items, fetchRecord) => { EchoCommon.sleep = async () => {}; await EchoCommon.syncFlow('p', items, fetchRecord, { complete: true }); })`, sb);
  await fn(items, async (it) => {
    if (it.meta.id === '2') throw Object.assign(new Error('x'), { code: 'gone' }); // deleted meanwhile
    if (it.meta.id === '3' && calls.flaky++ < 1) throw new Error('boom'); // fails once, then works
    if (it.meta.id === '4') throw new Error('always fails');
    return { meta: it.meta, messages: [{ r: 'u', t: 'hi' }] };
  });
  const ingested = sent.filter((m) => m.type === 'ingest' && m.records[0].messages).map((m) => m.records[0].meta.id).sort();
  assert.deepEqual(ingested, ['3', '5'], 'flaky chat recovered by retry; gone and failing chats not stored');
  const rec = sent.find((m) => m.type === 'reconcile');
  assert.equal(rec.complete, true);
  assert.equal(rec.keys.length, 5);
  const last = sent.filter((m) => m.type === 'progress').pop().patch;
  assert.equal(last.status, 'done');
  assert.match(last.message, /4 new/); // 2,3,4,5 never seen
  assert.match(last.message, /2 deleted on the site/);
  assert.match(last.message, /1 could not be read/);
}

console.log('sync tests passed');
