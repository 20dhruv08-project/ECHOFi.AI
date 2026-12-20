// Echo search: plain-English query parsing + BM25 ranking with prefix and typo tolerance.
import { rawTokens, stem, STOP, hasCJK } from './text.js';
import { PLATFORMS, ORDER } from './platforms.js';

export const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const DAY = 86400000;
const UNIT = { day: DAY, week: 7 * DAY, month: 30 * DAY, year: 365 * DAY };
const MONTHS = {
  january: 0, jan: 0, february: 1, feb: 1, march: 2, mar: 2, april: 3, apr: 3, may: 4, june: 5, jun: 5,
  july: 6, jul: 6, august: 7, aug: 7, september: 8, sept: 8, sep: 8, october: 9, oct: 9,
  november: 10, nov: 10, december: 11, dec: 11,
};
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_RE =
  /\b((?:in|during|from|of|since)\s+)?(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)(?:\s+(20\d{2}))?\b/;

const PLATFORM_RES = ORDER.map((p) => [
  p,
  new RegExp('\\b(' + [...PLATFORMS[p].aliases].sort((a, b) => b.length - a.length).map(escRe).join('|') + ')\\b', 'g'),
]);

const startOfDay = (d) => {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x.getTime();
};

export function parseQuery(q, { disabled = new Set(), now = new Date() } = {}) {
  let s = ' ' + String(q || '').toLowerCase().replace(/[\u2018\u2019]/g, "'") + ' ';
  const out = { terms: [], raw: [], phrases: [], platforms: new Set(), from: null, to: null, starred: false, chips: [] };

  s = s.replace(/"([^"]+)"/g, (m, p) => {
    p = p.trim();
    if (p) {
      out.phrases.push(p);
      out.chips.push({ kind: 'phrase', label: '\u201c' + p + '\u201d' });
    }
    return ' ';
  });

  if (!disabled.has('starred')) {
    s = s.replace(/\b(starred|pinned|favou?rites?)\b/g, () => {
      if (!out.starred) out.chips.push({ kind: 'starred', label: 'Starred' });
      out.starred = true;
      return ' ';
    });
  }

  if (!disabled.has('platform')) {
    for (const [p, re] of PLATFORM_RES) {
      s = s.replace(re, () => {
        if (!out.platforms.has(p)) {
          out.platforms.add(p);
          out.chips.push({ kind: 'platform', label: PLATFORMS[p].name });
        }
        return ' ';
      });
    }
  }

  if (!disabled.has('date')) {
    const t = startOfDay(now);
    const nowMs = +now;
    const y = now.getFullYear();
    const mo = now.getMonth();
    const set = (from, to, label) => {
      out.from = from;
      out.to = to;
      out.chips.push({ kind: 'date', label });
    };

    s = s.replace(/\b(?:last|past|previous)\s+(\d+)\s+(day|week|month|year)s?\b/, (a, n, u) => {
      n = Number(n);
      set(nowMs - n * UNIT[u], nowMs, `last ${n} ${u}${n > 1 ? 's' : ''}`);
      return ' ';
    });
    if (out.from == null) {
      s = s.replace(/\b(\d+)\s+(day|week|month|year)s?\s+ago\b/, (a, n, u) => {
        n = Number(n);
        set(nowMs - (n + 0.5) * UNIT[u], nowMs - Math.max(0, n - 0.5) * UNIT[u], `${n} ${u}${n > 1 ? 's' : ''} ago`);
        return ' ';
      });
    }
    if (out.from == null) {
      s = s.replace(/\b(a|an)\s+(day|week|month|year)\s+ago\b/, (a, x, u) => {
        set(nowMs - 1.5 * UNIT[u], nowMs - 0.5 * UNIT[u], `1 ${u} ago`);
        return ' ';
      });
    }
    if (out.from == null) {
      s = s.replace(/\byesterday\b/, () => {
        set(t - DAY, t, 'yesterday');
        return ' ';
      });
    }
    if (out.from == null) {
      s = s.replace(/\btoday\b/, () => {
        set(t, nowMs, 'today');
        return ' ';
      });
    }
    if (out.from == null) {
      s = s.replace(/\b(this|last|previous)\s+(week|month|year)\b/, (a, w, u) => {
        const prev = w !== 'this';
        if (u === 'week') {
          const dow = (new Date(t).getDay() + 6) % 7; // Monday = 0
          const monday = t - dow * DAY;
          set(prev ? monday - 7 * DAY : monday, nowMs, `${w === 'this' ? 'this' : 'last'} week`);
        } else if (u === 'month') {
          set(new Date(y, prev ? mo - 1 : mo, 1).getTime(), nowMs, `${prev ? 'last' : 'this'} month`);
        } else if (prev) {
          set(new Date(y - 1, 0, 1).getTime(), new Date(y, 0, 1).getTime() - 1, 'last year');
        } else set(new Date(y, 0, 1).getTime(), nowMs, 'this year');
        return ' ';
      });
    }
    if (out.from == null) {
      s = s.replace(MONTH_RE, (a, prep, mon, yr) => {
        if (mon === 'may' && !prep && !yr) return a; // "may" is usually just a word
        const mi = MONTHS[mon];
        const year = yr ? Number(yr) : mi > mo ? y - 1 : y;
        set(new Date(year, mi, 1).getTime(), new Date(year, mi + 1, 1).getTime() - 1, `${SHORT[mi]} ${year}`);
        return ' ';
      });
    }
    if (out.from == null) {
      s = s.replace(/\b(?:in\s+)?(20\d{2})\b/, (a, yr) => {
        set(new Date(Number(yr), 0, 1).getTime(), new Date(Number(yr) + 1, 0, 1).getTime() - 1, yr);
        return ' ';
      });
    }
  }

  const seen = new Set();
  for (const w of rawTokens(s)) {
    if (STOP.has(w) || (w.length < 2 && !hasCJK(w))) continue;
    const st = stem(w);
    if (seen.has(st)) continue;
    seen.add(st);
    out.terms.push(st);
    out.raw.push(w);
  }
  return out;
}

// ---------- index ----------
export function buildIndex(docs) {
  const postings = new Map();
  const len = new Array(docs.length);
  let total = 0;
  docs.forEach((d, i) => {
    const tf = new Map();
    let n = 0;
    const add = (str, wt) => {
      for (const tok of rawTokens(str)) {
        if (tok.length > 40) continue;
        const t = stem(tok);
        tf.set(t, (tf.get(t) || 0) + wt);
        n += wt;
      }
    };
    add(d.title || '', 3);
    add((d.text || '').slice(0, 150000), 1);
    len[i] = n || 1;
    total += n;
    for (const [t, c] of tf) {
      let p = postings.get(t);
      if (!p) postings.set(t, (p = []));
      p.push([i, c]);
    }
  });
  return { postings, vocab: [...postings.keys()], len, avg: total / Math.max(1, docs.length), N: docs.length };
}

function within1(a, b) {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  while (i < la && i < lb && a[i] === b[i]) i++;
  if (la === lb) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  return la > lb ? a.slice(i + 1) === b.slice(i) : b.slice(i + 1) === a.slice(i);
}

function expand(index, term) {
  const out = [];
  if (index.postings.has(term)) out.push([term, 1]);
  if (term.length >= 3) {
    let n = 0;
    for (const v of index.vocab) {
      if (v !== term && v.startsWith(term)) {
        out.push([v, 0.6]);
        if (++n >= 40) break;
      }
    }
  }
  if (term.length >= 5 && !index.postings.has(term)) {
    let n = 0;
    for (const v of index.vocab) {
      if (v[0] === term[0] && within1(term, v)) {
        out.push([v, 0.5]);
        if (++n >= 12) break;
      }
    }
  }
  return out;
}

// Returns { items: [{ i, score }], ranked }. `metas` and the index share the same order.
export function search(index, metas, parsed, getLower) {
  const pass = (i) => {
    const m = metas[i];
    if (parsed.platforms.size && !parsed.platforms.has(m.platform)) return false;
    if (parsed.starred && !m.starred) return false;
    const u = m.updatedAt || 0;
    if (parsed.from != null && u < parsed.from) return false;
    if (parsed.to != null && u > parsed.to) return false;
    return true;
  };
  let cand = [];
  for (let i = 0; i < metas.length; i++) if (pass(i)) cand.push(i);
  if (parsed.phrases.length) {
    const ph = parsed.phrases.map((p) => p.toLowerCase());
    cand = cand.filter((i) => {
      const low = getLower(i);
      return ph.every((p) => low.includes(p));
    });
  }
  if (!parsed.terms.length) {
    return { items: cand.map((i) => ({ i, score: 1 })), ranked: parsed.phrases.length > 0 };
  }
  const ok = new Set(cand);
  const k1 = 1.2;
  const b = 0.75;
  const score = new Map();
  const hit = new Map();
  for (const term of parsed.terms) {
    const best = new Map();
    for (const [v, w] of expand(index, term)) {
      const post = index.postings.get(v);
      const idf = Math.log(1 + (index.N - post.length + 0.5) / (post.length + 0.5));
      for (const [i, tf] of post) {
        if (!ok.has(i)) continue;
        const s = w * idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * index.len[i]) / index.avg)));
        if (s > (best.get(i) || 0)) best.set(i, s);
      }
    }
    for (const [i, s] of best) {
      score.set(i, (score.get(i) || 0) + s);
      hit.set(i, (hit.get(i) || 0) + 1);
    }
  }
  const need = Math.max(1, Math.ceil(parsed.terms.length * 0.6));
  const items = [];
  for (const [i, s] of score) {
    const h = hit.get(i);
    if (h < need) continue;
    items.push({ i, score: s * Math.pow(h / parsed.terms.length, 1.5) });
  }
  items.sort((a, c) => c.score - a.score || a.i - c.i);
  return { items, ranked: true };
}

// ---------- highlighting ----------
function matcher(parsed) {
  if (parsed._re !== undefined) return parsed._re;
  const word = [];
  const loose = [];
  for (const p of parsed.phrases) loose.push(escRe(p));
  parsed.raw.forEach((r, i) => {
    const alts = new Set([r, parsed.terms[i]]);
    for (const a of alts) {
      if (!a) continue;
      if (hasCJK(a)) loose.push(escRe(a));
      else word.push(escRe(a));
    }
  });
  const parts = [];
  if (word.length) parts.push(`(?<![\\p{L}\\p{N}])(?:${word.sort((a, b) => b.length - a.length).join('|')})[\\p{L}\\p{N}]*`);
  if (loose.length) parts.push(loose.sort((a, b) => b.length - a.length).join('|'));
  parsed._re = parts.length ? parts.join('|') : null;
  return parsed._re;
}

function marks(text, src) {
  const re = new RegExp(src, 'giu');
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (!m[0]) {
      re.lastIndex++;
      continue;
    }
    out += esc(text.slice(last, m.index)) + '<mark>' + esc(m[0]) + '</mark>';
    last = m.index + m[0].length;
  }
  return out + esc(text.slice(last));
}

export function highlightHTML(text, parsed) {
  const src = matcher(parsed);
  return src ? marks(String(text), src) : esc(text);
}

export function snippetHTML(text, parsed, width = 240) {
  const src = matcher(parsed);
  const flatText = String(text).replace(/\s+/g, ' ');
  if (!src) return esc(flatText.slice(0, width)) + (flatText.length > width ? '\u2026' : '');
  const re = new RegExp(src, 'giu');
  const pos = [];
  let m;
  while ((m = re.exec(flatText)) && pos.length < 500) {
    if (!m[0]) re.lastIndex++;
    else pos.push(m.index);
  }
  if (!pos.length) return esc(flatText.slice(0, width)) + (flatText.length > width ? '\u2026' : '');
  let bestAt = pos[0];
  let bestN = 0;
  for (const p of pos) {
    let n = 0;
    for (const q of pos) if (q >= p - 40 && q <= p + width - 60) n++;
    if (n > bestN) {
      bestN = n;
      bestAt = p;
    }
  }
  let start = Math.max(0, bestAt - 60);
  if (start > 0) {
    const sp = flatText.indexOf(' ', start);
    if (sp > -1 && sp < bestAt) start = sp + 1;
  }
  let end = Math.min(flatText.length, start + width);
  if (end < flatText.length) {
    const sp = flatText.lastIndexOf(' ', end);
    if (sp > start + width / 2) end = sp;
  }
  return (start > 0 ? '\u2026' : '') + marks(flatText.slice(start, end), src) + (end < flatText.length ? '\u2026' : '');
}
