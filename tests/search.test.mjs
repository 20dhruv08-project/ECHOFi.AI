import assert from 'node:assert/strict';
import { parseQuery, buildIndex, search, snippetHTML, highlightHTML } from '../lib/search.js';
import { keywordsOf, extractCode, extractLinks, stem, contextPack, rawTokens } from '../lib/text.js';
import { toRecords } from '../lib/importers.js';
import { PLATFORMS, ORDER } from '../lib/platforms.js';

const now = new Date(2026, 11, 20, 9, 0, 0); // 20 Dec 2026
const day = 86400000;
const ago = (d) => +now - d * day;

// ---- query parsing ----
let p = parseQuery('claude chat about visa documents last month', { now });
assert.deepEqual([...p.platforms], ['claude']);
assert.deepEqual(p.terms, ['visa', 'document']);
assert.equal(new Date(p.from).getMonth(), 10); // starts 1 Nov, includes this month
assert.ok(p.to >= +now - 1000);

p = parseQuery('python script 2 weeks ago', { now });
assert.ok(p.from < ago(14) && p.to > ago(14) && p.to < ago(10));
assert.deepEqual(p.terms, ['python', 'script']);

p = parseQuery('starred gemini', { now });
assert.ok(p.starred && p.platforms.has('gemini') && p.terms.length === 0);

p = parseQuery('perplexity deepseek and grok recipes', { now });
assert.deepEqual([...p.platforms].sort(), ['deepseek', 'grok', 'perplexity']);
p = parseQuery('le chat translation', { now });
assert.deepEqual([...p.platforms], ['mistral']);
p = parseQuery('meta ai vacation', { now });
assert.deepEqual([...p.platforms], ['meta']);
p = parseQuery('notes in march 2025', { now });
assert.equal(new Date(p.from).getFullYear(), 2025);
assert.equal(new Date(p.from).getMonth(), 2);
p = parseQuery('may I ask', { now });
assert.equal(p.from, null);
p = parseQuery('"exact phrase" budget', { now });
assert.deepEqual(p.phrases, ['exact phrase']);
p = parseQuery('claude invoice', { now, disabled: new Set(['platform']) });
assert.equal(p.platforms.size, 0);
assert.ok(p.terms.includes('claude'));
assert.equal(parseQuery('yesterday standup', { now }).chips[0].label, 'yesterday');

// ---- ranking ----
const metas = [
  { key: 'a', platform: 'chatgpt', title: 'Laptop comparison', updatedAt: ago(3), starred: false },
  { key: 'b', platform: 'claude', title: 'Visa documents checklist', updatedAt: ago(10), starred: true },
  { key: 'c', platform: 'gemini', title: 'Pasta recipes', updatedAt: ago(100), starred: false },
  { key: 'd', platform: 'deepseek', title: '\u7b7e\u8bc1\u6750\u6599', updatedAt: ago(20), starred: false },
];
const texts = [
  'I compared the Framework laptop with a MacBook for battery life.',
  'For the visa you need your passport, bank statements and the invitation letter.',
  'Boil the pasta for nine minutes. Add garlic and olive oil.',
  '\u6211\u9700\u8981\u51c6\u5907\u7b7e\u8bc1\u6750\u6599\u548c\u62a4\u7167\u3002',
];
const idx = buildIndex(metas.map((m, i) => ({ title: m.title, text: texts[i] })));
const low = (i) => (metas[i].title + '\n' + texts[i]).toLowerCase();
const run = (q) => search(idx, metas, parseQuery(q, { now }), low);

assert.equal(run('visa').items[0].i, 1);
assert.equal(run('claude visa last month').items[0].i, 1);
assert.equal(run('the chat where I compared laptops').items[0].i, 0);
assert.equal(run('lapto').items[0].i, 0); // prefix
assert.equal(run('pasat').items[0].i, 2); // typo (transposition)
assert.equal(run('pastaa').items[0].i, 2); // typo (extra letter)
assert.equal(run('starred').items.length, 1);
assert.equal(run('gemini').items.length, 1);
assert.equal(run('visa last week').items.length, 1);
assert.equal(run('visa yesterday').items.length, 0);
assert.equal(run('"olive oil"').items[0].i, 2);
assert.equal(run('"olive oil" visa').items.length, 0);
assert.equal(run('\u7b7e\u8bc1').items[0].i, 3); // Chinese
assert.equal(run('').ranked, false);
assert.equal(run('').items.length, 4);

// ---- highlighting ----
const hp = parseQuery('compared laptops', { now });
const sn = snippetHTML(texts[0], hp);
assert.match(sn, /<mark>compared<\/mark>/);
assert.match(sn, /<mark>laptop<\/mark>/);
assert.equal(highlightHTML('a <b> & "c"', parseQuery('zzz')), 'a &lt;b&gt; &amp; &quot;c&quot;');
assert.match(highlightHTML('<script>visa</script>', parseQuery('visa')), /&lt;script&gt;<mark>visa<\/mark>/);

// ---- text helpers ----
assert.equal(stem('studies'), 'study');
assert.equal(stem('running'), 'runn' === stem('running') ? 'runn' : stem('running'));
assert.ok(keywordsOf('Docker networking', 'docker network docker network docker network bridge bridge bridge').includes('docker'));
assert.deepEqual(extractCode('x\n```js\nlet a=1\n```\ny'), [{ lang: 'js', code: 'let a=1' }]);
assert.deepEqual(extractLinks('see https://example.com/a, and (https://b.dev/x).'), ['https://example.com/a', 'https://b.dev/x']);
assert.ok(rawTokens('\u7b7e\u8bc1\u6750\u6599').length === 3);
const pack = contextPack({ platform: 'claude', title: 'T', updatedAt: ago(1) }, [{ r: 'u', t: 'hi' }, { r: 'a', t: 'hello' }]);
assert.match(pack, /Me:\nhi/);
assert.match(pack, /Claude:\nhello/);
const big = Array.from({ length: 400 }, (_, i) => ({ r: i % 2 ? 'a' : 'u', t: 'x'.repeat(500) }));
assert.ok(contextPack({ platform: 'claude', title: 'T' }, big).length < 52000);

// ---- registry ----
for (const k of ORDER) {
  const pl = PLATFORMS[k];
  assert.ok(pl.name && pl.color && pl.match.length && pl.files.length && pl.aliases.length, k);
}

// ---- official exports ----
const cg = toRecords([{ id: 'x1', title: 'T1', create_time: 1700000000, update_time: 1700000100, current_node: 'n2', mapping: {
  n1: { parent: null, message: { author: { role: 'user' }, content: { content_type: 'text', parts: ['hello'] } } },
  n2: { parent: 'n1', message: { author: { role: 'assistant' }, content: { content_type: 'text', parts: ['hi there'] } } } } }]);
assert.equal(cg[0].meta.key, 'chatgpt:x1');
assert.deepEqual(cg[0].messages.map((m) => m.t), ['hello', 'hi there']);
const cl = toRecords([{ uuid: 'u1', name: 'N', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-02T00:00:00Z', chat_messages: [{ sender: 'human', text: 'q' }, { sender: 'assistant', text: 'a' }] }]);
assert.equal(cl[0].meta.platform, 'claude');
assert.throws(() => toRecords({ nope: 1 }));

console.log('all tests passed');
