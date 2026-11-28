importScripts('ai-core.js', 'ai-providers.js');
(() => {
 const S = globalThis.SuperChromeAI, P = globalThis.SuperChromeAIProviders;
 const THRESHOLD = 65, MAX_VERDICTS = 1500, MAX_AUTHORS = 2000, MAX_AUTHOR_IDS = 60, MAX_LABELS = 300, DISTILL_AFTER = 5;
 const BATCH = { nano: 4 }, LIMITS = { nano: { text: 380, post: 300, example: 140 } }, EXAMPLES = { nano: 2 }, DISTILL_BATCH = { nano: 8 };
 let distilling = null;

 // One writer at a time, so two tabs scanning at once cannot overwrite each other.
 let queue = Promise.resolve();
 const serial = fn => { const run = queue.then(fn, fn); queue = run.catch(() => {}); return run; };

 const read = () => chrome.storage.local.get({ aiEngine: '', aiKeys: {}, aiModels: {}, aiAuthors: {}, aiLabels: [], aiVerdicts: {}, aiProfile: { t: '', next: 0, done: 0, n: 0, u: 0 } });

 function tally(author) {
  const ids = Object.values(author.c || {});
  author.ai = ids.filter(v => v === 1).length;
  author.ok = ids.filter(v => v === 0).length;
 }
 function trim(map, limit, score) {
  const keys = Object.keys(map);
  if (keys.length <= limit) return;
  keys.sort((a, b) => score(map[a]) - score(map[b]));
  for (const key of keys.slice(0, keys.length - limit)) delete map[key];
 }
 function mark(authors, who, id, state) {
  if (!who?.slug) return;
  const entry = authors[who.slug] || (authors[who.slug] = { n: who.name || who.slug, ai: 0, ok: 0, c: {} });
  if (who.name) entry.n = who.name;
  if (state === null) delete entry.c[id]; else entry.c[id] = state ? 1 : 0;
  const ids = Object.keys(entry.c);
  if (ids.length > MAX_AUTHOR_IDS) for (const old of ids.slice(0, ids.length - MAX_AUTHOR_IDS)) delete entry.c[old];
  entry.t = Date.now();
  tally(entry);
 }
 const counts = (authors, slugs) => Object.fromEntries([...new Set(slugs)].filter(s => authors[s]).map(s => [s, { ai: authors[s].ai, ok: authors[s].ok }]));
 const view = v => ({ ai: !!v.ai, maybe: !!v.m, conf: v.c, reason: v.r || '', user: !!v.u });

 // Chrome's built-in model (Gemini Nano). It must already be downloaded; the popup does that on a click.
 async function nano(user, system = S.SYSTEM, schema = S.SCHEMA) {
  if (!globalThis.LanguageModel) throw new P.AIError('nano-unsupported', 'This version of Chrome has no built-in AI. Pick an API key engine in SuperChrome.');
  const io = { expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] };
  const state = await LanguageModel.availability(io);
  if (state !== 'available') throw new P.AIError('nano-' + state, 'The on-device model is not downloaded yet. Open SuperChrome, choose Built into Chrome and download it.');
  const base = { initialPrompts: [{ role: 'system', content: system }] };
  let session;
  try { session = await LanguageModel.create({ ...base, expectedInputs: [{ type: 'text', languages: ['en', 'es', 'ja'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] }); }
  catch { session = await LanguageModel.create(base); }
  try { return await session.prompt(user, { responseConstraint: schema }); }
  finally { session.destroy?.(); }
 }

 async function ask(engine, settings, payload) {
  const limits = LIMITS[engine] || {};
  const system = S.systemFor(settings.aiProfile?.t);
  const user = S.buildPrompt(payload, limits);
  if (engine === 'nano') return nano(user, system);
  const key = settings.aiKeys[engine], model = settings.aiModels[engine];
  if (!key || !model) throw new P.AIError('config', 'Add an API key and pick a model in SuperChrome.');
  return P.complete(engine, key, model, system, user);
 }

 async function classify(message) {
  const settings = await read();
  const engine = settings.aiEngine;
  const items = (message.items || []).filter(i => i && i.id && i.text).slice(0, 60);
  if (!engine || (engine !== 'nano' && !settings.aiKeys[engine])) return { error: 'config', message: 'Choose an AI engine in SuperChrome to scan replies.' };
  const verdicts = {}, todo = [];
  for (const item of items) {
   const known = settings.aiVerdicts[item.id];
   if (known) verdicts[item.id] = view(known); else todo.push(item);
  }
  const per = EXAMPLES[engine] || 3;
  const size = BATCH[engine] || 20;
  let failure = null;
  for (let i = 0; i < todo.length && !failure; i += size) {
   const chunk = todo.slice(i, i + size), ids = {};
   const payload = {
    post: message.post || '', examples: S.pickExamples(settings.aiLabels || [], chunk, per),
    items: chunk.map((item, n) => { ids['c' + (n + 1)] = item; return { id: 'c' + (n + 1), author: item.name, text: item.text, prior: settings.aiAuthors[item.slug]?.ai || 0, cleared: settings.aiAuthors[item.slug]?.ok || 0 }; })
   };
   let parsed;
   try { parsed = S.parse(await ask(engine, settings, payload)); }
   catch (error) { failure = { error: error.code || 'internal', message: error.message }; break; }
   await serial(async () => {
    const fresh = await read();
    for (const [short, item] of Object.entries(ids)) {
     const r = parsed[short];
     if (!r) continue;
     const existing = fresh.aiVerdicts[item.id];
     if (existing?.u) { verdicts[item.id] = view(existing); continue; }
     const isAi = r.ai && r.confidence >= THRESHOLD, maybe = r.unsure || (r.ai && !isAi);
     fresh.aiVerdicts[item.id] = { ai: isAi ? 1 : 0, m: maybe ? 1 : 0, c: r.confidence, r: r.reason, t: Date.now() };
     mark(fresh.aiAuthors, item, item.id, isAi ? 1 : (maybe ? null : 0));
     verdicts[item.id] = view(fresh.aiVerdicts[item.id]);
    }
    trim(fresh.aiVerdicts, MAX_VERDICTS, v => v.t || 0);
    trim(fresh.aiAuthors, MAX_AUTHORS, a => (a.ai || 0) * 1e13 + (a.t || 0));
    await chrome.storage.local.set({ aiVerdicts: fresh.aiVerdicts, aiAuthors: fresh.aiAuthors });
   });
  }
  const latest = await read();
  return { verdicts, authors: counts(latest.aiAuthors, items.map(i => i.slug)), ...(failure || {}) };
 }

 // label: 'ai' | 'human' | 'clear'. The user's verdict always beats the model's.
 function label(message) {
  return serial(async () => {
   const s = await read();
   const { id, slug, name, text } = message;
   if (!id) return { error: 'internal', message: 'Missing comment id.' };
   const who = { slug, name };
   if (message.label === 'clear') {
    delete s.aiVerdicts[id];
    if (s.aiAuthors[slug]) { delete s.aiAuthors[slug].c[id]; tally(s.aiAuthors[slug]); }
    s.aiLabels = s.aiLabels.filter(l => l.i !== id);
   } else {
    // 'ai', 'human' or 'unsure': an honest "cannot tell" is a valid answer and teaches too.
    const state = message.label === 'ai' ? 1 : (message.label === 'human' ? 0 : null), isAi = state === 1;
    const known = s.aiVerdicts[id];
    s.aiVerdicts[id] = { ai: isAi ? 1 : 0, m: state === null ? 1 : 0, c: 100, r: known?.u || !known ? '' : known.r, u: 1, t: Date.now() };
    mark(s.aiAuthors, who, id, state);
    const prev = s.aiLabels.find(l => l.i === id);
    s.aiLabels = s.aiLabels.filter(l => l.i !== id);
    if (text) s.aiLabels.push({ i: id, t: S.clip(text, 400), l: state === null ? 2 : state, o: prev ? prev.o : (known && !known.u ? (known.ai ? 1 : (known.m ? 2 : 0)) : null), r: prev ? prev.r : (known && !known.u ? known.r || '' : ''), q: ++s.aiProfile.next });
    if (s.aiLabels.length > MAX_LABELS) s.aiLabels = s.aiLabels.slice(-MAX_LABELS);
   }
   await chrome.storage.local.set({ aiVerdicts: s.aiVerdicts, aiAuthors: s.aiAuthors, aiLabels: s.aiLabels, aiProfile: s.aiProfile });
   if (message.label !== 'clear') queueMicrotask(() => { distill(false).catch(() => {}); });
   return { verdict: s.aiVerdicts[id] ? view(s.aiVerdicts[id]) : null, authors: counts(s.aiAuthors, [slug]) };
  });
 }

 // Rewrites the short learned guide from the newest marks. Runs in the background after a few marks.
 function distill(force) {
  if (distilling) return distilling;
  distilling = (async () => {
   const s = await read(), engine = s.aiEngine;
   if (!engine || (engine !== 'nano' && !s.aiKeys[engine])) return { error: 'config', message: 'Choose an AI engine first.' };
   const fresh = s.aiLabels.filter(l => l.q > s.aiProfile.done);
   if (!fresh.length) return { skipped: true, guide: s.aiProfile.t };
   if (!force && fresh.length < DISTILL_AFTER) return { skipped: true, guide: s.aiProfile.t };
   const marks = [...fresh].sort((a, b) => ((b.o != null && b.o !== b.l) - (a.o != null && a.o !== a.l)) || b.q - a.q).slice(0, DISTILL_BATCH[engine] || 24);
   const user = S.buildDistillPrompt({ guide: s.aiProfile.t, marks });
   let text;
   if (engine === 'nano') text = await nano(user, S.GUIDE_SYSTEM, S.GUIDE_SCHEMA);
   else {
    if (!s.aiModels[engine]) throw new P.AIError('config', 'Pick a model first.');
    text = await P.complete(engine, s.aiKeys[engine], s.aiModels[engine], S.GUIDE_SYSTEM, user);
   }
   const guide = S.parseGuide(text);
   if (guide == null) throw new P.AIError('provider', 'The model did not return a usable guide.');
   return serial(async () => {
    const latest = await read();
    latest.aiProfile = { ...latest.aiProfile, t: guide, done: Math.max(...fresh.map(l => l.q)), n: (latest.aiProfile.n || 0) + marks.length, u: Date.now() };
    await chrome.storage.local.set({ aiProfile: latest.aiProfile });
    return { guide };
   });
  })().catch(error => ({ error: error.code || 'internal', message: error.message })).finally(() => { distilling = null; });
  return distilling;
 }

 async function authors(message) { return { authors: counts((await read()).aiAuthors, message.slugs || []) }; }

 const handlers = { 'ai:classify': classify, 'ai:label': label, 'ai:authors': authors, 'ai:distill': message => distill(!!message.force) };
 globalThis.SuperChromeAIBackground = { handlers, idle: () => distilling || Promise.resolve() };
 chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const handler = handlers[message?.type];
  if (!handler || sender.id !== chrome.runtime.id) return;
  handler(message).then(respond, error => respond({ error: 'internal', message: String(error?.message || error) }));
  return true;
 });
})();
