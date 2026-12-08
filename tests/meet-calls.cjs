const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const dir = path.resolve(__dirname, '../extension'), read = f => fs.readFileSync(path.join(dir, f), 'utf8');
const tick = () => new Promise(r => setTimeout(r, 0));
const settle = async (n = 30) => { for (let i = 0; i < n; i++) await tick(); };
const plain = value => JSON.parse(JSON.stringify(value)); // values made inside vm contexts

// ElevenLabs-style diarized result: words with times and speakers.
const said = (...turns) => {
 const words = [];
 for (const [speaker, start, text] of turns) {
  let t = start;
  for (const word of text.split(' ')) { words.push({ text: word, type: 'word', start: t, end: t + 0.3, speaker_id: speaker }); words.push({ text: ' ', type: 'spacing', start: t + 0.3, end: t + 0.35, speaker_id: speaker }); t += 0.35; }
 }
 return { text: turns.map(t => t[2]).join(' '), segments: [], providerMetadata: { elevenlabs: { words } } };
};

// ---- transcript building -----------------------------------------------------------------------
const tctx = {}; vm.createContext(tctx); vm.runInContext(read('calls-transcribe.js'), tctx);
const T = tctx.SuperChromeCallText;
{
 const lines = T.linesFrom(said(['speaker_0', 0, 'Hola, ¿cómo estás?'], ['speaker_1', 2, 'Bien, gracias.'], ['speaker_1', 3.5, 'Subtítulos realizados por la comunidad de Amara.org']), 60000, 's0:');
 assert.deepEqual(plain(lines.map(l => [l.speaker, l.t, l.text])), [['s0:speaker_0', 60000, 'Hola, ¿cómo estás?'], ['s0:speaker_1', 62000, 'Bien, gracias.']], 'one line per speaker turn, credits dropped');
 const loop = Array.from({ length: 6 }, (_, i) => ({ t: 1000 + i * 1000, end: 1500 + i * 1000, speaker: 'a', text: '¿Para ni mierda?' }));
 const turns = T.merge([{ t: 0, end: 500, speaker: 'b', text: 'Bueno.' }, ...loop, { t: 9000, end: 9500, speaker: 'b', text: 'Sí.' }, { t: 9800, end: 9900, speaker: 'b', text: 'Sí.' }]);
 assert.deepEqual(plain(turns.map(t => t.text)), ['Bueno.', '¿Para ni mierda?', 'Sí. Sí.'], 'model loops collapse, real repeats stay');
 // You are the speaker who talks while your microphone hears speech.
 const names = T.nameSpeakers([{ speaker: 'x', t: 0, end: 9000 }, { speaker: 'me', t: 10000, end: 19000 }, { speaker: 'y', t: 20000, end: 29000 }], [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
 assert.deepEqual(plain(names), { x: 'Speaker 1', me: 'You', y: 'Speaker 2' });
// Calls named "Meet" or by their code are named after the people in them; you are left out.
const named = { title: 'Meet', code: 'abc-defg-hij', people: ['Juan Herrera', 'Patricia Gómez', 'Ana Ruiz (Presentation)'.replace(/\s*\(.*\)$/, '')], speech: { 'Juan Herrera': [1, 2, 3, 4] }, micSeconds: [1, 2, 3, 4] };
assert.equal(T.titleOf(named), 'Call with Patricia & Ana');
assert.equal(T.titleOf({ ...named, title: 'abc-defg-hij' }), 'Call with Patricia & Ana');
assert.equal(T.titleOf({ ...named, people: ['Juan Herrera', 'Patricia Gómez', 'Patricia Luna'] }), 'Call with Patricia Gómez & Patricia Luna');
assert.equal(T.titleOf({ ...named, people: ['A x', 'B x', 'C x', 'D x', 'E x'], speech: {} }), 'Call with A, B & 3 more');
assert.equal(T.titleOf({ ...named, title: 'A tu ritmo' }), 'A tu ritmo'); assert.equal(T.withWhom({ ...named, title: 'A tu ritmo' }), 'Patricia & Ana');
assert.equal(T.titleOf({ title: 'Meet', selfName: 'Juan Herrera', names: { s0: 'Karo' }, people: ['Juan Herrera'] }), 'Call with Karo', 'renamed speakers count, a remembered self name is left out');
assert.equal(T.titleOf({ title: '' }), 'Google Meet call');
// Real names from who Meet showed as talking; a speaker Meet never showed keeps a numbered name.
const real = T.nameSpeakers([{ speaker: 's0:x', t: 0, end: 9000 }, { speaker: 's0:me', t: 10000, end: 19000 }, { speaker: 's0:y', t: 20000, end: 29000 }], [10, 11, 12, 13, 14, 15, 16, 17, 18, 19], { 'Ana Pérez': [1, 2, 3, 4, 5, 6], 'Juan Herrera': [10, 11, 12, 13, 14, 15, 16] });
assert.deepEqual(plain(real), { 's0:x': 'Ana Pérez', 's0:me': 'Juan Herrera', 's0:y': 'Speaker 1' });
assert.deepEqual(plain(T.nameSpeakers([{ speaker: 's0:a', t: 0, end: 9000 }, { speaker: 's0:b', t: 10000, end: 19000 }], [], { 'Ana Pérez': [1, 2, 3, 4, 5, 6, 11, 12, 13, 14] })), { 's0:a': 'Ana Pérez', 's0:b': 'Speaker 1' }, 'a name is used once per recording');
 const call = { title: 'Valentina', startedAt: Date.UTC(2026, 11, 2, 20), endedAt: Date.UTC(2026, 11, 2, 20, 37, 48), defaultNames: names, names: { x: 'Valentina' },
  turns: [{ t: 0, end: 9000, speaker: 'x', text: 'Hola.' }, { t: 600000, end: 601000, speaker: 'me', text: 'Perdón, se cerró.' }] };
 const text = T.toText(call);
 assert.match(text, /Length: 37:48/); assert.match(text, /\[00:00\] Valentina: Hola\./); assert.match(text, /\(No speech for 10 min\)\n\n\[10:00\] You: Perdón/);
}

// ---- background ----------------------------------------------------------------------------------
(async () => {
 const db = { calls: new Map(), pieces: new Map(), parts: new Map(), shots: new Map() };
 const downloads = [];
 const store = {
  get: async (s, k) => structuredClone(db[s].get(k)), put: async (s, v) => { db[s].set(v.key || v.id, structuredClone(v)); }, remove: async (s, k) => { db[s].delete(k); },
  pieceKey: (c, t, s, n) => `${c}|${t}|${s}|${n}`, shotKey: (c, t) => `${c}|${t}`,
  shots: async id => [...db.shots.values()].filter(p => p.callId === id).sort((a, b) => a.t - b.t).map(p => structuredClone(p)), partKey: (c, t, s) => `${c}|${t}|${s}`,
  listCalls: async () => [...db.calls.values()].map(c => structuredClone(c)).sort((a, b) => b.startedAt - a.startedAt),
  parts: async id => [...db.parts.values()].filter(p => p.callId === id).sort((a, b) => a.seg - b.seg || a.track.localeCompare(b.track)).map(p => structuredClone(p)),
  audio: async (id, track, seg) => new Blob([...db.pieces.values()].filter(p => p.callId === id && p.track === track && p.seg === seg).map(p => p.blob), { type: 'audio/webm' }),
  removeCall: async id => { for (const s of ['pieces', 'parts', 'shots']) for (const [k, v] of db[s]) if (v.callId === id) db[s].delete(k); db.calls.delete(id); }
 };
 let storage = { meetRecord: true, meetLanguage: 'es', aiKeys: { gateway: 'vck-test' } };
 const chats = []; let chatAnswer = '{"suggest":false}';
 const handlers = [], requests = [], notices = [], removedListeners = [], tabMessages = [], badges = [], runtimeMessages = [], connects = [], sideOpened = [];
 let answer = () => said(['speaker_0', 0, 'Hola.']);
 const context = {
  console, Blob, atob, btoa, structuredClone, setTimeout, setInterval: () => 0, crypto: { randomUUID: () => 'call-1' },
  importScripts: () => { context.SuperChromeCalls = store; context.SuperChromeCallText = T; vm.runInContext(read('calls-playbooks.js'), context); vm.runInContext(read('calls-suggest.js'), context); },
  fetch: async (url, options) => {
   if (String(url).startsWith('chrome-extension://')) return { ok: false, text: async () => '' }; // no private playbooks file
   if (String(url).endsWith('/v1/chat/completions')) { chats.push({ url, body: JSON.parse(options.body) }); return { ok: true, json: async () => ({ choices: [{ message: { content: chatAnswer } }] }) }; }
   const body = JSON.parse(options.body);
   requests.push({ url, headers: options.headers, body, audio: Buffer.from(body.audio, 'base64').toString() });
   const result = answer(requests.at(-1));
   return result.status ? { ok: false, status: result.status, json: async () => ({ error: { message: 'nope' } }) } : { ok: true, json: async () => result };
  },
  chrome: {
   storage: { local: { get: async d => ({ ...d, ...structuredClone(storage) }), set: async v => Object.assign(storage, v) } },
   runtime: { onMessage: { addListener: f => handlers.push(f) }, onStartup: { addListener: () => {} }, onConnect: { addListener: f => connects.push(f) }, getURL: p => 'chrome-extension://id/' + p, sendMessage: async m => { runtimeMessages.push(m); } },
   sidePanel: { open: async o => { sideOpened.push(o); } },
   tabs: { onRemoved: { addListener: f => removedListeners.push(f) }, create: async () => {}, get: async id => ({ id, windowId: 42 }), sendMessage: async (id, m) => { tabMessages.push({ id, ...m }); } },
   action: { setBadgeText: async ({ text }) => badges.push(text), setBadgeBackgroundColor: async () => {} },
   downloads: { download: async d => { downloads.push(d); return downloads.length; } },
   notifications: { create: async (id, n) => notices.push({ id, ...n }), onClicked: { addListener: () => {} }, clear: () => {} }
  }
 };
 vm.createContext(context); vm.runInContext(read('calls-background.js'), context);
 const ask = (message, sender = { tab: { id: 7 } }) => new Promise(r => handlers[0](message, sender, r));
 const audio = text => Buffer.from(text).toString('base64');
 const piece = (track, seg, n, final, text, extra = {}) => ask({ type: 'meetPiece', callId: extra.callId || 'call-1', track, seg, n, startMs: extra.startMs || 0, voicedMs: extra.voicedMs ?? 5000, final, mime: 'audio/webm', data: audio(text), micSeconds: extra.micSeconds || [], people: extra.people || [], selfName: extra.selfName || '' });

 assert.equal(handlers[0]({ type: 'meetStart' }, {}, () => {}), undefined, 'page messages must come from a tab');
 assert.deepEqual(plain(await ask({ type: 'meetStart', title: 'Lead call', code: 'abc-defg-hij' })), { ok: true, callId: 'call-1', seg: 0, session: 0, offsetMs: 0 });
 await settle();
 assert.equal(badges.at(-1), '●', 'a small red dot shows a call is being recorded');

 // During the call: a finished 5-minute part is transcribed right away (diarized), the full recording waits.
 answer = () => said(['speaker_0', 1, 'Hola, soy Juan, les cuento rápido de qué se trata esto hoy.'], ['speaker_1', 3, 'Hola Juan, mucho gusto.']);
 await piece('full', 0, 0, false, 'full-a');
 await piece('part', 0, 0, true, 'part-0', { micSeconds: [1, 2, 3, 4, 5], people: ['Juan Herrera', 'Patricia Gómez'], selfName: 'Juan Herrera' });
 await settle();
 assert.equal(requests.length, 1);
 assert.equal(requests[0].url, 'https://ai-gateway.vercel.sh/v4/ai/transcription-model');
 assert.equal(requests[0].headers['ai-model-id'], 'elevenlabs/scribe-v2'); assert.equal(requests[0].headers.authorization, 'Bearer vck-test');
 assert.deepEqual(plain(requests[0].body.providerOptions), { elevenlabs: { diarize: true, languageCode: 'es' } }, 'speakers are told apart');
 assert.equal(requests[0].audio, 'part-0');
 let call = db.calls.get('call-1');
 assert.equal(call.status, 'recording');
 assert.deepEqual(plain(call.turns.map(t => [T.nameOf(call, t.speaker), t.text])), [['You', 'Hola, soy Juan, les cuento rápido de qué se trata esto hoy.'], ['Other speaker', 'Hola Juan, mucho gusto.']], 'live text: you or someone else');
 assert.equal(chats.length, 0, 'too little talk yet: no suggestion check');
 // Your own tile tells SuperChrome your name, even while muted: the call is named after the others.
 assert.equal(T.titleOf(db.calls.get('call-1')), 'Lead call'); assert.equal(T.withWhom(db.calls.get('call-1')), 'Patricia');
 assert.equal(storage.meetSelfName, 'Juan Herrera', 'your name is remembered for the next calls');
 // Screenshots are stored with the call while it is recorded; nothing is downloaded yet.
 await ask({ type: 'meetShot', callId: 'call-1', t: 60000, data: audio('jpeg-1') });
 assert.equal(db.shots.size, 1); assert.equal(db.calls.get('call-1').shotCount, 1); assert.equal(downloads.length, 0, 'no download bubble during the call');
 // A silent part is never sent.
 await piece('part', 1, 0, true, 'part-1', { startMs: 300000, voicedMs: 200 });
 await settle();
 assert.equal(requests.length, 1); assert.equal(db.parts.get('call-1|part|1').status, 'silent');

 // The tab closes: the whole call goes in one diarized request; that becomes the transcript.
 answer = () => said(['speaker_0', 1, 'Hola, soy Juan, les cuento rápido de qué se trata esto hoy.'], ['speaker_1', 3, 'Hola Juan, mucho gusto.'], ['speaker_2', 6, 'Y yo soy Karo.']);
 await piece('full', 0, 1, false, 'full-b');
 await removedListeners[0](7);
 await settle(60);
 assert.equal(requests.at(-1).audio, 'full-afull-b', 'the full recording is sent as one file');
 call = db.calls.get('call-1');
 assert.equal(call.status, 'ready'); assert.equal(call.final, true); assert.equal(call.seen, false);
 assert.deepEqual(plain(call.turns.map(t => [T.nameOf(call, t.speaker), t.text])), [['You', 'Hola, soy Juan, les cuento rápido de qué se trata esto hoy.'], ['Speaker 1', 'Hola Juan, mucho gusto.'], ['Speaker 2', 'Y yo soy Karo.']]);
 assert.equal(downloads.length, 1, 'screenshots are saved when the call ends');
 assert.match(downloads[0].filename, /^SuperChrome\/Meet\/\d{4}-\d{2}-\d{2} \d{2}-\d{2} Lead call\/01-00\.jpg$/);
 assert.match(downloads[0].url, /^data:image\/jpeg;base64,/); assert.equal([...db.shots.values()][0].saved, true);
 assert.equal(notices.at(-1).title, 'Transcript ready'); assert.equal(notices.at(-1).requireInteraction, true);
 assert.equal(badges.at(-1), '', 'nothing covers the logo once the transcript is ready');
 assert.ok(tabMessages.some(m => m.type === 'meetProgress' && m.status === 'transcribing'), 'the Meet tab hears about progress');
 assert.ok(tabMessages.some(m => m.type === 'meetProgress' && m.status === 'ready'));
 // Renaming a speaker; opening it clears NEW.
 await ask({ type: 'callRename', callId: 'call-1', speaker: 's0:speaker_1', name: 'Valentina' }, {});
 assert.equal(T.nameOf(db.calls.get('call-1'), 's0:speaker_1'), 'Valentina');
 await ask({ type: 'callsSeen' }, {});
 await settle();
 assert.equal(db.calls.get('call-1').seen, true); assert.equal(badges.at(-1), '');

 // Rejoining the same meeting continues the same call: new part and a new session after the old ones.
 const rejoin = await ask({ type: 'meetStart', title: 'Lead call', code: 'abc-defg-hij' }, { tab: { id: 9 } });
 assert.equal(rejoin.callId, 'call-1'); assert.equal(rejoin.resumed, true); assert.equal(rejoin.seg, 2); assert.equal(rejoin.session, 1);
 await settle();
 assert.equal(db.calls.get('call-1').status, 'recording');
 answer = req => req.audio === 'full-a' + 'full-b' ? said(['speaker_0', 1, 'Hola, soy Juan, les cuento rápido de qué se trata esto hoy.']) : said(['speaker_0', 0, 'Perdón, se me cerró el navegador.']);
 await piece('full', 1, 0, true, 'full-c', { startMs: 600000 });
 await ask({ type: 'meetEnd', callId: 'call-1' });
 await settle(80);
 call = db.calls.get('call-1');
 assert.equal(call.status, 'ready');
 assert.deepEqual(plain(call.turns.map(t => t.text)), ['Hola, soy Juan, les cuento rápido de qué se trata esto hoy.', 'Perdón, se me cerró el navegador.'], 'both sessions in one transcript');
 assert.match(T.toText(call), /No speech for 10 min/);

 // "Stop" / "Don't record" holds for that meeting even after a reload.
 await ask({ type: 'meetSkip', code: 'abc-defg-hij' });
 assert.equal((await ask({ type: 'meetStart', title: 'Lead call', code: 'abc-defg-hij' })).skipped, true);

 // Out of credit: the call needs attention, and keeps what was transcribed during the call.
 context.crypto.randomUUID = () => 'call-2';
 answer = req => req.audio === 'part-x' ? said(['speaker_0', 0, 'Tell me about yourself.']) : { status: 402 };
 await ask({ type: 'meetStart', title: 'Interview' });
 await piece('part', 0, 0, true, 'part-x', { callId: 'call-2' });
 await piece('full', 0, 0, true, 'full-x', { callId: 'call-2' });
 await settle();
 await ask({ type: 'meetEnd', callId: 'call-2' });
 await settle(60);
 call = db.calls.get('call-2');
 assert.equal(call.status, 'error'); assert.match(call.error, /out of credit/);
 assert.deepEqual(plain(call.turns.map(t => t.text)), ['Tell me about yourself.']);
 await settle();
 assert.equal(badges.at(-1), '!');
 answer = () => said(['speaker_0', 0, 'Tell me about yourself.'], ['speaker_1', 2, 'Sure.']);
 await ask({ type: 'callRetry', callId: 'call-2' }, {});
 await settle(60);
 assert.equal(db.calls.get('call-2').status, 'ready'); assert.equal(db.calls.get('call-2').turns.length, 2);
 // Discarding removes everything; no key or recording off means nothing starts.
 await ask({ type: 'meetDiscard', callId: 'call-2' });
 assert.equal(db.calls.has('call-2'), false); assert.equal([...db.pieces.values()].some(p => p.callId === 'call-2'), false);
 // Suggestions: with enough new talk, one check with the playbooks; shown in the Meet tab and kept with the call.
 const G = context.SuperChromeCallSuggest;
 storage.meetPlaybooks = '## Playbook: Sales\nUse when: a lead asks about the service.';
 await ask({ type: 'meetStart', title: 'Meet', code: 'sug-gest-ion' });
 const live = db.calls.get('call-2');
 db.calls.set('call-2', { ...live, startedAt: Date.now() - 5 * 60000, turns: [{ speaker: 'p0:speaker_1', t: 0, end: 90000, text: 'queremos empezar pronto con las redes '.repeat(12) }], defaultNames: { 'p0:speaker_1': 'Patricia Gómez' }, people: ['Patricia Gómez'] });
 chatAnswer = 'Sure: {"playbook":"Sales","suggest":true,"kind":"clarify","text":"Pregunta qué fecha es pronto para ellos","why":"Dijo pronto sin fecha","confidence":0.9}';
 await context.SuperChromeCallsBackground.suggest('call-2');
 assert.equal(chats.length, 1); assert.equal(chats[0].body.model, 'anthropic/claude-haiku-5.5');
 assert.match(chats[0].body.messages[1].content, /Playbook: Sales/); assert.match(chats[0].body.messages[1].content, /Patricia Gómez: queremos/);
 call = db.calls.get('call-2');
 assert.equal(call.playbook, 'Sales'); assert.deepEqual(plain(call.suggestions.map(x => [x.kind, x.text])), [['clarify', 'Pregunta qué fecha es pronto para ellos']]);
 assert.equal(tabMessages.at(-1).type, 'meetCoach'); assert.equal(tabMessages.at(-1).state.cue.text, 'Pregunta qué fecha es pronto para ellos');
 await context.SuperChromeCallsBackground.suggest('call-2');
 assert.equal(chats.length, 1, 'nothing new said: no second check');
 // The model's answer: nothing unless it is confident and new.
 assert.equal(G.parse('{"suggest":false}', call).show, null);
 assert.equal(G.parse('{"suggest":true,"kind":"ask","text":"Ask the budget","confidence":0.5}', call).show, null, 'low confidence');
 assert.equal(G.parse('{"suggest":true,"kind":"ask","text":"Pregunta qué fecha es pronto para ellos.","confidence":0.95}', call).show, null, 'a repeat');
 assert.equal(G.parse('not json', call).show, null);
 assert.deepEqual(plain(G.parse('{"suggest":true,"kind":"weird","text":"Ask the budget","why":"","confidence":0.8,"playbook":null}', call)), { show: { kind: 'ask', text: 'Ask the budget', why: '' }, urgent: false, type: null, covered: [], followups: null });
 assert.equal(G.paced({ suggestions: [] }, false, 60000), false, 'nothing while people are still saying hello'); assert.equal(G.paced({ suggestions: [] }, false, 130000), true);
 assert.equal(G.paced({ suggestions: [{ t: 200000 }] }, false, 300000), false, 'a pause after each suggestion'); assert.equal(G.paced({ suggestions: [{ t: 200000 }] }, true, 300000), true, 'unless the new one is urgent'); assert.equal(G.paced({ suggestions: [{ t: 200000 }] }, true, 260000), false, 'never back to back');
 assert.equal(G.paced({ suggestions: [{ t: 100000, urgent: true }, { t: 220000, urgent: true }] }, true, 340000), false, 'no more than two urgent ones in six minutes'); assert.equal(G.paced({ suggestions: [{ t: 100000, urgent: true }, { t: 220000, urgent: true }] }, true, 470000), true); assert.equal(G.paced({ suggestions: [{ t: 200000 }] }, false, 390000), true);
 // ---- Call Coach: the kind of call, its checklist and the follow-ups ---------------------------------
 const P = context.SuperChromePlaybooks;
 const own = '## Playbook: Sales\nUse when: a lead asks about the service.\nTitle hints: lead call, ventas\nUsual length: 45\n- [Open] Introduce yourself\n- [Discover] What they tried before\n- [Close] Next step with a date\nPrice: 100.';
 const types = P.library(own);
 assert.deepEqual(plain(types.map(t => t.name)), ['Any call', 'Sales or discovery call', 'Meeting a new colleague', 'Job interview', 'Sales']);
 const sales = P.find(types, 'sales');
 assert.equal(sales.minutes, 45); assert.deepEqual(plain(sales.items), [{ stage: 'Open', text: 'Introduce yourself' }, { stage: 'Discover', text: 'What they tried before' }, { stage: 'Close', text: 'Next step with a date' }]);
 assert.equal(P.guess(types, 'Lead call · Patricia').name, 'Sales'); assert.equal(P.guess(types, 'Welcome Meeting with Ian').name, 'Meeting a new colleague'); assert.equal(P.guess(types, 'Catch up'), null);
 assert.equal(P.guess(P.library('## Playbook: Mine\nTitle hints: onboarding'), 'General onboarding').name, 'Mine', 'on a tie your own playbook wins');
 assert.match(P.forModel(types), /## Playbook: Sales\nUse when: a lead asks about the service\.\nPrice: 100\./, 'the AI reads notes and facts, not the checklist lines');
 assert.deepEqual(plain(P.checklist(sales, [{ text: 'Introduce yourself', done: true, by: 'you', t: 5 }]).map(i => [i.id, i.done, i.by || ''])), [['c1', true, 'you'], ['c2', false, ''], ['c3', false, '']], 'ticks survive a change of playbook');
 assert.equal(P.library('## Playbook: Any call\n- [Open] Mine').find(t => t.name === 'Any call').items.length, 1, 'your playbook replaces the built-in one with the same name');
 const coloured = P.library('## Playbook: 🔵 Any call\n\n## Playbook: 🔴 Mine\n- [Open] Hello\n\n## Lessons\nNever ask for a date for small things.\n\n## Playbook: 🟡 Other\nNote.');
 assert.equal(coloured[0].name, '🔵 Any call'); assert.equal(coloured[0].items.length, 7, 'a heading alone renames a built-in playbook'); assert.equal(P.generic(coloured).name, '🔵 Any call'); assert.equal(P.find(coloured, 'any call').name, '🔵 Any call');
 assert.deepEqual(plain(P.find(coloured, 'Mine').notes.filter(Boolean)), [], 'lessons are not part of the playbook before them'); assert.equal(P.find(coloured, 'Other').notes.join(''), 'Note.');
 assert.equal(P.lessons('## Playbook: A\nx\n## Lessons\nNever ask for a date for small things.\n\n## Playbook: B', '## Lessons\nBe brief.'), 'Never ask for a date for small things.\n\nBe brief.');
 assert.match(G.request({ startedAt: 0, turns: [] }, T, { lessons: 'Be brief.' }).messages[1].content, /Lessons from the user's ratings[^\n]*\nBe brief\./); assert.doesNotMatch(G.request({ startedAt: 0, turns: [] }, T, {}).messages[1].content, /Lessons from/);
 // The call above started as "Any call" and the AI picked Sales: the checklist follows, and the suggestion is on show.
 call = db.calls.get('call-2');
 assert.equal(call.coach.type, 'Sales'); assert.equal(call.coach.source, 'ai'); assert.equal(call.coach.plannedMin, 0, 'storage playbook has no usual length');
 assert.equal(tabMessages.at(-1).state.type, 'Sales'); assert.deepEqual(plain(tabMessages.at(-1).state.types.slice(-1)), ['Sales']);
 // A title with a hint picks the playbook at once; the AI ticks items and lists the promises.
 await ask({ type: 'meetDiscard', callId: 'call-2' });
 storage.meetPlaybooks = own;
 context.crypto.randomUUID = () => 'call-3';
 await ask({ type: 'meetStart', title: 'Lead call', code: 'coa-chin-gup' });
 call = db.calls.get('call-3');
 assert.equal(call.coach.type, 'Sales'); assert.equal(call.coach.source, 'title'); assert.equal(call.coach.plannedMin, 45);
 assert.deepEqual(plain(call.coach.items.map(i => [i.id, i.stage, i.done])), [['c1', 'Open', false], ['c2', 'Discover', false], ['c3', 'Close', false]]);
 let coach = (await ask({ type: 'meetCoachGet', callId: 'call-3' })).state;
 assert.equal(coach.checklist, true); assert.equal(coach.cues, true); assert.equal(coach.cue, null); assert.equal(coach.items.length, 3);
 db.calls.set('call-3', { ...call, startedAt: Date.now() - 5 * 60000, turns: [{ speaker: 'p0:speaker_1', t: 0, end: 90000, text: 'hola soy Patricia y ya probamos una agencia que no funcionó, le pregunto a mi socio '.repeat(8) }], defaultNames: { 'p0:speaker_1': 'Patricia Gómez' } });
 chatAnswer = '{"call_type":"Job interview","covered":["c2","c9"],"followups":[{"who":"Patricia","what":"Ask her partner","when":null},{"who":"me","what":"Send the sample","when":"today"}],"suggest":true,"kind":"ask","text":"Pregunta cuándo le responde su socio","why":"A promise without a date","confidence":0.9}';
 await context.SuperChromeCallsBackground.suggest('call-3');
 const sent = chats.at(-1).body.messages[1].content;
 assert.match(sent, /This call's playbook: Sales \(chosen/); assert.match(sent, /still open[^\n]*\n- c1 \[Open\] Introduce yourself\n- c2 \[Discover\] What they tried before/); assert.match(sent, /Planned length: 45 minutes \(40 minutes left\)/); assert.match(sent, /Follow-ups so far \(keep their wording\):\n\(none\)/);
 assert.doesNotMatch(sent, /- \[Open\] Introduce yourself\n- \[Discover\]/, 'the playbook text is sent without its checklist');
 call = db.calls.get('call-3');
 assert.equal(call.coach.type, 'Sales', 'a playbook picked from the title is never changed by the AI');
 assert.deepEqual(plain(call.coach.items.map(i => [i.id, i.done, i.by || ''])), [['c1', false, ''], ['c2', true, 'ai'], ['c3', false, '']], 'only real ids are ticked');
 assert.deepEqual(plain(call.coach.followups), [{ who: 'Patricia', mine: false, what: 'Ask her partner', when: '' }, { who: 'You', mine: true, what: 'Send the sample', when: 'today' }]);
 assert.equal(tabMessages.at(-1).state.cue.i, 0);
 // You tick and untick by hand; the AI never overrules you.
 coach = (await ask({ type: 'meetCoachSet', callId: 'call-3', action: 'check', id: 'c1', done: true })).state;
 assert.deepEqual(plain(coach.items.map(i => i.done)), [true, true, false]);
 await ask({ type: 'meetCoachSet', callId: 'call-3', action: 'check', id: 'c2', done: false });
 db.calls.set('call-3', { ...db.calls.get('call-3'), suggestWords: 0 });
 chatAnswer = '{"covered":["c2"],"followups":[],"suggest":false}';
 await context.SuperChromeCallsBackground.suggest('call-3');
 call = db.calls.get('call-3');
 assert.equal(call.coach.items[1].done, false, 'an item you unticked stays unticked'); assert.deepEqual(plain(call.coach.followups), []);
 assert.equal(call.coach.items[1].rejected, true, 'removing a tick the AI set is kept: the ticking learns from it'); assert.equal(call.coach.items[0].rejected, undefined);
 // Skipping an item as not needed in this call: it is no longer open, the AI is told, and it can not tick it.
 coach = (await ask({ type: 'meetCoachSet', callId: 'call-3', action: 'skip', id: 'c3', skipped: true })).state;
 assert.deepEqual(plain(coach.items[2]), { id: 'c3', stage: 'Close', text: 'Next step with a date', done: false, by: 'you', t: coach.items[2].t, skipped: true });
 db.calls.set('call-3', { ...db.calls.get('call-3'), suggestWords: 0 });
 chatAnswer = '{"covered":["c3"],"followups":[],"suggest":false}';
 await context.SuperChromeCallsBackground.suggest('call-3');
 const afterSkip = chats.at(-1).body.messages[1].content;
 assert.match(afterSkip, /not needed in this call[^\n]*\n- \[Close\] Next step with a date/); assert.doesNotMatch(afterSkip, /- c3 /, 'a skipped item is not offered for ticking');
 assert.equal(db.calls.get('call-3').coach.items[2].done, false);
 assert.equal(P.checklist({ items: [{ stage: 'Close', text: 'Next step with a date' }] }, db.calls.get('call-3').coach.items)[0].skipped, true, 'a skip survives a change of playbook');
 assert.match(T.coachText({ coach: { type: 'Sales', items: db.calls.get('call-3').coach.items } }), /Checklist: 1 of 2 covered\. Not covered: What they tried before\. Not needed in this call: Next step with a date\./);
 coach = (await ask({ type: 'meetCoachSet', callId: 'call-3', action: 'skip', id: 'c3', skipped: false })).state;
 assert.equal(coach.items[2].skipped, undefined, 'and can be brought back');
 coach = (await ask({ type: 'meetCoachSet', callId: 'call-3', action: 'skip', id: 'c3', skipped: true })).state;
 coach = (await ask({ type: 'meetCoachSet', callId: 'call-3', action: 'check', id: 'c3', done: false })).state;
 assert.deepEqual([coach.items[2].skipped, coach.items[2].done], [undefined, false], 'ticking or unticking ends the skip');
 // Answering a suggestion is kept with the call; so is the planned length you set.
 coach = (await ask({ type: 'meetCoachSet', callId: 'call-3', action: 'cue', i: 0, used: true })).state;
 assert.equal(coach.cue, null); assert.equal(db.calls.get('call-3').suggestions[0].used, true);
 coach = (await ask({ type: 'meetCoachSet', callId: 'call-3', action: 'length', minutes: 60 })).state;
 assert.equal(coach.plannedMin, 60);
 // Rating: good or not useful, with a note, during the call or afterwards on the Calls page; null clears.
 db.calls.set('call-3', { ...db.calls.get('call-3'), suggestions: [...db.calls.get('call-3').suggestions, { t: 400000, kind: 'ask', text: 'Pregunta por su presupuesto', why: '' }] });
 assert.equal((await ask({ type: 'meetCoachGet', callId: 'call-3' })).state.cue.i, 1, 'an unanswered suggestion is on show');
 coach = (await ask({ type: 'meetCoachSet', callId: 'call-3', action: 'cue', i: 1, used: false, rating: 'bad' })).state;
 assert.equal(coach.cue, null, 'a rated suggestion leaves the screen');
 assert.deepEqual(plain(db.calls.get('call-3').suggestions[1]), { t: 400000, kind: 'ask', text: 'Pregunta por su presupuesto', why: '', used: false, rating: 'bad' });
 await ask({ type: 'callRate', callId: 'call-3', i: 1, rating: 'good', note: '  Late, but right  ' }, {});
 assert.equal(db.calls.get('call-3').suggestions[1].rating, 'good'); assert.equal(db.calls.get('call-3').suggestions[1].note, 'Late, but right');
 await ask({ type: 'callRate', callId: 'call-3', i: 1, rating: null, used: null, note: '' }, {});
 assert.deepEqual(plain(db.calls.get('call-3').suggestions[1]), { t: 400000, kind: 'ask', text: 'Pregunta por su presupuesto', why: '' }, 'cleared');
 await ask({ type: 'callRate', callId: 'call-3', i: 1, rating: 'bad', note: 'Already answered' }, {});
 assert.equal(T.answerOf({ used: true, rating: 'good' }), 'used, good'); assert.equal(T.answerOf({ used: false }), 'dismissed'); assert.equal(T.answerOf({}), '');
 // The side panel: an extension page asks which call is on and acts on it; your click on the panel's button opens it.
 const onNow = await ask({ type: 'coachLive' }, {});
 assert.equal(onNow.callId, 'call-3'); assert.equal(onNow.state.type, 'Sales'); assert.equal(onNow.state.side, false);
 assert.equal((await ask({ type: 'coachSet', callId: 'call-3', action: 'check', id: 'c3', done: true }, {})).state.items[2].done, true, 'the side panel ticks like the page does');
 assert.equal((await ask({ type: 'coachGet', callId: 'call-3' }, {})).state.items[2].done, true);
 await ask({ type: 'meetCoachSet', callId: 'call-3', action: 'check', id: 'c3', done: false });
 assert.deepEqual(plain(tabMessages.at(-1)), plain({ id: 7, ...runtimeMessages.at(-1) }), 'the Meet tab and the side panel get the same state');
 await ask({ type: 'meetCoachSide' }, { tab: { id: 7, windowId: 42 } });
 assert.deepEqual(plain(sideOpened), [{ windowId: 42 }]);
 const elsewhere = { name: 'coach-side:43', onDisconnect: { addListener: f => { elsewhere.gone = f; } } };
 connects[0](elsewhere); await settle();
 assert.equal((await ask({ type: 'meetCoachGet', callId: 'call-3' })).state.side, false, 'a side panel in another window does not hide the panel on this call');
 const port = { name: 'coach-side:42', onDisconnect: { addListener: f => { port.gone = f; } } };
 connects[0](port); await settle();
 assert.equal((await ask({ type: 'meetCoachGet', callId: 'call-3' })).state.side, true, 'while the side panel shows, the page panel knows');
 assert.equal(tabMessages.at(-1).state.side, true);
 port.gone(); await settle();
 assert.equal((await ask({ type: 'meetCoachGet', callId: 'call-3' })).state.side, false, 'closing it brings the panel back, whatever other windows show');
 assert.equal(tabMessages.at(-1).state.side, false); elsewhere.gone(); await settle();
 // Picking the kind of call yourself: ticks carry over, the length you set stays, and the meeting link remembers it.
 coach = (await ask({ type: 'meetCoachSet', callId: 'call-3', action: 'type', name: 'Any call' })).state;
 assert.equal(coach.type, 'Any call'); assert.equal(coach.source, 'you'); assert.equal(coach.plannedMin, 60);
 assert.equal(coach.items.find(i => /Introduce yourself/.test(i.text)).done, false, 'a different wording is a different item');
 assert.deepEqual(plain(storage.meetTypes), { 'coa-chin-gup': 'Any call' });
 const text3 = T.toText({ ...db.calls.get('call-3'), coach: { type: 'Sales', items: [{ text: 'A', done: true }, { text: 'B', done: false }], followups: [{ who: 'You', what: 'Send the sample', when: '' }] } });
 assert.match(text3, /Kind of call: Sales\nChecklist: 1 of 2 covered\. Not covered: B\.\nFollow-ups:\n- You: Send the sample \(no date\)\nSuggestions shown:\n- \[\d\d:\d\d\] Pregunta cuándo le responde su socio \(used\)\n- \[06:40\] Pregunta por su presupuesto \(not useful\): Already answered/);
 await ask({ type: 'meetDiscard', callId: 'call-3' });
 context.crypto.randomUUID = () => 'call-4';
 assert.equal((await ask({ type: 'meetStart', title: 'Meet', code: 'coa-chin-gup' })).ok, true);
 assert.equal(db.calls.get('call-4').coach.source, 'remembered'); assert.equal(db.calls.get('call-4').coach.type, 'Any call');
 await ask({ type: 'meetDiscard', callId: 'call-4' });
 // With the checklist off the AI still suggests but ticks nothing; with both off it is never asked.
 context.crypto.randomUUID = () => 'call-2';
 storage.meetChecklist = false; storage.meetTypes = {};
 await ask({ type: 'meetStart', title: 'Lead call', code: 'sug-gest-ion' });
 db.calls.set('call-2', { ...db.calls.get('call-2'), startedAt: Date.now() - 5 * 60000, turns: [{ speaker: 'p0:speaker_1', t: 0, end: 90000, text: 'queremos empezar pronto con las redes '.repeat(12) }] });
 chatAnswer = '{"covered":["c1"],"suggest":true,"kind":"ask","text":"Pregunta por su presupuesto","why":"","confidence":0.9}';
 const before = chats.length;
 await context.SuperChromeCallsBackground.suggest('call-2');
 call = db.calls.get('call-2');
 assert.equal(chats.length, before + 1); assert.equal(call.coach.items[0].done, false); assert.equal(call.suggestions.length, 1);
 assert.equal((await ask({ type: 'meetCoachGet', callId: 'call-2' })).state.checklist, false);
 chats.length = 1;
 storage.meetSuggest = false; db.calls.set('call-2', { ...db.calls.get('call-2'), suggestWords: 0 });
 await context.SuperChromeCallsBackground.suggest('call-2');
 assert.equal(chats.length, 1, 'both switched off: no check');
 storage.meetChecklist = true;
 await ask({ type: 'meetDiscard', callId: 'call-2' });
 storage.aiKeys = {};
 assert.equal((await ask({ type: 'meetStart', title: 'x' })).ok, false);

 // ---- popup: Google Meet panel: now, the setup steps, the latest calls and three doors into the Calls page -----
 const { window } = new JSDOM(read('popup.html'), { runScripts: 'outside-only' });
 let saved = { meetRecord: false, aiKeys: {} }; const popupSent = [], opened = [];
 const sampleCalls = [
  { id: 'c', title: 'Lead call', startedAt: Date.now() - 65000, status: 'recording', live: { phase: 'recording' } },
  { id: 'd', title: 'Valentina', startedAt: Date.now() - 86400000, endedAt: Date.now() - 86400000 + 2268000, status: 'ready', seen: false, live: { percent: 100 } }];
 window.chrome = {
  tabs: { query: (_, cb) => cb([{ id: 3, url: 'https://meet.google.com/abc-defg-hij' }]), sendMessage: async () => ({ recording: true, hidden: true }), create: o => opened.push(o.url) },
  storage: { local: { get: async d => ({ ...d, ...saved }), set: async v => Object.assign(saved, v) }, onChanged: { addListener: () => {} } },
  permissions: { contains: async () => false },
  runtime: { getURL: p => 'chrome-extension://id/' + p, onMessage: { addListener: () => {} }, sendMessage: async m => (popupSent.push(m.type), m.type === 'callsList') ? { calls: sampleCalls } : {} }
 };
 window.fetch = async () => ({ ok: false, text: async () => '' }); // no private playbooks file
 window.eval(read('tabs.js')); window.eval(read('meet-popup.js'));
 await settle(10);
 const d = window.document;
 assert.equal(d.querySelector('[role=tab][aria-selected=true]').id, 'meet-tab', 'Meet pages open the Google Meet panel');
 assert.equal(d.getElementById('meet-now').hidden, false); assert.match(d.getElementById('meet-now-meta').textContent, /Recording · 1:0\d/);
 assert.equal(d.getElementById('meet-show-bar').hidden, false, 'a hidden recording bar can be shown again');
 assert.match(d.getElementById('meet-calls').textContent, /Valentina.*38 min.*New/);
 assert.ok(popupSent.includes('callsSeen'), 'opening the popup clears the new-transcript state');
 assert.equal(d.getElementById('meet-setup').hidden, false, 'not set up yet: the two steps show');
 assert.deepEqual([...d.querySelectorAll('.meet-steps li')].map(li => li.dataset.done), ['false', 'false']);
 assert.equal(d.querySelectorAll('#meet-app input, #meet-app select').length, 0, 'the popup holds no settings: they live on the Calls page');
 d.getElementById('meet-setup-go').click(); d.getElementById('meet-open-transcripts').click(); d.getElementById('meet-open-playbooks').click(); d.getElementById('meet-open-settings').click(); d.querySelector('#meet-calls button').click();
 assert.deepEqual(plain(opened), ['calls.html', 'calls.html#transcripts', 'calls.html#playbooks', 'calls.html#settings', 'calls.html#c'].map(u => 'chrome-extension://id/' + u));

 // ---- the Calls page: setup, Settings, Playbooks and Transcripts ---------------------------------------
 {
  const page = new JSDOM(read('calls.html'), { runScripts: 'outside-only', url: 'https://calls.test/calls.html', pretendToBeVisual: true }).window;
  let stored = { meetRecord: false, aiKeys: {} }, requested = null, checked = '', granted = false, copied = '';
  const pageSent = [], changed = [];
  const long = Array.from({ length: 180 }, (_, i) => ({ speaker: i % 2 ? 'b' : 'a', t: i * 20000, end: i * 20000 + 15000, text: 'Line ' + (i + 1) }));
  const pageCalls = [
   { id: 'k1', title: 'Lead call', startedAt: Date.now() - 3600000, endedAt: Date.now() - 600000, status: 'ready', seen: true, final: true, turns: long, defaultNames: { a: 'Ana', b: 'You' }, suggestions: [{ t: 60000, kind: 'ask', text: 'Ask the budget', why: 'No number yet' }] },
   { id: 'k2', title: 'Old call', startedAt: Date.now() - 5 * 86400000, endedAt: Date.now() - 5 * 86400000 + 600000, status: 'ready', seen: true, final: true, turns: [] }];
  page.scrollTo = () => {};
  page.SuperChromeCalls = { shots: async () => [], parts: async () => [], audio: async () => null };
  Object.defineProperty(page.navigator, 'clipboard', { value: { writeText: async text => { copied = text; } } });
  page.chrome = {
   storage: { local: { get: async dflt => ({ ...dflt, ...stored }), set: async v => { Object.assign(stored, v); for (const f of changed) f(Object.fromEntries(Object.entries(v).map(([k, newValue]) => [k, { newValue }])), 'local'); } }, onChanged: { addListener: f => changed.push(f) } },
   permissions: { contains: async () => granted, request: async perms => { requested = perms; granted = true; return true; } },
   runtime: { getURL: path => 'chrome-extension://id/' + path, onMessage: { addListener: () => {} }, sendMessage: async m => { pageSent.push(m); return m.type === 'callsList' ? { calls: pageCalls } : { ok: true }; } },
   windows: { getCurrent: async () => ({ id: 5 }) }, sidePanel: { open: async o => { pageSent.push({ type: 'sidePanel', ...o }); } }
  };
  page.fetch = async (url, o) => { if (String(url).includes('private/')) return { ok: false, text: async () => '' }; checked = url; const ok = o.headers.authorization === 'Bearer vck_good'; return { ok, status: ok ? 200 : 401, json: async () => ({ error: { message: 'Invalid API key' } }) }; };
  for (const file of ['calls-transcribe.js', 'calls-playbooks.js', 'calls.js', 'calls-app.js']) page.eval(read(file));
  await settle(20);
  const pd = page.document, $ = id => pd.getElementById(id);
  // Setup: two steps, shown until both are done.
  assert.equal($('setup').hidden, false); assert.equal($('step-key').dataset.done, 'false'); assert.equal($('step-playbooks').dataset.done, 'false');
  assert.equal($('meet-key-hint').textContent, 'Not set'); assert.equal($('meet-record').checked, false);
  $('meet-record').checked = true; $('meet-record').dispatchEvent(new page.Event('change'));
  await settle(5);
  assert.equal($('meet-record').checked, false, 'cannot turn on without a key'); assert.equal($('settings-key').hidden, false);
  const [keyInput] = pd.querySelectorAll('#setup-key input'), [keySave] = pd.querySelectorAll('#setup-key button');
  keyInput.value = ' Bearer "vck_bad" '; keySave.click();
  await settle(10);
  assert.match(pd.querySelector('#setup-key .status').textContent, /answered 401: Invalid API key\. The key you pasted is 7 characters long/);
  keyInput.value = 'vck_good'; keySave.click();
  await settle(15);
  assert.deepEqual(plain(requested), { origins: ['https://ai-gateway.vercel.sh/*'] }); assert.equal(checked, 'https://ai-gateway.vercel.sh/v1/credits');
  assert.equal(stored.meetRecord, true); assert.equal(stored.aiKeys.gateway, 'vck_good');
  assert.equal($('step-key').dataset.done, 'true'); assert.equal($('meet-key-hint').textContent, '••••good'); assert.equal($('meet-record').checked, true);
  assert.equal($('setup').hidden, false, 'one step left');
  // Playbooks: the prompt for the user's AI, pasted playbooks, and the check once there are some.
  pd.querySelector('#step-playbooks .copy-prompt').click();
  await settle(5);
  assert.match(copied, /^I use SuperChrome/); assert.match(copied, /## Playbook: <short name>/); assert.match(copied, /- \[Open\] <something to do at the start>/); assert.match(copied, /folder named "private" in SuperChrome's extension folder/); assert.match(copied, /## Playbook: Sales or discovery call\nUse when:/);
  assert.doesNotMatch(copied, /playbooks I already have/); assert.equal(page.location.hash, '#playbooks'); assert.equal(pd.body.dataset.view, 'playbooks'); assert.equal($('prompt-box').hidden, true);
  assert.match($('copy-status').textContent, /^Copied\./);
  assert.equal($('nav-playbooks-done').hidden, true); assert.match($('kinds-note').textContent, /^4 kinds of call, all built in/);
  $('own').value = '## Playbook: 🟡 Mine\nUse when: my calls.\n- [Open] Say hello\n- [Close] Next step with a date'; $('own').dispatchEvent(new page.Event('input'));
  await new Promise(r => setTimeout(r, 650)); await settle(10);
  assert.equal(stored.meetPlaybooks, $('own').value); assert.equal($('saved').textContent, 'Saved');
  assert.equal($('nav-playbooks-done').hidden, false); assert.match($('kinds-note').textContent, /^5 kinds of call, 1 of them yours/);
  assert.deepEqual([...pd.querySelectorAll('#kinds li')].map(li => [li.firstChild.textContent, li.hasAttribute('data-own')]).at(-1), ['🟡 Mine', true]);
  assert.equal($('setup').hidden, true, 'both steps done: the setup goes away');
  pd.querySelector('.hero .copy-prompt').click(); await settle(5);
  assert.match(copied, /These are the playbooks I already have[\s\S]*## Playbook: 🟡 Mine/, 'the prompt carries the playbooks there are, to improve them');
  // "Start with the built-in ones" also counts as set up.
  stored.meetPlaybooks = ''; for (const f of changed) f({ meetPlaybooks: { newValue: '' } }, 'local'); await settle(10);
  assert.equal($('setup').hidden, false); $('use-builtin').click(); await settle(10);
  assert.equal(stored.meetPlaybooksDefault, true); assert.equal($('setup').hidden, true);
  // Settings: every switch saves; the side panel opens in this window.
  page.location.hash = '#settings'; await settle(5);
  assert.equal(pd.body.dataset.view, 'settings'); assert.equal(pd.querySelector('.nav a[aria-current=page]').dataset.view, 'settings');
  for (const [id, key] of [['meet-shots', 'meetShots'], ['meet-checklist', 'meetChecklist'], ['meet-suggest', 'meetSuggest']]) { assert.equal($(id).checked, true); $(id).checked = false; $(id).dispatchEvent(new page.Event('change')); await settle(5); assert.equal(stored[key], false); }
  $('meet-record').checked = false; $('meet-record').dispatchEvent(new page.Event('change')); await settle(5); assert.equal(stored.meetRecord, false);
  $('open-side').click(); await settle(5); assert.deepEqual(plain(pageSent.at(-1)), { type: 'sidePanel', windowId: 5 });
  // Transcripts: calls by day, the time on the clock, the first 50 turns and more on request.
  page.location.hash = '#transcripts'; await settle(10);
  assert.deepEqual([...pd.querySelectorAll('#list .day')].map(li => li.textContent).slice(0, 1), ['Today']); assert.equal(pd.querySelectorAll('#list button').length, 2);
  assert.equal(pd.querySelectorAll('#detail .turn').length, 50); assert.match(pd.querySelector('#detail .turn time').textContent, /^\d{1,2}:\d\d/); assert.match(pd.querySelector('#detail .turn time').title, /^00:00 into the call$/);
  assert.match(pd.querySelector('#detail .more').textContent, /Show 100 more.*Show the whole call.*50 of 180 turns shown/);
  assert.equal(pd.querySelectorAll('#detail .hint-line .rate button').length, 3, 'suggestions can be rated here');
  pd.querySelector('#detail .more button').click(); await settle(10);
  assert.equal(pd.querySelectorAll('#detail .turn').length, 150); assert.match(pd.querySelector('#detail .more').textContent, /Show the last 30/);
  pd.querySelector('#detail .more button').click(); await settle(10);
  assert.equal(pd.querySelectorAll('#detail .turn').length, 180); assert.equal(pd.querySelector('#detail .more'), null);
  assert.doesNotMatch(pd.getElementById('detail').textContent, /null|undefined/);
  page.close();
 }

 const manifest = JSON.parse(read('manifest.json'));
 assert.ok(manifest.permissions.includes('notifications') && manifest.permissions.includes('unlimitedStorage'));
 assert.ok(manifest.permissions.includes('sidePanel')); assert.equal(manifest.side_panel.default_path, 'coach.html'); assert.ok(fs.existsSync(path.join(dir, 'coach.html')));
 assert.ok(manifest.optional_host_permissions.includes('https://ai-gateway.vercel.sh/*'));
 assert.ok(manifest.content_scripts.some(c => c.matches.includes('https://meet.google.com/*') && c.js.includes('meet-recorder.js')));
 // The audio of the other people is caught from Meet's own call connection, not from its page.
 assert.ok(manifest.content_scripts.some(c => c.matches.includes('https://meet.google.com/*') && c.js.includes('meet-audio-tap.js') && c.world === 'MAIN' && c.run_at === 'document_start'));
 {
  const page = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' }).window;
  class Track { constructor(id, kind) { this.id = id; this.kind = kind; this.listeners = {}; } addEventListener(t, f) { this.listeners[t] = f; } }
  class PC { constructor(config) { this.config = config; this.listeners = []; } addEventListener(t, f) { if (t === 'track') this.listeners.push(f); } getReceivers() { return []; } static generateCertificate() { return 'cert'; } }
  page.RTCPeerConnection = PC; page.MediaStream = class { constructor(tracks) { this.tracks = tracks; } };
  page.HTMLMediaElement.prototype.play = () => Promise.resolve();
  page.eval(read('meet-audio-tap.js'));
  const pc = new page.RTCPeerConnection({ iceServers: [] });
  assert.ok(pc instanceof PC, 'Meet still gets a real peer connection'); assert.equal(page.RTCPeerConnection.generateCertificate(), 'cert');
  const voice = new Track('voice-1', 'audio');
  for (const track of [voice, new Track('video-1', 'video'), voice]) pc.listeners.forEach(f => f({ track }));
  const kept = [...page.document.querySelectorAll('superchrome-meet-audio audio')];
  assert.equal(kept.length, 1, 'one hidden element per incoming audio track');
  assert.equal(kept[0].muted, true, 'never played twice'); assert.equal(kept[0].srcObject.tracks[0], voice);
  voice.listeners.ended();
  assert.equal(page.document.querySelectorAll('superchrome-meet-audio audio').length, 0, 'ended tracks are let go');
 }
 assert.ok(manifest.content_scripts.some(c => c.matches.includes('https://meet.google.com/*') && c.js.indexOf('meet-coach.js') > -1 && c.js.indexOf('meet-coach.js') < c.js.indexOf('meet-recorder.js')), 'the panel loads before the recorder that starts it');
 {
  const page = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', pretendToBeVisual: true }).window;
  const roots = [], attach = page.Element.prototype.attachShadow;
  page.Element.prototype.attachShadow = function () { const root = attach.call(this, { mode: 'open' }); roots.push(root); return root; };
  const sentToBg = [];
  let panelState = { cues: true, checklist: true, type: 'Sales', source: 'title', types: ['Any call', 'Sales'], plannedMin: 45, followups: [{ who: 'Patricia', mine: false, what: 'Ask her partner', when: '' }, { who: 'You', mine: true, what: 'Send the sample', when: 'today' }],
   items: [{ id: 'c1', stage: 'Open', text: 'Introduce yourself', done: true, by: 'ai' }, { id: 'c2', stage: 'Discover', text: 'What they tried before', done: false }, { id: 'c3', stage: 'Close', text: 'Next step with a date', done: false }],
   cue: { i: 0, t: 30000, kind: 'ask', text: 'Pregunta cuándo le responde su socio', why: 'A promise without a date' } };
  let listener = null;
  page.chrome = { runtime: { sendMessage: (m, cb) => { sentToBg.push(m); cb(/CoachGet$|^coachGet$/.test(m.type) ? { ok: true, state: structuredClone(panelState) } : { ok: true, state: null }); }, onMessage: { addListener: f => { listener = f; } } }, storage: { local: { get: async d => d, set: async () => {} } } };
  page.eval(read('theme.js')); page.eval(read('meet-coach.js'));
  await page.SuperChromeMeetCoach.start({ callId: 'c', startedAt: Date.now() - 60000 });
  const root = roots.at(-1), q = sel => root.querySelector(sel), all = sel => [...root.querySelectorAll(sel)];
  assert.ok(page.document.querySelector('superchrome-call-coach'), 'the panel is on the page');
  assert.match(page.document.querySelector('superchrome-call-coach').style.cssText, /position: fixed/, 'on the Meet page the host takes no room');
  assert.equal(q('select').value, 'Sales'); assert.equal(q('.source').textContent, 'From the title');
  assert.match(q('.time').textContent, /^1:0\d \/ 45 min$/); assert.equal(q('.count').textContent, '1 of 3');
  assert.deepEqual(all('.stage').map(s => [s.querySelector('.stagehead span').textContent, s.hasAttribute('data-closed'), s.hasAttribute('data-now')]), [['Open', false, false], ['Discover', false, true], ['Close', false, false]], 'every stage stays open, so what was covered stays in view');
  all('.stagehead')[0].click(); assert.equal(all('.stage')[0].hasAttribute('data-closed'), true, 'a click on its name folds a stage by hand'); all('.stagehead')[0].click(); assert.equal(all('.stage')[0].hasAttribute('data-closed'), false);
  // An item that is not needed in this call: skipped, it is struck through and leaves the count; again brings it back.
  assert.deepEqual(all('.skip').map(b => b.getAttribute('aria-label')), ['Not needed in this call: What they tried before', 'Not needed in this call: Next step with a date'], 'only open items can be skipped');
  all('.skip')[1].click();
  assert.deepEqual(plain(sentToBg.at(-1)), { type: 'meetCoachSet', callId: 'c', action: 'skip', id: 'c3', skipped: true });
  assert.equal(q('.count').textContent, '1 of 2'); assert.equal(all('.bar i').length, 2); assert.equal(all('li.row')[2].hasAttribute('data-skipped'), true); assert.equal(all('.stagehead .n')[2].textContent, '–');
  assert.equal(all('.skip')[1].getAttribute('aria-label'), 'Bring back: Next step with a date');
  all('.skip')[1].click();
  assert.deepEqual(plain(sentToBg.at(-1)), { type: 'meetCoachSet', callId: 'c', action: 'skip', id: 'c3', skipped: false }); assert.equal(q('.count').textContent, '1 of 3');
  assert.deepEqual(all('.item').map(b => [b.getAttribute('aria-checked'), b.hasAttribute('data-next')]), [['true', false], ['false', true], ['false', false]]);
  assert.equal(all('.bar i[data-done]').length, 1);
  assert.equal(q('.cue').hidden, false); assert.equal(q('.cue .kind').textContent, 'Ask'); assert.equal(q('.cue .text').textContent, 'Pregunta cuándo le responde su socio');
  assert.deepEqual(all('.follow li').map(li => [li.querySelector('b').textContent, li.querySelector('.when').textContent, li.querySelector('.when').hasAttribute('data-none')]), [['Patricia', 'no date', true], ['You', 'today', false]]);
  // Ticking by hand, answering the suggestion, picking the kind of call.
  all('.item')[1].click();
  assert.deepEqual(plain(sentToBg.at(-1)), { type: 'meetCoachSet', callId: 'c', action: 'check', id: 'c2', done: true });
  assert.equal(all('.item')[1].getAttribute('aria-checked'), 'true');
  assert.deepEqual(all('.rate button').map(b => b.textContent), ['Used it', 'Good', 'Not useful']);
  q('.used').click();
  assert.deepEqual(plain(sentToBg.at(-1)), { type: 'meetCoachSet', callId: 'c', action: 'cue', i: 0, used: true }); assert.equal(q('.cue').hidden, true);
  listener({ type: 'meetCoach', callId: 'c', state: { ...panelState, cue: { ...panelState.cue, i: 1, text: 'Otra' } } });
  assert.equal(q('.cue').hidden, false); q('.bad').click();
  assert.deepEqual(plain(sentToBg.at(-1)), { type: 'meetCoachSet', callId: 'c', action: 'cue', i: 1, used: false, rating: 'bad' }); assert.equal(q('.cue').hidden, true);
  listener({ type: 'meetCoach', callId: 'c', state: { ...panelState, cue: { ...panelState.cue, i: 2, text: 'Una más' } } });
  q('.good').click();
  assert.deepEqual(plain(sentToBg.at(-1)), { type: 'meetCoachSet', callId: 'c', action: 'cue', i: 2, used: false, rating: 'good' });
  // The button to the side panel; while the side panel shows, the panel on the page hides.
  q('.head button.icon:not(.fold)').click();
  assert.deepEqual(plain(sentToBg.at(-1)), { type: 'meetCoachSide' });
  listener({ type: 'meetCoach', callId: 'c', state: { ...panelState, side: true } });
  assert.equal(page.document.querySelector('superchrome-call-coach').style.display, 'none');
  listener({ type: 'meetCoach', callId: 'c', state: { ...panelState, side: false } });
  assert.equal(page.document.querySelector('superchrome-call-coach').style.display, '');
  q('select').value = 'Any call'; q('select').dispatchEvent(new page.Event('change'));
  assert.deepEqual(plain(sentToBg.at(-1)), { type: 'meetCoachSet', callId: 'c', action: 'type', name: 'Any call' });
  // A new state from the background redraws it; little planned time left says so once.
  listener({ type: 'meetCoach', callId: 'c', state: { ...panelState, plannedMin: 15, items: panelState.items.map(i => ({ ...i, done: i.id !== 'c3' })), cue: null } });
  assert.equal(q('.count').textContent, '2 of 3');
  await page.SuperChromeMeetCoach.start({ callId: 'c', startedAt: Date.now() - 13 * 60000 });
  const late = roots.at(-1);
  panelState = { ...panelState, plannedMin: 15, cue: null };
  listener({ type: 'meetCoach', callId: 'c', state: structuredClone(panelState) });
  assert.equal(late.querySelector('.cue .kind').textContent, 'Time'); assert.match(late.querySelector('.cue .text').textContent, /^2 minutes left$/); assert.match(late.querySelector('.cue .why').textContent, /Still open: Next step with a date/);
  assert.equal(late.querySelector('.time').hasAttribute('data-low'), true); assert.equal(late.querySelector('.rate').hidden, true, 'a time reminder is not rated');
  late.querySelector('.fold').click();
  assert.equal(late.querySelector('.panel').hasAttribute('data-collapsed'), true); assert.equal(late.querySelector('.tally').textContent, '1/3');
  page.SuperChromeMeetCoach.stop();
  assert.equal(page.document.querySelector('superchrome-call-coach'), null, 'gone when the recording stops');
  // The same panel in Chrome's side panel: it is the page, talks with its own message names, and has no move or fold buttons.
  await page.SuperChromeMeetCoach.start({ callId: 'c', startedAt: Date.now() - 60000, side: true });
  const sideRoot = roots.at(-1), sideHost = page.document.querySelector('superchrome-call-coach');
  assert.equal(sentToBg.findLast(m => /Get$/.test(m.type)).type, 'coachGet'); assert.ok(sideHost.hasAttribute('data-side')); assert.match(sideHost.style.cssText, /position: static/);
  assert.equal(sideRoot.querySelector('.fold').hidden, true); let closed = 0; page.close = () => { closed++; };
  sideRoot.querySelector('.head button.icon:not(.fold)').click(); assert.equal(closed, 1, 'its button closes the side panel, which brings the panel back onto the call');
  sideRoot.querySelectorAll('.item')[2].click();
  assert.equal(sentToBg.at(-1).type, 'coachSet');
  page.SuperChromeMeetCoach.stop();
  // The side panel page: it closes by itself when the call it was showing is over, and only then.
  {
   const side = new JSDOM('<!doctype html><body><div id="empty"><b id="empty-title"></b><p id="empty-text"></p><button id="last"></button></div></body>', { runScripts: 'outside-only' }).window;
   let live = { ok: true, callId: null, last: null }, started = 0, closedSide = 0, check = null;
   side.chrome = { runtime: { sendMessage: async () => { if (!live) throw new Error('asleep'); return live; }, connect: () => ({ onDisconnect: { addListener() {} } }) }, windows: { getCurrent: async () => ({ id: 42 }) } };
   side.SuperChromeMeetCoach = { start: async () => { started++; side.document.body.append(side.document.createElement('superchrome-call-coach')); }, stop: () => side.document.querySelector('superchrome-call-coach')?.remove() };
   side.setInterval = f => { check = f; return 1; }; side.close = () => { closedSide++; };
   side.eval(read('coach.js')); await settle();
   assert.equal(closedSide, 0, 'opened with no call on, it stays'); assert.equal(side.document.getElementById('empty').hidden, false);
   live = { ok: true, callId: 'c', startedAt: Date.now(), state: { cues: true, checklist: true } }; await check(); await settle();
   assert.equal(started, 1); assert.equal(side.document.getElementById('empty').hidden, true);
   live = null; await check(); await settle();
   assert.equal(closedSide, 0, 'a background that does not answer is not the end of the call');
   live = { ok: true, callId: 'c', startedAt: Date.now(), state: { cues: true, checklist: true } }; await check(); await settle();
   live = { ok: true, callId: null, last: { id: 'c', title: 'Call' } }; await check(); await settle();
   assert.equal(closedSide, 1, 'the call ended: the side panel closes');
  }
  // The panel owns its colors on both themes: every text pair reads at 4.5:1 or better.
  const css = read('meet-coach.js'), theme = read('theme.js');
  const lum = hex => { const v = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
  const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + .05) / (lo + .05); };
  const own = { light: css.match(/:host\{([^}]+)\}/)[1], dark: css.match(/:host\(\[data-superchrome-theme=dark\]\)\{([^}]+)\}/)[1] };
  for (const mode of ['light', 'dark']) {
   const base = Object.fromEntries([...theme.match(new RegExp(mode + ":\\{([^}]+)\\}"))[1].matchAll(/(\w+):'(#[0-9a-f]{6})'/g)].map(m => [m[1], m[2]]));
   const mine = Object.fromEntries([...own[mode].matchAll(/--(\w+):(#[0-9a-f]{6})/g)].map(m => [m[1], m[2]]));
   const pairs = [['text', base.text, base.surface], ['muted', base.muted, base.surface], ['accent', base.accent, base.surface], ['muted on button', base.muted, base.button], ['text on wash', base.text, mine.wash], ['accent on wash', base.accent, mine.wash], ['muted on wash', base.muted, mine.wash],
    ['ok', mine.ok, base.surface], ['ok on wash', mine.ok, mine.okwash], ['warn on wash', mine.warn, mine.warnwash], ['text on warn wash', base.text, mine.warnwash], ['muted on warn wash', base.muted, mine.warnwash], ['tick', base.surface, mine.ok], ['used button', base.surface, base.accent]];
   for (const [name, fg, bg] of pairs) assert.ok(ratio(fg, bg) >= 4.5, `${mode}: ${name} ${fg} on ${bg} is ${ratio(fg, bg).toFixed(2)}:1`);
  }
 }
 assert.ok(fs.existsSync(path.join(dir, 'icons/apps/meet.svg')));
 console.log('PASS: Meet call transcripts (diarized final pass, live parts, progress badge and tab updates, rename, resume, skip, errors, popup, the Calls page with setup, playbooks, settings and paged transcripts) and Call Coach (playbooks, checklist, follow-ups, suggestions, ratings, panel, side panel, contrast).');
 process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
