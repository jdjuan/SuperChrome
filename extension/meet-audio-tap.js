(() => {
 if (window.__superChromeMeetAudioTap) return;
 window.__superChromeMeetAudioTap = true;
 // Runs inside the Meet page before Meet starts, so meet-recorder.js (which cannot reach the page's own
 // objects) can record what the other people in the call say. Two sources, each kept on a hidden, muted
 // <audio> element that meet-recorder.js picks up:
 //  - "output": everything Meet plays to your speakers through Web Audio, which is exactly what you hear;
 //  - "track": every audio track that arrives over the call connection, the fallback when there is no output.
 // Nothing is played twice: the elements are muted, and Meet keeps playing the call as usual.
 let holder = null, tracks = 0, outputs = 0;
 const note = () => { document.documentElement.dataset.superchromeMeetAudio = `tracks:${tracks} outputs:${outputs}`; };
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
  const tapOf = context => {
   if (!(context instanceof Context)) return null; // offline rendering never reaches the speakers
   let tap = taps.get(context);
   if (!tap) {
    tap = context.createMediaStreamDestination();
    taps.set(context, tap);
    outputs++;
    show(tap.stream, 'output');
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
