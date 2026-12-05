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
 const handlers = [], requests = [], notices = [], removedListeners = [], tabMessages = [], badges = [];
 let answer = () => said(['speaker_0', 0, 'Hola.']);
 const context = {
  console, Blob, atob, btoa, structuredClone, setTimeout, setInterval: () => 0, crypto: { randomUUID: () => 'call-1' },
  importScripts: () => { context.SuperChromeCalls = store; context.SuperChromeCallText = T; vm.runInContext(read('calls-suggest.js'), context); },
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
   runtime: { onMessage: { addListener: f => handlers.push(f) }, onStartup: { addListener: () => {} }, getURL: p => 'chrome-extension://id/' + p, sendMessage: async () => {} },
   tabs: { onRemoved: { addListener: f => removedListeners.push(f) }, create: async () => {}, sendMessage: async (id, m) => { tabMessages.push({ id, ...m }); } },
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
 db.calls.set('call-2', { ...live, turns: [{ speaker: 'p0:speaker_1', t: 0, end: 90000, text: 'queremos empezar pronto con las redes '.repeat(12) }], defaultNames: { 'p0:speaker_1': 'Patricia Gómez' }, people: ['Patricia Gómez'] });
 chatAnswer = 'Sure: {"playbook":"Sales","suggest":true,"kind":"clarify","text":"Pregunta qué fecha es pronto para ellos","why":"Dijo pronto sin fecha","confidence":0.9}';
 await context.SuperChromeCallsBackground.suggest('call-2');
 assert.equal(chats.length, 1); assert.equal(chats[0].body.model, 'anthropic/claude-haiku-5.5');
 assert.match(chats[0].body.messages[1].content, /Playbook: Sales/); assert.match(chats[0].body.messages[1].content, /Patricia Gómez: queremos/);
 call = db.calls.get('call-2');
 assert.equal(call.playbook, 'Sales'); assert.deepEqual(plain(call.suggestions.map(x => [x.kind, x.text])), [['clarify', 'Pregunta qué fecha es pronto para ellos']]);
 assert.equal(tabMessages.at(-1).type, 'meetSuggestion'); assert.equal(tabMessages.at(-1).text, 'Pregunta qué fecha es pronto para ellos');
 await context.SuperChromeCallsBackground.suggest('call-2');
 assert.equal(chats.length, 1, 'nothing new said: no second check');
 // The model's answer: nothing unless it is confident and new.
 assert.equal(G.parse('{"suggest":false}', call).show, null);
 assert.equal(G.parse('{"suggest":true,"kind":"ask","text":"Ask the budget","confidence":0.5}', call).show, null, 'low confidence');
 assert.equal(G.parse('{"suggest":true,"kind":"ask","text":"Pregunta qué fecha es pronto para ellos.","confidence":0.95}', call).show, null, 'a repeat');
 assert.equal(G.parse('not json', call).show, null);
 assert.deepEqual(plain(G.parse('{"suggest":true,"kind":"weird","text":"Ask the budget","why":"","confidence":0.8,"playbook":null}', call)), { show: { kind: 'ask', text: 'Ask the budget', why: '' }, playbook: null });
 storage.meetSuggest = false; db.calls.set('call-2', { ...db.calls.get('call-2'), suggestWords: 0 });
 await context.SuperChromeCallsBackground.suggest('call-2');
 assert.equal(chats.length, 1, 'switched off: no check');
 await ask({ type: 'meetDiscard', callId: 'call-2' });
 storage.aiKeys = {};
 assert.equal((await ask({ type: 'meetStart', title: 'x' })).ok, false);

 // ---- popup: Google Meet panel ------------------------------------------------------------------
 const { window } = new JSDOM(read('popup.html'), { runScripts: 'outside-only' });
 let saved = { meetRecord: false, aiKeys: {} }, requested = null, checked = ''; const popupSent = [];
 window.chrome = {
  tabs: { query: (_, cb) => cb([{ id: 3, url: 'https://meet.google.com/abc-defg-hij' }]), sendMessage: async () => ({ recording: true, hidden: true }) },
  storage: { local: { get: async d => ({ ...d, ...saved }), set: async v => Object.assign(saved, v) }, onChanged: { addListener: () => {} } },
  permissions: { contains: async () => false, request: async p => { requested = p; return true; } },
  runtime: { onMessage: { addListener: () => {} }, sendMessage: async m => (popupSent.push(m.type), m.type === 'callsList') ? { calls: [
   { id: 'c', title: 'Lead call', startedAt: Date.now() - 65000, status: 'recording', live: { phase: 'recording' } },
   { id: 'd', title: 'Valentina', startedAt: Date.now() - 86400000, endedAt: Date.now() - 86400000 + 2268000, status: 'ready', seen: false, live: { percent: 100 } }] } : {} }
 };
 window.fetch = async (url, o) => { checked = url; return { ok: o.headers.authorization === 'Bearer vck_good', status: o.headers.authorization === 'Bearer vck_good' ? 200 : 401, json: async () => ({ error: { message: 'Invalid API key' } }) }; };
 window.eval(read('tabs.js')); window.eval(read('meet-popup.js'));
 await settle(10);
 const d = window.document;
 assert.equal(d.querySelector('[role=tab][aria-selected=true]').id, 'meet-tab', 'Meet pages open the Google Meet panel');
 assert.equal(d.getElementById('meet-now').hidden, false); assert.match(d.getElementById('meet-now-meta').textContent, /Recording · 1:0\d/);
 assert.equal(d.getElementById('meet-show-bar').hidden, false, 'a hidden recording bar can be shown again');
 assert.match(d.getElementById('meet-calls').textContent, /Valentina.*New/);
 assert.ok(popupSent.includes('callsSeen'), 'opening the popup clears the new-transcript state');
 const toggle = d.getElementById('meet-record');
 toggle.checked = true; toggle.dispatchEvent(new window.Event('change'));
 await settle(5);
 assert.equal(toggle.checked, false, 'cannot turn on without a key'); assert.equal(d.getElementById('meet-setup').hidden, false);
 d.getElementById('meet-key').value = ' Bearer "vck_bad" ';
 d.getElementById('meet-key-save').click();
 await settle(10);
 assert.match(d.getElementById('meet-status').textContent, /answered 401: Invalid API key\. The key you pasted is 7 characters long/);
 d.getElementById('meet-key').value = 'vck_good';
 d.getElementById('meet-key-save').click();
 await settle(10);
 assert.deepEqual(plain(requested), { origins: ['https://ai-gateway.vercel.sh/*'] }); assert.equal(checked, 'https://ai-gateway.vercel.sh/v1/credits');
 assert.equal(saved.meetRecord, true); assert.equal(saved.aiKeys.gateway, 'vck_good');

 const manifest = JSON.parse(read('manifest.json'));
 assert.ok(manifest.permissions.includes('notifications') && manifest.permissions.includes('unlimitedStorage'));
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
 assert.ok(fs.existsSync(path.join(dir, 'icons/apps/meet.svg')));
 console.log('PASS: Meet call transcripts (diarized final pass, live parts, progress badge and tab updates, rename, resume, skip, errors, popup).');
 process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
