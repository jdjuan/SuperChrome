(() => {
 if (window.__superChromeMeetFreeze) return;
 window.__superChromeMeetFreeze = true;
 // Runs inside the Meet page. "Freeze" sends a still of your current picture instead of the camera. "Loop" records ten seconds of the camera video you send, while you are still
 // live, then sends that recording over and over in its place, to everyone else and in your own tile. It plays
 // backwards first and then forwards, so neither the start nor the repeats jump. Going live puts the camera back. The
 // call never reconnects, the camera stays on, and nothing touches your video until you ask. The recording stays in
 // this tab's memory and is gone when you go live. Shared screens and all audio are left alone.
 // meet-freeze.js asks with a "superchrome-freeze" event ("freeze", "loop" or "off"); the answer is data-superchrome-freeze on
 // <html>: "off", "wait", "rec:7" (seconds left), "freeze", "loop", or "error:camera" (no camera video), "error:changed", "error:failed".
 const PC = window.RTCPeerConnection, Sender = window.RTCRtpSender;
 if (typeof PC !== 'function' || typeof Sender !== 'function') return;
 const RECORD_MS = 10000, STALL_MS = 3000, TICK_MS = 200, CODEC = 'vp8';
 const connections = new Set(), shared = new WeakSet(), held = new Map(); // held: sender -> the live track it should have
 const replaceTrack = Sender.prototype.replaceTrack, trackOf = Object.getOwnPropertyDescriptor(Sender.prototype, 'track');
 const sent = sender => trackOf.get.call(sender);
 let still = null, turn = 0;
 const say = state => { document.documentElement.dataset.superchromeFreeze = state; };

 // Your shared screen is video too: known by how it was captured, or by the hint Meet gives it.
 const isCamera = track => {
  if (!track || track.kind !== 'video' || shared.has(track)) return false;
  try { if (track.getSettings().displaySurface) return false; } catch { /* no settings */ }
  return track.contentHint !== 'detail' && track.contentHint !== 'text';
 };
 const Devices = window.MediaDevices?.prototype, share = Devices?.getDisplayMedia;
 if (share) Devices.getDisplayMedia = async function () {
  const stream = await share.apply(this, arguments);
  try { stream.getVideoTracks().forEach(track => shared.add(track)); } catch { /* never get in Meet's way */ }
  return stream;
 };

 const senders = () => {
  const all = [];
  for (const pc of connections) {
   if (pc.connectionState === 'closed' || pc.signalingState === 'closed') { connections.delete(pc); continue; }
   all.push(...pc.getSenders());
  }
  return all;
 };
 // While looping, every camera sender carries the loop. Also covers what Meet adds later (a reconnect).
 function cover() {
  if (!still) return [];
  const swaps = [];
  for (const sender of senders()) {
   const track = sent(sender);
   if (held.has(sender) || track === still.track || !isCamera(track)) continue;
   held.set(sender, track);
   swaps.push(replaceTrack.call(sender, still.track).catch(error => { held.delete(sender); throw error; }));
  }
  return swaps;
 }
 const coverQuietly = () => { try { cover().forEach(swap => swap.catch(() => {})); coverMine(); } catch { /* never get in Meet's way */ } };

 // Your own tile shows the loop too, so you see what everyone sees. Meet keeps reading its own stream from it.
 const Media = window.HTMLMediaElement.prototype, source = Object.getOwnPropertyDescriptor(Media, 'srcObject');
 const tiles = new Map(); // your tile's <video> -> the stream Meet gave it
 const isMine = stream => {
  const tracks = stream?.getVideoTracks?.() || [];
  if (!tracks.length || !tracks.every(isCamera)) return false;
  const theirs = new Set([...connections].flatMap(pc => pc.getReceivers().map(receiver => receiver.track)));
  return !tracks.some(track => theirs.has(track));
 };
 function show(video, stream) { source.set.call(video, stream); video.play?.()?.catch(() => {}); }
 function coverMine() {
  if (!still) return;
  for (const video of tiles.keys()) if (!video.isConnected) uncover(video);
  const pages = [document, window.documentPictureInPicture?.window?.document].filter(Boolean);
  for (const video of pages.flatMap(page => [...page.querySelectorAll('video')])) {
   const stream = source.get.call(video);
   if (stream === still.stream || !isMine(stream)) continue;
   tiles.set(video, stream);
   show(video, still.stream);
  }
 }
 function uncover(video) {
  const stream = tiles.get(video), covered = source.get.call(video) === still?.stream;
  tiles.delete(video);
  if (covered) show(video, stream);
 }
 Object.defineProperty(Media, 'srcObject', { ...source,
  get() { return tiles.has(this) ? tiles.get(this) : source.get.call(this); },
  set(stream) {
   if (still && this.localName === 'video' && this.isConnected && isMine(stream)) {
    tiles.set(this, stream);
    if (source.get.call(this) !== still.stream) source.set.call(this, still.stream);
    return;
   }
   tiles.delete(this);
   source.set.call(this, stream);
  } });

 for (const name of ['addTrack', 'addTransceiver', 'setLocalDescription']) {
  const native = PC.prototype[name];
  PC.prototype[name] = function () {
   const result = native.apply(this, arguments);
   connections.add(this);
   coverQuietly();
   return result;
  };
 }
 // Meet still sees its own camera track on the connection: it stops the track it finds there when you turn the camera
 // off, which has to be the camera and never the loop.
 Object.defineProperty(Sender.prototype, 'track', { ...trackOf, get() { const live = held.get(this); return live && sent(this) === still?.track ? live : sent(this); } });
 // Meet puts in a new track when you switch cameras, change the background or turn the camera back on: while looping it
 // is only remembered, for when you go live.
 Sender.prototype.replaceTrack = function (track) {
  if (still && isCamera(track)) { held.set(this, track); still.tick(); return replaceTrack.call(this, still.track); }
  held.delete(this);
  return replaceTrack.apply(this, arguments);
 };

 // Ten seconds of the frames being sent (just the current one for a freeze), with Meet's background effects in them. Every frame is compressed on its own
 // (a few dozen MB in all), so they can be shown in any order.
 async function record(live, mine, ms) {
  const chunks = [], reader = new MediaStreamTrackProcessor({ track: live, maxBufferSize: 5 }).readable.getReader();
  let failed = null, encoder = null, size = null, start = 0, stall = 0;
  const alive = () => { clearTimeout(stall); stall = setTimeout(() => reader.cancel().catch(() => {}), STALL_MS); };
  try {
   alive();
   for (;;) {
    const { value: frame, done } = await reader.read();
    if (done || mine !== turn || failed || !live.enabled) { frame?.close(); break; }
    alive();
    const now = performance.now();
    if (!encoder) {
     start = now;
     size = { codedWidth: frame.displayWidth, codedHeight: frame.displayHeight };
     encoder = new VideoEncoder({ output: chunk => chunks.push(chunk), error: error => { failed = error; } });
     encoder.configure({ codec: CODEC, width: size.codedWidth, height: size.codedHeight, bitrate: 30e6, framerate: 30, latencyMode: 'realtime' });
    }
    if (encoder.encodeQueueSize < 30) encoder.encode(frame, { keyFrame: true });
    frame.close();
    const left = ms - (now - start);
    if (left <= 0) {
     await encoder.flush();
     if (!ms) return chunks.length ? { chunks, size, step: 1000 / 30 } : null;
     return chunks.length > 1 ? { chunks, size, step: (now - start) / (chunks.length - 1) } : null;
    }
    say(`rec:${Math.ceil(left / 1000)}`);
   }
   if (failed) throw failed;
   return null;
  } finally {
   clearTimeout(stall); reader.cancel().catch(() => {});
   if (encoder && encoder.state !== 'closed') encoder.close();
  }
 }
 // The video track that plays the recording. The live camera sets the pace, one frame for each of its frames: page
 // timers slow down to one a second when the Meet tab is in the background, camera frames do not.
 function makeLoop({ chunks, size, step }, live) {
  const track = new MediaStreamTrackGenerator({ kind: 'video' }), writer = track.writable.getWriter();
  track.contentHint = live.contentHint;
  const last = chunks.length - 1;
  let n = 0, base = performance.now(), decoder = null, errors = 0, stopped = false, pacer = null, reader = null, stamp = 0, lastStamp = 0, started;
  const ready = new Promise(resolve => { started = resolve; });
  const decode = chunk => {
   if (!decoder || decoder.state === 'closed') { // also when Chrome takes back a decoder that sat idle
    decoder = new VideoDecoder({
     output: frame => {
      errors = 0;
      if (!stopped && writer.desiredSize > 0) {
       // Stamped like the camera frame it replaces: with stamps from another
       // clock Chrome drops the frames and the others see a frozen picture, for up to a minute.
       lastStamp = stamp === lastStamp ? stamp + 1 : stamp;
       const copy = new VideoFrame(frame, { timestamp: lastStamp });
       writer.write(copy).then(() => started(true), () => copy.close());
      }
      frame.close();
     },
     error: () => { if (++errors > 5 && !stopped) { started(false); if (still?.track === track) thaw().then(() => say('error:failed')); } },
    });
    decoder.configure({ codec: CODEC, ...size, optimizeForLatency: true });
   }
   if (decoder.decodeQueueSize < 5) decoder.decode(chunk);
  };
  const next = () => {
   const behind = (performance.now() - base) / step - n;
   if (behind < -4) return; // this camera is faster than the recording
   if (behind > 30) base = performance.now() - n * step; // the camera was off for a while: go on from here
   const at = last && n % (2 * last);
   decode(chunks[at <= last ? last - at : at - last]);
   n += behind > 4 && behind <= 30 ? 2 : 1;
  };
  async function follow(camera) {
   if (pacer === camera || stopped) return;
   pacer = camera;
   reader?.cancel().catch(() => {});
   const mine = reader = new MediaStreamTrackProcessor({ track: camera }).readable.getReader();
   try {
    while (!stopped && reader === mine) {
     const { value, done } = await mine.read();
     if (done) break;
     const at = value.timestamp;
     value.close();
     if (!stopped && reader === mine) { stamp = at; next(); }
    }
   } catch { /* the camera went away */ }
   if (reader === mine) pacer = reader = null;
  }
  const tick = () => {
   // Camera off in Meet while looping: the loop goes dark with it.
   const lives = [...held.values()].filter(Boolean), on = lives.find(t => t.enabled && t.readyState === 'live');
   track.enabled = !lives.length || !!on;
   if (on) follow(on);
   coverQuietly();
  };
  follow(live);
  const timer = setInterval(tick, TICK_MS);
  return { track, stream: new MediaStream([track]), tick, ready, stop() {
   stopped = true; started(false); clearInterval(timer);
   reader?.cancel().catch(() => {});
   if (decoder && decoder.state !== 'closed') decoder.close();
   writer.close().catch(() => {}); track.stop();
  } };
 }

 async function start(mode) {
  if (still) return;
  const mine = ++turn;
  let made = null;
  try {
   const live = senders().map(sent).find(track => isCamera(track) && track.enabled && track.readyState === 'live');
   if (!live) return say('error:camera');
   say(mode === 'loop' ? `rec:${RECORD_MS / 1000}` : 'wait');
   const recording = await record(live, mine, mode === 'loop' ? RECORD_MS : 0);
   if (mine !== turn) return;
   if (!recording) return say('error:changed');
   made = makeLoop(recording, live);
   const timeout = setTimeout(() => made.stop(), STALL_MS), playing = await made.ready;
   clearTimeout(timeout);
   if (mine !== turn) return made.stop();
   if (!playing) throw new Error('nothing to play');
   still = made;
   await Promise.all(cover());
   if (mine !== turn) return;
   coverMine();
   if (!held.size) throw new Error('nothing to replace');
   say(mode);
  } catch {
   made?.stop();
   if (mine !== turn) return;
   await thaw();
   say('error:failed');
  }
 }
 async function thaw() {
  turn++;
  const old = still, back = [...held];
  try { [...tiles.keys()].forEach(uncover); } catch { /* never get in Meet's way */ }
  still = null; held.clear();
  await Promise.all(back.map(([sender, track]) => replaceTrack.call(sender, track).catch(() => {})));
  old?.stop();
  say('off');
 }
 document.addEventListener('superchrome-freeze', event => { if (event.detail === 'off') thaw(); else start(event.detail); });
 say('off');
})();
