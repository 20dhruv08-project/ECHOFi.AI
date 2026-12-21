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

  // Waits longer after each failure, and obeys the site's own Retry-After when it sends one.
  const backoff = (attempt, retryAfter) => {
    const hint = Number(retryAfter);
    if (hint > 0 && hint < 120) return Math.round(hint * 1000) + 250;
    return Math.min(30000, 1500 * 2 ** attempt);
  };

  const httpError = (status, code) => Object.assign(new Error(code === 'auth' ? 'auth' : 'HTTP ' + status), { code, status });

  // Errors carry .code: 'auth' (log in again), 'gone' (404/410: the chat no longer exists), 'http' (other).
  async function fetchJson(url, opts = {}, tries = 4) {
    let last;
    for (let i = 0; i < tries; i++) {
      let r;
      try {
        r = await fetch(url, { credentials: 'include', ...opts });
      } catch (e) {
        last = e;
        await sleep(backoff(i));
        continue;
      }
      if (r.status === 401 || r.status === 403) throw httpError(r.status, 'auth');
      if (r.status === 404 || r.status === 410) throw httpError(r.status, 'gone');
      if (r.status === 429 || r.status >= 500) {
        last = httpError(r.status, 'http');
        await sleep(backoff(i, r.headers.get('retry-after')));
        continue;
      }
      if (!r.ok) throw httpError(r.status, 'http');
      if (!(r.headers.get('content-type') || '').includes('json')) throw httpError(r.status, 'auth');
      try {
        return await r.json();
      } catch (e) {
        last = e; // body cut off mid-download: try again
        await sleep(backoff(i));
      }
    }
    throw last || new Error('request failed');
  }

  // Same fingerprint idea as lib/sync.js, used to tell whether the open chat really changed.
  function sigOf(id, messages) {
    let h = 0x811c9dc5;
    for (const m of messages) {
      const t = m.r + ':' + m.t + '\u0001';
      for (let i = 0; i < t.length; i++) {
        h ^= t.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
      }
    }
    return id + ':' + messages.length + ':' + h.toString(16);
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
  // opts.complete: the listing is known to be the WHOLE chat list (lets us spot chats deleted on the site).
  async function syncFlow(P, items, fetchRecord, { complete = true } = {}) {
    const known = ((await send({ type: 'known', platform: P })) || {}).known || {};
    for (let i = 0; i < items.length; i += 200) {
      await send({ type: 'ingest', records: items.slice(i, i + 200).map((it) => ({ meta: it.meta, messages: null })) });
    }
    let gone = 0;
    const rec = await send({ type: 'reconcile', platform: P, keys: items.map((it) => it.meta.key), complete });
    if (rec && rec.gone) gone = rec.gone;

    let added = 0;
    const todo = items.filter((it) => {
      const k = known[it.meta.key];
      if (!k) {
        added++;
        return true;
      }
      return !k.h || (it.meta.updatedAt || 0) > (k.b || 0) + 1000;
    });
    const changed = todo.length - added;
    report(P, {
      status: 'running',
      done: 0,
      total: todo.length,
      message: todo.length ? `Saving ${todo.length} chats...` : 'Checking for changes...',
    });

    let done = 0;
    let removed = 0;
    let authErr = null;
    let failedItems = [];
    const attempt = async (it, isRetry) => {
      if (authErr) return;
      try {
        const r = await fetchRecord(it);
        if (r) await send({ type: 'ingest', records: [r] });
        else if (!isRetry) failedItems.push(it);
      } catch (e) {
        if (e && e.code === 'auth') authErr = e;
        else if (e && e.code === 'gone') removed++; // deleted between listing and reading
        else failedItems.push(it);
      }
    };
    await pool(todo, 3, async (it) => {
      await attempt(it, false);
      done++;
      if (done % 3 === 0 || done === todo.length) {
        await report(P, { status: 'running', done, total: todo.length, message: `Saving chats... ${done}/${todo.length}` });
      }
    });
    if (authErr) throw authErr;

    // One more careful pass over anything that failed (rate limits and network blips usually clear by now).
    if (failedItems.length) {
      const retry = failedItems;
      failedItems = [];
      await report(P, { status: 'running', message: `Retrying ${retry.length} chats...` });
      await sleep(4000);
      for (const it of retry) {
        await attempt(it, true);
        await sleep(600);
      }
      if (authErr) throw authErr;
    }

    const parts = [];
    if (added) parts.push(`${added} new`);
    if (changed) parts.push(`${changed} updated`);
    if (gone) parts.push(`${gone} deleted on the site (kept in your vault)`);
    let message = `${items.length} chats checked` + (parts.length ? ': ' + parts.join(', ') + '.' : ', everything up to date.');
    if (failedItems.length) message += ` ${failedItems.length} could not be read and will be retried next sync.`;
    await report(P, { status: 'done', done: todo.length, total: todo.length, failed: failedItems.length, message });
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

  globalThis.EchoCommon = { sleep, send, toMs, fetchJson, pool, report, getSettings, syncFlow, listen, watch, sigOf };
})();
