// ChatGPT: reads your chats through the same private endpoints the ChatGPT page itself uses.
// These are not an official API, so they can change; if ChatGPT changes them this file is the one to update.
(() => {
  const C = globalThis.EchoCommon;
  if (!C || globalThis.__echofiChatgpt) return;
  globalThis.__echofiChatgpt = true;
  const P = 'chatgpt';
  let tokenCache = null;
  let running = false;
  let lastSig = '';

  const authError = () => Object.assign(new Error('auth'), { code: 'auth' });

  async function headers() {
    if (tokenCache && Date.now() < tokenCache.exp) return tokenCache.h;
    let j;
    try {
      const r = await fetch('/api/auth/session', { credentials: 'include' });
      if (!r.ok) throw authError();
      j = await r.json();
    } catch (e) {
      throw authError();
    }
    if (!j || !j.accessToken) throw authError();
    const h = { Authorization: 'Bearer ' + j.accessToken };
    const did = document.cookie.match(/oai-did=([^;]+)/);
    if (did) h['oai-device-id'] = did[1];
    tokenCache = { h, exp: Date.now() + 8 * 60 * 1000 };
    return h;
  }

  function contentText(c) {
    if (!c) return '';
    const type = c.content_type;
    if (type === 'code') {
      const lang = c.language && c.language !== 'unknown' ? c.language : '';
      return '```' + lang + '\n' + (c.text || '') + '\n```';
    }
    if (type !== 'text' && type !== 'multimodal_text') return '';
    return (c.parts || [])
      .map((p) => {
        if (typeof p === 'string') return p;
        if (p && p.content_type === 'image_asset_pointer') return '[image]';
        return (p && p.text) || '';
      })
      .join('\n')
      .replace(/\ue200[^\ue201]*\ue201/g, '')
      .replace(/[\ue000-\uf8ff]/g, '');
  }

  function parseConversation(conv) {
    const map = conv.mapping || {};
    const chain = [];
    const seen = new Set();
    let id = conv.current_node;
    while (id && map[id] && !seen.has(id)) {
      seen.add(id);
      chain.push(map[id]);
      id = map[id].parent;
    }
    chain.reverse();
    const out = [];
    for (const node of chain) {
      const m = node.message;
      if (!m || !m.author) continue;
      const role = m.author.role;
      if (role !== 'user' && role !== 'assistant') continue;
      if (m.metadata && m.metadata.is_visually_hidden_from_conversation) continue;
      const t = contentText(m.content).trim();
      if (t) out.push({ r: role === 'user' ? 'u' : 'a', t });
    }
    return out;
  }

  function baseMeta(id, title, createdAt, updatedAt) {
    return {
      key: `${P}:${id}`,
      platform: P,
      id,
      title: title || 'Untitled chat',
      url: `${location.origin}/c/${id}`,
      createdAt,
      updatedAt,
    };
  }

  // Reads the whole chat list. The list is ordered by "last updated", so a chat updated while we page through
  // jumps to the front and can push another one out of view; when the site's own total says we came up short,
  // we read the list once more and merge. `complete` is only true when every chat the site reports was seen.
  async function listAll(h, onPage) {
    const items = [];
    const seen = new Set();
    const byState = { false: new Set(), true: new Set() };
    let complete = false;
    for (let pass = 0; pass < 2 && !complete; pass++) {
      complete = true;
      for (const archived of [false, true]) {
        let offset = 0;
        let total = Infinity;
        for (;;) {
          let j;
          try {
            j = await C.fetchJson(`/backend-api/conversations?offset=${offset}&limit=100&order=updated&is_archived=${archived}`, { headers: h });
          } catch (e) {
            if (e.code === 'auth' || !archived) throw e;
            complete = false; // archived list is optional, but then we cannot claim to have seen everything
            break;
          }
          const page = (j && j.items) || [];
          if (j && typeof j.total === 'number') total = j.total;
          for (const c of page) {
            if (!c.id) continue;
            byState[archived].add(c.id);
            if (seen.has(c.id)) continue;
            seen.add(c.id);
            items.push({ meta: baseMeta(c.id, c.title, C.toMs(c.create_time), C.toMs(c.update_time)) });
          }
          offset += page.length;
          onPage(items.length);
          if (!page.length || offset >= total || offset > 30000) break;
          await C.sleep(150);
        }
        if (Number.isFinite(total) && byState[archived].size < total) complete = false;
      }
    }
    return { items, complete };
  }

  async function fetchRecord(it) {
    const h = await headers();
    const conv = await C.fetchJson(`/backend-api/conversation/${it.meta.id}`, { headers: h });
    const messages = parseConversation(conv);
    return { meta: { ...it.meta, title: conv.title || it.meta.title }, messages };
  }

  async function syncAll() {
    if (running) return;
    running = true;
    try {
      C.report(P, { status: 'running', done: 0, total: 0, message: 'Connecting to ChatGPT...' });
      const h = await headers();
      const { items, complete } = await listAll(h, (n) => C.report(P, { status: 'running', message: `Finding chats... ${n}` }));
      await C.syncFlow(P, items, fetchRecord, { complete });
    } catch (e) {
      if (e && e.code === 'auth') C.report(P, { status: 'needs-login', message: 'Log in to ChatGPT in this browser, then sync again.' });
      else C.report(P, { status: 'error', message: 'ChatGPT sync failed: ' + ((e && e.message) || e) });
    } finally {
      running = false;
    }
  }

  // Save the chat you are looking at, a few seconds after it stops changing.
  async function captureOpen() {
    const m = location.pathname.match(/\/c\/([\w-]{8,})/);
    if (!m || running) return;
    const h = await headers();
    const conv = await C.fetchJson(`/backend-api/conversation/${m[1]}`, { headers: h });
    const messages = parseConversation(conv);
    if (!messages.length) return;
    const sig = C.sigOf(m[1], messages);
    if (sig === lastSig) return;
    lastSig = sig;
    const meta = baseMeta(m[1], conv.title, C.toMs(conv.create_time), C.toMs(conv.update_time) || Date.now());
    await C.send({ type: 'ingest', records: [{ meta, messages }] });
  }

  globalThis.__echofiChatgptParse = { parseConversation };
  C.listen({ sync: syncAll });
  C.watch(captureOpen);
})();
