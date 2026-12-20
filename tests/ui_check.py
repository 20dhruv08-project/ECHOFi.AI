import threading, http.server, socketserver, functools, json, time, sys
from playwright.sync_api import sync_playwright

ROOT='/home/claude/echofi'
class Q(http.server.SimpleHTTPRequestHandler):
    def __init__(self,*a,**k): super().__init__(*a, directory=ROOT, **k)
    def log_message(self,*a): pass
socketserver.TCPServer.allow_reuse_address=True
srv = socketserver.TCPServer(('127.0.0.1',8765), Q)
threading.Thread(target=srv.serve_forever, daemon=True).start()

SHIM = """
(() => {
  const store = { settings: window.__SETTINGS__ || {}, syncState: window.__SYNC__ || {} };
  const listeners = [];
  window.__sent = [];
  window.chrome = {
    storage: { local: {
      get: async (k) => { if (typeof k === 'string') return { [k]: store[k] }; const o = {}; for (const x of (Array.isArray(k)?k:Object.keys(k||{}))) o[x]=store[x]; return o; },
      set: async (o) => { Object.assign(store, o); },
    }, onChanged: { addListener: (f) => listeners.push(f) }, session: {} },
    runtime: { sendMessage: async (m) => { window.__sent.push(m); return { ok: true }; }, getURL: (p) => '/' + p },
    tabs: { create: async (o) => { window.__sent.push({ tab: o }); } },
  };
})();
"""

DAY=86400000
now=int(time.time()*1000)
def chat(plat, id_, title, days, msgs, star=False):
    return {'meta': {'key': f'{plat}:{id_}','platform':plat,'id':id_,'title':title,'url':f'https://example.com/{plat}/{id_}','createdAt':now-int(days*DAY),'updatedAt':now-int(days*DAY),'keywords':[], 'starred':star},
            'messages': msgs}
def conv(*pairs):
    out=[]
    for q,a in pairs: out += [{'r':'u','t':q},{'r':'a','t':a}]
    return out
DATA = [
 chat('claude','1','Visa documents checklist for Canada',6,conv(('What documents do I need for a Canada visitor visa?','You will need your **passport**, proof of funds, an invitation letter and travel history. See https://www.canada.ca/en/immigration-refugees-citizenship.html for the official list.'),('Can I apply online?','Yes. Use the IRCC portal; the biometrics step happens after you pay.')),True),
 chat('chatgpt','2','Compare Framework vs MacBook laptops',3,conv(('Compare the Framework 13 with a MacBook Air for coding','Framework: repairable, Linux friendly. MacBook Air: better battery life and silence.\n```python\nscore = {"framework": 7, "macbook": 8}\nprint(max(score, key=score.get))\n```'))),
 chat('gemini','3','Pasta recipes for the week',100,conv(('Give me three quick pasta recipes','Aglio e olio, cacio e pepe, and a simple tomato basil. Boil the pasta nine minutes.'))),
 chat('perplexity','4','Best time to visit Japan',12,conv(('When should I visit Japan for cherry blossoms?','Late March to early April is typical; peak bloom in Kyoto is usually the first week of April (https://www.japan.travel).'))),
 chat('deepseek','5','Python async scraper',20,conv(('Write an async scraper in python','```python\nimport asyncio, aiohttp\nasync def fetch(s,u):\n    async with s.get(u) as r:\n        return await r.text()\n```'))),
 chat('grok','6','Explain transformers simply',33,conv(('Explain transformers like I am ten','Imagine a classroom where every word can look at every other word and decide who is most important right now.'))),
 chat('copilot','7','Excel formula for monthly totals',45,conv(('SUMIFS for monthly totals?','Use =SUMIFS(C:C, A:A, ">="&DATE(2026,1,1), A:A, "<"&DATE(2026,2,1)).'))),
 chat('mistral','8','Traduction francais anglais',60,conv(('Traduis ce paragraphe','Here is the translation...'))),
 chat('poe','9','Brainstorm app names',2,conv(('Give me ten names for a chat vault app','Echo Vault, Recall, Thread Keeper, Ping, Cache, Lantern, Hindsight, Sonar, Remember, Burrow.'))),
 chat('kimi','10','\u8bba\u6587\u6458\u8981\u6da6\u8272',18,conv(('\u8bf7\u5e2e\u6211\u6da6\u8272\u8fd9\u7bc7\u8bba\u6587\u6458\u8981','\u597d\u7684\uff0c\u8fd9\u662f\u6da6\u8272\u540e\u7684\u7248\u672c\u3002'))),
 chat('qwen','11','SQL window functions',8,conv(('Explain window functions in SQL','Window functions compute values across related rows without collapsing them.\n```sql\nSELECT id, SUM(x) OVER (PARTITION BY g ORDER BY t) FROM data;\n```'))),
 chat('meta','12','Weekend hiking ideas',70,conv(('Easy hikes near a big city?','Look for loops under 8 km with good transit access.'))),
]
for i in range(13, 30):
    DATA.append(chat(['chatgpt','claude','gemini'][i%3], str(i), f'Misc chat number {i}', i*4, conv((f'Question {i}', f'Answer {i}'))))
DATA.append({'meta':{'key':'gemini:t1','platform':'gemini','id':'t1','title':'Title-only Gemini chat','url':'https://gemini.google.com/app/t1','createdAt':now-DAY,'updatedAt':now-DAY,'dateApprox':True},'messages':None})

SEED = """async (data) => {
  const db = await import('/lib/db.js');
  const { keywordsOf, flat } = await import('/lib/text.js');
  const recs = data.map(r => { if (r.messages) r.meta.keywords = keywordsOf(r.meta.title, flat(r.messages)); return r; });
  await db.clearAll();
  await db.upsert(recs.map(r => ({ meta: { ...r.meta, starred: undefined }, messages: r.messages })));
  const s = recs.filter(r => r.meta.starred);
  for (const r of s) await db.patchMeta(r.meta.key, { starred: true });
}"""

errors=[]
with sync_playwright() as p:
    b = p.chromium.launch()
    for scheme in ('light','dark'):
        ctx = b.new_context(viewport={'width':1360,'height':860}, color_scheme=scheme)
        ctx.add_init_script(SHIM)
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.on('console', lambda m: errors.append(m.text) if m.type=='error' else None)
        pg.goto('http://127.0.0.1:8765/vault.html'); pg.wait_for_timeout(600)
        pg.screenshot(path=f'/home/claude/shots/empty-{scheme}.png')
        pg.evaluate(SEED, DATA); pg.reload(); pg.wait_for_timeout(900)
        pg.screenshot(path=f'/home/claude/shots/home-{scheme}.png')
        if scheme=='light':
            pg.fill('#q','claude visa last month'); pg.wait_for_timeout(500)
            pg.screenshot(path=f'/home/claude/shots/search-{scheme}.png')
            pg.click('.card .ct a'); pg.wait_for_timeout(400)
            pg.screenshot(path=f'/home/claude/shots/reader-{scheme}.png')
            pg.keyboard.press('Escape')
            pg.fill('#q','\u6da6\u8272'); pg.wait_for_timeout(400)
            print('cjk results:', pg.locator('.card').count())
            pg.fill('#q','pasat'); pg.wait_for_timeout(400)
            print('typo results:', pg.locator('.card').count())
            pg.fill('#q','perplexity deepseek grok'); pg.wait_for_timeout(400)
            print('multi-platform results:', pg.locator('.card').count())
            pg.fill('#q',''); pg.click('#addAssistants'); pg.wait_for_timeout(400)
            pg.screenshot(path=f'/home/claude/shots/assistants-{scheme}.png')
            pg.click('.as:has([data-as="meta"])'); print('meta enabled:', pg.is_checked('[data-as="meta"]'))
            pg.wait_for_timeout(200)
            pg.click('#asClose')
            pg.click('[data-t="code"]'); pg.wait_for_timeout(400)
            print('code blocks:', pg.locator('.codeitem').count())
            pg.screenshot(path=f'/home/claude/shots/code-{scheme}.png')
        ctx.close()
    # popup
    ctx = b.new_context(viewport={'width':372,'height':520}, color_scheme='light')
    ctx.add_init_script("window.__SYNC__={claude:{status:'running',done:12,total:40,message:'Saving chats... 12/40'},chatgpt:{status:'done',lastDone:Date.now()-3600000},gemini:{status:'needs-login',message:'Log in to Gemini first.'}};window.__SETTINGS__={enabled:['chatgpt','claude','gemini','perplexity']};")
    ctx.add_init_script(SHIM)
    pg = ctx.new_page(); pg.on('pageerror', lambda e: errors.append('popup '+str(e)))
    pg.goto('http://127.0.0.1:8765/vault.html'); pg.evaluate(SEED, DATA)
    pg.goto('http://127.0.0.1:8765/popup.html'); pg.wait_for_timeout(700)
    pg.screenshot(path='/home/claude/shots/popup.png')
    b.close()
print('errors:', errors)
