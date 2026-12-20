// Text helpers shared by the background worker, popup and vault.
import { PLATFORMS, PLATFORM_NAMES, nameOf } from './platforms.js';
export { PLATFORM_NAMES };

export const STOP = new Set(
  (
    'a an the and or but if then so of in on at to for with by from as is are was were be been being am do does did done ' +
    'have has had i me my mine we our you your he she it its they them their this that these those there here what which ' +
    'who whom whose when where why how not no nor can could would should will shall may might must about into over under ' +
    'again further once just than too very also any some such only own same both each few more most other up down out off ' +
    'chat chats conversation conversations thread threads discussed discuss discussing talked talk talking asked ask asking ' +
    'regarding find search show give tell remember remembered forgot forget please something anything one ones ago last ' +
    'past previous recent recently earlier long time like make made need want using used use help thanks thank sure let get ' +
    'got going know think well right now yes okay today yesterday week month year this'
  ).split(/\s+/)
);

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
export const hasCJK = (s) => CJK.test(s);

// Words, with CJK runs split into overlapping pairs so Chinese, Japanese and Korean chats are searchable too.
export function rawTokens(s) {
  const words = (s || '').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  const out = [];
  for (const w of words) {
    if (!CJK.test(w)) {
      out.push(w);
      continue;
    }
    const chars = [...w];
    if (chars.length === 1) out.push(w);
    else for (let i = 0; i < chars.length - 1; i++) out.push(chars[i] + chars[i + 1]);
  }
  return out;
}

// Very light English stemmer. Used for both indexing and queries so they agree.
export function stem(w) {
  if (!/^[a-z]+$/.test(w) || w.length < 4) return w;
  let r = w;
  if (r.endsWith('ies') && r.length > 4) return r.slice(0, -3) + 'y';
  if (r.endsWith('sses')) return r.slice(0, -2);
  if (r.endsWith('ing') && r.length > 6) r = r.slice(0, -3);
  else if (r.endsWith('ed') && r.length > 5) r = r.slice(0, -2);
  else if (/(ch|sh|x|z|s)es$/.test(r) && r.length > 5) r = r.slice(0, -2);
  else if (r.endsWith('s') && !r.endsWith('ss') && r.length > 3) r = r.slice(0, -1);
  if (r !== w && /([b-df-hj-np-tv-z])\1$/.test(r)) r = r.slice(0, -1);
  return r;
}

export function flat(messages) {
  if (!messages) return '';
  return messages.map((m) => m.t).join('\n\n');
}

// Top keywords of a chat, shown as small tags on each result.
export function keywordsOf(title, text, n = 8) {
  const tf = new Map();
  const forms = new Map();
  const add = (w, wt) => {
    if (w.length < 4 || w.length > 24 || STOP.has(w) || /^\d+$/.test(w)) return;
    const s = stem(w);
    tf.set(s, (tf.get(s) || 0) + wt);
    const f = forms.get(s) || new Map();
    f.set(w, (f.get(w) || 0) + 1);
    forms.set(s, f);
  };
  for (const w of rawTokens(title)) add(w, 4);
  const body = (text || '').replace(/```[\s\S]*?```/g, ' ').slice(0, 60000);
  for (const w of rawTokens(body)) add(w, 1);
  return [...tf.entries()]
    .filter(([, c]) => c >= 3)
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, n)
    .map(([s]) => [...forms.get(s).entries()].sort((a, b) => b[1] - a[1])[0][0]);
}

export function extractCode(text) {
  const out = [];
  const re = /```([\w+#.-]*)[^\S\n]*\n([\s\S]*?)```/g;
  let m;
  while ((m = re.exec(text))) {
    const code = m[2].replace(/\n+$/, '');
    if (code.trim()) out.push({ lang: (m[1] || 'text').toLowerCase(), code });
  }
  return out;
}

export function extractLinks(text) {
  const out = new Set();
  const re = /https?:\/\/[^\s<>"'`\])}]+/g;
  let m;
  while ((m = re.exec(text)) && out.size < 200) {
    const u = m[0].replace(/[.,;:!?*_]+$/, '');
    if (u.length > 12) out.add(u);
  }
  return [...out];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmtDate(ts) {
  if (!ts) return 'date unknown';
  const d = new Date(ts);
  const same = d.getFullYear() === new Date().getFullYear();
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${same ? '' : ' ' + d.getFullYear()}`;
}

export function relTime(ts) {
  if (!ts) return '';
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) {
    const h = Math.round(s / 3600);
    return h + (h === 1 ? ' hour ago' : ' hours ago');
  }
  const d = Math.round(s / 86400);
  if (d === 1) return 'yesterday';
  if (d < 30) return d + ' days ago';
  return fmtDate(ts);
}

// Text you can paste into a fresh chat on any assistant to pick the conversation back up.
export function contextPack(meta, messages, budget = 48000) {
  const who = nameOf(meta.platform);
  const lines = messages.map((m) => `${m.r === 'u' ? 'Me' : who}:\n${m.t}`);
  let used = 0;
  let from = lines.length;
  while (from > 0 && used + lines[from - 1].length + 2 <= budget) {
    from--;
    used += lines[from].length + 2;
  }
  if (from === lines.length && lines.length) from = lines.length - 1;
  const skipped = from > 0 ? `[${from} earlier messages left out to keep this short]\n\n` : '';
  return (
    `Below is a conversation I had earlier with ${who}, titled "${meta.title}" (${fmtDate(meta.updatedAt)}). ` +
    `Read it, then continue from where it stopped. Do not repeat it back; reply "Ready" and wait for my next message.\n\n` +
    `--- conversation ---\n${skipped}${lines.slice(from).join('\n\n')}\n--- end ---`
  );
}

export function toMarkdown(meta, messages) {
  const who = nameOf(meta.platform);
  const head = `# ${meta.title}\n\n*${who}, ${fmtDate(meta.updatedAt)}*  \n${meta.url}\n`;
  return head + '\n' + messages.map((m) => `## ${m.r === 'u' ? 'Me' : who}\n\n${m.t}\n`).join('\n');
}
