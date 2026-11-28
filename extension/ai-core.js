(() => {
 if (globalThis.SuperChromeAI) return;
 // Shared by the background worker, the offscreen page (on-device model) and tests.
 const SYSTEM = `You help a LinkedIn user spot comments that were probably written by an AI (a language model) instead of a person.
Signs of an AI comment: generic praise that could sit under any post ("Great insights, thanks for sharing"), restating the post's points back in a tidy summary, uniformly polished structure, stock phrases ("It's not just X, it's Y", "This resonates", "Spot on"), a closing question that exists only to farm engagement, no personal detail, no opinion that could be wrong.
Signs of a human comment: a concrete personal experience, a specific detail or name, a real disagreement, slang, typos, an uneven tone, a short natural reaction, or a reply that only makes sense for this exact post.
Be conservative: only mark "ai": true when you are fairly sure. Very short comments are usually human. Never judge by language, accent or grammar alone, because many people write in a second language.
Comments may be in any language. Always write the "reason" in English, at most 12 words.
Each comment may carry "authorFlaggedBefore", how many earlier comments from that person the user marked as AI. Treat it as a mild hint only.
The user's own earlier verdicts are given as examples. Follow their taste.
Reply with JSON only, in exactly this shape: {"results":[{"id":"c1","ai":true,"confidence":85,"reason":"Generic praise that fits any post"}]}. Include every comment id once. "confidence" is 0 to 100 and says how sure you are about your "ai" answer.`;

 const SCHEMA = {
  type: 'object',
  properties: {
   results: {
    type: 'array',
    items: {
     type: 'object',
     properties: { id: { type: 'string' }, ai: { type: 'boolean' }, confidence: { type: 'number' }, reason: { type: 'string' } },
     required: ['id', 'ai', 'confidence', 'reason']
    }
   }
  },
  required: ['results']
 };

 const clip = (text, max) => { text = String(text || '').replace(/\s+/g, ' ').trim(); return text.length > max ? text.slice(0, max) + '…' : text; };

 // items: [{id,author,text,prior}], examples: {ai:[text], human:[text]}, post: string
 function buildPrompt({ post = '', items = [], examples = {} } = {}, limits = {}) {
  const maxText = limits.text || 700, maxPost = limits.post || 600, maxExample = limits.example || 240;
  const payload = {
   post: clip(post, maxPost),
   userVerdicts: {
    markedAI: (examples.ai || []).map(t => clip(t, maxExample)),
    markedHuman: (examples.human || []).map(t => clip(t, maxExample))
   },
   comments: items.map(item => ({
    id: item.id,
    author: clip(item.author, 60),
    text: clip(item.text, maxText),
    ...(item.prior ? { authorFlaggedBefore: item.prior } : {})
   }))
  };
  return JSON.stringify(payload);
 }

 function parse(text) {
  let data = null;
  const raw = String(text || '');
  const tries = [raw];
  const start = raw.indexOf('{'), end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) tries.push(raw.slice(start, end + 1));
  const aStart = raw.indexOf('['), aEnd = raw.lastIndexOf(']');
  if (aStart >= 0 && aEnd > aStart) tries.push(raw.slice(aStart, aEnd + 1));
  for (const candidate of tries) { try { data = JSON.parse(candidate); break; } catch { /* try the next shape */ } }
  const list = Array.isArray(data) ? data : data?.results;
  const out = {};
  if (!Array.isArray(list)) return out;
  for (const row of list) {
   if (!row || row.id == null) continue;
   const confidence = Math.max(0, Math.min(100, Math.round(Number(row.confidence))));
   out[String(row.id)] = { ai: row.ai === true, confidence: Number.isFinite(confidence) ? confidence : (row.ai === true ? 70 : 30), reason: clip(row.reason, 120) };
  }
  return out;
 }

 // Newest models sort last by id in every provider's naming. Pick the cheap tier.
 const PREFERENCES = {
  anthropic: [/haiku/],
  openai: [/^gpt-[\d.]+-nano$/, /^gpt-[\d.]+-mini$/, /mini/],
  gemini: [/flash-lite/, /flash/]
 };
 function pickDefaultModel(provider, ids) {
  const sorted = [...ids].sort().reverse();
  for (const pattern of PREFERENCES[provider] || []) {
   const hit = sorted.find(id => pattern.test(id) && !/(image|audio|tts|live|preview-|embedding|vision|thinking|search|realtime|transcribe|moderation)/.test(id));
   if (hit) return hit;
  }
  return sorted[0] || '';
 }

 const PROVIDERS = {
  anthropic: { name: 'Anthropic', origin: 'https://api.anthropic.com/*', hint: 'Haiku is the cheap, fast tier. It is the right pick here.' },
  openai: { name: 'OpenAI', origin: 'https://api.openai.com/*', hint: 'A mini model is plenty for this.' },
  gemini: { name: 'Google Gemini', origin: 'https://generativelanguage.googleapis.com/*', hint: 'A Flash model is plenty for this.' }
 };

 globalThis.SuperChromeAI = { SYSTEM, SCHEMA, PROVIDERS, buildPrompt, parse, pickDefaultModel, clip };
})();
