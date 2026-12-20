// One registry for every assistant ECHOFi knows. Add a new assistant here (and in content/sites.js
// if it is page-based) and the popup, vault, search and sync pick it up automatically.
//
// mode 'api'  : the site script reads the same private JSON endpoints the website uses (fast, full text).
// mode 'page' : the site script reads the open page itself (sidebar titles + the chat on screen).
// Colors are only UI labels for this extension, not the vendors' logos.
const PAGE_FILES = ['content/common.js', 'content/pageengine.js', 'content/sites.js'];

export const PLATFORMS = {
  chatgpt: {
    name: 'ChatGPT', mark: 'Gp', color: '#10a37f', mode: 'api', autoSync: true,
    home: 'https://chatgpt.com/', newChat: 'https://chatgpt.com/',
    match: ['https://chatgpt.com/*', 'https://chat.openai.com/*'],
    files: ['content/common.js', 'content/chatgpt.js'],
    aliases: ['chatgpt', 'chat gpt', 'openai', 'gpt'],
  },
  claude: {
    name: 'Claude', mark: 'Cl', color: '#cc785c', mode: 'api', autoSync: true,
    home: 'https://claude.ai/', newChat: 'https://claude.ai/new',
    match: ['https://claude.ai/*'],
    files: ['content/common.js', 'content/claude.js'],
    aliases: ['claude', 'anthropic'],
  },
  gemini: {
    name: 'Gemini', mark: 'Ge', color: '#4a7df0', mode: 'page', autoSync: false,
    home: 'https://gemini.google.com/app', newChat: 'https://gemini.google.com/app',
    match: ['https://gemini.google.com/*'], files: PAGE_FILES,
    aliases: ['gemini', 'bard'],
  },
  perplexity: {
    name: 'Perplexity', mark: 'Px', color: '#1b7f8c', mode: 'page', autoSync: false,
    home: 'https://www.perplexity.ai/', newChat: 'https://www.perplexity.ai/',
    match: ['https://www.perplexity.ai/*', 'https://perplexity.ai/*'], files: PAGE_FILES,
    aliases: ['perplexity', 'pplx'],
  },
  grok: {
    name: 'Grok', mark: 'Gk', color: '#8a8f9c', mode: 'page', autoSync: false,
    home: 'https://grok.com/', newChat: 'https://grok.com/',
    match: ['https://grok.com/*'], files: PAGE_FILES,
    aliases: ['grok', 'xai'],
  },
  deepseek: {
    name: 'DeepSeek', mark: 'Ds', color: '#5b6cff', mode: 'page', autoSync: false,
    home: 'https://chat.deepseek.com/', newChat: 'https://chat.deepseek.com/',
    match: ['https://chat.deepseek.com/*'], files: PAGE_FILES,
    aliases: ['deepseek', 'deep seek'],
  },
  copilot: {
    name: 'Copilot', mark: 'Co', color: '#d6407a', mode: 'page', autoSync: false,
    home: 'https://copilot.microsoft.com/', newChat: 'https://copilot.microsoft.com/',
    match: ['https://copilot.microsoft.com/*'], files: PAGE_FILES,
    aliases: ['copilot', 'bing chat'],
  },
  mistral: {
    name: 'Le Chat', mark: 'Lc', color: '#f2711c', mode: 'page', autoSync: false,
    home: 'https://chat.mistral.ai/', newChat: 'https://chat.mistral.ai/chat',
    match: ['https://chat.mistral.ai/*'], files: PAGE_FILES,
    aliases: ['le chat', 'lechat', 'mistral'],
  },
  poe: {
    name: 'Poe', mark: 'Po', color: '#8b5cf6', mode: 'page', autoSync: false,
    home: 'https://poe.com/', newChat: 'https://poe.com/',
    match: ['https://poe.com/*'], files: PAGE_FILES,
    aliases: ['poe'],
  },
  meta: {
    name: 'Meta AI', mark: 'Me', color: '#e0a100', mode: 'page', autoSync: false,
    home: 'https://www.meta.ai/', newChat: 'https://www.meta.ai/',
    match: ['https://www.meta.ai/*', 'https://meta.ai/*'], files: PAGE_FILES,
    aliases: ['meta ai', 'llama'],
  },
  kimi: {
    name: 'Kimi', mark: 'Ki', color: '#c026d3', mode: 'page', autoSync: false,
    home: 'https://www.kimi.com/', newChat: 'https://www.kimi.com/',
    match: ['https://www.kimi.com/*', 'https://kimi.com/*', 'https://kimi.moonshot.cn/*'], files: PAGE_FILES,
    aliases: ['kimi', 'moonshot'],
  },
  qwen: {
    name: 'Qwen', mark: 'Qw', color: '#38bdf8', mode: 'page', autoSync: false,
    home: 'https://chat.qwen.ai/', newChat: 'https://chat.qwen.ai/',
    match: ['https://chat.qwen.ai/*'], files: PAGE_FILES,
    aliases: ['qwen', 'tongyi'],
  },
};

export const ORDER = Object.keys(PLATFORMS);
export const DEFAULT_ENABLED = ['chatgpt', 'claude', 'gemini'];
export const PLATFORM_NAMES = Object.fromEntries(ORDER.map((p) => [p, PLATFORMS[p].name]));
export const nameOf = (p) => (PLATFORMS[p] ? PLATFORMS[p].name : p);
export const isPage = (p) => !!PLATFORMS[p] && PLATFORMS[p].mode === 'page';
export const allMatches = () => ORDER.flatMap((p) => PLATFORMS[p].match);
