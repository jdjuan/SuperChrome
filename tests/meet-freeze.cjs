// Freeze or loop my video (Google Meet): the page side records the camera, swaps only the camera, keeps the loop through Meet's own changes,
// and gives the live track back; the extension side drives it from the shortcut and the popup.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { JSDOM } = require('jsdom');
const read = file => fs.readFileSync(path.join(__dirname, '..', 'extension', file), 'utf8');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
(async () => {
 const manifest = JSON.parse(read('manifest.json'));
 const page = manifest.content_scripts.find(c => c.js.includes('meet-freeze-page.js'));
 assert.deepEqual(page.matches, ['https://meet.google.com/*']); assert.equal(page.world, 'MAIN'); assert.equal(page.run_at, 'document_start');
 const scripts = manifest.content_scripts.find(c => c.js.includes('meet-freeze.js')).js;
 assert.ok(scripts.indexOf('call-site.js') < scripts.indexOf('meet-freeze.js') && scripts.indexOf('meet-freeze.js') < scripts.indexOf('meet-recorder.js'));

 const w = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', url: 'https://meet.google.com/abc-defg-hij' }).window;
 class Track { constructor(kind, settings = {}) { this.kind = kind; this.settings = settings; this.enabled = true; this.readyState = 'live'; this.contentHint = ''; } getSettings() { return this.settings; } stop() { this.readyState = 'ended'; } }
 class Sender { constructor(track) { this.sent = track; } get track() { return this.sent; } async replaceTrack(track) { this.sent = track; } }
 class PC { constructor() { this.senders = []; this.connectionState = 'connected'; } getSenders() { return this.senders; } getReceivers() { return this.receivers || []; } addTrack(track) { const s = new Sender(track); this.senders.push(s); return s; } addTransceiver() {} async setLocalDescription() {} }
 let written = 0, frames = true, clock = 0; const played = [], stamps = [], CAMERA_CLOCK = 5e12;
 Object.defineProperty(w, 'performance', { configurable: true, value: { now: () => clock } }); // each camera frame is 100 ms, so ten seconds pass quickly
 Object.assign(w, { RTCPeerConnection: PC, RTCRtpSender: Sender,
  MediaStreamTrackProcessor: class { constructor() { this.readable = { getReader: () => ({ read: () => frames ? wait(1).then(() => { clock += 100; return { value: { timestamp: CAMERA_CLOCK + clock * 1000, displayWidth: 640, displayHeight: 360, close() {} } }; }) : new Promise(resolve => { this.end = resolve; }), cancel: async () => this.end?.({ done: true }) }) }; } },
  MediaStreamTrackGenerator: class extends Track { constructor() { super('video'); this.still = true; this.writable = { getWriter: () => ({ desiredSize: 1, write: async () => { written++; }, close: async () => {} }) }; } },
  VideoEncoder: class { constructor(o) { this.o = o; this.n = 0; this.state = 'configured'; this.encodeQueueSize = 0; } configure() {} encode(f, o) { assert.ok(o.keyFrame); this.o.output(this.n++); } async flush() {} close() { this.state = 'closed'; } },
  VideoDecoder: class { constructor(o) { this.o = o; this.state = 'configured'; this.decodeQueueSize = 0; } configure() {} decode(chunk) { played.push(chunk); this.o.output({ close() {} }); } close() { this.state = 'closed'; } },
  VideoFrame: class { constructor(_, o) { stamps.push(o.timestamp); } close() {} } });
 class Stream { constructor(tracks) { this.tracks = tracks; } getVideoTracks() { return this.tracks.filter(t => t.kind === 'video'); } }
 w.MediaStream = Stream;
 Object.defineProperty(w.HTMLMediaElement.prototype, 'srcObject', { configurable: true, enumerable: true, get() { return this.showing || null; }, set(v) { this.showing = v; } });
 w.HTMLMediaElement.prototype.play = async () => {};
 w.eval(read('meet-freeze-page.js'));
 const settled = async () => { for (let i = 0; i < 400 && /^rec/.test(w.document.documentElement.dataset.superchromeFreeze); i++) await wait(5); };
 const ask = async (on, ms = 30) => { w.document.dispatchEvent(new w.CustomEvent('superchrome-freeze', { detail: on ? 'loop' : 'off' })); await wait(ms); if (on) await settled(); return w.document.documentElement.dataset.superchromeFreeze; };
 const pc = new w.RTCPeerConnection();
 assert.equal(await ask(true), 'error:camera', 'nothing to loop without a camera');
 const cam = new Track('video'), voice = new Track('audio'), screen = new Track('video', { displaySurface: 'window' }), hinted = new Track('video'); hinted.contentHint = 'detail';
 const [camera, mic, share, share2] = [cam, voice, screen, hinted].map(t => pc.addTrack(t));
 const starting = ask(true); await wait(20); assert.match(w.document.documentElement.dataset.superchromeFreeze, /^rec:\d+$/); assert.equal(camera.sent, cam, 'live while recording');
 assert.equal(await starting, 'loop');
 assert.ok(camera.sent.still, 'the camera sender carries the loop'); assert.equal(cam.readyState, 'live', 'the camera itself stays on');
 assert.equal(mic.track, voice); assert.equal(share.track, screen); assert.equal(share2.track, hinted);
 await wait(450); assert.ok(written >= 3, 'the loop keeps being sent');
 const last = Math.max(...played); assert.ok(last >= 99, 'ten seconds of frames'); assert.equal(played[0], last, 'starts from the last recorded frame');
 assert.ok(stamps.length && stamps.every((s, i) => s >= CAMERA_CLOCK && (!i || s > stamps[i - 1])), 'on the camera\'s own clock, or the others see a frozen picture');
 assert.ok(played.length > last + 20, 'it repeats'); assert.ok(played.every((c, i) => !i || Math.abs(c - played[i - 1]) <= 2), 'and never jumps');
 const cam2 = new Track('video'); await camera.replaceTrack(cam2);
 assert.ok(camera.sent.still, 'switching cameras does not unfreeze');
 const late = pc.addTrack(new Track('video')); assert.ok(late.sent.still, 'a sender added while frozen is covered at once');
 const still = camera.sent;
 assert.equal(await ask(false), 'off'); assert.equal(camera.track, cam2, 'back to the newest live track'); assert.equal(still.readyState, 'ended');
 await ask(true); assert.equal(camera.track, cam2, 'Meet sees its own camera track'); camera.track.stop(); assert.equal(camera.sent.readyState, 'live', 'Meet stopping the camera never stops the still');
 await camera.replaceTrack(null); assert.equal(camera.track, null, 'camera off stays off');
 await camera.replaceTrack(new Track('video')); assert.ok(camera.sent.still, 'camera on again: still frozen'); await camera.replaceTrack(null);
 await ask(false); assert.equal(camera.track, null);
 await camera.replaceTrack(cam); assert.equal(camera.track, cam, 'untouched when not frozen');
 frames = false; w.document.dispatchEvent(new w.CustomEvent('superchrome-freeze', { detail: 'loop' })); await wait(20);
 assert.equal(await ask(false), 'off'); await wait(3200); assert.equal(camera.track, cam, 'cancelled while recording');
 assert.equal(w.document.documentElement.dataset.superchromeFreeze, 'off');

 // Your own tile shows the still; everyone else's video and shared screens do not.
 frames = true;
 const tile = track => { const v = w.document.createElement('video'); w.document.body.append(v); v.srcObject = new Stream([track]); return v; };
 const theirs = new Track('video'); pc.receivers = [{ track: theirs }];
 const own = tile(cam), other = tile(theirs), screenTile = tile(screen), ownStream = own.srcObject;
 await ask(true); const shown = v => v.showing.getVideoTracks()[0];
 assert.ok(shown(own).still, 'you see yourself frozen'); assert.equal(own.srcObject, ownStream, 'Meet still finds its own stream');
 assert.equal(shown(other), theirs); assert.equal(shown(screenTile), screen);
 const own2 = tile(cam); assert.ok(shown(own2).still, 'a tile Meet draws again is frozen at once');
 const newer = new Stream([cam2]); own.srcObject = newer; assert.ok(shown(own).still);
 own2.srcObject = null; assert.equal(own2.showing, null, 'Meet can clear a tile');
 await ask(false); assert.equal(own.showing, newer, 'your tile is live again'); assert.equal(own.srcObject, newer);

 // Freeze: one picture, at once, sent again and again.
 played.length = 0; w.document.dispatchEvent(new w.CustomEvent('superchrome-freeze', { detail: 'freeze' })); await wait(60);
 assert.equal(w.document.documentElement.dataset.superchromeFreeze, 'freeze'); assert.ok(shown(own).still && camera.sent.still);
 assert.ok(played.length > 5 && played.every(c => c === 0), 'always the same picture'); assert.equal(await ask(false), 'off'); assert.equal(own.showing, newer);

 // The extension side, on the same page.
 frames = true; let onMessage, inCall = true;
 w.chrome = { runtime: { onMessage: { addListener: f => { onMessage = f; } } } };
 w.SuperChromeCallSite = { id: 'meet', inCall: () => inCall };
 w.eval(read('meet-freeze.js'));
 const status = toggle => { let r; onMessage({ type: 'meetFreeze', toggle }, null, x => { r = x; }); return r; };
 assert.deepEqual({ ...status() }, { inCall: true, available: true, mode: '', left: 0 });
 const press = (code = 'KeyL') => w.dispatchEvent(new w.KeyboardEvent('keydown', { code, altKey: true, shiftKey: true, cancelable: true }));
 press(); await wait(20); assert.ok(status().left > 0); press(); await wait(20); assert.deepEqual([status().left, status().mode], [0, ''], 'pressing again while recording cancels');
 press(); await wait(20); await settled(); assert.equal(status().mode, 'loop', 'the shortcut loops');
 assert.ok(w.document.querySelector('superchrome-meet-freeze'), 'says so when there is no recording bar');
 status('live'); await wait(30); assert.equal(status().mode, '', 'the popup unfreezes');
 press('KeyF'); await wait(60); assert.equal(status().mode, 'freeze', 'its own shortcut freezes'); press('KeyL'); await wait(30); assert.equal(status().mode, '', 'either shortcut brings you back');
 press(); await wait(20); await settled(); assert.equal(status().mode, 'loop'); inCall = false; await wait(3300); assert.equal(status().mode, '', 'leaving the call unfreezes');
 console.log('Meet freeze checks passed');
 process.exit(0);
})().catch(error => { console.error(error); process.exit(1); });
