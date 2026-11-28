(() => {
 if (globalThis.SuperChromeAI) return;
 // Shared by the background worker, the offscreen page (on-device model) and tests.
 const SYSTEM = `You help a LinkedIn user spot comments that were probably written by an AI (a language model) instead of a person.
Signs of an AI comment: generic praise that could sit under any post ("Great insights, thanks for sharing"), restating the post's points back in a tidy summary, uniformly polished structure, stock phrases ("It's not just X, it's Y", "This resonates", "Spot on"), a closing question that exists only to farm engagement, no personal detail, no opinion that could be wrong.
Signs of a human comment: a concrete personal experience, a specific detail or name, a real disagreement, slang, typos, an uneven tone, a short natural reaction, or a reply that only makes sense for this exact post.
It is fine, and often right, to say "unsure". Do not guess. Say "ai" only when the signs are clear, say "human" only when there are real signs of a person, and say "unsure" when neither side is clear (very short replies, one-word reactions, generic but plausible replies). Never judge by language, accent or grammar alone, because many people write in a second language.
Comments may be in any language. Always write the "reason" in English, at most 12 words.
Each comment may carry "authorFlaggedBefore" (earlier comments from that person the model or the user marked as AI) and "authorClearedBefore" (earlier comments the user marked as written by a person). Treat both as mild hints only.
A few of the user's own earlier verdicts (marked AI, marked human, or marked unsure), chosen for being similar, are given as examples. Follow their taste, including when they chose to stay unsure.
Reply with JSON only, in exactly this shape: {"results":[{"id":"c1","verdict":"ai","confidence":85,"reason":"Generic praise that fits any post"}]}. "verdict" is "ai", "human" or "unsure". Include every comment id once. "confidence" is 0 to 100 and says how sure you are of the verdict.`;

 const SCHEMA = {
  type: 'object',
  properties: {
   results: {
    type: 'array',
    items: {
     type: 'object',
     properties: { id: { type: 'string' }, verdict: { type: 'string', enum: ['ai', 'human', 'unsure'] }, confidence: { type: 'number' }, reason: { type: 'string' } },
     required: ['id', 'verdict', 'confidence', 'reason']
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
    markedHuman: (examples.human || []).map(t => clip(t, maxExample)),
    markedUnsure: (examples.unsure || []).map(t => clip(t, maxExample))
   },
   comments: items.map(item => ({
    id: item.id,
    author: clip(item.author, 60),
    text: clip(item.text, maxText),
    ...(item.prior ? { authorFlaggedBefore: item.prior } : {}),
    ...(item.cleared ? { authorClearedBefore: item.cleared } : {})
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
   const verdict = typeof row.verdict === 'string' ? row.verdict.toLowerCase() : (row.ai === true ? 'ai' : 'human');
   const ai = verdict === 'ai';
   out[String(row.id)] = { ai, unsure: verdict === 'unsure', confidence: Number.isFinite(confidence) ? confidence : (ai ? 70 : 30), reason: clip(row.reason, 120) };
  }
  return out;
 }

 // The learned guide: a short, self-updating description of how THIS user judges replies.
 const GUIDE_SYSTEM = `You maintain a short style guide that tells an AI-comment detector how one particular user judges LinkedIn replies.
You get JSON: "currentGuide" (may be empty) and "newMarks", the replies the user just marked. Each has "text", "userSaid" ("ai", "human" or "unsure"), "modelSaid" (what the detector answered, or null) and "modelReason". Marks where the user disagreed with the detector are the most informative.
Rewrite the guide. Rules:
- At most 900 characters, in short plain lines. Concrete patterns only: phrases, structure, length, tone, language, kinds of replies, kinds of people.
- Keep rules that still hold, merge duplicates, drop rules the newer marks contradict.
- When the user says "unsure", they want that kind of reply left undecided. Record it as such.
- Do not make a rule from a single odd mark unless it is clearly general. Do not copy whole replies into the guide.
- If nothing general can be learned, return currentGuide unchanged.
Reply with JSON only: {"guide":"..."}.`;
 const GUIDE_SCHEMA = { type: 'object', properties: { guide: { type: 'string' } }, required: ['guide'] };
 const systemFor = guide => guide ? `${SYSTEM}\nThis user's own taste, learned from their AI and Not AI marks. It outranks the general signs above:\n${clip(guide, 1100)}` : SYSTEM;
 function buildDistillPrompt({ guide = '', marks = [] } = {}) {
  return JSON.stringify({ currentGuide: clip(guide, 1100), newMarks: marks.map(m => ({ text: clip(m.t, 300), userSaid: m.l === 2 ? 'unsure' : (m.l ? 'ai' : 'human'), modelSaid: m.o == null ? null : (m.o === 2 ? 'unsure' : (m.o ? 'ai' : 'human')), modelReason: clip(m.r || '', 100) })) });
 }
 function parseGuide(text) {
  const raw = String(text || ''), start = raw.indexOf('{'), end = raw.lastIndexOf('}');
  for (const candidate of [raw, start >= 0 && end > start ? raw.slice(start, end + 1) : '']) {
   try { const data = JSON.parse(candidate); if (typeof data?.guide === 'string') return data.guide.replace(/\n{3,}/g, '\n\n').trim().slice(0, 1100); } catch { /* try the next shape */ }
  }
  return null;
 }
 const tokens = text => new Set(String(text || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2));
 function similarity(a, b) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  return shared / (a.size + b.size - shared);
 }
 // A few of the user's marks: the ones most like the replies being scanned, disagreements first.
 function pickExamples(marks, items, per) {
  const targets = items.map(item => tokens(item.text));
  const scored = marks.map(m => {
   const own = tokens(m.t);
   return { m, score: Math.max(0, ...targets.map(t => similarity(own, t))) + (m.o != null && m.o !== m.l ? 0.2 : 0) + (m.q || 0) * 1e-6 };
  }).sort((a, b) => b.score - a.score);
  const take = label => scored.filter(x => x.m.l === label).slice(0, per).map(x => x.m.t);
  return { ai: take(1), human: take(0), unsure: take(2) };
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

 globalThis.SuperChromeAI = { SYSTEM, SCHEMA, GUIDE_SYSTEM, GUIDE_SCHEMA, PROVIDERS, buildPrompt, parse, systemFor, buildDistillPrompt, parseGuide, pickExamples, pickDefaultModel, clip };
})();
