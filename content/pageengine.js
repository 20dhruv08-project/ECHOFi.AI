// Page-based capture, used for every assistant that has no simple history endpoint.
//  - "Sync" scrolls the sidebar and saves every chat title (so you can find chats by name).
//  - The full text of a chat is saved when it is open on screen, or in bulk with "Save in full".
// Sites change their page structure often. The selectors live in content/sites.js, which is the
// only file to adjust if a site stops being captured.
(() => {
  const C = globalThis.EchoCommon;
  if (!C || globalThis.EchoPage) return;

  const SIDE = 'nav, aside, [role="navigation"], [class*="idebar"], [class*="istory"], bard-sidenav, side-navigation-content';

  // Used when a site's own selectors find nothing.
  const GENERIC = [
    { message: '[data-message-author-role]', isUser: (e) => e.getAttribute('data-message-author-role') === 'user' },
    { message: '[data-role]', isUser: (e) => /^(user|human)$/.test(e.getAttribute('data-role')) },
    {
      user: ['[data-testid*="user-message"]', '[class*="user-message"]', '[class*="UserMessage"]', '[class*="human-message"]', '[class*="query-text"]'],
      assistant: ['[data-testid*="assistant-message"]', '[data-testid*="bot-message"]', '[class*="assistant-message"]', '[class*="AssistantMessage"]', '[class*="bot-message"]', '[class*="ai-message"]', '[class*="response-message"]'],
    },
  ];

  function domToText(root) {
    const BLOCK = new Set(['P', 'DIV', 'LI', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TABLE', 'TR', 'BLOCKQUOTE', 'SECTION']);
    const SKIP = new Set(['SCRIPT', 'STYLE', 'BUTTON', 'MAT-ICON', 'SVG', 'NOSCRIPT', 'TEXTAREA', 'INPUT']);
    let out = '';
    (function walk(n) {
      if (n.nodeType === 3) {
        out += n.nodeValue;
        return;
      }
      if (n.nodeType !== 1) return;
      const tag = n.tagName.toUpperCase();
      const cls = (n.getAttribute && n.getAttribute('class')) || '';
      if (/visually-hidden|sr-only/.test(cls) || SKIP.has(tag)) return;
      if (tag === 'PRE' || tag === 'CODE-BLOCK') {
        const code = n.querySelector('code') || n;
        const lang = ((n.querySelector('.code-block-decorator span') || n.querySelector('.code-block-decorator') || n.querySelector('[class*="language-"]') || {}).textContent || '').trim().toLowerCase();
        out += '\n```' + (/^[a-z0-9+#.-]{1,15}$/.test(lang) ? lang : '') + '\n' + code.textContent.replace(/\n+$/, '') + '\n```\n';
        return;
      }
      if (tag === 'BR') {
        out += '\n';
        return;
      }
      if (tag === 'LI') out += '\n- ';
      if (tag === 'CODE') {
        out += '`' + n.textContent + '`';
        return;
      }
      for (const c of n.childNodes) walk(c);
      if (tag === 'TD' || tag === 'TH') out += ' | ';
      if (tag === 'A') {
        const href = n.getAttribute('href') || '';
        if (/^https?:\/\//.test(href) && !href.startsWith(location.origin) && !out.endsWith(href)) out += ' (' + href + ')';
      }
      if (BLOCK.has(tag)) out += '\n';
    })(root);
    return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  const outermost = (els) => els.filter((e) => !els.some((o) => o !== e && o.contains(e)));
  const first = (list) => {
    for (const s of list || []) {
      let els = [];
      try {
        els = [...document.querySelectorAll(s)];
      } catch (e) {}
      if (els.length) return outermost(els);
    }
    return [];
  };

  function byStrategy(st) {
    let tagged;
    if (st.message) {
      let els = [];
      try {
        els = outermost([...document.querySelectorAll(st.message)]);
      } catch (e) {}
      tagged = els.map((e) => ({ e, r: st.isUser(e) ? 'u' : 'a' }));
    } else {
      tagged = [...first(st.user).map((e) => ({ e, r: 'u' })), ...first(st.assistant).map((e) => ({ e, r: 'a' }))];
      tagged.sort((a, b) => (a.e.compareDocumentPosition(b.e) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    }
    const out = [];
    for (const { e, r } of tagged) {
      const t = domToText(e);
      const prev = out[out.length - 1];
      if (t && !(prev && prev.r === r && prev.t === t)) out.push({ r, t });
    }
    return out;
  }

  function scrapeMessages(cfg) {
    let best = [];
    for (const st of [...(cfg.strategies || []), ...GENERIC]) {
      const msgs = byStrategy(st);
      if (msgs.some((m) => m.r === 'u') && msgs.some((m) => m.r === 'a')) return msgs;
      if (msgs.length > best.length) best = msgs;
    }
    return best.some((m) => m.r === 'u') ? best : [];
  }

  function start(cfg) {
    const P = cfg.platform;
    let running = false;
    let lastSig = '';

    const idOf = (href) => {
      try {
        const m = new URL(href, location.href).pathname.match(cfg.id);
        return m ? m[1] : null;
      } catch (e) {
        return null;
      }
    };

    function sidebarItems(into) {
      const map = into || new Map();
      let roots = [];
      try {
        roots = [...document.querySelectorAll(cfg.side || SIDE)];
      } catch (e) {}
      const links = roots.length ? roots.flatMap((r) => [...r.querySelectorAll('a[href]')]) : [...document.querySelectorAll('a[href]')];
      for (const a of links) {
        const href = a.getAttribute('href');
        const id = idOf(href);
        if (!id || map.has(id)) continue;
        const el = (cfg.linkTitle && a.querySelector(cfg.linkTitle)) || a;
        const title = el.textContent.replace(/\s+/g, ' ').trim().slice(0, 200);
        if (!title) continue;
        map.set(id, { id, title, url: new URL(href, location.href).href.split('#')[0], order: map.size, el: a });
      }
      return map;
    }

    function scroller(el) {
      for (let p = el && el.parentElement; p && p !== document.body; p = p.parentElement) {
        const o = getComputedStyle(p).overflowY;
        if (/(auto|scroll)/.test(o) && p.scrollHeight > p.clientHeight + 20) return p;
      }
      return null;
    }

    async function collect(onProgress) {
      const all = sidebarItems();
      if (!all.size) return [];
      const sc = scroller([...all.values()][0].el);
      if (sc) {
        let stable = 0;
        for (let i = 0; i < 80 && stable < 3; i++) {
          const before = all.size;
          sc.scrollTop = sc.scrollHeight;
          await C.sleep(700);
          sidebarItems(all);
          onProgress(all.size);
          stable = all.size === before ? stable + 1 : 0;
        }
        sc.scrollTop = 0;
      }
      return [...all.values()];
    }

    function openTitle(id, msgs) {
      const side = sidebarItems().get(id);
      if (side && side.title) return side.title;
      const t = (document.title || '').replace(/\s+/g, ' ').trim();
      if (t && t.length > 3 && !new RegExp('^' + cfg.name + '$', 'i').test(t)) return t.slice(0, 120);
      const u = msgs.find((m) => m.r === 'u');
      return u ? u.t.replace(/\s+/g, ' ').slice(0, 80) : 'Untitled chat';
    }

    async function captureOpen(force) {
      const id = idOf(location.href);
      if (!id) return false;
      const messages = scrapeMessages(cfg);
      if (!messages.length) return false;
      const sig = id + ':' + messages.length + ':' + messages[messages.length - 1].t.length;
      if (!force && sig === lastSig) return false;
      lastSig = sig;
      const meta = { key: `${P}:${id}`, platform: P, id, title: openTitle(id, messages), url: location.origin + location.pathname };
      await C.send({ type: 'ingest', records: [{ meta, messages }] });
      return true;
    }

    async function syncAll() {
      if (running) return;
      running = true;
      try {
        C.report(P, { status: 'running', done: 0, total: 0, message: 'Reading your chat list...' });
        const items = await collect((n) => C.report(P, { status: 'running', message: `Reading your chat list... ${n} found` }));
        if (!items.length) {
          if (await captureOpen(true)) C.report(P, { status: 'done', message: 'Saved the open chat. Open the sidebar to sync the rest.' });
          else C.report(P, { status: 'needs-login', message: `Could not find your chats. Log in to ${cfg.name} and open its sidebar.` });
          return;
        }
        const records = items.map((it) => ({ meta: { key: `${P}:${it.id}`, platform: P, id: it.id, title: it.title, url: it.url, order: it.order }, messages: null }));
        for (let i = 0; i < records.length; i += 200) await C.send({ type: 'ingest', records: records.slice(i, i + 200) });
        await captureOpen(true);
        C.report(P, { status: 'done', done: items.length, total: items.length, message: `${items.length} chats found.` });
      } catch (e) {
        C.report(P, { status: 'error', message: `${cfg.name} sync failed: ${(e && e.message) || e}` });
      } finally {
        running = false;
      }
    }

    // Used when the background opens a chat in a hidden tab to save it in full.
    async function deepCapture() {
      for (let i = 0; i < 14; i++) {
        if (idOf(location.href) && scrapeMessages(cfg).length) {
          await C.sleep(1000);
          return captureOpen(true);
        }
        await C.sleep(900);
      }
      return false;
    }

    C.listen({ sync: syncAll, deep: deepCapture });
    C.watch(() => (running ? null : captureOpen(false)));
  }

  globalThis.EchoPage = { start, domToText, scrapeMessages };
})();
