// Turns the official "export my data" files of ChatGPT and Claude (conversations.json) into vault records.
// This works even when a site changes its pages, so it is the safety net for the live sync.
import { keywordsOf } from './text.js';

const ms = (v) => {
  if (v == null || v === '') return 0;
  if (typeof v === 'number') return v < 1e11 ? Math.round(v * 1000) : Math.round(v);
  const t = Date.parse(v);
  return Number.isNaN(t) ? 0 : t;
};

function chatgptText(c) {
  if (!c) return '';
  if (c.content_type === 'code') return '```' + (c.language && c.language !== 'unknown' ? c.language : '') + '\n' + (c.text || '') + '\n```';
  if (c.content_type !== 'text' && c.content_type !== 'multimodal_text') return '';
  return (c.parts || [])
    .map((p) => (typeof p === 'string' ? p : p && p.content_type === 'image_asset_pointer' ? '[image]' : (p && p.text) || ''))
    .join('\n')
    .replace(/\ue200[^\ue201]*\ue201/g, '')
    .replace(/[\ue000-\uf8ff]/g, '');
}

function fromChatGPT(conv) {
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
  const messages = [];
  for (const node of chain) {
    const m = node.message;
    if (!m || !m.author || (m.metadata && m.metadata.is_visually_hidden_from_conversation)) continue;
    const role = m.author.role;
    if (role !== 'user' && role !== 'assistant') continue;
    const t = chatgptText(m.content).trim();
    if (t) messages.push({ r: role === 'user' ? 'u' : 'a', t });
  }
  const cid = conv.conversation_id || conv.id;
  if (!cid) return null;
  return {
    meta: { key: `chatgpt:${cid}`, platform: 'chatgpt', id: cid, title: conv.title || 'Untitled chat', url: `https://chatgpt.com/c/${cid}`, createdAt: ms(conv.create_time), updatedAt: ms(conv.update_time) },
    messages,
  };
}

function fromClaude(conv) {
  const messages = [];
  for (const m of conv.chat_messages || []) {
    let t = '';
    if (Array.isArray(m.content) && m.content.length) t = m.content.map((b) => (b && b.type === 'text' ? b.text || '' : '')).join('\n');
    if (!t.trim()) t = m.text || '';
    const extra = (m.attachments || []).filter((a) => a.file_name).map((a) => `[attached: ${a.file_name}]`);
    if (extra.length) t += '\n' + extra.join('\n');
    t = t.trim();
    if (t) messages.push({ r: m.sender === 'human' ? 'u' : 'a', t });
  }
  if (!conv.uuid) return null;
  return {
    meta: { key: `claude:${conv.uuid}`, platform: 'claude', id: conv.uuid, title: conv.name || 'Untitled chat', url: `https://claude.ai/chat/${conv.uuid}`, createdAt: ms(conv.created_at), updatedAt: ms(conv.updated_at) },
    messages,
  };
}

// Returns an array of { meta, messages } or throws a readable error.
export function toRecords(json) {
  const list = Array.isArray(json) ? json : json && Array.isArray(json.conversations) ? json.conversations : null;
  if (!list) throw new Error('This file is not a chat export. Pick conversations.json from a ChatGPT or Claude data export, or an ECHOFi backup.');
  const out = [];
  for (const c of list) {
    if (!c || typeof c !== 'object') continue;
    const rec = c.mapping ? fromChatGPT(c) : c.chat_messages ? fromClaude(c) : null;
    if (!rec) continue;
    rec.meta.keywords = keywordsOf(rec.meta.title, rec.messages.map((m) => m.t).join('\n'));
    out.push(rec);
  }
  if (!out.length) throw new Error('No chats found in that file.');
  return out;
}
