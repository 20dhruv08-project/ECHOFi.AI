from playwright.sync_api import sync_playwright
import json
ROOT='/home/claude/echofi/content/'
SHIM = """
(() => {
  window.__sent = []; window.__listeners = [];
  window.__store = { settings: {} };
  window.chrome = { runtime: { sendMessage: (m, cb) => { window.__sent.push(m); cb && cb({ ok: true, known: {} }); }, onMessage: { addListener: (f) => window.__listeners.push(f) } },
    storage: { local: { get: async () => ({ settings: {} }) } } };
})();
"""
def sidebar(prefix, ids):
    links = ''.join(f'<a href="{prefix}{i}"><span class="conversation-title">Chat title {n}</span></a>' for n,i in enumerate(ids))
    return f'<nav style="height:120px;overflow:auto">{links}</nav>'

PAGES = {
 'https://gemini.google.com/app/abcdef1234567': ('gemini', sidebar('/app/', ['abcdef1234567','bbbbbbbbbbbb1','cccccccccccc2','dddddddddddd3']) +
   '<user-query><div class="query-text">How do I loop in Python?</div></user-query><model-response><message-content><p>Use a <b>for</b> loop.</p><pre><code>for i in range(3):\n    print(i)</code></pre><a href="https://docs.python.org/3/">docs</a></message-content></model-response>'),
 'https://poe.com/chat/xyz123abc': ('poe', sidebar('/chat/', ['xyz123abc','qqqqqq1','wwwwww2']) +
   '<div class="Message_rightSideMessageBubble__abc">Name my cat</div><div class="Message_leftSideMessageBubble__def">How about Pixel?</div>'),
 'https://chat.mistral.ai/chat/0f0f0f0f-1111-2222-3333-444444444444': ('mistral', sidebar('/chat/', ['0f0f0f0f-1111-2222-3333-444444444444','1a1a1a1a-1111-2222-3333-444444444444']) +
   '<div data-message-author-role="user">Bonjour</div><div data-message-author-role="assistant">Salut!</div>'),
 'https://chat.deepseek.com/a/chat/s/0f0f0f0f-1111-2222-3333-444444444444': ('deepseek', sidebar('/a/chat/s/', ['0f0f0f0f-1111-2222-3333-444444444444','1a1a1a1a-1111-2222-3333-444444444444']) +
   '<div class="fbb737a4">Why is the sky blue?</div><div class="ds-markdown"><p>Rayleigh scattering.</p></div>'),
 'https://unknown-layout.perplexity.ai/search/some-thread-abcdef12': ('perplexity', sidebar('/search/', ['some-thread-abcdef12','other-thread-12345678']) +
   '<div data-testid="user-message-1">What is BM25?</div><div data-testid="assistant-message-1">A ranking function.</div>'),
}
ok = True
with sync_playwright() as p:
    b = p.chromium.launch()
    for url,(plat,html) in PAGES.items():
        pg = b.new_page()
        pg.add_init_script(SHIM)
        pg.route('**/*', lambda r, req=None, html=html: r.fulfill(status=200, content_type='text/html', body=f'<!doctype html><title>t</title><body>{html}</body>'))
        pg.goto(url)
        for f in ('common.js','pageengine.js','sites.js'): pg.add_script_tag(path=ROOT+f)
        pg.wait_for_timeout(300)
        n_listen = pg.evaluate('window.__listeners.length')
        pg.evaluate("window.__listeners[0]({type:'echofi:sync'}, {}, () => {})")
        pg.wait_for_timeout(9000 if plat=='gemini' else 5500)
        sent = pg.evaluate('window.__sent')
        ing = [m for m in sent if m.get('type')=='ingest']
        recs = [r for m in ing for r in m['records']]
        titles = [r for r in recs if not r['messages']]
        full = [r for r in recs if r['messages']]
        prog = [m['patch']['status'] for m in sent if m.get('type')=='progress']
        print(f"{plat:11} listeners={n_listen} title-only={len(titles)} full={len(full)} last-status={prog[-1] if prog else None}")
        for r in full[:1]:
            print('   ', r['meta']['key'], '|', r['meta']['title'], '|', json.dumps(r['messages'])[:230])
        pg.close()
    b.close()
