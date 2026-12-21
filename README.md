# ECHOFi.AI

One-click vault for your AI chats. Everything stays in your browser.

Supported: ChatGPT, Claude, Gemini, Perplexity, Grok, DeepSeek, Copilot, Le Chat, Poe, Meta AI, Kimi, Qwen.

## Install (2 minutes)
1. Unzip this folder.
2. Open `chrome://extensions`, switch on **Developer mode**.
3. Click **Load unpacked** and pick the unzipped `echofi` folder.
4. Log in to the assistants you use, click the ECHOFi icon, press **Sync all chats**. `Alt+Shift+E` opens the vault.

## How it works
- ChatGPT and Claude: read your history through the same private endpoints their websites use (full text).
- Every other assistant: read the open page. Sync saves all chat titles from the sidebar; full text is saved
  when you open a chat, or in bulk with **Save chats in full**.
- Any assistant you visit is switched on automatically. Manage them with **Add or remove assistants**.
- **Import** loads an ECHOFi backup or `conversations.json` from a ChatGPT / Claude data export, which works even if a site changes.

## How syncing stays accurate
- A chat is only re-downloaded when the site says it changed; a failed read is retried (honouring the site's rate-limit hints) and anything still failing is reported and retried next sync.
- A saved chat is never overwritten by an empty read, a partial page read, or an older backup/export. Restoring a backup merges: newer copy wins, stars and tags are combined.
- Claude chats with edited or retried messages save the branch you actually see, not every draft.
- ChatGPT's chat list is checked against the site's own total, and re-read if a chat moved while paging.
- Chats deleted on the site are flagged "deleted on site" but kept in your vault. This only happens after a complete chat listing.
- The sync summary tells you how many chats were new, updated, or failed.

## If a site stops saving
These are unofficial and sites redesign without notice.
- ChatGPT / Claude: update `content/chatgpt.js` or `content/claude.js`.
- Everything else: update the selectors in `content/sites.js` (right-click a message, Inspect, copy a class).
- Add a new assistant: one entry in `lib/platforms.js` (+ one in `content/sites.js`), then regenerate the host list in `manifest.json`.

## Tests
`node tests/search.test.mjs` (search, dates, exports), `node tests/sync.test.mjs` (sync rules), `node tests/db.test.mjs` (storage rules; needs `npm i fake-indexeddb`). `tests/ui_check.py` and `tests/engine_check.py` need Playwright.
