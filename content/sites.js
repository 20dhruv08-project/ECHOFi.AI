// Per-site settings for page-based assistants. These selectors were written from how each site's page
// is built at the time of writing. Sites redesign without notice, so if one stops saving full text,
// this is the only place to adjust (open the site, right-click a message, Inspect, update the selector).
//
//   id        regex run on the page address path; group 1 is the chat id
//   side      (optional) where the chat list lives
//   strategies  ways to find messages, tried in order; then a few generic ones
//               { user: [selectors], assistant: [selectors] }  or
//               { message: selector, isUser: (el) => boolean }
(() => {
  const E = globalThis.EchoPage;
  if (!E || globalThis.__echofiSites) return;
  globalThis.__echofiSites = true;

  const SITES = [
    {
      platform: 'gemini', name: 'Gemini', host: /^gemini\.google\.com$/,
      id: /\/(?:app|gem\/[A-Za-z0-9_-]+)\/([A-Za-z0-9_-]{10,})/,
      linkTitle: '.conversation-title',
      strategies: [{ user: ['user-query .query-text', 'user-query'], assistant: ['model-response message-content', 'model-response .markdown', 'model-response'] }],
    },
    {
      platform: 'perplexity', name: 'Perplexity', host: /(^|\.)perplexity\.ai$/,
      id: /^\/search\/([\w.-]{8,})/,
      strategies: [{ user: ['[class*="group/query"]', '[data-testid="user-message"]', 'h1'], assistant: ['[id^="markdown-content"]', '[class*="prose"]'] }],
    },
    {
      platform: 'grok', name: 'Grok', host: /^grok\.com$/,
      id: /^\/chat\/([0-9a-f-]{16,})/,
      strategies: [{ message: '[id^="response-"], .message-bubble', isUser: (e) => !!e.closest('[class*="items-end"]') || e.classList.contains('items-end') }],
    },
    {
      platform: 'deepseek', name: 'DeepSeek', host: /^chat\.deepseek\.com$/,
      id: /\/chat\/s\/([0-9a-f-]{16,})/,
      strategies: [{ user: ['[class*="user-message"]', '.fbb737a4'], assistant: ['.ds-markdown', '[class*="assistant-message"]'] }],
    },
    {
      platform: 'copilot', name: 'Copilot', host: /^copilot\.microsoft\.com$/,
      id: /\/chats\/([\w-]{8,})/,
      strategies: [{ user: ['[data-content="user-message"]'], assistant: ['[data-content="ai-message"]'] }],
    },
    {
      platform: 'mistral', name: 'Le Chat', host: /^chat\.mistral\.ai$/,
      id: /\/chat\/([0-9a-f-]{16,})/,
      strategies: [{ user: ['[data-message-author-role="user"]', '[data-testid="user-message"]'], assistant: ['[data-message-author-role="assistant"]', '[data-testid="assistant-message"]'] }],
    },
    {
      platform: 'poe', name: 'Poe', host: /^poe\.com$/,
      id: /^\/chat\/([\w-]{6,})/,
      strategies: [{ user: ['[class*="Message_rightSideMessageBubble"]'], assistant: ['[class*="Message_leftSideMessageBubble"]'] }],
    },
    {
      platform: 'meta', name: 'Meta AI', host: /(^|\.)meta\.ai$/,
      id: /\/(?:prompt|c)\/([0-9a-f-]{16,})/,
      strategies: [],
    },
    {
      platform: 'kimi', name: 'Kimi', host: /^(www\.)?kimi\.com$|^kimi\.moonshot\.cn$/,
      id: /\/chat\/([\w-]{8,})/,
      strategies: [{ user: ['.chat-content-item-user', '.segment-user'], assistant: ['.chat-content-item-assistant', '.segment-assistant'] }],
    },
    {
      platform: 'qwen', name: 'Qwen', host: /^chat\.qwen\.ai$/,
      id: /\/c\/([0-9a-f-]{16,})/,
      strategies: [{ user: ['.user-message', '[class*="user-message"]'], assistant: ['.response-message-content', '[class*="response-message"]'] }],
    },
  ];

  const site = SITES.find((s) => s.host.test(location.hostname));
  if (site) E.start(site);
})();
