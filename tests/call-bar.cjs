// The bar during a call (meet-recorder.js): the recording, Ask and the camera, and Live / Freeze / Loop. Deleting the
// recording asks first and never takes the rest of the bar away, and the call can be recorded again.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { JSDOM } = require('jsdom');
const read = file => fs.readFileSync(path.join(__dirname, '..', 'extension', file), 'utf8');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
(async () => {
 const w = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', url: 'https://meet.google.com/abc-defg-hij', pretendToBeVisual: true }).window;
 let shadow = null, skipped = false, updated = false, inCall = true, mode = '', left = 0, changed = () => {}, coachHidden = null, askOpen = false, onMessage;
 const attach = w.Element.prototype.attachShadow;
 w.Element.prototype.attachShadow = function (o) { return (shadow = attach.call(this, o)); };
 let lastCall = '';
 const sent = [], node = () => ({ connect() {}, disconnect() {}, gain: { value: 1 }, stream: {}, getFloatTimeDomainData() {} });
 Object.assign(w, {
  matchMedia: () => ({ matches: false }),
  AudioContext: class { constructor() { this.state = 'running'; } async resume() {} async close() {} createMediaStreamDestination() { return node(); } createAnalyser() { return node(); } createGain() { return node(); } createMediaStreamSource() { return node(); } },
  MediaRecorder: class extends w.EventTarget { static isTypeSupported() { return true; } constructor() { super(); this.state = 'inactive'; } start() { this.state = 'recording'; } stop() { this.state = 'inactive'; this.dispatchEvent(new w.Event('stop')); } requestData() {} },
  SuperChromeCallSite: { id: 'meet', name: 'Google Meet', code: () => 'abc-defg-hij', inCall: () => inCall, micMuted: () => true, talking: () => [], title: () => 'Test', othersPresent: () => false },
  SuperChromeMeetFreeze: { available: () => inCall, mode: () => mode, left: () => left, keys: { freeze: 'F', loop: 'L' }, onChange(f) { changed = f; }, toggle(what) { mode = mode || left ? '' : what; left = 0; changed(); } },
  SuperChromeMeetCoach: { start() {}, stop() {}, canAsk: () => true, askOpen: () => askOpen, toggleAsk: () => (askOpen = !askOpen), setHidden(v) { coachHidden = v; } },
  chrome: { runtime: { onMessage: { addListener(f) { onMessage = f; } }, sendMessage(m, cb) {
   if (updated) throw new Error('Extension context invalidated.');
   sent.push(m);
   if (m.type === 'meetSkip') skipped = !m.undo;
   cb?.(m.type === 'meetStart' ? (skipped ? { ok: false, skipped: true } : { ok: true, callId: lastCall = 'c' + sent.length, seg: 0, session: 0, offsetMs: 0 }) : { ok: true });
  } }, storage: { local: { get: async d => ({ ...d, meetRecord: true }) }, onChanged: { addListener() {} } } }
 });
 Object.defineProperty(w.navigator, 'mediaDevices', { value: { getUserMedia: async () => { throw new Error('none'); } } });
 w.eval(read('meet-recorder.js'));
 const until = async (check, what) => { for (let i = 0; i < 100; i++) { if (check()) return; await wait(60); } assert.fail(what); };
 const $ = s => shadow.querySelector(s), byText = t => [...shadow.querySelectorAll('button')].find(b => b.firstChild?.textContent === t), shown = n => !!n && !n.closest('[hidden]');
 const key = code => w.dispatchEvent(new w.KeyboardEvent('keydown', { code, key: code === 'Escape' ? 'Escape' : '', altKey: code !== 'Escape', shiftKey: code !== 'Escape', cancelable: true }));

 await until(() => shadow && shown($('.bar')) && /^\d+:\d\d$/.test($('.time').textContent), 'the bar shows while recording');
 assert.ok(shown($('.ask')) && !$('.ask').disabled); assert.ok(!$('.shot').disabled); assert.ok(shown(byText('Freeze')) && shown(byText('Loop')));
 assert.ok(!shown(byText('Stop and delete recording')), 'deleting is not one click away');
 // Deleting asks first.
 $('.rec').click(); byText('Stop and delete recording').click(); assert.ok(shown($('.confirm')));
 byText('Keep recording').click(); assert.ok(!shown($('.confirm'))); assert.ok(!sent.some(m => m.type === 'meetSkip'));
 $('.rec').click(); assert.ok(shown($('.menu'))); key('Escape'); assert.ok(!shown($('.menu')), 'Escape closes the menu');
 // Frozen: it says so, and the other choice waits.
 byText('Freeze').click(); assert.equal(mode, 'freeze'); assert.ok(byText('Frozen')); assert.ok(byText('Loop').disabled); assert.ok($('.bar').hasAttribute('data-away'));
 // Updated during the call: it cannot delete, and says so.
 updated = true; $('.rec').click(); byText('Stop and delete recording').click(); byText('Delete').click(); await wait(50);
 assert.ok(shown($('.note'))); assert.match($('.note').textContent, /could not delete the recording/); assert.notEqual($('.time').textContent, 'Not recording'); updated = false;
 // Deleted: the bar stays, still frozen.
 $('.rec').click(); byText('Stop and delete recording').click(); byText('Delete').click();
 await until(() => sent.some(m => m.type === 'meetDiscard'), 'the recording is deleted');
 assert.ok(shown($('.bar'))); assert.equal($('.time').textContent, 'Not recording'); assert.equal(mode, 'freeze'); assert.ok($('.ask').disabled && $('.shot').disabled);
 byText('Go live').click(); assert.equal(mode, ''); byText('Loop').click(); assert.equal(mode, 'loop', 'Loop works without a recording'); byText('Go live').click();
 await wait(2200); assert.ok(shown($('.bar')), 'and it keeps showing'); assert.equal(w.SuperChromeMeetRecorder.bar(), 'shown');
 // Hidden and back, without a recording too.
 key('KeyH'); assert.ok(!shown($('.bar'))); assert.equal(coachHidden, true); assert.equal(w.SuperChromeMeetRecorder.bar(), 'hidden');
 let status; onMessage({ type: 'meetStatus' }, null, r => { status = r; }); assert.equal(status.hidden, true); assert.equal(status.recording, false);
 key('KeyH'); assert.ok(shown($('.bar'))); assert.equal(coachHidden, false);
 // Recorded again.
 const starts = sent.filter(m => m.type === 'meetStart').length;
 $('.rec').click(); byText('Record from now').click();
 await until(() => sent.filter(m => m.type === 'meetStart').length > starts && /^\d+:\d\d$/.test($('.time').textContent), 'it records again');
 assert.equal(sent.filter(m => m.type === 'meetSkip').at(-1).undo, true); assert.ok(!$('.ask').disabled);
 inCall = false; await until(() => sent.some(m => m.type === 'meetEnd'), 'the call ends'); await wait(50); assert.ok(!shown($('.bar')), 'the bar goes with the call');
 // After it: the questions you prepared, and whether your AI agents have the transcript. Neither, and the line is not there.
 const card = extra => { onMessage({ type: 'meetProgress', callId: lastCall, status: 'ready', title: 'Ana', ...extra }, null, () => {}); return shown($('.yours')) ? $('.yours').textContent : ''; };
 assert.equal(card({}), ''); assert.ok(shown($('.card')) && shown(byText('View transcript')));
 assert.equal(card({ yours: { asked: 2, total: 3 }, handed: true }), '2 of your 3 questions were covered. Your AI agents have the transcript.');
 assert.equal(card({ yours: { asked: 3, total: 3 } }), 'All 3 of your questions were covered.'); assert.equal(card({ yours: { asked: 0, total: 1 } }), 'Your question is still open.'); assert.equal(card({ yours: { asked: 1, total: 1 } }), 'Your question was covered.');
 assert.equal(card({ handed: true }), 'Your AI agents have the transcript.');
 console.log('Call bar checks passed');
 process.exit(0);
})().catch(error => { console.error(error); process.exit(1); });
