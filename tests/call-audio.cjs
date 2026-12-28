// Is everybody in the recording? You, with the microphone the call uses, whatever the browser would pick; and the other people. Meet plays their voices in one of several ways, which depend on the computer and can
// change during a call. The recorder takes every source and goes by what it hears; it warns only when the others really talk
// and nothing arrives, and takes that back when it is over. Everything is noted for the call report, without names or words.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { JSDOM } = require('jsdom');
const read = file => fs.readFileSync(path.join(__dirname, '..', 'extension', file), 'utf8');
const flush = async () => { for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve)); };

// ---- the page side: what is handed over --------------------------------------------------------------
{
 const page = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' }).window;
 page.HTMLMediaElement.prototype.play = () => Promise.resolve();
 page.eval(`
  class AudioNode { constructor(context) { this.context = context; this.to = []; } connect(target) { this.to.push(target); return target; } disconnect(target) { this.to = target ? this.to.filter(t => t !== target) : []; } }
  class AudioDestinationNode extends AudioNode {}
  class AudioContext extends EventTarget { constructor(o = {}) { super(); this.sinkId = o.sinkId ?? ''; this.state = 'running'; this.destination = new AudioDestinationNode(this); } createMediaStreamDestination() { const n = new AudioNode(this); n.stream = { of: this }; return n; } close() { this.state = 'closed'; this.dispatchEvent(new Event('statechange')); } }
  Object.assign(window, { AudioNode, AudioDestinationNode, AudioContext });`);
 page.eval(read('meet-audio-tap.js'));
 const said = () => page.document.documentElement.dataset.superchromeMeetAudio, kept = () => [...page.document.querySelectorAll('superchrome-meet-audio audio')];
 assert.match(said(), /^tracks:0 outputs:0 /, 'the page is known to be tapped before there is any sound');
 // The ticker Meet runs while its tab is in the background: connected to the speakers of an engine without sound output.
 const ticker = new page.AudioContext({ sinkId: { type: 'none' } }); new page.AudioNode(ticker).connect(ticker.destination);
 assert.equal(kept().length, 0, 'an engine nobody hears is not an output');
 const speakers = new page.AudioContext(), voice = new page.AudioNode(speakers), before = said(); voice.connect(speakers.destination);
 assert.equal(kept().length, 1); assert.equal(kept()[0].dataset.superchromeRemote, 'output'); assert.equal(kept()[0].srcObject.of, speakers); assert.equal(voice.to.length, 2, 'what goes to the speakers also goes to the recording');
 assert.notEqual(said(), before, 'every change is announced, for the recorder to connect at once');
 new page.AudioNode(speakers).connect(speakers.destination); assert.equal(kept().length, 1, 'one per engine');
 speakers.close(); assert.equal(kept().length, 0, 'closed when you change speakers: let go'); assert.match(said(), /outputs:0 /);
}
// Which microphone the call opens is noted. What the page asked for and gets is not touched.
{
 const page = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' }).window;
 page.HTMLMediaElement.prototype.play = () => Promise.resolve();
 page.eval(`class MediaDevices { getUserMedia(c) { return this.next = c.audio ? Promise.resolve({ getAudioTracks: () => [{ getSettings: () => ({ deviceId: c.audio.deviceId }) }] }) : c.refuse ? Promise.reject(new Error('refused')) : Promise.resolve({ getAudioTracks: () => [] }); } } Object.assign(window, { MediaDevices, devices: new MediaDevices() });`);
 page.eval(read('meet-audio-tap.js'));
 module.exports.noting = (async () => {
  const noted = () => page.document.documentElement.dataset.superchromeMic;
  const got = page.devices.getUserMedia({ audio: { deviceId: 'usb' } }); assert.equal(got, page.devices.next, 'the very same answer'); await got; await flush(); assert.equal(noted(), 'usb');
  await page.devices.getUserMedia({ video: true }); await flush(); assert.equal(noted(), 'usb', 'a camera is not a microphone');
  await assert.rejects(page.devices.getUserMedia({ refuse: true }), /refused/); assert.equal(noted(), 'usb');
 })();
}

// ---- who is there: you are nobody else, however many times the page shows you -------------------------
{
 const load = html => { const w = new JSDOM(html, { url: 'https://meet.google.com/abc-defg-hij', runScripts: 'outside-only' }).window; w.eval(read('call-site.js')); return w.SuperChromeCallSite; };
 const tile = (id, name, mine) => `<div data-participant-id="${id}"><span class="notranslate">${name}</span>${mine ? '<i>frame_person</i><i>visual_effects</i>' : '<i>more_vert</i>'}</div>`, row = id => `<div role="listitem" data-participant-id="${id}"><span class="notranslate"></span><i>more_vert</i></div>`;
 const others = (html, state = {}) => load(html).othersPresent(state);
 assert.equal(others(tile(1, 'Me', true)), false, 'alone');
 assert.equal(others(tile(1, 'Me', true) + row(1)), false, 'alone, with the people panel open');
 assert.equal(others(tile(1, 'Me', true) + tile(2, 'Me (Presentation)'), { selfName: 'Me' }), false, 'alone, sharing the screen');
 assert.equal(others(tile(1, 'Me', true) + tile(3, 'Ana')), true); assert.equal(others(row(1) + tile(3, 'Ana')), true, 'your tile put away');
 assert.equal(others(tile(1, 'Me')), false, 'a new design where your tile is not recognized: one tile may be you');
}

// ---- the recorder, with a clock of its own and sources that are as loud as told -----------------------
async function world(options = {}) {
 const w = new JSDOM('<!doctype html><html lang="es"><body></body></html>', { runScripts: 'outside-only', url: 'https://meet.google.com/abc-defg-hij', pretendToBeVisual: true }).window;
 let clock = 1e12, timers = [], n = 0, shadow = null, names = new Set(), present = true, muted = true; const sent = [], tracks = new Map();
 w.Date.now = () => clock; w.setInterval = (f, ms) => { timers.push({ id: ++n, f, at: clock + ms, every: ms }); return n; }; w.setTimeout = (f, ms = 0) => { timers.push({ id: ++n, f, at: clock + ms }); return n; }; w.clearInterval = w.clearTimeout = id => { timers = timers.filter(t => t.id !== id); };
 const run = async ms => { const until = clock + ms; for (;;) { const next = timers.filter(t => t.at <= until).sort((a, b) => a.at - b.at)[0]; if (!next) break; clock = Math.max(clock, next.at); if (next.every) next.at += next.every; else timers = timers.filter(t => t !== next); next.f(); await flush(); } clock = until; };
 const attach = w.Element.prototype.attachShadow; w.Element.prototype.attachShadow = function (o) { return (shadow = attach.call(this, o)); };
 class Node { constructor() { this.to = []; this.gain = { value: 1 }; this.stream = {}; this.from = null; } connect(t) { this.to.push(t); if (this.track) t.from = this.track; return t; } disconnect() { this.to = []; this.gone = true; } getFloatTimeDomainData(d) { d.fill(this.from?.loud || 0); } }
 const nodes = [];
 Object.assign(w, {
  matchMedia: () => ({ matches: false }), MediaStream: class { constructor(t) { this.t = t; } getAudioTracks() { return this.t; } },
  AudioContext: class { constructor() { this.state = 'running'; this.sampleRate = 48000; } async resume() {} async close() {} createMediaStreamDestination() { return new Node(); } createAnalyser() { return new Node(); } createGain() { return new Node(); } createMediaStreamSource(s) { const node = new Node(); node.track = s.getAudioTracks()[0]; nodes.push(node); return node; } },
  MediaRecorder: class extends w.EventTarget { static isTypeSupported() { return true; } constructor() { super(); this.state = 'inactive'; } start() { this.state = 'recording'; } stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new w.Blob(['x']) }); this.dispatchEvent(new w.Event('stop')); } requestData() {} },
  SuperChromeCallSite: { id: 'meet', name: 'Google Meet', code: () => 'abc-defg-hij', inCall: () => true, micMuted: () => muted, talking: state => { state.sawSilent = options.trusted !== false; state.selfName = 'Me'; return names; }, title: () => 'Test', othersPresent: () => present, showsTalking: true },
  chrome: { runtime: { getManifest: () => ({ version: '9.9.9' }), onMessage: { addListener() {} }, sendMessage(m, cb) { sent.push(m); cb?.(m.type === 'meetStart' ? { ok: true, callId: 'c', seg: 0, session: 0, offsetMs: 0, resumed: !!options.resumed } : { ok: true }); } }, storage: { local: { get: async d => ({ ...d, meetRecord: true }) }, onChanged: { addListener() {} } } }
 });
 // The microphones there are, by id. The recorder asks for one, or for none in particular and gets the browser's choice.
 const mics = options.mics || {}, opened = [], plugged = [];
 Object.defineProperty(w.navigator, 'mediaDevices', { value: { addEventListener(type, f) { plugged.push(f); }, getUserMedia: async ({ audio }) => {
  const id = audio.deviceId?.exact ?? mics.choice; assert.equal(audio.echoCancellation, true);
  if (mics.hangs) return new Promise(() => {});
  if (!mics[id]) throw new w.DOMException('no', audio.deviceId ? 'OverconstrainedError' : 'NotFoundError');
  const track = { id: 'mic-' + id + opened.length, mic: id, label: mics[id], readyState: 'live', loud: 0, on: {}, addEventListener(type, f) { this.on[type] = f; }, stop() { this.readyState = 'stopped'; }, getSettings: () => ({ sampleRate: 48000 }) }; opened.push(track);
  return { getTracks: () => [track], getAudioTracks: () => [track] };
 } } });
 if (options.uses) w.document.documentElement.dataset.superchromeMic = options.uses;
 const change = () => { w.document.documentElement.dataset.superchromeMeetAudio = 'tracks:x change:' + ++n; };
 if (options.tapped !== false) change();
 // One source as meet-audio-tap.js keeps it: "output" is Web Audio, "track" the call's own.
 const add = (id, kind) => { const track = { id, readyState: 'live', loud: 0 }, a = w.document.createElement('audio'); a.dataset.superchromeRemote = kind; Object.defineProperty(a, 'srcObject', { value: { getAudioTracks: () => [track] } }); a.play = () => Promise.resolve(); w.document.body.append(a); tracks.set(id, { track, a }); change(); return track; };
 w.eval(read('meet-recorder.js'));
 await flush(); await run(2100);
 const $ = s => shadow.querySelector(s), shown = s => !!$(s) && !$(s).closest('[hidden]');
 // Whether a source is in the recording: its latest connection, through a gain that is open.
 const heard = id => { const node = nodes.filter(x => x.track?.id === id && !x.gone).at(-1); return !!node && node.to.some(t => t.to.length && t.gain.value === 1); };
 return { mics, opened, plug: () => plugged.forEach(f => f()), uses: async (id, wait = 1000) => { w.document.documentElement.dataset.superchromeMic = id; await flush(); await run(wait); }, unplug: async id => { delete mics[id]; for (const t of opened) if (t.mic === id && t.readyState === 'live') { t.readyState = 'ended'; t.on.ended?.(); } await flush(); }, live: () => opened.filter(t => t.readyState === 'live').map(t => t.mic), w, run, add, remove: id => { tracks.get(id).a.remove(); tracks.delete(id); change(); }, sent, heard, note: () => (shown('.note') ? $('.note').textContent : ''), only: () => shown('.only'), title: () => $('.rec').title, talk: (...who) => { names = new Set(who); }, there: v => { present = v; }, mic: on => { muted = !on; }, change, notes: () => sent.flatMap(m => m.lines || m.log || []).map(l => l[1]).join('\n'), missing: () => sent.filter(m => m.type === 'meetLog' && m.missing).map(m => [...m.missing]) };
}
(async () => {
 // Meet's own decoder: the voices come through Web Audio and the call tracks are silent.
 let c = await world(); const voice = c.add('web', 'output'), quiet = c.add('t1', 'track'); await flush();
 assert.ok(c.heard('web') && c.heard('t1'), 'both are in the recording at once, before anybody talks');
 c.talk('Ana'); voice.loud = 0.1; await c.run(20000); assert.ok(c.heard('web')); assert.equal(c.note(), ''); assert.equal(c.only(), false);
 // Meet changes during the call: now the voice is in the track, and Web Audio stays there, silent.
 voice.loud = 0; quiet.loud = 0.1; await c.run(20000); assert.ok(c.heard('t1'), 'the voice is still recorded'); assert.equal(c.note(), '', 'and nothing is wrong'); assert.deepEqual(c.missing(), []);

 // Only the browser's decoder, and Web Audio appears later with a sound of Meet itself, or with nothing at all.
 c = await world(); const track = c.add('t1', 'track'); await flush(); c.talk('Ana'); track.loud = 0.1; await c.run(3000);
 const chime = c.add('chime', 'output'); await flush(); chime.loud = 0.2; await c.run(500); chime.loud = 0; await c.run(10000);
 assert.ok(c.heard('t1'), 'a sound of Meet does not take the voices away'); assert.equal(c.note(), '');
 // A call track that also plays through Web Audio would be heard twice: it is left out, and comes back when that stops.
 // Leaving out takes a few seconds of proof, coming back does not: hearing someone twice is better than not at all.
 chime.loud = 0.1; await c.run(5000); assert.equal(c.heard('t1'), false, 'nobody is recorded twice'); assert.ok(c.heard('chime'));
 chime.loud = 0; await c.run(1500); assert.ok(c.heard('t1'), 'back as soon as the voice is only there');
 // Low noise in Web Audio, like the signal Meet uses to find computers in the same room, is not the voice.
 chime.loud = 0.01; await c.run(5000); assert.ok(c.heard('t1'));
 c.remove('chime'); await flush(); assert.equal(c.heard('chime'), false, 'a source that is gone is let go');

 // Nothing is wrong: no warning. Nobody talks, you talk, or the others only listen for a long time.
 c = await world(); c.add('t1', 'track'); await flush(); await c.run(90000); assert.equal(c.note(), '', 'the others only listen');
 c.talk('Me'); await c.run(30000); assert.equal(c.note(), '', 'you are not the others');
 c.mic(true); assert.equal(c.only(), false);

 // The others talk and nothing arrives: every source is connected again after 3 seconds, and after 8 you are told.
 c = await world(); const dead = c.add('t1', 'track'); await flush(); c.talk('Ana'); await c.run(6000);
 assert.equal(c.note(), '', 'it tries by itself first'); await c.run(3000);
 assert.match(c.note(), /^Only you are being recorded: SuperChrome can’t hear the others\. Reload the Google Meet tab to fix it\.$/); assert.equal(c.only(), true); assert.match(c.title(), /only you/);
 assert.equal(c.missing().length, 1); assert.equal(c.missing()[0][1], null); await c.run(40000); assert.equal(c.note(), ''); assert.equal(c.only(), true, 'the mark stays for as long as it is true');
 dead.loud = 0.1; await c.run(1500); assert.equal(c.only(), false); assert.equal(c.note(), 'The others are being recorded again.'); const [open, closed] = c.missing(); assert.equal(open[0], closed[0]); assert.ok(closed[1] - closed[0] > 45000, 'the whole stretch is kept');
 // Lost again in the middle of the call: said again.
 dead.loud = 0; await c.run(10000); assert.equal(c.only(), true); assert.equal(c.missing().length, 3);
 await c.run(31000);
 const notes = c.notes(); for (const part of [/^joined: SuperChrome 9\.9\.9, .*, Google Meet in es$/m, /^sound engine running at 48000 Hz$/m, /^no microphone \(NotFoundError\)$/m, /^sources: 1 call tracks, 0 Web Audio$/m, /connecting to every source again/, /^the others are not being recorded \(every source silent\)$/m, /^first sound of the others, from the call tracks$/m, /^loudest of 100: you 0, Web Audio 0, call tracks [\d.]+; Google Meet showed the others talking \d+ s, heard \d+ s, you muted \d+ s$/m]) assert.match(notes, part);
 assert.doesNotMatch(notes, /Ana|Test|abc-defg/, 'no names, title or meeting code'); assert.ok(notes.match(/connecting to every source again/g).length <= 4, 'a long loss does not fill the report');

 // ---- your microphone: the one the call uses, not the one the browser would pick --------------------
 await module.exports.noting;
 const all = { usb: 'Studio mic (352f:0104)', head: 'Ana’s headphones (Bluetooth)', mac: 'MacBook Pro Microphone (Built-in)', choice: 'head' };
 c = await world({ mics: { ...all }, uses: 'usb' }); c.mic(true); await c.run(1000);
 assert.deepEqual(c.live(), ['usb'], 'the headphones are never opened, so they keep their sound');
 // Another one picked in the call: it follows, and lets the first one go.
 await c.uses('mac'); assert.deepEqual(c.live(), ['mac']); await c.uses('mac'); assert.equal(c.opened.length, 2, 'the same one again changes nothing');
 // Only looked at in passing: the headphones are not opened for that.
 await c.uses('head', 200); await c.uses('mac'); assert.equal(c.opened.length, 2); assert.ok(!c.opened.some(t => t.mic === 'head'));
 // Unplugged: your side goes on at once with what there is, and then with the one the call moves to.
 await c.uses('usb'); await c.unplug('usb'); assert.deepEqual(c.live(), ['head']); await c.uses('mac'); assert.deepEqual(c.live(), ['mac']); await c.run(60000); assert.equal(c.note(), '');
 await c.run(31000); assert.match(c.notes(), /^microphone on: the one Google Meet uses, USB, 48000 Hz$/m); assert.match(c.notes(), /^your microphone was disconnected$/m); assert.match(c.notes(), /^microphone on: not the one Google Meet uses, which could not be opened \(OverconstrainedError\), Bluetooth, 48000 Hz$/m); assert.doesNotMatch(c.notes(), /Ana|Studio|MacBook/, 'kinds, never names');
 // The call has not opened one yet: the browser's choice until it does.
 c = await world({ mics: { ...all } }); assert.deepEqual(c.live(), ['head']); await c.uses('usb'); assert.deepEqual(c.live(), ['usb']);
 // None at all: the others are recorded all the same, you are told once you can be heard in the call, and it keeps trying.
 c = await world({ mics: { choice: 'mac' } }); const other = c.add('t1', 'track'); await flush(); other.loud = 0.1; c.talk('Ana'); await c.run(20000); assert.ok(c.heard('t1')); assert.equal(c.note(), '', 'muted: nothing of yours is missing');
 c.mic(true); await c.run(9000); assert.match(c.note(), /^Your side is not being recorded: SuperChrome can’t open your microphone\. It keeps trying\./);
 c.mics.mac = all.mac; c.plug(); await c.run(2100); assert.deepEqual(c.live(), ['mac'], 'as soon as one is connected'); await c.run(300); assert.equal(c.note(), 'Your side is being recorded again.');
 // A microphone that never answers holds nothing up.
 c = await world({ mics: { hangs: true } }); const still = c.add('t1', 'track'); await flush(); still.loud = 0.1; await c.run(3000); assert.ok(c.heard('t1')); assert.ok(c.sent.some(m => m.type === 'meetStart'));

 // The reason it gives fits: after a reload, in Companion mode, or a page from before SuperChrome was there.
 c = await world({ resumed: true }); c.add('t1', 'track'); await flush(); c.talk('Ana'); await c.run(9000); assert.match(c.note(), /still can’t hear the others\. Its popup has a call report that says why\.$/);
 c = await world(); c.talk('Ana'); await c.run(9000); assert.match(c.note(), /this tab plays no sound from the others\. Companion mode works that way\.$/);
 c = await world({ tapped: false }); c.talk('Ana'); await c.run(9000); assert.match(c.note(), /installed or updated after this page opened\. Reload the Google Meet tab to fix it\.$/);
 // Without Meet's sign of who talks, only what is certain: nobody else was heard so far. Once, and not while you are alone.
 c = await world({ trusted: false }); c.there(false); c.add('t1', 'track'); await flush(); await c.run(150000); assert.equal(c.note(), '', 'alone'); c.there(true); await c.run(60000); assert.equal(c.note(), ''); await c.run(61000);
 assert.match(c.note(), /^SuperChrome has not heard anyone else yet\. If they have been talking, reload the Google Meet tab\.$/); assert.equal(c.only(), false); await c.run(300000); assert.equal(c.note(), '');

 // ---- afterwards: what was not recorded is said wherever the call is read, and the report has no names or words -------
 const ctx = {}; vm.createContext(ctx); vm.runInContext(read('calls-transcribe.js'), ctx); const T = ctx.SuperChromeCallText;
 const at = Date.UTC(2026, 11, 28, 16), call = { id: 'x', title: 'Ana x Juan', code: 'abc-defg-hij', startedAt: at, endedAt: at + 2580000, status: 'ready', selfName: 'Juan', people: ['Juan', 'Ana'], micSeconds: [1, 2], speech: { Juan: [1, 2], Ana: [3, 4, 5], devices: [9] }, turns: [{ t: 0, end: 900, speaker: 's0:a', text: 'Un secreto' }], missing: [[45000, 750000], [1200000, null]], log: [[0, 'joined'], [45000, 'the others are not being recorded']] };
 assert.equal(T.missingText({ ...call, missing: undefined }), ''); assert.equal(T.missingText({ ...call, missing: [[45000, 750000]] }), 'from 00:45 to 12:30'); assert.equal(T.missingText(call), 'from 00:45 to 12:30 and from 20:00 to 43:00', 'one still open ends with the call');
 assert.equal(T.missingText({ ...call, missing: [[0, 2580000]] }), 'for the whole call');
 assert.match(T.toText(call), /\nNot recorded: what the others said, from 00:45 to 12:30 and from 20:00 to 43:00\n/); assert.match(T.toFile(call), /\nmissing: what the others said, from 00:45/); assert.doesNotMatch(T.toFile({ ...call, missing: [] }), /missing|Not recorded/);
 const text = T.report(call); assert.match(text, /^SuperChrome call report\n/); assert.match(text, /Google Meet call, 2026-12-28 [\d:+-]+ ?[\d:+-]*, 43:00 long\n/); assert.match(text, /Not recorded: the others, from 00:45/); assert.match(text, /you 2, the others 3 by what the call showed/); assert.match(text, /\n00:45 the others are not being recorded\n/);
 assert.doesNotMatch(text, /Ana|Juan|secreto|abc-defg/, 'nothing to be careful with');
 console.log('PASS: call audio: you are recorded with the microphone the call uses, and with the next one when it goes; every way Meet plays the others is recorded, once; the warning is true, says why and is taken back; what is missing and the call report without names or words.');
 process.exit(0);
})().catch(error => { console.error(error); process.exit(1); });
