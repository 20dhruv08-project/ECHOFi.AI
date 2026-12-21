import * as db from './lib/db.js';
import { flat, extractCode, extractLinks, contextPack, toMarkdown, fmtDate, relTime } from './lib/text.js';
import { parseQuery, buildIndex, search, snippetHTML, highlightHTML, esc } from './lib/search.js';
import { PLATFORMS, ORDER, DEFAULT_ENABLED, PLATFORM_NAMES, isPage } from './lib/platforms.js';
import { toRecords } from './lib/importers.js';
import { keywordsOf } from './lib/text.js';

const $ = (s, r = document) => r.querySelector(s);
const mono = (p, size = '') => `<span class="mono ${size}" style="--pc:${PLATFORMS[p] ? PLATFORMS[p].color : 'var(--ink-3)'}">${PLATFORMS[p] ? PLATFORMS[p].mark : '?'}</span>`;
const enabledList = () => (Array.isArray(S.settings.enabled) ? S.settings.enabled : DEFAULT_ENABLED).filter((p) => PLATFORMS[p]);
const PAGE = 40;

const S = {
  metas: [], metaMap: new Map(), bodies: new Map(), texts: [], lower: [], index: null,
  platform: 'all', tab: 'chats', q: '', disabled: new Set(), shown: PAGE,
  code: null, links: null, lang: null, readerKey: null, sync: {}, settings: {}, lastLoad: 0, gems: [],
};

// ---------- loading ----------
async function load() {
  const [metas, bodies] = await Promise.all([db.allMeta(), db.allBodies()]);
  metas.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  S.metas = metas;
  S.metaMap = new Map(metas.map((m) => [m.key, m]));
  S.bodies = new Map(bodies.map((b) => [b.key, b.messages]));
  S.texts = metas.map((m) => flat(S.bodies.get(m.key)));
  S.lower = new Array(metas.length);
  S.index = buildIndex(metas.map((m, i) => ({ title: m.title, text: S.texts[i] })));
  S.code = null;
  S.links = null;
  S.lastLoad = Date.now();
  const old = Date.now() - 45 * 86400000;
  const pool = metas.filter((m) => m.hasBody && (m.msgCount || 0) >= 6 && (m.updatedAt || 0) < old && !m.dateApprox);
  S.gems = pool.sort(() => Math.random() - 0.5).slice(0, 4).map((m) => m.key);
  renderRail();
  render();
  setTimeout(computeExtras, 60);
}

const getLower = (i) => S.lower[i] || (S.lower[i] = (S.metas[i].title + '\n' + S.texts[i]).toLowerCase());
const isRunning = () => Object.values(S.sync).some((s) => s && s.status === 'running');

// ---------- small helpers ----------
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), 2600);
}
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const safeName = (s) => (s || 'chat').replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) || 'chat';
const dateText = (m) => (m.dateApprox ? 'first saved ' + fmtDate(m.updatedAt) : fmtDate(m.updatedAt));
const rings = (n) =>
  `<svg class="echo" viewBox="0 0 24 24" width="22" height="22" role="img" aria-label="${['', 'Weak', 'Good', 'Strong'][n]} match"><circle cx="12" cy="12" r="2.4" fill="currentColor"/><circle cx="12" cy="12" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8" opacity="${n >= 2 ? 1 : 0.18}"/><circle cx="12" cy="12" r="10.5" fill="none" stroke="currentColor" stroke-width="1.8" opacity="${n >= 3 ? 1 : 0.18}"/></svg>`;

// ---------- sidebar ----------
function renderRail() {
  const c = { all: S.metas.length, starred: 0 };
  const pending = {};
  for (const m of S.metas) {
    c[m.platform] = (c[m.platform] || 0) + 1;
    if (m.starred) c.starred++;
    if (isPage(m.platform) && !m.hasBody) pending[m.platform] = (pending[m.platform] || 0) + 1;
  }
  const on = enabledList();
  const shown = ORDER.filter((p) => on.includes(p) || c[p]);

  $('#filters').innerHTML =
    `<button data-p="all"><span>All chats</span><b>${c.all || ''}</b></button>` +
    shown.map((p) => `<button data-p="${p}">${mono(p, 'sm')}<span>${PLATFORMS[p].name}</span><b>${c[p] || ''}</b></button>`).join('') +
    `<button data-p="starred"><span class="star-ico">&#9733;</span><span>Starred</span><b>${c.starred || ''}</b></button>`;
  document.querySelectorAll('#filters button').forEach((b) => b.classList.toggle('on', b.dataset.p === S.platform));

  const attention = shown.filter((p) => {
    const st = S.sync[p] || {};
    return st.status === 'running' || st.status === 'needs-login' || st.status === 'error' || pending[p];
  });
  const rows = attention.map((p) => {
    const s = S.sync[p] || {};
    const run = s.status === 'running';
    let l2 = '';
    let cls = '';
    if (run) l2 = esc(s.message || 'Syncing...');
    else if (s.status === 'needs-login') {
      l2 = `${esc(s.message || 'Log in first.')} <a data-open="${p}">Open ${PLATFORMS[p].name}</a>`;
      cls = 'warn';
    } else if (s.status === 'error') {
      l2 = esc(s.message || 'Something went wrong.');
      cls = 'warn';
    }
    if (pending[p] && !run) l2 += `${l2 ? '<br>' : ''}<a data-deep="${p}">Save chats in full</a> (${pending[p]} title-only)`;
    const pct = run && s.total ? Math.round((s.done / s.total) * 100) : 0;
    return `<li style="--pc:${PLATFORMS[p].color}"><div class="l1">${mono(p, 'sm')}${PLATFORMS[p].name}</div><div class="l2 ${cls}">${l2}</div>${run && s.total ? `<div class="mini"><i style="width:${pct}%"></i></div>` : ''}</li>`;
  });
  if (!rows.length) {
    const last = Math.max(0, ...shown.map((p) => (S.sync[p] || {}).lastDone || 0));
    rows.push(`<li class="calm">${last ? 'Last synced ' + relTime(last) : 'Not synced yet'}</li>`);
  }
  $('#syncRows').innerHTML = rows.join('');
  $('#syncBtn').disabled = isRunning();
  $('#syncBtn').textContent = isRunning() ? 'Syncing...' : 'Sync all chats';
  $('#setAuto').checked = S.settings.autoCapture !== false;
  $('#setSync').checked = S.settings.autoSync !== false;
}

// ---------- assistants panel ----------
function renderAssistants() {
  const on = enabledList();
  const counts = {};
  for (const m of S.metas) counts[m.platform] = (counts[m.platform] || 0) + 1;
  $('#asGrid').innerHTML = ORDER.map((p) => {
    const pl = PLATFORMS[p];
    return `<label class="as" style="--pc:${pl.color}"><input type="checkbox" data-as="${p}" ${on.includes(p) ? 'checked' : ''}>
      ${mono(p, 'lg')}<span class="as-t"><strong>${pl.name}</strong><em>${counts[p] ? counts[p].toLocaleString() + (counts[p] === 1 ? ' chat saved' : ' chats saved') : pl.mode === 'api' ? 'Full text, fast' : 'Reads the page'}</em></span><i class="sw" aria-hidden="true"></i></label>`;
  }).join('');
}
function openAssistants() {
  renderAssistants();
  const d = $('#assistants');
  if (!d.open) d.showModal();
}

// ---------- results ----------
function currentParsed() {
  return parseQuery(S.tab === 'chats' ? S.q : '', { disabled: S.disabled });
}

function render() {
  const tabs = document.querySelectorAll('#tabs button');
  tabs.forEach((b) => b.classList.toggle('on', b.dataset.t === S.tab));
  $('#tryline').hidden = !!S.q;
  if (S.tab === 'code') return renderCode();
  if (S.tab === 'links') return renderLinks();
  renderChats();
}

function renderChips(parsed) {
  $('#chips').innerHTML = parsed.chips
    .map((c, i) => `<span class="chip">${esc(c.label)}${c.kind === 'phrase' ? '' : `<button data-chip="${c.kind}" aria-label="Ignore ${esc(c.label)}">&times;</button>`}</span>`)
    .join('');
}

function renderChats() {
  const view = $('#view');
  const parsed = parseQuery(S.q, { disabled: S.disabled });
  renderChips(parsed);

  if (!S.metas.length) {
    const on = enabledList();
    const orbit = ORDER.map((p, i) => `<span class="sat" style="--a:${Math.round((360 / ORDER.length) * i)}deg;--r:${i % 2 ? 'var(--r2)' : 'var(--r3)'}"><span class="sat-in">${mono(p)}</span></span>`).join('');
    view.innerHTML = `<div class="hero">
      <div class="radar" aria-hidden="true"><i></i><i></i><i></i><span class="core"></span><div class="orbit">${orbit}</div></div>
      <h2>Every chat you have had with an AI, findable in seconds.</h2>
      <p>ECHOFi keeps a private copy of your conversations in this browser and lets you search them by describing what you remember, like <em>claude visa last month</em>. Nothing is uploaded anywhere.</p>
      <div class="hero-actions"><button class="btn primary big" id="emptySync">Sync ${on.length === 1 ? PLATFORMS[on[0]].name : 'my chats'}</button><button class="btn big" id="emptyAdd">Choose assistants</button></div>
      <ol class="steps"><li>Stay logged in to the assistants you use, in this browser.</li><li>Press Sync. ECHOFi reads your chats with the sessions you already have open.</li><li>Search in plain words. Dates, assistants and typos are understood.</li></ol>
      <p class="hero-note">Have an official data export? Use <strong>Import</strong> in the sidebar to load a ChatGPT or Claude <code>conversations.json</code> without syncing.</p>
    </div>`;
    return;
  }

  const hasQ = parsed.terms.length || parsed.phrases.length;
  const hasFilter = parsed.platforms.size || parsed.from != null || parsed.starred;
  const res = search(S.index, S.metas, parsed, getLower);
  let items = res.items;
  if (S.platform === 'starred') items = items.filter((r) => S.metas[r.i].starred);
  else if (S.platform !== 'all') items = items.filter((r) => S.metas[r.i].platform === S.platform);

  let html = '';
  if (!hasQ && !hasFilter && S.platform === 'all') html += homeHeader();

  if (!items.length) {
    const titleOnly = S.metas.filter((m) => !m.hasBody).length;
    html += `<div class="empty"><h2>No chats match</h2><p>Nothing in ${S.metas.length.toLocaleString()} chats fits that. Check the spelling, remove a filter above, or try fewer words.</p>${titleOnly ? `<p class="dim">${titleOnly} chats are saved by title only, so only their titles can match.</p>` : ''}</div>`;
    view.innerHTML = html;
    return;
  }

  const top = items[0].score || 1;
  const shown = items.slice(0, S.shown);
  const label = res.ranked ? 'best matches first' : 'newest first';
  html += `<p class="summary">${items.length.toLocaleString()} ${items.length === 1 ? 'chat' : 'chats'}, ${label}</p><div class="list">`;
  html += shown.map((r) => cardHTML(r, parsed, res.ranked, top)).join('');
  html += '</div>';
  if (items.length > shown.length) html += `<p class="more"><button class="btn" id="moreBtn">Show ${Math.min(PAGE, items.length - shown.length)} more</button></p>`;
  view.innerHTML = html;
}

function cardHTML(r, parsed, ranked, top) {
  const m = S.metas[r.i];
  const text = (S.texts[r.i] || '').replace(/```[\w+#.-]*/g, ' ').replace(/\*\*/g, '');
  let snip;
  if (!text) snip = '<em class="dim">Saved by title only. Open the chat, or use "Save chats in full" in the sidebar.</em>';
  else if (ranked) snip = snippetHTML(text, parsed);
  else snip = esc(text.slice(0, 220).replace(/\s+/g, ' ')) + (text.length > 220 ? '\u2026' : '');
  const level = ranked ? (r.score / top > 0.66 ? 3 : r.score / top > 0.33 ? 2 : 1) : 0;
  const kws = (m.keywords || []).slice(0, 5).map((k) => `<button class="kw" data-kw="${esc(k)}">${esc(k)}</button>`).join('');
  return `<article class="card" data-key="${esc(m.key)}" style="--pc:${PLATFORMS[m.platform] ? PLATFORMS[m.platform].color : 'var(--line)'}">
    <div>
      <h3 class="ct"><a data-act="read">${highlightHTML(m.title, parsed)}</a></h3>
      <p class="snip">${snip}</p>
      ${kws ? `<div class="kws">${kws}</div>` : ''}
    </div>
    <div class="side">
      ${level ? rings(level) : ''}
      <span class="badge">${mono(m.platform, 'sm')}${esc(PLATFORM_NAMES[m.platform] || m.platform)}</span>
      <span title="${esc(m.updatedAt ? new Date(m.updatedAt).toLocaleString() : '')}">${esc(dateText(m))}</span>
      ${m.msgCount ? `<span>${m.msgCount} messages</span>` : ''}
      ${m.goneFromSite ? '<span class="gone" title="This chat was deleted or moved on the site. Your saved copy is safe here.">deleted on site \u00b7 saved here</span>' : ''}
    </div>
    <div class="acts">
      <button class="btn" data-act="read">Read</button>
      <a class="btn" href="${esc(m.url)}" target="_blank" rel="noopener noreferrer">Open original</a>
      <button class="btn star ${m.starred ? 'on' : ''}" data-act="star" aria-pressed="${!!m.starred}">${m.starred ? '\u2605 Starred' : '\u2606 Star'}</button>
      <button class="btn" data-act="menu" aria-haspopup="true">More</button>
    </div>
  </article>`;
}

function homeHeader() {
  const msgs = S.metas.reduce((n, m) => n + (m.msgCount || 0), 0);
  const platforms = new Set(S.metas.map((m) => m.platform)).size;
  let h = `<div class="stats"><div><strong>${S.metas.length.toLocaleString()}</strong>chats</div><div><strong>${msgs.toLocaleString()}</strong>messages</div><div><strong>${platforms}</strong>${platforms === 1 ? 'assistant' : 'assistants'}</div></div>`;
  const now = new Date();
  const months = [];
  for (let k = 11; k >= 0; k--) {
    const d = new Date(now.getFullYear(), now.getMonth() - k, 1);
    months.push({ d, n: 0 });
  }
  for (const m of S.metas) {
    if (m.dateApprox || !m.updatedAt) continue;
    const t = new Date(m.updatedAt);
    const idx = (t.getFullYear() - months[0].d.getFullYear()) * 12 + t.getMonth() - months[0].d.getMonth();
    if (idx >= 0 && idx < 12) months[idx].n++;
  }
  const max = Math.max(1, ...months.map((x) => x.n));
  if (months.some((x) => x.n)) {
    h += '<div class="section-h">Your last 12 months</div><div class="timeline">' +
      months.map((x) => {
        const lab = x.d.toLocaleString(undefined, { month: 'short' });
        const q = `in ${lab} ${x.d.getFullYear()}`;
        return `<button data-q="${esc(q)}" title="${x.n} chats in ${esc(lab)} ${x.d.getFullYear()}"><i style="height:${Math.max(2, Math.round((x.n / max) * 52))}px"></i>${esc(lab[0])}</button>`;
      }).join('') + '</div>';
  }
  const gems = S.gems.map((k) => S.metaMap.get(k)).filter(Boolean);
  if (gems.length) {
    h += '<div class="section-h">Worth another look</div><div class="gems">' +
      gems.map((m) => `<button class="gem" data-gem="${esc(m.key)}"><strong>${esc(m.title)}</strong><span>${PLATFORM_NAMES[m.platform] || m.platform}, ${esc(fmtDate(m.updatedAt))}</span></button>`).join('') + '</div>';
  }
  return h + '<div class="section-h">Recent</div>';
}

// ---------- code and links ----------
function buildCode() {
  const out = [];
  S.metas.forEach((m, i) => {
    const t = S.texts[i];
    if (!t || t.indexOf('```') < 0) return;
    for (const c of extractCode(t)) out.push({ ...c, i, low: (c.lang + ' ' + c.code + ' ' + m.title).toLowerCase() });
  });
  return out;
}
function buildLinks() {
  const map = new Map();
  S.metas.forEach((m, i) => {
    const t = S.texts[i];
    if (!t || t.indexOf('http') < 0) return;
    for (const u of extractLinks(t)) {
      const e = map.get(u);
      if (e) e.n++;
      else map.set(u, { url: u, i, n: 1 });
    }
  });
  return [...map.values()];
}
function computeExtras() {
  if (!S.code) S.code = buildCode();
  if (!S.links) S.links = buildLinks();
  $('#n-code').textContent = S.code.length || '';
  $('#n-links').textContent = S.links.length || '';
}
const platOk = (m) => S.platform === 'all' || (S.platform === 'starred' ? m.starred : m.platform === S.platform);
const words = () => S.q.toLowerCase().split(/\s+/).filter(Boolean);

function renderCode() {
  $('#chips').innerHTML = '';
  computeExtras();
  const w = words();
  let list = S.code.filter((c) => platOk(S.metas[c.i]) && w.every((x) => c.low.includes(x)));
  const counts = new Map();
  for (const c of list) counts.set(c.lang, (counts.get(c.lang) || 0) + 1);
  const langs = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  if (S.lang) list = list.filter((c) => c.lang === S.lang);
  let h = '';
  if (langs.length) h += '<div class="langs">' + langs.map(([l, n]) => `<button data-lang="${esc(l)}" class="${S.lang === l ? 'on' : ''}">${esc(l)} ${n}</button>`).join('') + '</div>';
  if (!list.length) {
    $('#view').innerHTML = h + '<div class="empty"><h2>No code found</h2><p>Code blocks from your saved chats show up here. Type in the search box to filter them by language, words in the code, or chat title.</p></div>';
    return;
  }
  h += `<p class="summary">${list.length.toLocaleString()} code blocks, newest chats first</p><div class="list">`;
  h += list.slice(0, S.shown).map((c) => {
    const m = S.metas[c.i];
    const lines = c.code.split('\n');
    const preview = lines.slice(0, 14).join('\n') + (lines.length > 14 ? `\n\u2026 ${lines.length - 14} more lines` : '');
    return `<article class="codeitem"><div class="ch"><span class="lang">${esc(c.lang)}</span><a data-act="read" data-key="${esc(m.key)}">${esc(m.title)}</a><span class="dim">${esc(PLATFORM_NAMES[m.platform])}</span><button class="btn" data-copycode="${S.code.indexOf(c)}">Copy</button></div><pre><code>${esc(preview)}</code></pre></article>`;
  }).join('') + '</div>';
  if (list.length > S.shown) h += '<p class="more"><button class="btn" id="moreBtn">Show more</button></p>';
  $('#view').innerHTML = h;
}

function renderLinks() {
  $('#chips').innerHTML = '';
  computeExtras();
  const w = words();
  const list = S.links.filter((l) => platOk(S.metas[l.i]) && w.every((x) => (l.url + ' ' + S.metas[l.i].title).toLowerCase().includes(x)));
  if (!list.length) {
    $('#view').innerHTML = '<div class="empty"><h2>No links found</h2><p>Links that appeared in your chats are collected here. Type to filter by address or chat title.</p></div>';
    return;
  }
  let h = `<p class="summary">${list.length.toLocaleString()} links from your chats</p><div class="list">`;
  h += list.slice(0, S.shown).map((l) => {
    const m = S.metas[l.i];
    return `<div class="linkrow"><a class="u" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.url.replace(/^https?:\/\//, '').slice(0, 110))}</a><span class="src">${l.n > 1 ? l.n + ' chats' : ''}</span><button data-act="read" data-key="${esc(m.key)}">${esc(m.title)}</button><span class="src">${esc(PLATFORM_NAMES[m.platform])}</span></div>`;
  }).join('') + '</div>';
  if (list.length > S.shown) h += '<p class="more"><button class="btn" id="moreBtn">Show more</button></p>';
  $('#view').innerHTML = h;
}

// ---------- reader ----------
function inline(t, parsed) {
  if (!t.trim()) return '';
  let h = highlightHTML(t, parsed)
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/\n/g, '<br>');
  return `<p>${h}</p>`;
}
function mdLite(text, parsed) {
  let out = '';
  let last = 0;
  const re = /```([\w+#.-]*)[^\S\n]*\n([\s\S]*?)(?:```|$)/g;
  let m;
  while ((m = re.exec(text))) {
    out += inline(text.slice(last, m.index), parsed);
    out += `<div class="code"><div class="code-h"><span>${esc(m[1] || 'code')}</span><button data-copyblock>Copy</button></div><pre><code>${highlightHTML(m[2].replace(/\n$/, ''), parsed)}</code></pre></div>`;
    last = re.lastIndex;
    if (m[0].length === 0) re.lastIndex++;
  }
  return out + inline(text.slice(last), parsed);
}

function openReader(key) {
  const m = S.metaMap.get(key);
  if (!m) return;
  S.readerKey = key;
  const parsed = S.tab === 'chats' ? parseQuery(S.q, { disabled: S.disabled }) : parseQuery('');
  $('#rTitle').textContent = m.title;
  $('#rMeta').innerHTML = `<span class="badge">${mono(m.platform, 'sm')}${esc(PLATFORM_NAMES[m.platform] || m.platform)}</span><span>${esc(dateText(m))}</span>${m.msgCount ? `<span>${m.msgCount} messages</span>` : ''}`;
  $('#rOpen').href = m.url;
  const msgs = S.bodies.get(key);
  const name = PLATFORM_NAMES[m.platform];
  $('#rBody').innerHTML = msgs && msgs.length
    ? msgs.map((x) => `<div class="msg ${x.r}"><div class="who">${x.r === 'u' ? 'Me' : esc(name)}</div><div class="txt">${mdLite(x.t, parsed)}</div></div>`).join('')
    : `<div class="notice">Only the title of this chat is saved so far. Open the original to read it; it will be saved in full the next time you open it, or when you run "Save chats in full" in the sidebar.</div>`;
  $('#reader').hidden = false;
  $('#rBody').scrollTop = 0;
  const first = $('#rBody mark');
  if (first) first.scrollIntoView({ block: 'center' });
}
function closeReader() {
  $('#reader').hidden = true;
  S.readerKey = null;
}

// ---------- actions ----------
function showMenu(anchor, key) {
  const m = S.metaMap.get(key);
  const hasBody = S.bodies.has(key);
  const others = enabledList().slice(0, 8);
  const pop = $('#pop');
  pop.dataset.key = key;
  pop.innerHTML =
    `<button data-pa="pack" ${hasBody ? '' : 'disabled'}>Copy as context for another chat</button>` +
    others.map((p) => `<button data-pa="cont:${p}" ${hasBody ? '' : 'disabled'}>Continue in ${PLATFORMS[p].name}</button>`).join('') +
    '<hr>' +
    `<button data-pa="md" ${hasBody ? '' : 'disabled'}>Export as Markdown</button>` +
    `<button data-pa="del" class="danger">Remove from vault</button>`;
  pop.hidden = false;
  const r = anchor.getBoundingClientRect();
  const w = pop.offsetWidth;
  pop.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)) + 'px';
  const h = pop.offsetHeight;
  pop.style.top = (r.bottom + h + 12 > window.innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6) + 'px';
}

async function popAction(act, key) {
  const m = S.metaMap.get(key);
  const msgs = S.bodies.get(key);
  if (act === 'pack' && msgs) {
    await copy(contextPack(m, msgs));
    toast('Copied. Paste it into any chat to pick up where you left off.');
  } else if (act.startsWith('cont:') && msgs) {
    const p = act.slice(5);
    await copy(contextPack(m, msgs));
    chrome.tabs.create({ url: PLATFORMS[p].newChat });
    toast(`Copied. Paste it into the new ${PLATFORM_NAMES[p]} chat.`);
  } else if (act === 'md' && msgs) {
    download(safeName(m.title) + '.md', toMarkdown(m, msgs), 'text/markdown');
  } else if (act === 'del') {
    if (!confirm(`Remove "${m.title}" from your vault? The original chat on ${PLATFORM_NAMES[m.platform] || m.platform} is not touched.`)) return;
    await db.remove([key]);
    if (S.readerKey === key) closeReader();
    await load();
    toast('Removed from vault.');
  }
}

async function toggleStar(key) {
  const m = S.metaMap.get(key);
  m.starred = !m.starred;
  await db.patchMeta(key, { starred: m.starred });
  renderRail();
  render();
}

// ---------- events ----------
$('#view').addEventListener('click', async (e) => {
  const t = e.target;
  const card = t.closest('[data-key]');
  const actEl = t.closest('[data-act]');
  if (actEl) {
    const key = actEl.dataset.key || (card && card.dataset.key);
    if (actEl.dataset.act === 'read') openReader(key);
    else if (actEl.dataset.act === 'star') toggleStar(key);
    else if (actEl.dataset.act === 'menu') {
      e.stopPropagation();
      showMenu(actEl, key);
    }
    return;
  }
  const kw = t.closest('[data-kw]');
  if (kw) return setQuery(kw.dataset.kw);
  const q = t.closest('[data-q]');
  if (q) return setQuery(q.dataset.q);
  const gem = t.closest('[data-gem]');
  if (gem) return openReader(gem.dataset.gem);
  const lang = t.closest('[data-lang]');
  if (lang) {
    S.lang = S.lang === lang.dataset.lang ? null : lang.dataset.lang;
    S.shown = PAGE;
    return render();
  }
  const cc = t.closest('[data-copycode]');
  if (cc) {
    await copy(S.code[Number(cc.dataset.copycode)].code);
    return toast('Code copied.');
  }
  if (t.closest('#moreBtn')) {
    S.shown += PAGE;
    return render();
  }
  if (t.closest('#emptySync')) chrome.runtime.sendMessage({ type: 'sync-all' });
  if (t.closest('#emptyAdd')) openAssistants();
});

$('#rBody').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copyblock]');
  if (b) {
    await copy(b.closest('.code').querySelector('pre').textContent);
    b.textContent = 'Copied';
    setTimeout(() => (b.textContent = 'Copy'), 1200);
  }
});
$('#rClose').addEventListener('click', closeReader);
$('#rMenu').addEventListener('click', (e) => {
  e.stopPropagation();
  if (S.readerKey) showMenu(e.currentTarget, S.readerKey);
});
$('#pop').addEventListener('click', (e) => {
  const b = e.target.closest('[data-pa]');
  if (!b || b.disabled) return;
  const key = $('#pop').dataset.key;
  $('#pop').hidden = true;
  popAction(b.dataset.pa, key);
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('#pop')) $('#pop').hidden = true;
});
document.addEventListener('keydown', (e) => {
  const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName);
  if (e.key === '/' && !typing) {
    e.preventDefault();
    $('#q').focus();
  } else if (e.key === 'Escape') {
    if (!$('#pop').hidden) $('#pop').hidden = true;
    else if (!$('#reader').hidden) closeReader();
    else if (typing) document.activeElement.blur();
  }
});

function setQuery(q) {
  S.q = q;
  S.disabled = new Set();
  S.shown = PAGE;
  $('#q').value = q;
  if (S.tab !== 'chats' && q) {
    /* keep tab: filter applies there too */
  }
  render();
}
let typeTimer;
$('#q').addEventListener('input', (e) => {
  clearTimeout(typeTimer);
  typeTimer = setTimeout(() => {
    S.q = e.target.value;
    S.disabled = new Set();
    S.shown = PAGE;
    S.lang = null;
    render();
  }, 110);
});
$('#finder').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = $('#finder');
  f.classList.remove('ping');
  void f.offsetWidth;
  f.classList.add('ping');
  S.q = $('#q').value;
  render();
  const first = $('.card .ct a');
  if (first && S.q) first.focus();
});
$('#chips').addEventListener('click', (e) => {
  const b = e.target.closest('[data-chip]');
  if (!b) return;
  S.disabled.add(b.dataset.chip);
  render();
});
$('#tryline').addEventListener('click', (e) => {
  const a = e.target.closest('[data-ex]');
  if (a) setQuery(a.dataset.ex);
});
$('#filters').addEventListener('click', (e) => {
  const b = e.target.closest('[data-p]');
  if (!b) return;
  S.platform = b.dataset.p;
  S.shown = PAGE;
  renderRail();
  render();
});
$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-t]');
  if (!b) return;
  S.tab = b.dataset.t;
  S.shown = PAGE;
  S.lang = null;
  render();
});
$('#syncBtn').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'sync-all' }));
$('#syncRows').addEventListener('click', (e) => {
  const o = e.target.closest('[data-open]');
  if (o) chrome.tabs.create({ url: PLATFORMS[o.dataset.open].home });
  const d = e.target.closest('[data-deep]');
  if (d) chrome.runtime.sendMessage({ type: 'deep-save', platform: d.dataset.deep, limit: 15 });
});
$('#addAssistants').addEventListener('click', openAssistants);
$('#asClose').addEventListener('click', () => $('#assistants').close());
$('#assistants').addEventListener('click', (e) => {
  if (e.target === $('#assistants')) $('#assistants').close();
});
$('#asGrid').addEventListener('change', async (e) => {
  const cb = e.target.closest('[data-as]');
  if (!cb) return;
  const next = new Set(enabledList());
  if (cb.checked) next.add(cb.dataset.as);
  else next.delete(cb.dataset.as);
  await saveSetting({ enabled: ORDER.filter((p) => next.has(p)) });
  renderRail();
});

async function saveSetting(patch) {
  const { settings = {} } = await chrome.storage.local.get('settings');
  S.settings = { ...settings, ...patch };
  await chrome.storage.local.set({ settings: S.settings });
}
$('#setAuto').addEventListener('change', (e) => saveSetting({ autoCapture: e.target.checked }));
$('#setSync').addEventListener('change', (e) => saveSetting({ autoSync: e.target.checked }));

$('#exportBtn').addEventListener('click', async () => {
  const data = await db.exportAll();
  download(`echofi-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data), 'application/json');
});
$('#importBtn').addEventListener('click', () => $('#importFile').click());
$('#importFile').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const json = JSON.parse(await f.text());
    let n;
    if (db.isBackup(json)) n = await db.importAll(json);
    else {
      const recs = toRecords(json);
      await db.upsert(recs);
      n = recs.length;
    }
    await load();
    toast(`Imported ${n} chats.`);
  } catch (err) {
    toast(err instanceof SyntaxError ? 'That file is not valid JSON.' : err.message || 'Could not read that file.');
  }
});
$('#wipeBtn').addEventListener('click', async () => {
  if (!S.metas.length) return;
  if (!confirm(`Delete all ${S.metas.length} chats from the vault? Your chats on the assistants themselves are not touched. This cannot be undone.`)) return;
  await db.clearAll();
  closeReader();
  await load();
  toast('Vault emptied.');
});

// ---------- live updates ----------
let reloadTimer;
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local') return;
  if (ch.settings) {
    S.settings = ch.settings.newValue || {};
    renderRail();
  }
  if (ch.syncState) {
    const was = isRunning();
    S.sync = ch.syncState.newValue || {};
    renderRail();
    if (was && !isRunning()) load();
  }
  if (ch.dbTick) {
    clearTimeout(reloadTimer);
    const wait = isRunning() ? Math.max(1200, 15000 - (Date.now() - S.lastLoad)) : 1200;
    reloadTimer = setTimeout(load, wait);
  }
});

// ---------- start ----------
(async function init() {
  const st = await chrome.storage.local.get(['syncState', 'settings']);
  S.sync = st.syncState || {};
  S.settings = st.settings || {};
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get('q')) {
    S.q = h.get('q');
    $('#q').value = S.q;
  }
  await load();
  if (h.has('assistants') || location.hash === '#assistants') openAssistants();
  else if (!S.q) $('#q').focus();
})();
window.addEventListener('hashchange', () => {
  if (location.hash === '#assistants') openAssistants();
  const q = new URLSearchParams(location.hash.slice(1)).get('q');
  if (q != null) setQuery(q);
});