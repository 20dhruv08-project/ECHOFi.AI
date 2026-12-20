// Shared helpers for the site scripts. Runs inside the assistant pages (chatgpt.com, claude.ai, ...),
// using the browser session you are already logged into. No passwords are ever read.
(() => {
  if (globalThis.EchoCommon) return;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const send = (msg) =>
    new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (r) => {
          void chrome.runtime.lastError;
          resolve(r);
        });
      } catch (e) {
        resolve(null); // extension was reloaded; this page's script is stale
      }
    });

  function toMs(v) {
    if (v == null || v === '') return 0;
    if (typeof v === 'number') return v < 1e11 ? Math.round(v * 1000) : Math.round(v);
    const t = Date.parse(v);
    return Number.isNaN(t) ? 0 : t;
  }

  async function fetchJson(url, opts = {}, tries = 3) {
    let last;
    for (let i = 0; i < tries; i++) {
      let r;
      try {
        r = await fetch(url, { credentials: 'include', ...opts });
      } catch (e) {
        last = e;
        await sleep(1000 * (i + 1));
        continue;
      }
      if (r.status === 401 || r.status === 403) {
        const e = new Error('auth');
        e.code = 'auth';
        throw e;
      }
      if (r.status === 429 || r.status >= 500) {
        last = new Error('HTTP ' + r.status);
        await sleep(2000 * (i + 1));
        continue;
      }
      if (!r.ok) {
        const e = new Error('HTTP ' + r.status);
        e.code = 'http';
        throw e;
      }
      if (!(r.headers.get('content-type') || '').includes('json')) {
        const e = new Error('auth');
        e.code = 'auth';
        throw e;
      }
      return r.json();
    }
    throw last || new Error('request failed');
  }

  async function pool(items, n, fn) {
    let i = 0;
    const worker = async () => {
      while (i < items.length) {
        const item = items[i++];
        await fn(item);
        await sleep(120);
      }
    };
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  }

  const report = (platform, patch) => send({ type: 'progress', platform, patch });

  async function getSettings() {
    try {
      const s = await chrome.storage.local.get('settings');
      return { autoCapture: true, ...(s.settings || {}) };
    } catch (e) {
      return { autoCapture: false };
    }
  }

  // items: [{ meta, ...anything }]; fetchRecord(item) -> { meta, messages } | null
  async function syncFlow(P, items, fetchRecord) {
    const known = ((await send({ type: 'known', platform: P })) || {}).known || {};
    for (let i = 0; i < items.length; i += 200) {
      await send({ type: 'ingest', records: items.slice(i, i + 200).map((it) => ({ meta: it.meta, messages: null })) });
    }
    const todo = items.filter((it) => {
      const k = known[it.meta.key];
      return !k || !k.h || (it.meta.updatedAt || 0) > (k.b || 0) + 1000;
    });
    report(P, {
      status: 'running',
      done: 0,
      total: todo.length,
      message: todo.length ? `Saving ${todo.length} chats...` : 'Checking for changes...',
    });
    let done = 0;
    let failed = 0;
    let authErr = null;
    await pool(todo, 3, async (it) => {
      if (authErr) return;
      try {
        const rec = await fetchRecord(it);
        if (rec) await send({ type: 'ingest', records: [rec] });
      } catch (e) {
        if (e && e.code === 'auth') authErr = e;
        else failed++;
      }
      done++;
      if (done % 3 === 0 || done === todo.length) {
        await report(P, { status: 'running', done, total: todo.length, message: `Saving chats... ${done}/${todo.length}` });
      }
    });
    if (authErr) throw authErr;
    await report(P, {
      status: 'done',
      done: todo.length,
      total: todo.length,
      message: failed ? `${items.length} chats found, ${failed} could not be read.` : `${items.length} chats in your vault.`,
    });
  }

  // handlers: { sync(), deep() -> Promise<boolean> }
  function listen(handlers) {
    try {
      chrome.runtime.onMessage.addListener((msg, sender, reply) => {
        if (!msg || !msg.type) return;
        if (msg.type === 'echofi:ping') {
          reply({ ok: true });
        } else if (msg.type === 'echofi:sync' && handlers.sync) {
          handlers.sync();
          reply({ ok: true });
        } else if (msg.type === 'echofi:capture-deep' && handlers.deep) {
          handlers.deep().then((ok) => reply({ ok: !!ok }), () => reply({ ok: false }));
          return true;
        }
      });
    } catch (e) {}
  }

  // Calls capture() a few seconds after the page stops changing, and when you move to another chat.
  function watch(capture) {
    let timer;
    let busy = false;
    let lastUrl = '';
    const run = async () => {
      if (busy || document.hidden) return;
      const s = await getSettings();
      if (!s.autoCapture) return;
      busy = true;
      try {
        await capture();
      } catch (e) {
      } finally {
        busy = false;
      }
    };
    const schedule = (ms) => {
      clearTimeout(timer);
      timer = setTimeout(run, ms);
    };
    try {
      new MutationObserver(() => schedule(6000)).observe(document.body, { childList: true, subtree: true, characterData: true });
    } catch (e) {}
    setInterval(() => {
      if (location.href !== lastUrl) {
        lastUrl = location.href;
        schedule(3000);
      }
    }, 1200);
    document.addEventListener('visibilitychange', () => !document.hidden && schedule(1500));
    schedule(3000);
  }

  globalThis.EchoCommon = { sleep, send, toMs, fetchJson, pool, report, getSettings, syncFlow, listen, watch };
})();
