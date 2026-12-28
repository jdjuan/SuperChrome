// Calls with the user's AI agents: a prep written ahead shows where the call is joined and its questions come up during
// it, in the user's words; the finished call goes to the agents' inbox through the local helper.
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const dir = path.resolve(__dirname, '../extension'), read = f => fs.readFileSync(path.join(dir, f), 'utf8');
const wait = ms => new Promise(r => setTimeout(r, ms)), settle = async (n = 30) => { for (let i = 0; i < n; i++) await wait(0); };
const plain = value => JSON.parse(JSON.stringify(value ?? null));
const iso = ms => new Date(ms).toISOString();
const CODE = 'abc-defg-hij';
const prepText = (when = Date.now() + 60000, questions = ['¿Qué versión te gusta más?', '¿Qué texto quitarías?', '¿Te sirve una foto por día?']) => `# Ana x Studio Norte
When: ${iso(when)}
Length: 30
Kind: Client check-in
Talk: 30-60
Goal: Agree on one direction for the photos
Ask:
${questions.map(q => '- ' + q).join('\n')}
Remember: She likes the photos. She wants shorter texts.

Ana runs the bakery's marketing. Never promise a date for the spring photos.
Goal: this second line is only context.
`;

(async () => {
 // ---- the format ------------------------------------------------------------------------------------
 {
  const c = { chrome: {}, fetch: async () => ({ ok: false }) }; vm.createContext(c); vm.runInContext(read('calls-agents.js'), c);
  const A = c.SuperChromeCallAgents, when = Date.UTC(2026, 11, 29, 14), prep = A.parse(prepText(when));
  assert.deepEqual(plain([prep.title, prep.when, prep.minutes, prep.kind, prep.talk, prep.goal]), ['Ana x Studio Norte', when, 30, 'Client check-in', [30, 60], 'Agree on one direction for the photos']);
  assert.equal(prep.questions.length, 3); assert.equal(prep.questions[1], '¿Qué texto quitarías?'); assert.equal(prep.remember, 'She likes the photos. She wants shorter texts.');
  assert.match(prep.notes, /^Ana runs the bakery's marketing[\s\S]*Goal: this second line is only context\.$/, 'the rest is context, and the first Goal wins');
  assert.equal(A.parse('Goal: Only a goal').goal, 'Only a goal'); assert.deepEqual(plain(A.parse('Questions:\n\n1. One?\n2) Two?\n\n- a note').questions), ['One?', 'Two?']);
  assert.equal(A.parse('Questions:\n1. One?\n\n- a note').notes, '- a note');
  assert.equal(A.parse(''), null); assert.equal(A.parse('# Title\nJust notes'), null, 'nothing to show, nothing prepared');
  assert.equal(A.parse('Ask:\n' + Array.from({ length: 20 }, (_, i) => '- Q' + i).join('\n')).questions.length, A.MAX_QUESTIONS);
  assert.equal(A.parse('Goal: ' + 'x'.repeat(500)).goal.length, 140);
  // Meetings that repeat keep their link: only the prep of this one counts.
  assert.equal(A.isFor(prep, when - 60000), true); assert.equal(A.isFor(prep, when - 20 * 3600000), true, 'the evening before'); assert.equal(A.isFor(prep, when + 2 * 3600000), true, 'a call that runs late');
  assert.equal(A.isFor(prep, when - 3 * 86400000), false); assert.equal(A.isFor(prep, when + 7 * 86400000), false, 'last week’s prep'); assert.equal(A.isFor(A.parse('Goal: x'), when), true, 'no date: always');
  for (const text of [A.readme(), A.prompt('/tmp/x')]) { assert.doesNotMatch(text, /→|undefined|null/); assert.match(text, /prep/); assert.match(text, /inbox/); }
  assert.deepEqual(plain(Object.keys(prep)).sort(), ['goal', 'kind', 'minutes', 'notes', 'questions', 'remember', 'talk', 'title', 'when']);
  const documented = A.readme().match(/```\n([\s\S]*?)```/)[1].replace('<start, like 2026-12-29T09:00-05:00>', '2026-12-29T09:00-05:00').replace('<minutes>', '45').replace(/<how much[^>]*>/, '30-60');
  const own = A.parse(documented); assert.equal(own.when, when); assert.equal(own.minutes, 45); assert.equal(own.questions.length, 2); assert.ok(own.goal && own.remember && own.kind && own.notes, 'the format the README documents is the one that is read');
 }

 // ---- the background ----------------------------------------------------------------------------------
 const db = { calls: new Map(), pieces: new Map(), parts: new Map(), shots: new Map() };
 const store = {
  get: async (s, k) => structuredClone(db[s].get(k)), put: async (s, v) => { db[s].set(v.key || v.id, structuredClone(v)); }, remove: async (s, k) => { db[s].delete(k); },
  pieceKey: (c, t, s, n) => `${c}|${t}|${s}|${n}`, partKey: (c, t, s) => `${c}|${t}|${s}`, shotKey: (c, t) => `${c}|${t}`,
  listCalls: async () => [...db.calls.values()].map(c => structuredClone(c)).sort((a, b) => b.startedAt - a.startedAt), shots: async () => [],
  parts: async id => [...db.parts.values()].filter(p => p.callId === id).map(p => structuredClone(p)),
  audio: async (id, track, seg) => { const pieces = [...db.pieces.values()].filter(p => p.callId === id && p.track === track && p.seg === seg); return pieces.length ? new Blob(pieces.map(p => p.blob)) : null; },
  audioSize: async () => 0, removeAudio: async () => {}, removeCall: async id => { for (const s of ['pieces', 'parts']) for (const [k, v] of db[s]) if (v.callId === id) db[s].delete(k); db.calls.delete(id); }
 };
 const files = { 'private/call-playbooks.md': '## Playbook: Sales\nTitle hints: studio norte\nUsual length: 45\n- [Open] Introduce yourself\nPrices: 10.\n\n## Playbook: 🟡 Client check-in\nUse when: a client reviews the plan.\nUsual length: 20\nTalk share: 20-50\n- [Close] Next step with a date\nClient facts here.\n\n## Lessons\n' };
 let storage = { meetRecord: true, aiKeys: { gateway: 'vck' } }, chatAnswer = '{"suggest":false}', chatFails = false, helperReply = m => ({ ok: true, folder: '/x/private/calls', path: m.name }), helperError = '', id = 0;
 const handlers = [], chats = [], tabMessages = [], native = [], started = [], changed = [];
 let installed = null;
 const said = text => ({ text, segments: [], providerMetadata: { elevenlabs: { words: text.split(' ').map((word, i) => ({ text: word, type: 'word', start: i * 0.4, end: i * 0.4 + 0.3, speaker_id: 'speaker_0' })) } } });
 const HOOK = 'https://hooks.example/v1/hooks/abc/secret', hooks = []; let hookStatus = 202;
 const session = {}, went = []; let sessionFails = false; // what is kept while the browser is open, and who hears that a tab opened a page
 const context = {
  console, Blob, atob, btoa, structuredClone, setTimeout, clearTimeout, AbortSignal, setInterval: () => 0, crypto: { randomUUID: () => 'call-' + ++id },
  importScripts: (...names) => { context.SuperChromeCalls = store; for (const name of names) if (name !== 'calls-store.js') vm.runInContext(read(name), context); },
  fetch: async (url, options) => {
   if (String(url).startsWith('chrome-extension://')) { const name = String(url).replace('chrome-extension://id/', ''); if (!(name in files)) throw new TypeError('Failed to fetch'); return { ok: true, text: async () => files[name] }; }
   if (String(url).includes('/hooks/')) { hooks.push({ url, method: options.method, body: options.body }); if (!hookStatus) throw new TypeError('Failed to fetch'); return { ok: hookStatus < 300, status: hookStatus }; }
   if (String(url).endsWith('/v1/chat/completions')) { chats.push(JSON.parse(options.body)); if (chatFails) throw new TypeError('offline'); return { ok: true, json: async () => ({ choices: [{ message: { content: chatAnswer } }] }) }; }
   return { ok: true, json: async () => said('Hola Ana, hoy vemos las tres versiones de las fotos y elegimos una.') };
  },
  chrome: {
   storage: { local: { get: async d => ({ ...d, ...structuredClone(storage) }), set: async v => { const was = storage; storage = { ...storage, ...v }; for (const f of changed) f(Object.fromEntries(Object.keys(v).map(k => [k, { oldValue: was[k], newValue: v[k] }])), 'local'); } }, onChanged: { addListener: f => changed.push(f) },
    session: { get: async key => (key in session ? { [key]: session[key] } : {}), set: async v => { if (sessionFails) throw new Error('no session storage'); Object.assign(session, v); }, remove: async key => { delete session[key]; } } },
   webNavigation: { onCommitted: { addListener: f => went.push(f) } },
   runtime: { lastError: null, onMessage: { addListener: f => handlers.push(f) }, onInstalled: { addListener: f => { installed = f; } }, onStartup: { addListener: f => started.push(f) }, getURL: p => 'chrome-extension://id/' + p, sendMessage: async () => {},
    sendNativeMessage: (host, message, reply) => { native.push({ host, ...message }); setTimeout(() => { context.chrome.runtime.lastError = helperError ? { message: helperError } : null; reply(helperError ? undefined : helperReply(message)); context.chrome.runtime.lastError = null; }); } },
   tabs: { onRemoved: { addListener: () => {} }, create: async () => {}, sendMessage: async (tab, m) => { tabMessages.push(m); } },
   action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} }, downloads: { download: async () => 1 },
   notifications: { create: async () => {}, onClicked: { addListener: () => {} }, clear: () => {} }
  }
 };
 vm.createContext(context); vm.runInContext(read('calls-background.js'), context);
 const T = context.SuperChromeCallText, G = context.SuperChromeCallSuggest, B = context.SuperChromeCallsBackground, A = context.SuperChromeCallAgents;
 const ask = (message, sender = { tab: { id: 7 } }) => new Promise(r => handlers[0](message, sender, r));
 const at = (callId, minutes, extra = {}) => { const c = db.calls.get(callId); db.calls.set(callId, { ...c, startedAt: Date.now() - minutes * 60000, suggestedAt: 0, suggestWords: 0, turns: [{ speaker: 'p0:speaker_1', t: 0, end: 90000, text: 'miremos juntos las versiones de las fotos que hicimos esta semana '.repeat(9) }], ...extra }); };
 const said1 = () => chats.at(-1).messages[1].content;
 const PREP = `private/calls/prep/${CODE}.md`;

 // Off until the folder is there or the switch is on: nothing is read, nothing is handed over.
 files[PREP] = prepText();
 assert.equal(await A.on(), false); assert.equal((await ask({ type: 'meetPrep', code: CODE })).prep, null);
 files['private/calls/README.md'] = 'x'; assert.equal(await A.on(), true, 'an AI that sets the folder up turns it on');
 storage.meetAgents = false; assert.equal(await A.on(), false, 'the switch wins'); delete storage.meetAgents;
 // Where the call is joined: what you see, never the context.
 const shown = (await ask({ type: 'meetPrep', code: CODE })).prep;
 assert.deepEqual(plain(Object.keys(shown).sort()), ['goal', 'questions', 'remember', 'title'], 'the context stays with Call Coach'); assert.equal(shown.questions.length, 3);
 for (const code of ['../../manifest', 'a/b', '', 'none-here-xyz']) assert.equal((await ask({ type: 'meetPrep', code })).prep, null, code);
 files[PREP] = prepText(Date.now() - 7 * 86400000); assert.equal((await ask({ type: 'meetPrep', code: CODE })).prep, null, 'last week’s prep does not show'); files[PREP] = prepText();

 // The call starts with it: your questions before the checklist, the goal, and the kind it names instead of the title's.
 await ask({ type: 'meetStart', title: 'Ana x Studio Norte', code: CODE });
 let call = db.calls.get('call-1');
 assert.equal(call.coach.type, '🟡 Client check-in', 'without a prep the title would have made it a sales call'); assert.equal(call.coach.source, 'prep'); assert.equal(call.coach.about, 'Agree on one direction for the photos'); assert.equal(call.coach.plannedMin, 30);
 assert.deepEqual(plain(call.coach.items.map(i => [i.id, i.stage, !!i.mine])), [['c1', 'Your questions', true], ['c2', 'Your questions', true], ['c3', 'Your questions', true], ['c4', 'Close', false]]);
 // What the AI reads: the goal, your questions as prepared, the context, and only the playbook of this kind.
 at('call-1', 5);
 chatAnswer = '{"covered":[],"followups":[],"suggest":true,"item":"c2","kind":"clarify","text":"something else","why":"She said one is too long","confidence":0.4}';
 await B.suggest('call-1');
 assert.match(said1(), /The user's goal for this call, written before it:\nAgree on one direction for the photos/); assert.match(said1(), /- c1 \(prepared\) ¿Qué versión te gusta[^\n]*\n- c2 \(prepared\) ¿Qué texto quitarías\?\n- c3 \(prepared\)[^\n]*\n- c4 \[Close\] Next step with a date/);
 assert.match(said1(), /Context prepared for this call[^\n]*:\nAna runs the bakery/); assert.match(said1(), /wants to remember in this call:\nShe likes/); assert.match(said1(), /Client facts here/); assert.doesNotMatch(said1(), /Prices: 10/, 'other kinds of call are left out');
 assert.deepEqual(plain((await ask({ type: 'meetCoachGet', callId: 'call-1' })).state.talk.range), [30, 60], 'the talk share the prep asks for'); assert.match(G.SYSTEM, /marked \(prepared\)/); assert.match(G.SYSTEM, /"item": "<id of the prepared question>" or null/);
 call = db.calls.get('call-1');
 assert.deepEqual(plain(call.suggestions.map(s => [s.kind, s.text, s.why, s.mine])), [['ask', '¿Qué texto quitarías?', 'She said one is too long', true]], 'your question shows in your words');
 assert.equal(tabMessages.at(-1).state.cue.mine, true);
 // Asked in the call: ticked on the list, and off the screen as used.
 at('call-1', 5.5); chatAnswer = '{"covered":[],"followups":[],"asked":true,"suggest":false}'; await B.suggest('call-1');
 call = db.calls.get('call-1'); assert.equal(call.suggestions[0].used, true); assert.deepEqual(plain(call.coach.items.map(i => i.done)), [false, true, false, false]); assert.equal(tabMessages.at(-1).state.cue, null);
 assert.deepEqual(plain(T.yours(call)), { asked: 1, total: 3 });
 // It never comes back. One you closed may, once, when people say goodbye.
 at('call-1', 9); chatAnswer = '{"suggest":true,"item":"c2","text":"","confidence":0.9}'; await B.suggest('call-1'); assert.equal(db.calls.get('call-1').suggestions.length, 1, 'a covered question is not asked again');
 at('call-1', 9.5); chatAnswer = '{"suggest":true,"item":"c1","text":"","confidence":0.9}'; await B.suggest('call-1'); assert.equal(db.calls.get('call-1').suggestions.length, 2); assert.equal(db.calls.get('call-1').suggestions[1].why, 'You prepared this one.');
 await ask({ type: 'meetCoachSet', callId: 'call-1', action: 'cue', i: 1, used: false });
 at('call-1', 13); await B.suggest('call-1'); assert.equal(db.calls.get('call-1').suggestions.length, 2, 'closed: not again');
 at('call-1', 14); chatAnswer = '{"suggest":true,"item":"c1","text":"","urgent":true,"confidence":0.9}'; await B.suggest('call-1'); assert.equal(db.calls.get('call-1').suggestions.length, 3, 'once more at the end');
 await ask({ type: 'meetCoachSet', callId: 'call-1', action: 'cue', i: 2, used: false });
 // Ticked by the AI while it is on screen, without saying "asked": it leaves the screen too.
 // Late in the call, one that never came up shows by itself, even without the AI.
 at('call-1', 17.5); chatFails = true; await B.suggest('call-1'); assert.equal(db.calls.get('call-1').suggestions.length, 3, 'not before 60% of the planned time');
 at('call-1', 19); await B.suggest('call-1'); call = db.calls.get('call-1'); chatFails = false;
 assert.deepEqual(plain([call.suggestions.length, call.suggestions.at(-1).text, call.suggestions.at(-1).mine, call.suggestions.at(-1).why]), [4, '¿Te sirve una foto por día?', true, 'You prepared this one and it has not come up yet.']);
 assert.equal(tabMessages.at(-1).state.cue.text, '¿Te sirve una foto por día?');
 at('call-1', 19.5); chatAnswer = '{"covered":["c3"],"followups":[],"suggest":false}'; await B.suggest('call-1'); call = db.calls.get('call-1');
 assert.equal(call.suggestions.at(-1).moot, true); assert.equal(call.coach.items[2].done, true); assert.equal(tabMessages.at(-1).state.cue, null);
 // Added by an agent during the call: it counts, and what was ticked stays ticked.
 files[PREP] = prepText(Date.now(), ['¿Qué versión te gusta más?', '¿Qué texto quitarías?', '¿Te sirve una foto por día?', '¿Repetimos el mismo horario?']);
 at('call-1', 23); chatAnswer = '{"suggest":false}'; await B.suggest('call-1'); call = db.calls.get('call-1');
 assert.match(said1(), /- c4 \(prepared\) ¿Repetimos el mismo horario\?/); assert.deepEqual(plain(call.coach.items.map(i => i.done)), [false, true, true, false, false]); assert.equal(call.suggestions.at(-1).text, '¿Repetimos el mismo horario?', 'and, this late, it shows at once');
 // Out of sight (you share your screen): nothing comes up until it is back.
 assert.equal((await ask({ type: 'meetCoachSet', callId: 'call-1', action: 'hidden', value: true })).ok, true); assert.equal(db.calls.get('call-1').coachHidden, true);
 at('call-1', 28); chatAnswer = '{"suggest":true,"item":null,"kind":"ask","text":"Pregunta por el presupuesto","why":"","confidence":0.9}'; await B.suggest('call-1'); assert.equal(db.calls.get('call-1').suggestions.length, 5);
 await ask({ type: 'meetCoachSet', callId: 'call-1', action: 'hidden', value: false }); at('call-1', 28.5); await B.suggest('call-1'); call = db.calls.get('call-1');
 assert.deepEqual(plain([call.suggestions.length, call.suggestions.at(-1).text, call.suggestions.at(-1).mine]), [6, 'Pregunta por el presupuesto', null], 'its own suggestions work as before');
 // Asking the AI about the call: it knows the goal and what you have not asked.
 chatAnswer = 'Falta una.'; await ask({ type: 'meetCoachAsk', callId: 'call-1', question: '¿Qué me falta?' });
 assert.match(said1(), /The user's goal for this call:\nAgree on one direction[\s\S]*Questions the user prepared for this call:\n- ¿Qué versión[^\n]*\(not asked yet\)\n- ¿Qué texto quitarías\? \(covered\)/);

 // The end: the transcript goes to the agents' inbox, the address in webhook.txt hears that one is ready and nothing
 // else, and the call's tab says so.
 files['private/calls/webhook.txt'] = HOOK + '\n';
 await ask({ type: 'meetPiece', callId: 'call-1', track: 'full', seg: 0, n: 0, startMs: 0, voicedMs: 9000, final: true, mime: 'audio/webm', data: btoa('full'), micSeconds: [1], people: ['Juan Herrera', 'Ana Torres'], selfName: 'Juan Herrera' });
 await ask({ type: 'meetEnd', callId: 'call-1' }); await settle(80);
 call = db.calls.get('call-1'); assert.equal(call.status, 'ready');
 const saves = native.filter(m => m.action === 'calls-save'); assert.equal(saves.length, 1); assert.equal(saves[0].host, 'io.jdjuan.local_video');
 assert.match(saves[0].name, /^\d{4}-\d\d-\d\d \d{4} Ana x Studio Norte\.md$/); assert.equal(call.handed, saves[0].name);
 assert.match(saves[0].text, /^---\ntitle: Ana x Studio Norte\nstart: \d{4}-\d\d-\d\dT\d\d:\d\d[+-]\d\d:\d\d\nend: [^\n]+\nmeeting: https:\/\/meet\.google\.com\/abc-defg-hij\nuser: Juan Herrera\npeople: Ana Torres\nprepared: yes\ncall: call-1\n---\n\n/);
 assert.match(saves[0].text, /Goal, prepared before the call: Agree on one direction for the photos\nQuestions prepared for this call:\n- ¿Qué versión[^\n]*\(not covered\)\n- ¿Qué texto quitarías\? \(covered at 05:\d\d\)/); assert.match(saves[0].text, /\[00:00\] [^\n]*Hola Ana, hoy vemos/);
 const last = tabMessages.filter(m => m.type === 'meetProgress').at(-1); assert.equal(last.handed, true); assert.deepEqual(plain(last.yours), { asked: 2, total: 4 });
 assert.deepEqual(plain(hooks), [{ url: HOOK, method: 'POST', body: '{"event":"call.ready"}' }]); assert.equal(storage.meetAgentsTell, '');
 await B.handOverAll(); assert.equal(native.filter(m => m.action === 'calls-save').length, 1, 'once'); assert.equal(hooks.length, 1, 'nothing new, nobody told');
 // Deleted for good: also the copy that waits in the inbox.
 await ask({ type: 'callDelete', callId: 'call-1' }, {}); assert.deepEqual(plain(native.at(-1)), { host: 'io.jdjuan.local_video', action: 'calls-forget', name: saves[0].name });

 // It could not be handed over: the reason stays, and the next start tries again. Older calls are left alone.
 const finished = (callId, startedAt, extra = {}) => db.calls.set(callId, { id: callId, title: 'Meet', code: 'xyz-abcd-efg', startedAt, endedAt: startedAt + 60000, status: 'ready', final: true, turns: [{ speaker: 'a', t: 0, end: 900, text: 'Hola' }], defaultNames: { a: 'Ana' }, people: ['Ana'], ...extra });
 const n = () => native.filter(m => m.action === 'calls-save').length, before = n(), today = storage.meetAgentsSince; assert.equal(today, new Date().setHours(0, 0, 0, 0), 'from the day it was turned on');
 finished('old', today - 3600000); finished('new', Date.now() - 3600000); finished('draft', Date.now() - 3000000, { final: false }); finished('live', Date.now(), { status: 'recording' });
 helperError = 'Specified native messaging host not found.'; await B.handOverAll(); assert.equal(hooks.length, 1, 'nothing landed, nobody told');
 assert.equal(n(), before + 1); assert.match(db.calls.get('new').handError, /needs SuperChrome’s local helper/); assert.equal(db.calls.get('new').handed, undefined);
 helperError = ''; started.forEach(f => f()); await settle(40);
 assert.equal(n(), before + 2); assert.match(db.calls.get('new').handed, / Call with Ana\.md$/); assert.equal(db.calls.get('new').handError, ''); assert.equal(db.calls.get('old').handed, undefined);
 storage.meetAgents = false; finished('off', Date.now() - 1000); finished('off2', Date.now() - 500); hooks.length = 0; hookStatus = 404; await B.handOverAll(); assert.equal(n(), before + 2, 'off: no transcript leaves the browser'); assert.equal(hooks.length, 0);
 context.chrome.storage.local.set({ meetAgents: true }); await settle(40); assert.equal(n(), before + 4, 'turned on: today’s calls go at once'); assert.equal(hooks.length, 1, 'told once for all of them');
 // Nobody could be told: the call still waits in the inbox, and Settings says why. A wrong address is not asked again.
 assert.equal(storage.meetAgentsTell, 'The address in webhook.txt answered with an error (404).'); assert.ok(db.calls.get('off').handed && db.calls.get('off2').handed);
 for (const [status, times, error] of [[500, 3, /error \(500\)/], [429, 3, /error \(429\)/], [0, 3, /did not answer/], [401, 1, /error \(401\)/]]) { hooks.length = 0; hookStatus = status; assert.match((await A.tell([0, 1, 1])).error, error); assert.equal(hooks.length, times, String(status)); }
 hookStatus = 202; hooks.length = 0; assert.deepEqual(plain(await A.tell()), { ok: true, told: true });
 for (const bad of ['http://hooks.example/hooks/x', 'file:///hooks/x', 'javascript:alert(1)//hooks/', HOOK + ' ' + HOOK, 'my secret /hooks/ note']) { files['private/calls/webhook.txt'] = bad; assert.match((await A.tell()).error, /one https address/, bad); }
 files['private/calls/webhook.txt'] = 'http://127.0.0.1:3773/api/hooks/x/y'; assert.equal((await A.tell()).told, true, 'this computer'); assert.equal(hooks.length, 2, 'nothing goes to a wrong one');
 for (const none of ['', ' \n']) { files['private/calls/webhook.txt'] = none; assert.deepEqual(plain(await A.tell()), { ok: true, told: false }); } delete files['private/calls/webhook.txt']; assert.equal((await A.tell()).told, false); assert.equal(hooks.length, 2);
 // An update brings the folder the instructions of the new version.
 const setups = () => native.filter(m => m.action === 'calls-setup').length, was = setups(); await installed({ reason: 'update' }); assert.equal(setups(), was + 1); assert.match(native.at(-1).readme, /webhook\.txt/);
 assert.equal(T.handName({ title: '../a/b:c*?"<>|\n..', startedAt: 0 }).includes('/'), false); assert.match(T.handName({ title: 'x'.repeat(300), startedAt: Date.now() }), /^.{1,123}\.md$/);
 assert.match(T.toFile({ id: 'z', title: 'Zoom call', code: '87429493284', startedAt: 0, turns: [] }), /meeting: Zoom 87429493284\n/);
 // Joining the same meeting again soon after: the whole call is handed over again when it ends.
 db.calls.set('again', { ...db.calls.get('new'), id: 'again', code: 'same-code-abc', lastAudioAt: Date.now(), handed: 'x.md' }); await ask({ type: 'meetStart', title: 'Meet', code: 'same-code-abc' }); assert.equal(db.calls.get('again').handed, '');
 // Turning it on: the helper makes the folder. Without one, or with an old one, it says what to do.
 delete storage.meetAgents;
 helperError = 'Specified native messaging host not found.'; assert.match((await A.turnOn()).error, /Set it up once in Download Video/); assert.equal(storage.meetAgents, undefined);
 helperError = ''; helperReply = () => ({ ok: false, error: 'Unknown action' }); assert.match((await A.turnOn()).error, /older version/);
 helperReply = () => ({ ok: true, folder: '/x/private/calls' }); assert.deepEqual(plain(await A.turnOn()), { ok: true, folder: '/x/private/calls' }); assert.equal(storage.meetAgents, true); assert.equal(storage.meetAgentsFolder, '/x/private/calls'); assert.match(native.at(-1).readme, /^# Calls/);
 // It came on by itself, because the folder was there: the helper says once where it is. Without the helper, or off, it is not known.
 {
  delete storage.meetAgents; delete storage.meetAgentsFolder; files['private/calls/README.md'] = '# Calls'; const asked = () => native.filter(m => m.action === 'calls-setup').length, before = asked();
  helperError = 'Specified native messaging host not found.'; assert.equal(await A.folder(), ''); helperError = '';
  assert.equal(await A.folder(), '/x/private/calls'); const once = asked(); assert.ok(once > before); assert.equal(await A.folder(), '/x/private/calls'); assert.equal(asked(), once, 'asked once');
  assert.equal(storage.meetAgents, undefined, 'still on by itself: deleting the folder turns it off');
  delete storage.meetAgentsFolder; storage.meetAgents = false; assert.equal(await A.folder(), ''); assert.equal(asked(), once, 'off: the helper is left alone');
 }

 // The call's tab goes to another page or is reloaded: the call is over, and its transcript goes out like any other.
 {
  storage.meetAgents = true; helperReply = () => ({ ok: true }); hookStatus = 202; files['private/calls/webhook.txt'] = HOOK;
  const goes = async details => { for (const f of went) await f({ frameId: 0, documentLifecycle: 'active', ...details }); await settle(80); }, join = (code, tab) => ask({ type: 'meetStart', title: 'Meet', code }, { tab: { id: tab } });
  const speak = callId => ask({ type: 'meetPiece', callId, track: 'full', seg: 0, n: 0, startMs: 0, voicedMs: 9000, final: false, mime: 'audio/webm', data: btoa('full'), micSeconds: [1], people: ['Juan Herrera', 'Ana Torres'], selfName: 'Juan Herrera' });
  const status = callId => db.calls.get(callId).status, a = (await join('leave-by-link', 21)).callId; await speak(a); hooks.length = 0;
  await goes({ tabId: 99 }); await goes({ tabId: 21, frameId: 5 }); await goes({ tabId: 21, documentLifecycle: 'prerender' }); assert.equal(status(a), 'recording', 'another tab, a frame or a page loaded in advance');
  await goes({ tabId: 21 }); assert.equal(status(a), 'ready'); assert.ok(db.calls.get(a).handed); assert.equal(hooks.length, 1, 'and the AI is told'); assert.equal('callTab:21' in session, false);
  // Joining again in another tab goes on with it: the old tab no longer ends it. Closing the new one does.
  const b = (await join('moves-to-a-tab', 31)).callId; await speak(b); const again = await join('moves-to-a-tab', 32); assert.equal(again.callId, b); assert.equal(again.resumed, true); await settle(40);
  await goes({ tabId: 31 }); assert.equal(status(b), 'recording'); await goes({ tabId: 32 }); assert.equal(status(b), 'ready');
  // The browser cannot remember the tab: the call is recorded all the same.
  sessionFails = true; const c = await join('no-session-here', 41); assert.equal(c.ok, true); await speak(c.callId); await goes({ tabId: 41 }); assert.equal(status(c.callId), 'recording'); sessionFails = false;
  // The browser closed in the middle of the call and opened again right away: nothing is recording it any more.
  started.forEach(f => f()); await settle(80); assert.equal(status(c.callId), 'ready');
  for (const key of Object.keys(session)) delete session[key]; delete files['private/calls/webhook.txt'];
 }

 // ---- on the call's page ------------------------------------------------------------------------------
 const meetPage = (url = 'https://meet.google.com/' + CODE) => {
  const w = new JSDOM('<!doctype html><body><button jsname="Qx7uuf">Join now</button></body>', { runScripts: 'outside-only', url, pretendToBeVisual: true }).window;
  w.shadows = []; const attach = w.Element.prototype.attachShadow; w.Element.prototype.attachShadow = function (o) { const s = attach.call(this, o); w.shadows.push([this.localName, s]); return s; };
  for (const name of ['innerHTML', 'outerHTML']) Object.defineProperty(w.Element.prototype, name, { set() { throw new Error('Meet refuses HTML strings'); }, get() { return ''; } });
  w.matchMedia = () => ({ matches: false }); w.eval(read('theme.js')); return w;
 };
 {
  // Joining: the card, and only the card, until you are in.
  const w = meetPage(), sent = []; let inCall = false, reply = { ok: true, prep: { title: 'T', goal: 'Agree on one direction', questions: ['One?', 'Two?'], remember: 'Shorter' } };
  w.SuperChromeCallSite = { code: () => CODE, inCall: () => inCall };
  w.chrome = { runtime: { sendMessage: (m, cb) => { sent.push(m); setTimeout(() => cb(reply)); } } };
  w.eval(read('meet-prep.js')); await wait(30);
  const root = () => w.shadows.filter(([n]) => n === 'superchrome-call-prep').at(-1)[1];
  assert.deepEqual(plain(sent[0]), { type: 'meetPrep', code: CODE }); assert.equal(root().querySelector('.goal').textContent, 'Agree on one direction'); assert.deepEqual([...root().querySelectorAll('li')].map(li => li.textContent), ['One?', 'Two?']); assert.equal(root().querySelector('.remember').textContent, 'Shorter');
  assert.ok(w.document.querySelector('superchrome-call-prep').style.getPropertyValue('--sc-text'), 'owns its colors');
  inCall = true; w.SuperChromeMeetPrep.tick(); assert.equal(w.document.querySelector('superchrome-call-prep'), null, 'gone once you are in');
  inCall = false; w.SuperChromeMeetPrep.tick(); assert.equal(w.document.querySelector('superchrome-call-prep'), null, 'and on the page that says you left');
  // A goal without questions, closing it, and a call without a prep.
  const w2 = meetPage(); w2.SuperChromeCallSite = w.SuperChromeCallSite; w2.chrome = { runtime: { sendMessage: (m, cb) => setTimeout(() => cb({ ok: true, prep: { goal: 'Only this', questions: [], remember: '' } })) } }; w2.eval(read('meet-prep.js')); await wait(30);
  const s2 = w2.shadows.at(-1)[1]; assert.equal(s2.querySelector('ul').hidden, true); assert.equal(s2.querySelector('.remember').hidden, true); s2.querySelector('button').click(); assert.equal(w2.document.querySelector('superchrome-call-prep'), null); w2.SuperChromeMeetPrep.tick(); assert.equal(w2.SuperChromeMeetPrep.shown(), false, 'closed stays closed');
  const w3 = meetPage(); w3.SuperChromeCallSite = w.SuperChromeCallSite; w3.chrome = { runtime: { sendMessage: (m, cb) => setTimeout(() => cb({ ok: true, prep: null })) } }; w3.eval(read('meet-prep.js')); await wait(30); assert.equal(w3.SuperChromeMeetPrep.shown(), false);
  // SuperChrome was updated: it stops quietly.
  const w4 = meetPage(); w4.SuperChromeCallSite = w.SuperChromeCallSite; w4.chrome = { runtime: { sendMessage: () => { throw new Error('Extension context invalidated.'); } } }; w4.eval(read('meet-prep.js')); await wait(10); assert.equal(w4.SuperChromeMeetPrep.shown(), false);
 }
 {
  // During it: "Your question" only on your own, and out of sight while others see your screen.
  const w = meetPage(), sent = []; let push;
  const state = cue => ({ cues: true, ask: true, talk: null, answer: null, cue });
  w.chrome = { runtime: { onMessage: { addListener: f => { push = f; } }, sendMessage: (m, cb) => { sent.push(m); cb?.({ ok: true, state: state({ i: 0, t: 0, kind: 'ask', text: 'Mine?', why: 'Now', mine: true }) }); } } };
  w.eval(read('meet-coach.js')); await w.SuperChromeMeetCoach.start({ callId: 'c', startedAt: Date.now() - 1000 });
  const s = w.shadows.at(-1)[1], host = () => w.document.querySelector('superchrome-call-coach');
  assert.equal(s.querySelector('.cue').hidden, false); assert.equal(s.querySelector('.yours').hidden, false); assert.equal(s.querySelector('.yours').textContent, 'Your question'); assert.equal(s.querySelector('.cue .text').textContent, 'Mine?');
  push({ type: 'meetCoach', callId: 'c', state: state({ i: 1, t: 0, kind: 'ask', text: 'Its own', why: '' }) }); assert.equal(s.querySelector('.yours').hidden, true, 'its own suggestions carry no tag');
  const root = w.document.documentElement, hides = () => sent.filter(m => m.action === 'hidden').map(m => m.value);
  root.dataset.superchromeSharing = 'browser'; await wait(5); assert.equal(host().style.display, '', 'another tab: nobody sees this one'); assert.deepEqual(hides(), []);
  root.dataset.superchromeSharing = 'monitor'; await wait(5); assert.equal(host().style.display, 'none'); root.dataset.superchromeSharing = 'window'; await wait(5); assert.equal(host().style.display, 'none'); assert.deepEqual(hides(), [true]);
  delete root.dataset.superchromeSharing; await wait(5); assert.equal(host().style.display, ''); assert.deepEqual(hides(), [true, false]);
  w.SuperChromeMeetCoach.setHidden(true); assert.equal(host().style.display, 'none'); assert.deepEqual(hides(), [true, false, true]); w.SuperChromeMeetCoach.stop();
 }
 {
  // What you share is noted while it lasts, also when the call itself stops it.
  const w = meetPage(); class Track extends w.EventTarget { constructor(surface) { super(); this.surface = surface; this.readyState = 'live'; } getSettings() { return { displaySurface: this.surface }; } }
  let next; w.MediaDevices = class { async getDisplayMedia() { return { getVideoTracks: () => [next] }; } };
  w.eval(read('meet-audio-tap.js')); const devices = new w.MediaDevices(), noted = () => w.document.documentElement.dataset.superchromeSharing;
  next = new Track('monitor'); await devices.getDisplayMedia(); assert.equal(noted(), 'monitor'); next.readyState = 'ended'; next.dispatchEvent(new w.Event('ended')); assert.equal(noted(), undefined);
  next = new Track('window'); await devices.getDisplayMedia(); assert.equal(noted(), 'window'); next.readyState = 'ended'; await wait(1100); assert.equal(noted(), undefined, 'stopped by the call, without an event');
 }

 // ---- contrast: the join card and the tag, in both themes ---------------------------------------------
 {
  const lum = hex => { const v = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(x => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const theme = read('theme.js'), palette = mode => Object.fromEntries([...theme.match(new RegExp(mode + ':\\{([^}]+)\\}'))[1].matchAll(/(\w+):'(#[0-9a-f]{6})'/g)].map(m => [m[1], m[2]]));
  const coach = read('meet-coach.js'), wash = { light: coach.match(/:host\{--wash:(#[0-9a-f]{6})/)[1], dark: coach.match(/theme=dark\]\)\{--wash:(#[0-9a-f]{6})/)[1] };
  for (const mode of ['light', 'dark']) { const p = palette(mode); for (const [what, fg, bg] of [['label', p.accent, p.surface], ['text', p.text, p.surface], ['remember', p.muted, p.surface], ['tag', p.accent, wash[mode]]]) assert.ok(ratio(fg, bg) >= 4.5, `${what} in ${mode}: ${ratio(fg, bg).toFixed(2)}`); }
 }
 const manifest = JSON.parse(read('manifest.json')), scripts = manifest.content_scripts.find(c => c.js?.includes('meet-prep.js'));
 assert.ok(scripts.matches.includes('https://meet.google.com/*') && scripts.matches.includes('https://*.zoom.us/wc/*')); assert.ok(scripts.js.indexOf('call-site.js') < scripts.js.indexOf('meet-prep.js'));
 console.log('PASS: calls with AI agents: the prep format, the card where the call is joined, your questions in your words and never forgotten, hiding while you share, and transcripts handed over once, again on failure, and gone when deleted.');
 process.exit(0);
})().catch(error => { console.error(error); process.exit(1); });
