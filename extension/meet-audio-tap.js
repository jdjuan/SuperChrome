(() => {
 if (window.__superChromeMeetAudioTap) return;
 window.__superChromeMeetAudioTap = true;
 // Runs inside the Meet page before Meet starts, so meet-recorder.js (which cannot reach the page's own
 // objects) can record what the other people in the call say. Two kinds of source, each kept on a hidden, muted
 // <audio> element that meet-recorder.js picks up:
 //  - "output": everything Meet plays to your speakers through Web Audio;
 //  - "track": every audio track that arrives over the call connection.
 // The voices are in one or the other, and which one depends on the computer: Meet decodes them itself and plays them
 // through Web Audio (Chrome 146 or newer, where Google turned it on), and then the tracks are silent; or it leaves that
 // to the browser and plays the tracks with <audio> elements, and then Web Audio only carries its own sounds. It can also
 // change during a call. So both are always handed over, and meet-recorder.js goes by what each one sounds like.
 // Nothing is played twice: the elements are muted, and Meet keeps playing the call as usual.
 let holder = null, tracks = 0, outputs = 0, changes = 0;
 // meet-recorder.js watches this, so a new source is in the recording at once. The last number makes every change a new text.
 const note = () => { document.documentElement.dataset.superchromeMeetAudio = `tracks:${tracks} outputs:${outputs} change:${++changes}`; };
 try { note(); } catch { /* no page yet: noted with the first source */ }
 function show(stream, kind) {
  const element = document.createElement('audio');
  element.muted = true;
  element.autoplay = true;
  element.dataset.superchromeRemote = kind;
  element.srcObject = stream;
  if (!holder || !holder.isConnected) {
   holder = document.createElement('superchrome-meet-audio');
   holder.hidden = true;
   holder.style.display = 'none';
   document.documentElement.append(holder);
  }
  holder.append(element);
  element.play?.().catch(() => {});
  note();
  return element;
 }

 // ---- what Meet plays: every node connected to an AudioContext's speakers is also sent to a recordable stream
 const Node = window.AudioNode, Speakers = window.AudioDestinationNode, Context = window.AudioContext;
 if (Node && Speakers && Context) {
  const taps = new WeakMap(), connect = Node.prototype.connect, disconnect = Node.prototype.disconnect;
  // Not an output: offline rendering, and the engines Meet runs with no sound output at all (to measure your microphone,
  // and to keep time while its tab is in the background).
  const heard = context => context instanceof Context && context.sinkId?.type !== 'none';
  const tapOf = context => {
   if (!heard(context)) return null;
   let tap = taps.get(context);
   if (!tap) {
    tap = context.createMediaStreamDestination();
    taps.set(context, tap);
    outputs++;
    const element = show(tap.stream, 'output');
    // Meet closes one and opens another when you change speakers.
    context.addEventListener?.('statechange', () => { if (context.state === 'closed' && element.isConnected) { element.srcObject = null; element.remove(); outputs--; note(); } });
   }
   return tap;
  };
  Node.prototype.connect = function (target, output, input) {
   const result = connect.apply(this, arguments);
   try { if (target instanceof Speakers) { const tap = tapOf(this.context); if (tap) connect.call(this, tap, output || 0); } } catch { /* never get in Meet's way */ }
   return result;
  };
  Node.prototype.disconnect = function (target) {
   const result = disconnect.apply(this, arguments);
   try { const tap = taps.get(this.context); if (tap && (!arguments.length || target instanceof Speakers)) disconnect.call(this, tap); } catch { /* was not connected */ }
   return result;
  };
 }

 // ---- what you share: "monitor" (your whole screen), "window" or "browser" (a tab) while it is on, so Call Coach can
 // step aside when others would read it (meet-coach.js). Only the kind of surface is noted, never what is on it.
 const Devices = window.MediaDevices?.prototype, share = Devices?.getDisplayMedia, sharedTracks = new Set();
 let sharedTimer = 0;
 function noteShared() {
  for (const track of sharedTracks) if (track.readyState !== 'live') sharedTracks.delete(track);
  const surfaces = [...sharedTracks].map(track => { try { return track.getSettings().displaySurface || 'monitor'; } catch { return 'monitor'; } });
  const surface = ['monitor', 'window', 'browser'].find(kind => surfaces.includes(kind)) || '';
  if (surface) document.documentElement.dataset.superchromeSharing = surface; else delete document.documentElement.dataset.superchromeSharing;
  if (!sharedTracks.size) { clearInterval(sharedTimer); sharedTimer = 0; }
 }
 if (share) Devices.getDisplayMedia = async function () {
  const stream = await share.apply(this, arguments);
  try {
   for (const track of stream.getVideoTracks()) { sharedTracks.add(track); track.addEventListener('ended', noteShared); }
   noteShared();
   sharedTimer ||= setInterval(noteShared, 1000); // the call stopping it itself fires no event
  } catch { /* never get in Meet's way */ }
  return stream;
 };

 // ---- your microphone: which one the call uses, so meet-recorder.js records you with that one too. The browser's own choice
 // can be another. Only its id is noted; Meet gets exactly what it asked for.
 const ask = Devices?.getUserMedia;
 if (ask) Devices.getUserMedia = function () {
  const asked = ask.apply(this, arguments);
  try {
   asked.then(stream => { const id = stream.getAudioTracks()[0]?.getSettings().deviceId; if (id) document.documentElement.dataset.superchromeMic = id; }).catch(() => { /* refused: Meet deals with it */ });
  } catch { /* never get in Meet's way */ }
  return asked;
 };

 // ---- what arrives: every remote audio track of every call connection
 const Native = window.RTCPeerConnection;
 if (typeof Native === 'function') {
  const kept = new Set();
  const keep = track => {
   if (!track || track.kind !== 'audio' || kept.has(track.id)) return;
   kept.add(track.id);
   tracks++;
   const element = show(new MediaStream([track]), 'track');
   track.addEventListener('ended', () => { element.srcObject = null; element.remove(); kept.delete(track.id); tracks--; note(); });
  };
  const Tapped = new Proxy(Native, {
   construct(target, args, newTarget) {
    const pc = Reflect.construct(target, args, newTarget);
    try { pc.addEventListener('track', event => keep(event.track)); } catch { /* never get in Meet's way */ }
    return pc;
   }
  });
  window.RTCPeerConnection = Tapped;
  if (window.webkitRTCPeerConnection === Native) window.webkitRTCPeerConnection = Tapped;
 }
})();
