// Claude: reads your chats through the same private endpoints the claude.ai page itself uses.
// These are not an official API, so they can change; if they do, this is the file to update.
(() => {
  const C = globalThis.EchoCommon;
  if (!C || globalThis.__echofiClaude) return;
  globalThis.__echofiClaude = true;
  const P = 'claude';
  let running = false;
  let orgCache = null;
  let lastSig = '';
  const orgOfChat = new Map();

  async function orgs() {
    if (orgCache) return orgCache;
    const j = await C.fetchJson('/api/organizations');
    orgCache = (Array.isArray(j) ? j : []).map((o) => o.uuid).filter(Boolean);
    return orgCache;
  }

  function blockText(b) {
    if (!b) return '';
    if (b.type === 'text') return b.text || '';
    if (b.type === 'tool_use' && b.input && typeof b.input.content === 'string' && b.name === 'artifacts') {
      const lang = b.input.language || String(b.input.type || '').split('/').pop().replace('vnd.ant.', '');
      const title = b.input.title ? `[Artifact: ${b.input.title}]\n` : '';
      return `\n${title}\`\`\`${/^[\w+#.-]{1,15}$/.test(lang) ? lang : ''}\n${b.input.content}\n\`\`\`\n`;
    }
    return '';
  }

  function parseConversation(conv) {
    const out = [];
    for (const m of conv.chat_messages || []) {
      let t = '';
      if (Array.isArray(m.content) && m.content.length) t = m.content.map(blockText).join('\n');
      if (!t.trim()) t = m.text || '';
      const extra = [];
      for (const a of m.attachments || []) if (a.file_name) extra.push(`[attached: ${a.file_name}]`);
      for (const f of m.files || m.files_v2 || []) if (f.file_name) extra.push(`[file: ${f.file_name}]`);
      if (extra.length) t = (t + '\n' + extra.join('\n')).trim();
      t = t.trim();
      if (t) out.push({ r: m.sender === 'human' ? 'u' : 'a', t });
    }
    return out;
  }

  const convUrl = (org, id) => `/api/organizations/${org}/chat_conversations/${id}?tree=True&rendering_mode=messages&render_all_tools=true`;

  function baseMeta(id, name, created, updated) {
    return {
      key: `${P}:${id}`,
      platform: P,
      id,
      title: name || 'Untitled chat',
      url: `${location.origin}/chat/${id}`,
      createdAt: C.toMs(created),
      updatedAt: C.toMs(updated),
    };
  }

  // A chat belongs to one organization; remember which so later reads take one request.
  async function fetchConv(id) {
    const tryOrgs = orgOfChat.has(id) ? [orgOfChat.get(id)] : await orgs();
    let last;
    for (const org of tryOrgs) {
      try {
        const conv = await C.fetchJson(convUrl(org, id));
        orgOfChat.set(id, org);
        return conv;
      } catch (e) {
        if (e.code === 'auth') throw e;
        last = e;
      }
    }
    throw last || new Error('chat not found');
  }

  async function fetchRecord(it) {
    const conv = await fetchConv(it.meta.id);
    return { meta: { ...it.meta, title: conv.name || it.meta.title }, messages: parseConversation(conv) };
  }

  async function syncAll() {
    if (running) return;
    running = true;
    try {
      C.report(P, { status: 'running', done: 0, total: 0, message: 'Connecting to Claude...' });
      let orgList;
      try {
        orgList = await orgs();
      } catch (e) {
        C.report(P, { status: 'needs-login', message: 'Log in to Claude in this browser, then sync again.' });
        return;
      }
      const items = [];
      const seen = new Set();
      for (const org of orgList) {
        let list;
        try {
          list = await C.fetchJson(`/api/organizations/${org}/chat_conversations`);
        } catch (e) {
          if (e.code === 'auth') throw e;
          continue;
        }
        for (const c of Array.isArray(list) ? list : []) {
          if (!c.uuid || seen.has(c.uuid)) continue;
          seen.add(c.uuid);
          orgOfChat.set(c.uuid, org);
          items.push({ meta: baseMeta(c.uuid, c.name, c.created_at, c.updated_at) });
        }
        C.report(P, { status: 'running', message: `Finding chats... ${items.length}` });
      }
      await C.syncFlow(P, items, fetchRecord);
    } catch (e) {
      if (e && e.code === 'auth') C.report(P, { status: 'needs-login', message: 'Log in to Claude in this browser, then sync again.' });
      else C.report(P, { status: 'error', message: 'Claude sync failed: ' + ((e && e.message) || e) });
    } finally {
      running = false;
    }
  }

  async function captureOpen() {
    const m = location.pathname.match(/\/chat\/([0-9a-f-]{20,})/);
    if (!m || running) return;
    const conv = await fetchConv(m[1]);
    const messages = parseConversation(conv);
    if (!messages.length) return;
    const sig = m[1] + ':' + messages.length + ':' + messages[messages.length - 1].t.length;
    if (sig === lastSig) return;
    lastSig = sig;
    await C.send({ type: 'ingest', records: [{ meta: baseMeta(m[1], conv.name, conv.created_at, conv.updated_at || Date.now()), messages }] });
  }

  C.listen({ sync: syncAll });
  C.watch(captureOpen);
})();
