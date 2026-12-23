(() => {
 if (window.__superChromeMeetFreeze) return;
 window.__superChromeMeetFreeze = true;
 // Runs inside the Meet page. "Freeze" replaces the camera video you send with a still of its current frame, so you
 // look frozen to everyone else and in your own tile; unfreezing puts the live camera back. The call never reconnects, the camera stays on,
 // and nothing touches your video until you freeze. Shared screens and all audio are left alone.
 // meet-freeze.js asks with a "superchrome-freeze" event ("on" or "off"); the answer is data-superchrome-freeze on
 // <html>: "on", "off", "wait", or "error:camera" (no camera video to freeze) and "error:failed".
 const PC = window.RTCPeerConnection, Sender = window.RTCRtpSender;
 if (typeof PC !== 'function' || typeof Sender !== 'function') return;
 const FRAME_MS = 200, GRAB_MS = 1500;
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
 // While frozen, every camera sender carries the still. Also covers what Meet adds later (a reconnect).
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

 // Your own tile shows the still too, so you see what everyone sees. Meet keeps reading its own stream from it.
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
 // off, which has to be the camera and never the still.
 Object.defineProperty(Sender.prototype, 'track', { ...trackOf, get() { const live = held.get(this); return live && sent(this) === still?.track ? live : sent(this); } });
 // Meet puts in a new track when you switch cameras, change the background or turn the camera back on: while frozen it
 // is only remembered, for when you unfreeze.
 Sender.prototype.replaceTrack = function (track) {
  if (still && isCamera(track)) { held.set(this, track); return replaceTrack.call(this, still.track); }
  held.delete(this);
  return replaceTrack.apply(this, arguments);
 };

 // The frame being sent right now, with Meet's background effects in it. Copied, so the camera gets its frame back.
 async function grab(track) {
  const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
  let timer;
  try {
   const timeout = new Promise(resolve => { timer = setTimeout(resolve, GRAB_MS, null); });
   const read = reader.read();
   const result = await Promise.race([read, timeout]);
   if (!result) { read.then(late => late.value?.close(), () => {}); return null; }
   const frame = result.value;
   if (!frame) return null;
   const canvas = new OffscreenCanvas(frame.displayWidth, frame.displayHeight);
   canvas.getContext('2d').drawImage(frame, 0, 0);
   frame.close();
   return canvas;
  } finally { clearTimeout(timer); reader.cancel().catch(() => {}); }
 }
 // A video track that repeats one picture. Written frame by frame, so it also works while the tab is in the background.
 function makeStill(canvas, live) {
  const track = new MediaStreamTrackGenerator({ kind: 'video' }), writer = track.writable.getWriter();
  track.contentHint = live.contentHint;
  const paint = () => {
   // Camera off in Meet while frozen: the still goes dark with it.
   const lives = [...held.values()];
   track.enabled = !lives.length || lives.some(t => t.enabled && t.readyState === 'live');
   const frame = new VideoFrame(canvas, { timestamp: Math.round(performance.now() * 1000) });
   writer.write(frame).catch(() => frame.close());
   coverQuietly();
  };
  const timer = setInterval(paint, FRAME_MS);
  return { track, stream: new MediaStream([track]), paint, stop() { clearInterval(timer); writer.close().catch(() => {}); track.stop(); } };
 }

 async function freeze() {
  if (still) return say('on');
  const mine = ++turn;
  say('wait');
  let made = null;
  try {
   const live = senders().map(sent).find(track => isCamera(track) && track.enabled && track.readyState === 'live');
   const canvas = live && await grab(live);
   if (mine !== turn) return;
   if (!canvas) return say('error:camera');
   still = made = makeStill(canvas, live);
   const swaps = cover();
   made.paint();
   await Promise.all(swaps);
   coverMine();
   if (mine !== turn) return;
   if (!held.size) throw new Error('nothing to freeze');
   say('on');
  } catch {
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
 document.addEventListener('superchrome-freeze', event => { if (event.detail === 'on') freeze(); else thaw(); });
 say('off');
})();
