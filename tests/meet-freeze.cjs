// Freeze my video (Google Meet): the page side swaps only the camera, keeps the still through Meet's own changes,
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
 let written = 0, frames = true;
 Object.assign(w, { RTCPeerConnection: PC, RTCRtpSender: Sender,
  MediaStreamTrackProcessor: class { constructor() { this.readable = { getReader: () => ({ read: () => frames ? Promise.resolve({ value: { displayWidth: 640, displayHeight: 360, close() {} } }) : new Promise(() => {}), cancel: async () => {} }) }; } },
  MediaStreamTrackGenerator: class extends Track { constructor() { super('video'); this.still = true; this.writable = { getWriter: () => ({ write: async () => { written++; }, close: async () => {} }) }; } },
  OffscreenCanvas: class { getContext() { return { drawImage() {} }; } }, VideoFrame: class { close() {} } });
 class Stream { constructor(tracks) { this.tracks = tracks; } getVideoTracks() { return this.tracks.filter(t => t.kind === 'video'); } }
 w.MediaStream = Stream;
 Object.defineProperty(w.HTMLMediaElement.prototype, 'srcObject', { configurable: true, enumerable: true, get() { return this.showing || null; }, set(v) { this.showing = v; } });
 w.HTMLMediaElement.prototype.play = async () => {};
 w.eval(read('meet-freeze-page.js'));
 const ask = async (on, ms = 30) => { w.document.dispatchEvent(new w.CustomEvent('superchrome-freeze', { detail: on ? 'on' : 'off' })); await wait(ms); return w.document.documentElement.dataset.superchromeFreeze; };
 const pc = new w.RTCPeerConnection();
 assert.equal(await ask(true), 'error:camera', 'nothing to freeze without a camera');
 const cam = new Track('video'), voice = new Track('audio'), screen = new Track('video', { displaySurface: 'window' }), hinted = new Track('video'); hinted.contentHint = 'detail';
 const [camera, mic, share, share2] = [cam, voice, screen, hinted].map(t => pc.addTrack(t));
 assert.equal(await ask(true), 'on');
 assert.ok(camera.sent.still, 'the camera sender carries the still'); assert.equal(cam.readyState, 'live', 'the camera itself stays on');
 assert.equal(mic.track, voice); assert.equal(share.track, screen); assert.equal(share2.track, hinted);
 await wait(450); assert.ok(written >= 3, 'the still keeps being sent');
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
 frames = false; w.document.dispatchEvent(new w.CustomEvent('superchrome-freeze', { detail: 'on' })); await wait(20);
 assert.equal(await ask(false), 'off'); await wait(1600); assert.equal(camera.track, cam, 'cancelled while waiting for a frame');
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

 // The extension side, on the same page.
 frames = true; let onMessage, inCall = true;
 w.chrome = { runtime: { onMessage: { addListener: f => { onMessage = f; } } } };
 w.SuperChromeCallSite = { id: 'meet', inCall: () => inCall };
 w.eval(read('meet-freeze.js'));
 const status = toggle => { let r; onMessage({ type: 'meetFreeze', toggle }, null, x => { r = x; }); return r; };
 assert.deepEqual({ ...status() }, { inCall: true, available: true, frozen: false });
 const press = () => w.dispatchEvent(new w.KeyboardEvent('keydown', { code: 'KeyF', altKey: true, shiftKey: true, cancelable: true }));
 press(); await wait(30); assert.equal(status().frozen, true, 'the shortcut freezes');
 assert.ok(w.document.querySelector('superchrome-meet-freeze'), 'says so when there is no recording bar');
 status(true); await wait(30); assert.equal(status().frozen, false, 'the popup unfreezes');
 press(); await wait(30); inCall = false; await wait(3300); assert.equal(status().frozen, false, 'leaving the call unfreezes');
 console.log('Meet freeze checks passed');
 process.exit(0);
})().catch(error => { console.error(error); process.exit(1); });
