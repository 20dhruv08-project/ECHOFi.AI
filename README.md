# ECHOFi.AI

One-click vault for your AI chats. Everything stays in your browser.

Supported: ChatGPT, Claude, Gemini, Perplexity, Grok, DeepSeek, Copilot, Le Chat, Poe, Meta AI, Kimi, Qwen.

**[Download `echofi-ai.zip` (Latest Release)](https://github.com/20dhruv08-project/echo.ai/releases/latest)**

## Install (2 minutes)
1. Download `echofi-ai.zip` from the link above and extract it (**Extract All...**).
2. Open `chrome://extensions`, switch on **Developer mode**.
3. Click **Load unpacked** and pick the extracted `echofi-ai` folder.
4. Log in to the assistants you use, click the ECHOFI icon, press **Sync all chats**. `Alt+Shift+E` opens the vault.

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

## If a site stops saving
These are unofficial and sites redesign without notice.
- ChatGPT / Claude: update `content/chatgpt.js` or `content/claude.js`.
- Everything else: update the selectors in `content/sites.js` (right-click a message, Inspect, copy a class).
- Add a new assistant: one entry in `lib/platforms.js` (+ one in `content/sites.js`), then regenerate the host list in `manifest.json`.

## Tests
`node tests/search.test.mjs` (search, dates, exports). `tests/ui_check.py` and `tests/engine_check.py` need Playwright.
