// Pure sync rules, kept apart from the browser APIs so they can be tested with plain Node.
// Everything that decides "is this copy better than what the vault already has?" lives here.

// Small, stable fingerprint of a transcript (FNV-1a over role + text). Used to skip identical rewrites.
export function fingerprint(messages) {
  let h = 0x811c9dc5;
  for (const m of messages || []) {
    const s = (m.r || '') + ':' + (m.t || '') + '\u0001';
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
  }
  return (messages ? messages.length : 0) + '-' + h.toString(16);
}

// Decide what to do with an incoming transcript for a chat the vault may already hold.
//   returns 'write'  - store it
//            'skip'   - identical to what is stored, only refresh the metadata
//            'keep'   - the stored copy is better; ignore the incoming body
// opts.authoritative: the source is the site's own API (a shorter chat is a real edit, not a partial read)
export function judgeBody(old, incomingMeta, messages, { authoritative = false } = {}) {
  if (!messages || !messages.length) return 'keep'; // an empty read is a failed read, never a real chat
  if (!old || !old.hasBody) return 'write';
  const incomingAt = (incomingMeta && incomingMeta.updatedAt) || 0;
  // An older snapshot (stale backup / data export) must never replace a newer saved copy.
  if (incomingAt && old.bodyAt && incomingAt + 1000 < old.bodyAt) return 'keep';
  if (old.bodyHash && old.bodyHash === fingerprint(messages)) return 'skip';
  // Page scraping can see only part of a long chat (virtualised lists); do not shrink a saved chat.
  if (!authoritative && messages.length < (old.msgCount || 0)) return 'keep';
  return 'write';
}

// Which chats need their full text downloaded? (new, never saved, or changed since the saved copy.)
export function planTodo(items, known, { force = false } = {}) {
  const todo = [];
  let added = 0;
  for (const it of items) {
    const k = known[it.meta.key];
    if (!k) {
      added++;
      todo.push(it);
    } else if (force || !k.h || (it.meta.updatedAt || 0) > (k.b || 0) + 1000) todo.push(it);
  }
  return { todo, added };
}

// After a COMPLETE listing, work out which saved chats no longer exist on the site.
// They are flagged, never deleted: the vault keeps what the site has lost.
// Returns [{ key, gone }] changes only. A suspicious shrink (list suddenly much smaller) is treated as incomplete.
export function reconcileGone(metas, seenKeys, { complete = true } = {}) {
  if (!complete) return [];
  const seen = seenKeys instanceof Set ? seenKeys : new Set(seenKeys);
  if (!seen.size) return [];
  const live = metas.filter((m) => !m.goneFromSite).length;
  if (live >= 20 && seen.size < live * 0.5) return [];
  const out = [];
  for (const m of metas) {
    const gone = !seen.has(m.key);
    if (gone !== !!m.goneFromSite) out.push({ key: m.key, gone });
  }
  return out;
}

// Exponential backoff with an optional server hint (Retry-After, in seconds).
export function backoffMs(attempt, retryAfter) {
  const hint = Number(retryAfter);
  if (hint > 0 && hint < 120) return Math.round(hint * 1000) + 250;
  return Math.min(30000, 1500 * 2 ** attempt);
}
