const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const dir = path.resolve(__dirname, '../extension'), read = f => fs.readFileSync(path.join(dir, f), 'utf8');
const tick = () => new Promise(r => setTimeout(r, 0));
const settle = async (n = 30) => { for (let i = 0; i < n; i++) await tick(); };
const plain = value => JSON.parse(JSON.stringify(value)); // values made inside vm contexts
const secs = (a, b) => Array.from({ length: b - a }, (_, i) => a + i); // seconds a to b-1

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
// Talk time: your seconds (microphone, or your own tile) against everyone else's; short pauses and a short "mm-hmm" do not break a stretch.
{
 const tk = T.talk({ selfName: 'Me', micSeconds: [...secs(0, 100), ...secs(103, 130)], speech: { Me: [131], Ana: [130, ...secs(140, 300)], devices: secs(0, 1000) } });
 assert.deepEqual([tk.you, tk.others, tk.share, tk.longest, tk.run, tk.quiet, tk.last], [128, 161, 44, 132, 0, 168, 299], 'icon text is nobody; your tile counts as you');
 assert.equal(T.talk({ micSeconds: secs(0, 100) }).share, null, 'no share while nobody else was seen talking');
 assert.equal(T.talk({}), null);
 assert.equal(T.questions({ you: 's1', turns: [{ speaker: 's1', text: 'Why? And how?' }, { speaker: 's2', text: 'What?' }] }), 2);
 assert.match(T.coachText({ selfName: 'Me', micSeconds: secs(0, 100), speech: { Ana: secs(100, 300) }, you: 's1', turns: [{ speaker: 's1', text: 'Why?' }] }), /^Talk time: you 33% of the call, longest stretch 01:40, 1 questions asked\./);
}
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
  audio: async (id, track, seg) => { const pieces = [...db.pieces.values()].filter(p => p.callId === id && p.track === track && p.seg === seg); return pieces.length ? new Blob(pieces.map(p => p.blob), { type: 'audio/webm' }) : null; },
  audioSize: async (id, track, seg) => [...db.pieces.values()].filter(p => p.callId === id && p.track === track && (seg == null || p.seg === seg)).reduce((n, p) => n + p.blob.size, 0),
  removeAudio: async (id, track, seg) => { for (const [k, p] of db.pieces) if (p.callId === id && p.track === track && (seg == null || p.seg === seg)) db.pieces.delete(k); },
  removeCall: async id => { for (const s of ['pieces', 'parts', 'shots']) for (const [k, v] of db[s]) if (v.callId === id) db[s].delete(k); db.calls.delete(id); }
 };
 let storage = { meetRecord: true, meetLanguage: 'es', aiKeys: { gateway: 'vck-test' } };
 const captures = []; let front = true, installed = null;
 const chats = []; let chatAnswer = '{"suggest":false}';
 const handlers = [], requests = [], notices = [], removedListeners = [], tabMessages = [], badges = [], runtimeMessages = [], connects = [], sideOpened = [];
 let answer = () => said(['speaker_0', 0, 'Hola.']);
 const context = {
  console, Blob, atob, btoa, structuredClone, setTimeout, clearTimeout, setInterval: () => 0, crypto: { randomUUID: () => 'call-1' },
  importScripts: () => { context.SuperChromeCalls = store; context.SuperChromeCallText = T; vm.runInContext(read('calls-playbooks.js'), context); vm.runInContext(read('calls-suggest.js'), context); vm.runInContext(read('calls-agents.js'), context); },
  fetch: async (url, options) => {
   if (String(url).startsWith('chrome-extension://')) return { ok: false, text: async () => '' }; // no private playbooks file
   if (String(url).endsWith('/v1/chat/completions')) { chats.push({ url, body: JSON.parse(options.body) }); return { ok: true, json: async () => ({ choices: [{ message: { content: chatAnswer } }] }) }; }
   const body = JSON.parse(options.body);
   requests.push({ url, headers: options.headers, body, audio: Buffer.from(body.audio, 'base64').toString() });
   const result = await answer(requests.at(-1));
   return result.status ? { ok: false, status: result.status, json: async () => ({ error: { message: 'nope' } }) } : { ok: true, json: async () => result };
  },
  chrome: {
   storage: { local: { get: async d => ({ ...d, ...structuredClone(storage) }), set: async v => Object.assign(storage, v) }, session: { get: async () => ({}), set: async () => {}, remove: async () => {} } }, webNavigation: { onCommitted: { addListener: () => {} } },
   runtime: { onMessage: { addListener: f => handlers.push(f) }, onInstalled: { addListener: f => { installed = f; } }, onStartup: { addListener: () => {} }, onConnect: { addListener: f => connects.push(f) }, getURL: p => 'chrome-extension://id/' + p, sendMessage: async m => { runtimeMessages.push(m); } },
   sidePanel: { open: async o => { sideOpened.push(o); } },
   tabs: { onRemoved: { addListener: f => removedListeners.push(f) }, create: async () => {}, get: async id => ({ id, windowId: 42, active: front }), captureVisibleTab: async (windowId, options) => { captures.push({ windowId, ...options }); return 'data:image/jpeg;base64,' + audio('jpeg-' + captures.length); }, sendMessage: async (id, m) => { tabMessages.push({ id, ...m }); } },
   action: { setBadgeText: async ({ text }) => badges.push(text), setBadgeBackgroundColor: async () => {} },
   downloads: { download: async d => { downloads.push(d); return downloads.length; } },
   notifications: { create: async (id, n) => notices.push({ id, ...n }), onClicked: { addListener: () => {} }, clear: () => {} }
  }
 };
 vm.createContext(context); vm.runInContext(read('calls-background.js'), context);
 const ask = (message, sender = { tab: { id: 7 } }) => new Promise(r => handlers[0](message, sender, r));
 const audio = text => Buffer.from(text).toString('base64');
 // As if a minute passed since the last suggestion check (the check runs at most once a minute).
 const checkNow = id => { const c = db.calls.get(id); if (c) db.calls.set(id, { ...c, suggestedAt: 0 }); return context.SuperChromeCallsBackground.suggest(id); };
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
 // The camera button: a picture of the call tab, kept with the call and downloaded at once.
 front = false;
 assert.equal((await ask({ type: 'meetShot', callId: 'call-1', t: 50000 })).ok, false); assert.equal(captures.length, 0, 'never a picture of another tab');
 front = true;
 assert.deepEqual(plain(await ask({ type: 'meetShot', callId: 'call-1', t: 60000 })), { ok: true });
 assert.deepEqual(plain(captures), [{ windowId: 42, format: 'jpeg', quality: 92 }]);
 assert.equal(db.shots.size, 1); assert.equal(db.calls.get('call-1').shotCount, 1); assert.equal(downloads.length, 1, 'saved right away');
 // A failed download is said, and saved when the call ends, in the same folder.
 const download = context.chrome.downloads.download; context.chrome.downloads.download = async () => { throw new Error('disk'); };
 assert.match((await ask({ type: 'meetShot', callId: 'call-1', t: 65000 })).error, /Kept in the transcript/);
 context.chrome.downloads.download = download;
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
 assert.equal(downloads.length, 2, 'only the one that failed is saved when the call ends'); assert.match(downloads[1].filename, /Lead call\/01-05\.jpg$/);
 assert.equal((await ask({ type: 'meetShot', callId: 'call-1', t: 70000 })).ok, false, 'the call is over'); assert.equal(db.shots.size, 2);
 assert.match(downloads[0].filename, /^SuperChrome\/Meet\/\d{4}-\d{2}-\d{2} \d{2}-\d{2} Lead call\/01-00\.jpg$/);
 assert.match(downloads[0].url, /^data:image\/jpeg;base64,/); assert.equal([...db.shots.values()][0].saved, true);
 assert.equal(notices.at(-1).title, 'Transcript ready'); assert.equal(notices.at(-1).requireInteraction, true);
 assert.equal(badges.at(-1), '', 'nothing covers the logo once the transcript is ready');
 assert.ok(tabMessages.some(m => m.type === 'meetProgress' && m.status === 'transcribing'), 'the Meet tab hears about progress');
 assert.ok(tabMessages.some(m => m.type === 'meetProgress' && m.status === 'ready'));
 // The live parts were the same sound as the full recording: with the final transcript ready only that one stays.
 const soundOf = id => [...db.pieces.values()].filter(p => p.callId === id).map(p => p.track + p.seg).sort().join();
 assert.equal(soundOf('call-1'), 'full0,full0'); assert.equal(db.parts.get('call-1|part|0').lines.length, 2, 'the live text stays, in case you rejoin');
 // The browser stopped the background halfway through a transcript: started again, it goes on by itself.
 {
  const done = db.calls.get('call-1'), sent = requests.length;
  db.calls.set('call-1', { ...done, status: 'transcribing', final: false, turns: [] });
  const silent = { addListener: () => {} }, restarted = { ...context, chrome: { ...context.chrome, runtime: { ...context.chrome.runtime, onMessage: silent }, tabs: { ...context.chrome.tabs, onRemoved: silent } } };
  restarted.importScripts = () => { restarted.SuperChromeCalls = store; restarted.SuperChromeCallText = T; vm.runInContext(read('calls-playbooks.js'), restarted); vm.runInContext(read('calls-suggest.js'), restarted); vm.runInContext(read('calls-agents.js'), restarted); };
  vm.createContext(restarted); vm.runInContext(read('calls-background.js'), restarted); await settle(60);
  assert.equal(db.calls.get('call-1').status, 'ready'); assert.equal(db.calls.get('call-1').final, true); assert.equal(requests.length, sent + 1, 'the whole call is sent once');
 }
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
 // Rejoined again, and this time the final pass fails: the live text of the parts whose sound is gone is still there.
 await ask({ type: 'meetStart', title: 'Lead call', code: 'abc-defg-hij' }, { tab: { id: 9 } });
 answer = req => /^part/.test(req.audio) ? said(['speaker_0', 0, 'Una última cosa.']) : { status: 402 };
 await piece('part', 2, 0, true, 'part-2', { startMs: 900000 }); await piece('full', 2, 0, true, 'full-d', { startMs: 900000 });
 await ask({ type: 'meetEnd', callId: 'call-1' }); await settle(80);
 call = db.calls.get('call-1'); assert.equal(call.status, 'error');
 assert.match(call.turns.map(t => t.text).join(' '), /Hola, soy Juan.*Hola Juan, mucho gusto\..*Una última cosa\./);
 assert.equal(soundOf('call-1'), 'full0,full0,full1,full2,part2', 'nothing goes while the transcript needs attention');
 for (const part of [...db.parts.values()].filter(p => p.callId === 'call-1' && p.track === 'part' && p.lines?.length)) db.parts.set(part.key, { ...part, status: 'pending' });
 answer = () => said(['speaker_0', 1, 'Hola, soy Juan, les cuento rápido de qué se trata esto hoy.']);
 await ask({ type: 'callRetry', callId: 'call-1' }, {}); await settle(80);
 assert.equal(db.calls.get('call-1').status, 'ready'); assert.equal(db.parts.get('call-1|part|0').lines.length, 2, 'asking again for a part without sound keeps its text');
 assert.equal(soundOf('call-1'), 'full0,full0,full1,full2');
 // Calls from before this: an update frees theirs too, and never when the full recording is not all there.
 {
  const drop = context.SuperChromeCallsBackground.dropLiveAudio, row = db.calls.get('call-1');
  const old = (id, change, pieces) => { db.calls.set(id, { ...row, id, code: '', ...change }); for (const [track, seg, bytes] of pieces) { if (track !== 'gone') db.pieces.set(`${id}|${track}|${seg}|0`, { key: `${id}|${track}|${seg}|0`, callId: id, track, seg, n: 0, blob: new Blob(['x'.repeat(bytes)]) }); const t = track === 'gone' ? 'full' : track; db.parts.set(`${id}|${t}|${seg}`, { key: `${id}|${t}|${seg}`, callId: id, track: t, seg, status: t === 'part' ? 'done' : 'pending', done: true, lines: [] }); } };
  old('old-1', {}, [['part', 0, 50], ['part', 1, 50], ['full', 0, 98]]);
  old('old-2', {}, [['part', 0, 50], ['full', 0, 50], ['gone', 1, 0]]); // one session of the recording is missing
  old('old-3', {}, [['part', 0, 90], ['full', 0, 20]]); // the recording is shorter than the live parts
  old('old-4', { final: false }, [['part', 0, 50], ['full', 0, 50]]); // its transcript was made from the live parts
  old('old-5', { status: 'recording', lastAudioAt: Date.now() }, [['part', 0, 50], ['full', 0, 50]]);
  await installed({ reason: 'update' }); await settle();
  assert.deepEqual(['old-1', 'old-2', 'old-3', 'old-4', 'old-5'].map(soundOf), ['full0', 'full0,part0', 'full0,part0', 'full0,part0', 'full0,part0']);
  assert.equal(await drop('old-1'), false, 'nothing left to do'); assert.equal(await drop('nobody'), false);
  for (const id of ['old-1', 'old-2', 'old-3', 'old-4', 'old-5']) await store.removeCall(id);
 }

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
 assert.equal(call.status, 'error'); assert.match(call.error, /out of credit/); assert.equal(soundOf('call-2'), 'full0,part0');
 assert.deepEqual(plain(call.turns.map(t => t.text)), ['Tell me about yourself.']);
 await settle();
 assert.equal(badges.at(-1), '!');
 answer = () => said(['speaker_0', 0, 'Tell me about yourself.'], ['speaker_1', 2, 'Sure.']);
 await ask({ type: 'callRetry', callId: 'call-2' }, {});
 await settle(60);
 assert.equal(db.calls.get('call-2').status, 'ready'); assert.equal(db.calls.get('call-2').turns.length, 2); assert.equal(soundOf('call-2'), 'full0');
 // A dropped connection: the final transcript is tried again by itself, without a "needs attention" notice.
 {
  const realTimeout = context.setTimeout, noticesBefore = notices.length; let drops = 3;
  context.setTimeout = f => setTimeout(f, 0);
  answer = () => { if (drops-- > 0) throw new TypeError('Failed to fetch'); return said(['speaker_0', 0, 'Back online.']); };
  await ask({ type: 'callRetry', callId: 'call-2' }, {});
  await settle(200);
  assert.equal(db.calls.get('call-2').status, 'ready'); assert.deepEqual(plain(db.calls.get('call-2').turns.map(t => t.text)), ['Back online.']);
  assert.equal(notices.length, noticesBefore + 1); assert.equal(notices.at(-1).title, 'Transcript ready');
  assert.ok(runtimeMessages.some(m => m.waiting), 'says it is waiting for the connection');
  // Offline for good: it gives up after a while and says why.
  const sent = requests.length; answer = () => { throw new TypeError('Failed to fetch'); };
  await ask({ type: 'callRetry', callId: 'call-2' }, {});
  await settle(1500);
  assert.equal(requests.length - sent, 8); assert.equal(db.calls.get('call-2').status, 'error'); assert.match(db.calls.get('call-2').error, /internet connection/);
  context.setTimeout = realTimeout;
 }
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
 await checkNow('call-2');
 assert.equal(chats.length, 1); assert.equal(chats[0].body.model, 'anthropic/claude-haiku-5.5');
 assert.match(chats[0].body.messages[1].content, /Playbook: Sales/); assert.match(chats[0].body.messages[1].content, /Patricia Gómez: queremos/);
 call = db.calls.get('call-2');
 assert.equal(call.playbook, 'Sales'); assert.deepEqual(plain(call.suggestions.map(x => [x.kind, x.text])), [['clarify', 'Pregunta qué fecha es pronto para ellos']]);
 assert.equal(tabMessages.at(-1).type, 'meetCoach'); assert.equal(tabMessages.at(-1).state.cue.text, 'Pregunta qué fecha es pronto para ellos');
 await checkNow('call-2');
 assert.equal(chats.length, 1, 'nothing new said: no second check');
 // The model's answer: nothing unless it is confident and new.
 assert.equal(G.parse('{"suggest":false}', call).show, null);
 assert.equal(G.parse('{"suggest":true,"kind":"ask","text":"Ask the budget","confidence":0.5}', call).show, null, 'low confidence');
 assert.equal(G.parse('{"suggest":true,"kind":"ask","text":"Pregunta qué fecha es pronto para ellos.","confidence":0.95}', call).show, null, 'a repeat');
 assert.equal(G.parse('not json', call).show, null);
 assert.deepEqual(plain(G.parse('{"suggest":true,"kind":"weird","text":"Ask the budget","why":"","confidence":0.8,"playbook":null}', call)), { show: { kind: 'ask', text: 'Ask the budget', why: '' }, urgent: false, type: null, covered: [], followups: null, asked: false, answered: false, about: null });
 assert.equal(G.paced({ suggestions: [] }, false, 60000), false, 'nothing while people are still saying hello'); assert.equal(G.paced({ suggestions: [] }, false, 130000), true);
 assert.equal(G.paced({ suggestions: [{ t: 200000 }] }, false, 300000), false, 'a pause after each suggestion'); assert.equal(G.paced({ suggestions: [{ t: 200000 }] }, true, 300000), true, 'unless the new one is urgent'); assert.equal(G.paced({ suggestions: [{ t: 200000 }] }, true, 260000), false, 'never back to back');
 assert.equal(G.paced({ suggestions: [{ t: 100000, urgent: true }, { t: 220000, urgent: true }] }, true, 340000), false, 'no more than two urgent ones in six minutes'); assert.equal(G.paced({ suggestions: [{ t: 100000, urgent: true }, { t: 220000, urgent: true }] }, true, 470000), true); assert.equal(G.paced({ suggestions: [{ t: 200000 }] }, false, 390000), true);
 // ---- Call Coach: the kind of call, its checklist and the follow-ups ---------------------------------
 const P = context.SuperChromePlaybooks;
 const own = '## Playbook: Sales\nUse when: a lead asks about the service.\nTitle hints: lead call, ventas\nUsual length: 45\n- [Open] Introduce yourself\n- [Discover] What they tried before\n- [Close] Next step with a date\nPrice: 100.';
 const types = P.library(own);
 assert.deepEqual(plain(types.map(t => t.name)), ['Any call', 'Sales or discovery call', 'Meeting a new colleague', 'Job interview', 'Training or presentation', 'Sales']);
 const sales = P.find(types, 'sales');
 assert.equal(sales.minutes, 45); assert.deepEqual(plain(sales.items), [{ stage: 'Open', text: 'Introduce yourself' }, { stage: 'Discover', text: 'What they tried before' }, { stage: 'Close', text: 'Next step with a date' }]);
 assert.equal(P.guess(types, 'Lead call · Patricia').name, 'Sales'); assert.equal(P.guess(types, 'Welcome Meeting with Ian').name, 'Meeting a new colleague'); assert.equal(P.guess(types, 'Catch up'), null);
 assert.equal(P.guess(P.library('## Playbook: Mine\nTitle hints: onboarding'), 'General onboarding').name, 'Mine', 'on a tie your own playbook wins');
 assert.equal(P.guess(types, 'Sales and Communication Training with Dafny').name, 'Training or presentation', 'the longest hint wins: a training about sales is a training');
 assert.deepEqual(plain(P.find(types, 'Training or presentation').talk), [0, 40]); assert.deepEqual(plain(P.talkRange(sales)), [20, 65], 'no "Talk share:" gets a wide range');
 assert.deepEqual(plain(P.talkRange(P.parse('## Playbook: X\nTalk share: 30 - 60%')[0])), [30, 60]); assert.equal(P.parse('## Playbook: X\nTalk share: 60-30')[0].talk, null);
 assert.equal(P.library('## Playbook: 🔵 Training or presentation').find(t => /Training/.test(t.name)).talk[1], 40, 'renaming keeps the talk share');
 // Talk time nudges: two minutes without a break, or a share of the last ten minutes outside the playbook's range.
 assert.equal(G.talkCue(null), null); assert.equal(G.talkCue({ last: 200, run: 200, runStart: 0 }), null, 'never in the first 5 minutes');
 assert.match(G.talkCue({ last: 400, run: 130, runStart: 270, recentShare: 50, recentYou: 200, recentOthers: 200 }, [25, 50]).text, /^You have talked for 2 minutes without a break$/);
 assert.deepEqual(plain(G.talkCue({ last: 700, run: 0, recentShare: 70, recentYou: 300, recentOthers: 130 }, [25, 50])), { kind: 'talk', key: 'much:1', text: 'You talked 70% of the last 10 minutes', why: 'In this kind of call aim for 50% or less. Ask a question and listen.' });
 assert.equal(G.talkCue({ last: 700, run: 0, recentShare: 20, recentYou: 60, recentOthers: 240 }, [0, 40]), null, 'in a training, listening is never too little');
 assert.equal(G.talkCue({ last: 700, run: 0, recentShare: 20, recentYou: 60, recentOthers: 240 }, [30, 60]).key, 'little:1');
 assert.equal(G.talkCue({ last: 700, run: 0, recentShare: 20, recentYou: 20, recentOthers: 100 }, [30, 60]), null, 'too little talk to judge');
 assert.equal(G.talkCue({ last: 700, run: 0, recentShare: 27, recentYou: 80, recentOthers: 220 }, [30, 60]), null, 'within 5 points of the range is fine');
 const talking = G.request({ startedAt: 0, turns: [], selfName: 'Me', micSeconds: secs(0, 100), speech: { Ana: secs(100, 400) } }, T, { talk: [0, 40] }).messages[1].content;
 assert.match(talking, /Talk time: the user 25% of the call, 25% of the last 7 minutes\. For this kind of call 0-40% fits\./, 'the AI knows when the other person has been explaining for long');
 assert.match(G.SYSTEM, /covered from the start when the call\ntitle already says it/); assert.match(G.SYSTEM, /Never suggest agreeing on the goal of the\n   call, introductions or checking the time when people already know why they are here/); assert.match(G.SYSTEM, /The user does not tell you what the call is about/);
 assert.match(G.SYSTEM, /Never\n   for sharing a document, slides, a recording/);
 assert.match(P.forModel(types), /## Playbook: Sales\nUse when: a lead asks about the service\.\nPrice: 100\./, 'the AI reads notes and facts, not the checklist lines');
 assert.deepEqual(plain(P.checklist(sales, [{ text: 'Introduce yourself', done: true, by: 'you', t: 5 }]).map(i => [i.id, i.done, i.by || ''])), [['c1', true, 'you'], ['c2', false, ''], ['c3', false, '']], 'ticks survive a change of playbook');
 assert.equal(P.library('## Playbook: Any call\n- [Open] Mine').find(t => t.name === 'Any call').items.length, 1, 'your playbook replaces the built-in one with the same name');
 const coloured = P.library('## Playbook: 🔵 Any call\n\n## Playbook: 🔴 Mine\n- [Open] Hello\n\n## Lessons\nNever ask for a date for small things.\n\n## Playbook: 🟡 Other\nNote.');
 assert.equal(coloured[0].name, '🔵 Any call'); assert.equal(coloured[0].talk[1], 70, 'a heading alone renames a built-in playbook'); assert.equal(P.generic(coloured).name, '🔵 Any call'); assert.equal(P.find(coloured, 'any call').name, '🔵 Any call');
 assert.deepEqual(plain(P.find(coloured, 'Mine').notes.filter(Boolean)), [], 'lessons are not part of the playbook before them'); assert.equal(P.find(coloured, 'Other').notes.join(''), 'Note.');
 assert.equal(P.lessons('## Playbook: A\nx\n## Lessons\nNever ask for a date for small things.\n\n## Playbook: B', '## Lessons\nBe brief.'), 'Never ask for a date for small things.\n\nBe brief.');
 assert.match(G.request({ startedAt: 0, turns: [] }, T, { lessons: 'Be brief.' }).messages[1].content, /Lessons from the user's ratings[^\n]*\nBe brief\./); assert.doesNotMatch(G.request({ startedAt: 0, turns: [] }, T, {}).messages[1].content, /Lessons from/);
 // The call above started as "Any call" and the AI picked Sales: the checklist follows, and the suggestion is on show.
 call = db.calls.get('call-2');
 assert.equal(call.coach.type, 'Sales'); assert.equal(call.coach.source, 'ai'); assert.equal(call.coach.plannedMin, 0, 'storage playbook has no usual length');
 assert.deepEqual(Object.keys(tabMessages.at(-1).state).sort(), ['answer', 'ask', 'cue', 'cues', 'talk'], 'the call shows only the suggestion, the talk nudge and the last answer');
 // A title with a hint picks the playbook at once; the AI ticks items and lists the promises.
 await ask({ type: 'meetDiscard', callId: 'call-2' });
 storage.meetPlaybooks = own;
 context.crypto.randomUUID = () => 'call-3';
 await ask({ type: 'meetStart', title: 'Lead call', code: 'coa-chin-gup' });
 call = db.calls.get('call-3');
 assert.equal(call.coach.type, 'Sales'); assert.equal(call.coach.source, 'title'); assert.equal(call.coach.plannedMin, 45);
 assert.deepEqual(plain(call.coach.items.map(i => [i.id, i.stage, i.done])), [['c1', 'Open', false], ['c2', 'Discover', false], ['c3', 'Close', false]]);
 let coach = (await ask({ type: 'meetCoachGet', callId: 'call-3' })).state;
 assert.equal(coach.cues, true); assert.equal(coach.cue, null); assert.equal(coach.ask, true);
 db.calls.set('call-3', { ...call, startedAt: Date.now() - 5 * 60000, turns: [{ speaker: 'p0:speaker_1', t: 0, end: 90000, text: 'hola soy Patricia y ya probamos una agencia que no funcionó, le pregunto a mi socio '.repeat(8) }], defaultNames: { 'p0:speaker_1': 'Patricia Gómez' } });
 chatAnswer = '{"call_type":"Job interview","about":"First sales call with Patricia about her social media","covered":["c2","c9"],"followups":[{"who":"Patricia","what":"Ask her partner","when":null},{"who":"me","what":"Send the sample","when":"today"}],"suggest":true,"kind":"ask","text":"Pregunta cuándo le responde su socio","why":"A promise without a date","confidence":0.9}';
 await checkNow('call-3');
 const sent = chats.at(-1).body.messages[1].content;
 assert.match(sent, /This call's playbook: Sales \(chosen/); assert.match(sent, /still open[^\n]*\n- c1 \[Open\] Introduce yourself\n- c2 \[Discover\] What they tried before/); assert.match(sent, /Planned length: 45 minutes \(40 minutes left\)/); assert.match(sent, /Follow-ups so far \(keep their wording\):\n\(none\)/);
 assert.doesNotMatch(sent, /- \[Open\] Introduce yourself\n- \[Discover\]/, 'the playbook text is sent without its checklist');
 assert.match(sent, /What this call seems to be about \(your guess so far\):\n\(no guess yet\)/); assert.match(sent, /The user's recent calls:\n/);
 assert.equal(db.calls.get('call-3').coach.about, 'First sales call with Patricia about her social media', 'the AI says what the call is about');
 call = db.calls.get('call-3');
 assert.equal(call.coach.type, 'Sales', 'a playbook picked from the title is never changed by the AI');
 assert.deepEqual(plain(call.coach.items.map(i => [i.id, i.done, i.by || ''])), [['c1', false, ''], ['c2', true, 'ai'], ['c3', false, '']], 'only real ids are ticked');
 assert.deepEqual(plain(call.coach.followups), [{ who: 'Patricia', mine: false, what: 'Ask her partner', when: '' }, { who: 'You', mine: true, what: 'Send the sample', when: 'today' }]);
 assert.equal(tabMessages.at(-1).state.cue.i, 0);
 // The AI keeps its guess of what the call is about, and the next check reads it.
 db.calls.set('call-3', { ...db.calls.get('call-3'), suggestWords: 0 });
 chatAnswer = '{"covered":[],"followups":[],"about":null,"suggest":false}';
 await checkNow('call-3');
 assert.match(chats.at(-1).body.messages[1].content, /seems to be about \(your guess so far\):\nFirst sales call with Patricia/);
 assert.equal(db.calls.get('call-3').coach.about, 'First sales call with Patricia about her social media', 'no new guess keeps the old one');
 assert.match(T.coachText({ coach: { type: 'Sales', about: 'Sales call with Patricia', items: [{ text: 'A', done: true }, { text: 'B' }] } }), /About this call: Sales call with Patricia\nKind of call: Sales\nChecklist: 1 of 2 covered\. Not covered: B\./);
 // Things you used to do on the panel are gone: the call only takes closing a suggestion.
 assert.equal((await ask({ type: 'meetCoachSet', callId: 'call-3', action: 'check', id: 'c1', done: true })).state.cue?.i ?? null, 0, 'no ticking by hand');
 assert.equal(db.calls.get('call-3').coach.items[0].by, undefined);
 // Answering a suggestion is kept with the call.
 coach = (await ask({ type: 'meetCoachSet', callId: 'call-3', action: 'cue', i: 0, used: true })).state;
 assert.equal(coach.cue, null); assert.equal(db.calls.get('call-3').suggestions[0].used, true);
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
 // Good, but not for this call: a good question that did not fit what the call is about. The AI reads every answer.
 await ask({ type: 'callRate', callId: 'call-3', i: 0, rating: 'misfit' }, {});
 assert.equal(db.calls.get('call-3').suggestions[0].rating, 'misfit'); assert.equal(T.answerOf(db.calls.get('call-3').suggestions[0]), 'used, good, not here');
 await ask({ type: 'callRate', callId: 'call-3', i: 0, rating: 'nonsense' }, {});
 assert.equal(db.calls.get('call-3').suggestions[0].rating, undefined, 'only known ratings are kept');
 const answered = G.request({ startedAt: 0, turns: [], suggestions: [{ t: 0, kind: 'ask', text: 'A', rating: 'misfit', used: false }, { t: 0, kind: 'ask', text: 'B', rating: 'bad', used: false }, { t: 0, kind: 'ask', text: 'C', used: true }, { t: 0, kind: 'ask', text: 'D' }] }, T, {}).messages[1].content;
 assert.match(answered, /ask: A \(the user: good, but not for this call\)\n- \[00:00\] ask: B \(the user: not useful\)\n- \[00:00\] ask: C \(the user: asked it\)\n- \[00:00\] ask: D\n/);
 assert.match(G.SYSTEM, /"good, but not for this call"/);
 // A suggestion you ask in the call leaves the screen by itself, counted as used: the AI reads it as on screen.
 db.calls.set('call-3', { ...db.calls.get('call-3'), suggestWords: 0, suggestions: [...db.calls.get('call-3').suggestions, { t: Date.now() - db.calls.get('call-3').startedAt - 60000, kind: 'ask', text: 'Pregunta quién decide', why: '' }] });
 assert.equal((await ask({ type: 'meetCoachGet', callId: 'call-3' })).state.cue.text, 'Pregunta quién decide');
 chatAnswer = '{"covered":[],"followups":[],"asked":true,"suggest":false}';
 await checkNow('call-3');
 assert.match(chats.at(-1).body.messages[1].content, /On screen now \(answer "asked" about this one\):\n\[\d\d:\d\d\] ask: Pregunta quién decide/);
 assert.deepEqual(plain([db.calls.get('call-3').suggestions.at(-1).used, db.calls.get('call-3').suggestions.at(-1).by]), [true, 'ai']);
 assert.equal(tabMessages.at(-1).state.cue, null, 'asked: it leaves the screen');
 assert.match(G.request({ startedAt: 0, turns: [] }, T, {}).messages[1].content, /On screen now[^\n]*\n\(nothing/);
 assert.match(G.request({ startedAt: 0, turns: [], suggestions: [{ t: 0, kind: 'ask', text: 'Old' }] }, T, {}, 4 * 60000).messages[1].content, /On screen now[^\n]*\n\(nothing/, 'a suggestion past its 3 minutes is no longer on screen');
 // Answered by the other person first: it leaves the screen, without counting as used. An expired one is left alone.
 db.calls.set('call-3', { ...db.calls.get('call-3'), suggestWords: 0, suggestions: [...db.calls.get('call-3').suggestions, { t: Date.now() - db.calls.get('call-3').startedAt - 30000, kind: 'ask', text: 'Pregunta el plazo', why: '' }] });
 chatAnswer = '{"covered":[],"followups":[],"asked":false,"answered":true,"suggest":false}';
 await checkNow('call-3');
 assert.deepEqual(plain([db.calls.get('call-3').suggestions.at(-1).used, db.calls.get('call-3').suggestions.at(-1).moot]), [null, true]); assert.equal(tabMessages.at(-1).state.cue, null);
 assert.match(G.request({ startedAt: 0, turns: [], suggestions: [{ t: 0, kind: 'ask', text: 'X', moot: true }] }, T, {}).messages[1].content, /ask: X \(the user: answered without asking\)/);
 db.calls.set('call-3', { ...db.calls.get('call-3'), suggestWords: 0, suggestions: [...db.calls.get('call-3').suggestions, { t: Date.now() - db.calls.get('call-3').startedAt - 5 * 60000, kind: 'ask', text: 'Vieja', why: '' }] });
 chatAnswer = '{"covered":[],"followups":[],"asked":true,"suggest":false}';
 await checkNow('call-3');
 assert.equal(db.calls.get('call-3').suggestions.at(-1).used, undefined, 'an expired suggestion is never counted as asked');
 // Ask about this call: answered from the transcript, only the last answer is on show, and it can be closed.
 chatAnswer = '**Su socio** decide [01:30].';
 let asked = await ask({ type: 'meetCoachAsk', callId: 'call-3', id: 'q1', question: '  ¿Quién   decide? ' });
 assert.deepEqual(plain([asked.state.ask, asked.state.answer.id, asked.state.answer.q, asked.state.answer.a, asked.state.answer.pending]), [true, 'q1', '¿Quién decide?', '**Su socio** decide [01:30].', null]);
 assert.ok(tabMessages.some(m => m.state?.answer?.id === 'q1' && m.state.answer.pending), 'the question shows as waiting at once');
 const askSent = chats.at(-1).body; assert.equal(askSent.model, G.MODEL); assert.match(askSent.messages[0].content, /square\nbrackets/); assert.match(askSent.messages[0].content, /\*\*double asterisks\*\*/); assert.doesNotMatch(askSent.messages[0].content, /no markdown/);
 { const req = G.ask({ startedAt: Date.now(), turns: [] }, T, 'Who decides?'); assert.equal(req.max_tokens, undefined, 'no token cap on questions: thinking used a 400 cap and left answers empty'); assert.equal(req.reasoning, undefined, 'questions keep thinking'); }
 assert.equal(G.answerOf('## *Sí*, **Ana** decide [02:10].'), 'Sí, **Ana** decide [02:10].', 'keeps bold, drops other markdown'); assert.equal(G.answerOf('Son 2 * 3 * 4, pedido #312.'), 'Son 2 * 3 * 4, pedido #312.', 'literal stars and numbers stay');
 assert.match(askSent.messages[1].content, /The user's question:\n¿Quién decide\?$/); assert.match(askSent.messages[1].content, /Patricia Gómez: hola soy Patricia/); assert.match(askSent.messages[1].content, /## Playbook: Sales/);
 chatAnswer = 'Nada aún.';
 asked = await ask({ type: 'meetCoachAsk', callId: 'call-3', question: 'Y el precio?' });
 assert.equal(asked.state.answer.a, 'Nada aún.'); assert.match(chats.at(-1).body.messages[1].content, /earlier questions in this call:\nQ: ¿Quién decide\?\nA: \*\*Su socio\*\*/);
 assert.equal(db.calls.get('call-3').asks.length, 2, 'every question stays with the call');
 // Asking right after something was said: the part the Meet page just sent is transcribed before the answer.
 db.parts.set('call-3|part|90', { key: 'call-3|part|90', callId: 'call-3', track: 'part', seg: 90, startMs: 0, voicedMs: 5000, status: 'pending', done: true });
 db.pieces.set('call-3|part|90|0', { key: 'call-3|part|90|0', callId: 'call-3', track: 'part', seg: 90, n: 0, blob: new Blob(['just-said']) });
 const heardBefore = requests.length; answer = () => said(['speaker_0', 1, 'El presupuesto es de dos millones.']);
 chatAnswer = 'Dos millones.';
 await ask({ type: 'meetCoachAsk', callId: 'call-3', id: 'q-now', question: '¿Cuánto dijo?' });
 assert.equal(requests.length, heardBefore + 1, 'the newest part is transcribed first'); assert.equal(db.parts.get('call-3|part|90').status, 'done');
 assert.match(chats.filter(c => /The user's question:\n¿Cuánto dijo\?/.test(c.body.messages[1]?.content || '')).at(-1).body.messages[1].content, /dos millones/, 'the answer sees what was said seconds ago');
 db.calls.set('call-3', { ...db.calls.get('call-3'), asks: db.calls.get('call-3').asks.filter(a => a.id !== 'q-now') });
 // A part already being transcribed when you ask: the answer waits only for it, not for the whole 15 seconds.
 answer = () => new Promise(resolve => setTimeout(() => resolve(said(['speaker_0', 1, 'Firmamos el jueves.'])), 60));
 await piece('part', 91, 0, true, 'slow-part', { callId: 'call-3' });
 let askStarted = Date.now(); chatAnswer = 'El **jueves**.';
 asked = await ask({ type: 'meetCoachAsk', callId: 'call-3', id: 'q-slow', question: '¿Cuándo firman?' });
 assert.ok(Date.now() - askStarted < 3000, 'no long wait once the part is in'); assert.equal(asked.state.answer.a, 'El **jueves**.');
 assert.match(chats.at(-1).body.messages[1].content, /Firmamos el jueves/);
 // Discarded while the last part is transcribed: nothing of it is sent to the AI.
 const keep3 = structuredClone(db.calls.get('call-3')), parts3 = [...db.parts].filter(([, v]) => v.callId === 'call-3');
 db.parts.set('call-3|part|92', { key: 'call-3|part|92', callId: 'call-3', track: 'part', seg: 92, startMs: 0, voicedMs: 5000, status: 'pending', done: true });
 db.pieces.set('call-3|part|92|0', { key: 'call-3|part|92|0', callId: 'call-3', track: 'part', seg: 92, n: 0, blob: new Blob(['gone']) });
 answer = () => { db.calls.delete('call-3'); return said(['speaker_0', 1, 'Secreto.']); };
 const chatsBefore = chats.length;
 asked = await ask({ type: 'meetCoachAsk', callId: 'call-3', id: 'q-gone', question: '¿Algo?' });
 assert.equal(asked.ok, false); assert.equal(chats.length, chatsBefore, 'a discarded call never reaches the AI');
 db.calls.set('call-3', keep3); for (const [k] of db.parts) if (k.startsWith('call-3|part|9')) db.parts.delete(k); for (const [k, v] of parts3) if (!k.startsWith('call-3|part|9')) db.parts.set(k, v);
 db.calls.set('call-3', { ...db.calls.get('call-3'), asks: db.calls.get('call-3').asks.filter(a => a.id !== 'q-slow') });
 answer = () => said(['speaker_0', 0, 'Hola.']);
 asked = await ask({ type: 'meetCoachAsk', callId: 'call-3', id: 'q1', close: true });
 assert.equal(asked.state.answer.closed, undefined, 'closing one question leaves a later one alone'); assert.equal(db.calls.get('call-3').asks[0].closed, true);
 asked = await ask({ type: 'meetCoachAsk', callId: 'call-3', close: true });
 assert.equal(asked.state.answer.closed, true);
 assert.equal((await ask({ type: 'meetCoachAsk', callId: 'call-3', question: '   ' })).ok, false, 'an empty question is not sent');
 storage.meetAsk = false;
 assert.equal((await ask({ type: 'meetCoachGet', callId: 'call-3' })).state.ask, false); assert.equal((await ask({ type: 'meetCoachAsk', callId: 'call-3', question: 'x' })).ok, false, 'off: no question goes out');
 delete storage.meetAsk;
 const text3 = T.toText({ ...db.calls.get('call-3'), coach: { type: 'Sales', items: [{ text: 'A', done: true }, { text: 'B', done: false }], followups: [{ who: 'You', what: 'Send the sample', when: '' }] } });
 assert.match(text3, /Kind of call: Sales\nChecklist: 1 of 2 covered\. Not covered: B\.\nFollow-ups:\n- You: Send the sample \(no date\)\nSuggestions shown:\n- \[\d\d:\d\d\] Pregunta cuándo le responde su socio \(used\)\n- \[06:40\] Pregunta por su presupuesto \(not useful\): Already answered/);
 assert.match(text3, /Asked about the call:\n- \[\d\d:\d\d\] ¿Quién decide\?: Su socio decide \[01:30\]\./, 'your questions to the AI stay with the call');
 // No picking: the side panel, the kind of call you chose and what you said the call is about are gone.
 for (const type of ['coachLive', 'coachPick', 'coachPurpose', 'coachDictate', 'meetUpcoming', 'meetCoachSide']) assert.equal(context.SuperChromeCallsBackground.handlers[type], undefined, type);
 // Your recent calls go with every check, with the kind of call and what each was about: that is how Call Coach
 // learns which calls you usually have, and guesses what a new one is about.
 db.calls.set('call-3', { ...db.calls.get('call-3'), status: 'ready' });
 context.crypto.randomUUID = () => 'call-5';
 await ask({ type: 'meetStart', title: 'Sales and Communication Training with Dafny', code: 'tra-inin-gse' });
 assert.equal(db.calls.get('call-5').coach.type, 'Training or presentation'); assert.equal(db.calls.get('call-5').coach.source, 'title', 'a title hint still picks the kind of call, quietly');
 db.calls.set('call-5', { ...db.calls.get('call-5'), startedAt: Date.now() - 5 * 60000, turns: [{ speaker: 'p0:speaker_1', t: 0, end: 90000, text: 'hoy les muestro cómo hacemos las llamadas de venta '.repeat(8) }] });
 chatAnswer = '{"covered":[],"followups":[],"suggest":false}';
 await checkNow('call-5');
 assert.match(chats.at(-1).body.messages[1].content, /The user's recent calls:\n(- [^\n]*\n)*- \d{4}-\d\d-\d\d "Lead call" \(Sales\): First sales call with Patricia about her social media/);
 chatAnswer = 'Es una formación.';
 await ask({ type: 'meetCoachAsk', callId: 'call-5', question: '¿De qué va?' });
 assert.match(chats.at(-1).body.messages[1].content, /The user's recent calls:\n- [^\n]*"Lead call"/, 'questions to the AI know your calls too');
 await ask({ type: 'meetDiscard', callId: 'call-3' });
 // Talk time: the state carries your share, the range of this kind of call and the nudge; switched off, nothing.
 db.calls.set('call-5', { ...db.calls.get('call-5'), selfName: 'Juan Herrera', micSeconds: secs(0, 400), speech: { 'Dafny Fernandes': secs(400, 500) } });
 let talkState = (await ask({ type: 'meetCoachGet', callId: 'call-5' })).state;
 assert.equal(talkState.talk.share, 80); assert.deepEqual(plain(talkState.talk.range), [0, 40]);
 assert.deepEqual(plain(talkState.talk.cue), { kind: 'talk', key: 'much:0', text: 'You talked 80% of the last 9 minutes', why: 'In this kind of call aim for 40% or less. Ask a question and listen.' });
 const pushedBefore = tabMessages.length;
 await piece('part', 0, 0, false, 'talk', { callId: 'call-5' }); await settle();
 assert.equal(tabMessages.length, pushedBefore + 1, 'every piece of the call brings the Meet tab the new talk time');
 storage.meetTalk = false;
 talkState = (await ask({ type: 'meetCoachGet', callId: 'call-5' })).state;
 assert.equal(talkState.talk, null);
 delete storage.meetTalk;
 await ask({ type: 'meetDiscard', callId: 'call-5' });
 // Suggestions off: no check at all, whatever an old checklist setting says (nothing is sent, nothing is paid).
 context.crypto.randomUUID = () => 'call-2';
 storage.meetChecklist = true; storage.meetSuggest = false;
 await ask({ type: 'meetStart', title: 'Lead call', code: 'sug-gest-ion' });
 db.calls.set('call-2', { ...db.calls.get('call-2'), startedAt: Date.now() - 5 * 60000, turns: [{ speaker: 'p0:speaker_1', t: 0, end: 90000, text: 'queremos empezar pronto con las redes '.repeat(12) }] });
 const before = chats.length;
 await checkNow('call-2');
 assert.equal(chats.length, before, 'suggestions off: no check');
 // An old "checklist off" no longer stops the AI from ticking: there is no such setting any more.
 storage.meetChecklist = false; delete storage.meetSuggest;
 chatAnswer = '{"covered":["c1"],"suggest":true,"kind":"ask","text":"Pregunta por su presupuesto","why":"","confidence":0.9}';
 await checkNow('call-2');
 call = db.calls.get('call-2');
 assert.equal(chats.length, before + 1); assert.equal(call.coach.items[0].done, true); assert.equal(call.suggestions.length, 1);
 delete storage.meetChecklist;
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
 window.eval(read('tabs.js')); window.eval(read('calls-agents.js')); window.eval(read('meet-popup.js'));
 await settle(10);
 const d = window.document;
 assert.equal(d.querySelector('[role=tab][aria-selected=true]').id, 'meet-tab', 'Meet pages open the Google Meet panel');
 assert.equal(d.getElementById('meet-now').hidden, false); assert.match(d.getElementById('meet-now-meta').textContent, /Recording · 1:0\d/);
 assert.equal(d.getElementById('meet-show-bar').hidden, false, 'a hidden recording bar can be shown again');
 assert.match(d.getElementById('meet-calls').textContent, /Valentina.*38 min.*New/);
 assert.ok(popupSent.includes('callsSeen'), 'opening the popup clears the new-transcript state');
 assert.equal(d.getElementById('meet-setup').hidden, false, 'not set up yet: the one step shows');
 assert.deepEqual([...d.querySelectorAll('.meet-steps li')].map(li => li.dataset.done), ['false'], 'playbooks are not a step: Call Coach works out each call by itself');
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
  for (const file of ['calls-transcribe.js', 'calls-playbooks.js', 'calls-agents.js', 'calls.js', 'calls-app.js']) page.eval(read(file));
  await settle(20);
  const pd = page.document, $ = id => pd.getElementById(id);
  // Setup: one step, the key. Playbooks are optional.
  assert.equal($('setup').hidden, false); assert.equal($('step-key').dataset.done, 'false'); assert.equal($('step-playbooks'), null);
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
  assert.equal($('setup').hidden, true, 'the key is all it takes');
  // Talk time and Ask about the call: on unless changed. No side panel, checklist or place to pick.
  assert.equal($('meet-talk').checked, true); assert.equal($('meet-ask').checked, true);
  assert.equal($('meet-place'), null); assert.equal($('open-side'), null); assert.equal($('meet-checklist'), null);
  $('meet-talk').checked = false; $('meet-talk').dispatchEvent(new page.Event('change')); await settle(3); assert.equal(stored.meetTalk, false);
  $('meet-ask').checked = false; $('meet-ask').dispatchEvent(new page.Event('change')); await settle(3); assert.equal(stored.meetAsk, false);
  // Playbooks: the prompt for the user's AI, pasted playbooks, and the check once there are some.
  pd.querySelector('.hero .copy-prompt').click();
  await settle(5);
  assert.match(copied, /^I use SuperChrome/); assert.match(copied, /## Playbook: <short name>/); assert.match(copied, /- \[Open\] <something to do at the start>/); assert.match(copied, /folder named "private" in SuperChrome's extension folder/); assert.match(copied, /## Playbook: Sales or discovery call\nUse when:/);
  assert.doesNotMatch(copied, /playbooks I already have/); assert.equal(page.location.hash, '#playbooks'); assert.equal(pd.body.dataset.view, 'playbooks'); assert.equal($('prompt-box').hidden, true);
  assert.match($('copy-status').textContent, /^Copied\./);
  assert.equal($('nav-playbooks-done').hidden, true); assert.match($('kinds-note').textContent, /^5 kinds of call, all built in/);
  $('own').value = '## Playbook: 🟡 Mine\nUse when: my calls.\n- [Open] Say hello\n- [Close] Next step with a date'; $('own').dispatchEvent(new page.Event('input'));
  await new Promise(r => setTimeout(r, 650)); await settle(10);
  assert.equal(stored.meetPlaybooks, $('own').value); assert.equal($('saved').textContent, 'Saved');
  assert.equal($('nav-playbooks-done').hidden, false); assert.match($('kinds-note').textContent, /^6 kinds of call, 1 of them yours/);
  assert.deepEqual([...pd.querySelectorAll('#kinds li')].map(li => [li.firstChild.textContent, li.hasAttribute('data-own')]).at(-1), ['🟡 Mine', true]);
  pd.querySelector('.hero .copy-prompt').click(); await settle(5);
  assert.match(copied, /These are the playbooks I already have[\s\S]*## Playbook: 🟡 Mine/, 'the prompt carries the playbooks there are, to improve them');
  // Settings: every switch saves.
  page.location.hash = '#settings'; await settle(5);
  assert.equal(pd.body.dataset.view, 'settings'); assert.equal(pd.querySelector('.nav a[aria-current=page]').dataset.view, 'settings');
  for (const [id, key] of [['meet-suggest', 'meetSuggest']]) { assert.equal($(id).checked, true); $(id).checked = false; $(id).dispatchEvent(new page.Event('change')); await settle(5); assert.equal(stored[key], false); }
  $('meet-record').checked = false; $('meet-record').dispatchEvent(new page.Event('change')); await settle(5); assert.equal(stored.meetRecord, false);
  // Transcripts: calls by day, the time on the clock, the first 50 turns and more on request.
  page.location.hash = '#transcripts'; await settle(10);
  assert.deepEqual([...pd.querySelectorAll('#list .day')].map(li => li.textContent).slice(0, 1), ['Today']); assert.equal(pd.querySelectorAll('#list button').length, 2);
  assert.equal(pd.querySelectorAll('#detail .turn').length, 50); assert.match(pd.querySelector('#detail .turn time').textContent, /^\d{1,2}:\d\d/); assert.match(pd.querySelector('#detail .turn time').title, /^00:00 into the call$/);
  assert.match(pd.querySelector('#detail .more').textContent, /Show 100 more.*Show the whole call.*50 of 180 turns shown/);
  assert.deepEqual([...pd.querySelectorAll('#detail .hint-line .rate button')].map(b => b.textContent), ['Used it', 'Good', 'Good, not here', 'Not useful'], 'suggestions can be rated here');
  pd.querySelector('#detail .more button').click(); await settle(10);
  assert.equal(pd.querySelectorAll('#detail .turn').length, 150); assert.match(pd.querySelector('#detail .more').textContent, /Show the last 30/);
  pd.querySelector('#detail .more button').click(); await settle(10);
  assert.equal(pd.querySelectorAll('#detail .turn').length, 180); assert.equal(pd.querySelector('#detail .more'), null);
  assert.doesNotMatch(pd.getElementById('detail').textContent, /null|undefined/);
  page.close();
 }

 const manifest = JSON.parse(read('manifest.json'));
 assert.ok(manifest.permissions.includes('notifications') && manifest.permissions.includes('unlimitedStorage'));
 assert.ok(!manifest.permissions.includes('sidePanel') && !manifest.side_panel, 'no side panel'); assert.ok(!fs.existsSync(path.join(dir, 'coach.html')) && !fs.existsSync(path.join(dir, 'meet-coach-open.js')));
 assert.ok(manifest.host_permissions.includes('<all_urls>') && !manifest.optional_host_permissions, 'all sites already covers the AI Gateway; listing it again makes Chrome show warnings');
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
  let panelState = { cues: true, ask: true, talk: null, answer: null, cue: { i: 0, t: 30000, kind: 'ask', text: 'Pregunta cuándo le responde su socio', why: 'A promise without a date' } };
  let listener = null, reply = null;
  page.chrome = { runtime: { sendMessage: (m, cb) => { sentToBg.push(m); if (m.type === 'meetCoachAsk' && !m.close) { reply = cb; return; } cb(m.type === 'meetCoachGet' ? { ok: true, state: structuredClone(panelState) } : { ok: true, state: null }); }, onMessage: { addListener: f => { listener = f; } } } };
  page.eval(read('theme.js')); page.eval(read('meet-coach.js'));
  const coach = page.SuperChromeMeetCoach;
  await coach.start({ callId: 'c', startedAt: Date.now() - 60000 });
  const root = roots.at(-1), q = sel => root.querySelector(sel), all = sel => [...root.querySelectorAll(sel)];
  const hostEl = page.document.querySelector('superchrome-call-coach');
  assert.ok(hostEl, 'Call Coach is on the page'); assert.match(hostEl.style.cssText, /position: fixed/, 'the host takes no room');
  // No panel: no header, checklist, kind of call, purpose, talk meter or promises. Just what hangs under the bar.
  for (const sel of ['.head', 'select', 'textarea', '.stage', '.follow', '.rate', '.talk', '.time']) assert.equal(q(sel), null, sel);
  assert.equal(q('.cue').hidden, false); assert.equal(q('.cue .text').textContent, 'Pregunta cuándo le responde su socio'); assert.equal(q('.cue .why').textContent, 'A promise without a date');
  assert.equal(q('.ask').hidden, true, 'the field opens from the Ask button on the bar'); assert.equal(coach.canAsk(), true); assert.equal(coach.askOpen(), false);
  // A suggestion only closes; closed, it is kept as not helpful at that moment.
  assert.deepEqual(all('.cue button').map(b => b.getAttribute('aria-label')), ['Close this suggestion']);
  q('.cue button.close').click();
  assert.deepEqual(plain(sentToBg.at(-1)), { type: 'meetCoachSet', callId: 'c', action: 'cue', i: 0, used: false }); assert.equal(q('.cue').hidden, true);
  listener({ type: 'meetCoach', callId: 'c', state: { ...panelState, cue: { ...panelState.cue, i: 1, text: 'Otra' } } });
  assert.equal(q('.cue').hidden, false); page.dispatchEvent(new page.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.deepEqual(plain(sentToBg.at(-1)), { type: 'meetCoachSet', callId: 'c', action: 'cue', i: 1, used: false }, 'Escape closes it too');
  // Asked in the call: the background drops it from the state, and it leaves the screen by itself.
  listener({ type: 'meetCoach', callId: 'c', state: { ...panelState, cue: { ...panelState.cue, i: 2, text: 'Una más' } } });
  assert.equal(q('.cue').hidden, false);
  listener({ type: 'meetCoach', callId: 'c', state: { ...panelState, cue: null } });
  assert.equal(q('.cue').hidden, true);
  // Ask: the bar's button opens the field, focused; Enter sends; the answer shows with its times set apart.
  listener({ type: 'meetCoach', callId: 'c', state: { ...panelState, cue: { ...panelState.cue, i: 3, text: 'Sigue aquí' } } });
  assert.equal(coach.toggleAsk(), true); assert.equal(q('.ask').hidden, false); assert.equal(root.activeElement, q('form input')); assert.equal(coach.askOpen(), true);
  assert.equal(q('form input').placeholder, 'Ask about this call'); assert.equal(q('button.send').disabled, true); assert.equal(q('.answer').hidden, true);
  q('form input').value = '¿Qué dijo del presupuesto?'; q('form input').dispatchEvent(new page.Event('input'));
  assert.equal(q('button.send').disabled, false);
  q('form').dispatchEvent(new page.Event('submit', { cancelable: true }));
  await settle();
  const firstId = sentToBg.at(-1).id; assert.ok(firstId);
  assert.deepEqual(plain(sentToBg.at(-1)), { type: 'meetCoachAsk', callId: 'c', id: firstId, question: '¿Qué dijo del presupuesto?' });
  assert.equal(q('form input').value, ''); assert.equal(q('.answer').hidden, false); assert.equal(q('.answer .q').textContent, '¿Qué dijo del presupuesto?'); assert.equal(q('.answer .a').textContent, 'Looking through the call…');
  listener({ type: 'meetCoach', callId: 'c', state: { ...panelState, cue: null, answer: { id: firstId, t: 1, q: '¿Qué dijo del presupuesto?', pending: true } } });
  assert.equal(q('.answer .a').textContent, 'Looking through the call…', 'waiting, from the background');
  reply({ ok: true, state: { ...panelState, cue: null, answer: { id: firstId, t: 1, q: '¿Qué dijo del presupuesto?', a: 'Unos **1,5 millones** [12:40], y decide **finanzas** [14:05].' } } });
  await settle();
  assert.equal(q('.answer .a').textContent, 'Unos 1,5 millones 12:40, y decide finanzas 14:05.'); assert.deepEqual(all('.answer .ts').map(t => t.textContent), ['12:40', '14:05']);
  assert.deepEqual(all('.answer .a strong').map(t => t.textContent), ['1,5 millones', 'finanzas'], 'key words in bold, with no asterisks left');
  q('.answer button.close').click();
  assert.deepEqual(plain(sentToBg.at(-1)), { type: 'meetCoachAsk', callId: 'c', id: firstId, close: true }); assert.equal(q('.answer').hidden, true);
  assert.equal(q('.ask').hidden, false, 'the field stays open');
  // Closing a question while it waits closes that one: its answer does not come back.
  q('form input').value = 'Primera'; q('form').dispatchEvent(new page.Event('submit', { cancelable: true })); await settle();
  const waitingId = sentToBg.at(-1).id, firstReply = reply;
  q('.answer button.close').click();
  assert.deepEqual(plain(sentToBg.at(-1)), { type: 'meetCoachAsk', callId: 'c', id: waitingId, close: true }); assert.equal(q('.answer').hidden, true);
  firstReply({ ok: true, state: { ...panelState, cue: null, answer: { id: waitingId, t: 2, q: 'Primera', a: 'Respuesta', closed: true } } }); await settle();
  assert.equal(q('.answer').hidden, true, 'its answer does not come back');
  q('form input').value = 'Otra'; q('form').dispatchEvent(new page.Event('submit', { cancelable: true })); await settle();
  reply({ ok: false, error: 'No answer this time. Try again.' }); await settle();
  assert.equal(q('.answer .a').textContent, 'No answer this time. Try again.'); assert.ok(q('.answer').hasAttribute('data-error'));
  // The Ask button again closes the field, and the answer on show with it.
  assert.equal(coach.toggleAsk(), false); assert.equal(q('.ask').hidden, true); assert.equal(coach.askOpen(), false);
  // Typing in the field never reaches Meet's shortcuts; Escape there closes the field and leaves the suggestion alone.
  listener({ type: 'meetCoach', callId: 'c', state: { ...panelState, cue: { ...panelState.cue, i: 5, text: 'Aquí sigue' } } });
  coach.toggleAsk();
  let meetHeard = 0; page.document.addEventListener('keydown', () => { meetHeard++; }, true);
  q('form input').value = 'abc';
  q('form input').dispatchEvent(new page.KeyboardEvent('keydown', { key: 'a', bubbles: true, composed: true }));
  assert.equal(meetHeard, 0, 'Meet never hears keys typed in the field');
  q('form input').dispatchEvent(new page.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }));
  assert.equal(q('form input').value, ''); assert.equal(q('.ask').hidden, true); assert.equal(q('.cue').hidden, false);
  // Closing the box while a question waits closes that question too: the box does not come back by itself.
  coach.toggleAsk(); q('form input').value = 'Espera'; q('form').dispatchEvent(new page.Event('submit', { cancelable: true })); await settle();
  const pendingId = sentToBg.at(-1).id, pendingReply = reply;
  assert.equal(coach.toggleAsk(), false); assert.equal(q('.ask').hidden, true); assert.deepEqual(plain(sentToBg.at(-1)), { type: 'meetCoachAsk', callId: 'c', id: pendingId, close: true });
  pendingReply({ ok: true, state: { ...panelState, cue: null, answer: { id: pendingId, t: 3, q: 'Espera', a: 'Ya', closed: true } } }); await settle();
  assert.equal(q('.ask').hidden, true, 'its answer does not open the box again');
  listener({ type: 'meetCoach', callId: 'c', state: { ...panelState, cue: { ...panelState.cue, i: 5, text: 'Aquí sigue' } } });
  // Hiding the recording bar hides Call Coach too, and Escape then closes nothing.
  coach.setHidden(true); assert.equal(hostEl.style.display, 'none');
  const before = sentToBg.length; page.dispatchEvent(new page.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(sentToBg.length, before, 'hidden: Escape closes nothing');
  coach.setHidden(false); assert.equal(hostEl.style.display, '');
  // Asking switched off: no field, and the bar offers no Ask.
  listener({ type: 'meetCoach', callId: 'c', state: { ...panelState, ask: false } });
  assert.equal(coach.canAsk(), false); coach.toggleAsk(); assert.equal(q('.ask').hidden, true);
  listener({ type: 'meetCoach', callId: 'c', state: { ...panelState } });
  // Two questions while the recorder sends the last seconds: they reach the background in the order asked.
  let flushes = 0; page.SuperChromeMeetRecorder = { flush: () => { flushes++; return new Promise(resolve => setTimeout(resolve, 30)); } };
  coach.toggleAsk(); const sentBefore = sentToBg.length;
  q('form input').value = 'Uno'; q('form').dispatchEvent(new page.Event('submit', { cancelable: true }));
  q('form input').value = 'Dos'; q('form').dispatchEvent(new page.Event('submit', { cancelable: true }));
  assert.equal(sentToBg.length, sentBefore, 'nothing leaves before the last seconds are sent');
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.deepEqual(sentToBg.slice(sentBefore).map(m => m.question), ['Uno', 'Dos']); assert.equal(flushes, 2);
  reply({ ok: true, state: { ...panelState, cue: null, answer: { id: sentToBg.at(-1).id, t: 4, q: 'Dos', a: 'Sí' } } }); await settle();
  // Closed before it left: it is never asked.
  q('form input').value = 'Tres'; q('form').dispatchEvent(new page.Event('submit', { cancelable: true })); q('.answer button.close').click();
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.equal(sentToBg.filter(m => m.question === 'Tres').length, 0, 'closed before it left: never asked');
  delete page.SuperChromeMeetRecorder;
  coach.stop();
  assert.equal(page.document.querySelector('superchrome-call-coach'), null, 'gone when the recording stops'); assert.equal(coach.canAsk(), false);
  // Suggestions, asking and talk time all off: nothing at all. Talk time alone still shows its nudges.
  panelState = { ...panelState, cues: false, ask: false, talk: null };
  await coach.start({ callId: 'c', startedAt: Date.now() - 60000 });
  assert.equal(page.document.querySelector('superchrome-call-coach'), null);
  panelState = { ...panelState, talk: { share: 50, cue: null } };
  await coach.start({ callId: 'c', startedAt: Date.now() - 60000 });
  assert.ok(page.document.querySelector('superchrome-call-coach'), 'talk time alone'); coach.stop();
  // Talk time: a nudge once per moment, at most one every 10 minutes, never kept as an answer.
  {
   const talkNow = { last: 700, you: 400, others: 300, share: 57, recentShare: 80, longest: 140, run: 0, range: [25, 50], cue: { kind: 'talk', key: 'much:1', text: 'You talked 80% of the last 10 minutes', why: 'Aim for 50% or less.' } };
   panelState = { ...panelState, cues: true, ask: true, cue: null, talk: talkNow };
   await coach.start({ callId: 'c', startedAt: Date.now() - 12 * 60000 });
   const r = roots.at(-1);
   assert.equal(r.querySelector('.cue').hidden, false); assert.equal(r.querySelector('.cue .text').textContent, 'You talked 80% of the last 10 minutes'); assert.ok(r.querySelector('.cue').hasAttribute('data-warn'));
   const n = sentToBg.length; r.querySelector('.cue button.close').click(); assert.equal(r.querySelector('.cue').hidden, true); assert.equal(sentToBg.length, n, 'a talk nudge is not kept as an answer');
   listener({ type: 'meetCoach', callId: 'c', state: { ...panelState, talk: { ...talkNow, cue: { ...talkNow.cue, key: 'run:600', text: 'You have talked for 2 minutes without a break' } } } });
   assert.equal(r.querySelector('.cue').hidden, true, 'one talk nudge per 10 minutes');
   coach.stop();
  }
  // The bar itself is checked in call-bar.cjs.
  const recorder = read('meet-recorder.js');
  assert.doesNotMatch(recorder, /'Stop'/);
  assert.match(recorder, /SuperChromeMeetCoach\?\.start\(\{ callId: id, startedAt: call\.startedAt, hidden: barHidden \}\)/);
  assert.doesNotMatch(recorder.match(/othersLost\(text\) \{[^\n]*/)[0], /setHidden/, 'the warning that only you are recorded brings back the bar, never what Call Coach shows');
  assert.doesNotMatch(recorder, /SHOT_EVERY_MS|meetShots|toBlob/, 'no automatic screenshots'); assert.ok(manifest.host_permissions.includes('<all_urls>'), 'needed to capture the tab from the bar');
  assert.match(recorder, /PART_MS = 30 \* 1000/, 'live parts of 30 seconds'); assert.match(recorder, /globalThis.SuperChromeMeetRecorder = \{ flush, bar: /); assert.match(recorder, /current.flushing \?\?= /, 'questions asked together share one flush'); assert.match(recorder, /await current.rotating\?.catch/, 'a part ending at the end of the call is sent before the end');
  // The panel owns its colors on both themes: every text pair reads at 4.5:1 or better.
  const css = read('meet-coach.js'), theme = read('theme.js');
  const lum = hex => { const v = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
  const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + .05) / (lo + .05); };
  const own = { light: css.match(/:host\{([^}]+)\}/)[1], dark: css.match(/:host\(\[data-superchrome-theme=dark\]\)\{([^}]+)\}/)[1] };
  for (const mode of ['light', 'dark']) {
   const base = Object.fromEntries([...theme.match(new RegExp(mode + ":\\{([^}]+)\\}"))[1].matchAll(/(\w+):'(#[0-9a-f]{6})'/g)].map(m => [m[1], m[2]]));
   const mine = Object.fromEntries([...own[mode].matchAll(/--(\w+):(#[0-9a-f]{6})/g)].map(m => [m[1], m[2]]));
   const pairs = [['text', base.text, base.surface], ['muted', base.muted, base.surface], ['accent', base.accent, base.surface], ['muted on button', base.muted, base.button], ['text on wash', base.text, mine.wash], ['accent on wash', base.accent, mine.wash], ['muted on wash', base.muted, mine.wash],
    ['warn on wash', mine.warn, mine.warnwash], ['text on warn wash', base.text, mine.warnwash], ['text on time chip', base.text, mine.q], ['send button', base.surface, base.accent]];
   for (const [name, fg, bg] of pairs) assert.ok(ratio(fg, bg) >= 4.5, `${mode}: ${name} ${fg} on ${bg} is ${ratio(fg, bg).toFixed(2)}:1`);
  }
 }
 assert.ok(fs.existsSync(path.join(dir, 'icons/apps/meet.svg')));
 console.log('PASS: Meet call transcripts (diarized final pass, live parts, progress badge and tab updates, rename, resume, skip, errors, popup, the Calls page with setup, playbooks, settings and paged transcripts) and Call Coach (playbooks picked quietly, what the call is about guessed from it and your recent calls, suggestions that close or leave once asked, ask about the call from the recording bar, contrast).');
 process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
