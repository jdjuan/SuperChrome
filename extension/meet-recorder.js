(() => {
 if (globalThis.__superChromeMeetRecorder) return;
 globalThis.__superChromeMeetRecorder = true;
 // Records Google Meet and Zoom (web) calls when "Record my Meet calls" is on. Your microphone and the audio Meet plays
 // from everyone else are mixed into one recording, sent to SuperChrome's background in 30-second pieces:
 //  - "part" restarts every 30 seconds (and when you ask about the call), so the call is transcribed while it goes on (and Call Coach stays current);
 //  - "full" runs the whole session, so the final transcript can tell the speakers apart consistently.
 // Your microphone's activity is noted per second so the transcript knows which speaker is you,
 // and so is who Meet shows as talking, so the transcript can use everyone's real name.
 // With "Screenshots" on, a few pictures of the whole call as it shows on screen (the shared screen and everyone's
 // video, each where it sits) are taken: 2 minutes in, then every 15 minutes, at most 5 per call.
 const SHOT_FIRST_MS = 2 * 60 * 1000, SHOT_EVERY_MS = 15 * 60 * 1000, SHOT_MAX = 5, SHOT_WIDTH = 1600, SHOT_BACKGROUND = '#202124';
 // Live parts are 30 seconds, so the transcript is never far behind. Asking about the call sends the part so far at
 // once (FLUSH_MIN_MS keeps tiny parts away): the answer then covers what was said seconds ago.
 const FLUSH_MIN_MS = 3000;
 const SLICE_MS = 30 * 1000, PART_MS = 30 * 1000, TICK_MS = 2000, VOICE_LEVEL = 0.012, OTHERS_MS = 45 * 1000;
 const MIME = ['audio/webm;codecs=opus', 'audio/webm'].find(type => globalThis.MediaRecorder?.isTypeSupported?.(type)) || '';
 let enabled = false, shotsOn = true, call = null, skippedCode = '', ui = null, watchedCallId = '';

 const site = globalThis.SuperChromeCallSite; // call-site.js: Google Meet or Zoom
 const meetingCode = site.code, inCall = site.inCall, micMuted = site.micMuted, talking = site.talking, title = site.title;
 const clock = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

 function send(message) {
  return new Promise(resolve => {
   try { chrome.runtime.sendMessage(message, reply => { void chrome.runtime.lastError; resolve(reply); }); }
   catch { resolve(null); } // SuperChrome was reloaded or updated; this page needs a refresh
  });
 }
 const base64 = blob => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
 });

 // ---- on-page UI: one small bar at the top while recording, one card after the call ------------------
 // The bar: Recording, the time, Ask (Call Coach: ask the AI about the call; suggested questions show under the bar),
 // Freeze and Loop (Google Meet: meet-freeze.js), Hide and Discard. There is no Stop: the recording ends with the call.
 function makeUI() {
  const host = document.createElement('superchrome-meet-recorder');
  host.style.cssText = 'position:fixed;inset:0 auto auto 0;width:0;height:0;z-index:2147483647;';
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `
   .pill,.card{position:fixed;display:flex;align-items:center;gap:8px;border:1px solid var(--sc-border,#bdc8da);font:600 12px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;box-shadow:0 6px 20px #0004}
   .pill{top:12px;left:50%;transform:translateX(-50%);gap:4px;padding:4px 4px 4px 12px;border-radius:999px;white-space:nowrap}
   .pill .time{margin:0 4px 0 2px}
   .ask{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--sc-accent,#294cc7);background:transparent;color:var(--sc-accent,#294cc7)}
   .ask:hover,.ask[aria-expanded=true]{background:var(--sc-accent,#294cc7);color:var(--sc-surface,#fff)}
   .ask svg{width:13px;height:13px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
   .freeze[aria-pressed=true]{background:var(--sc-accent,#294cc7);color:var(--sc-surface,#fff);border-color:var(--sc-accent,#294cc7)}
   .frozen{margin:0 6px;color:var(--sc-accent,#294cc7)}
   .card{right:16px;bottom:96px;flex-direction:column;align-items:stretch;gap:8px;width:280px;padding:14px;border-radius:14px;color:var(--sc-text,#182238);background:var(--sc-surface,#fff)}
   .dot{width:9px;height:9px;border-radius:50%;background:#d93025;flex:none}
   @media (prefers-reduced-motion:no-preference){.dot{animation:pulse 1.6s ease-in-out infinite}@keyframes pulse{50%{opacity:.35}}}
   .time{font-variant-numeric:tabular-nums;color:var(--sc-muted,#526078);font-weight:600}
   button{font:inherit;font-size:11.5px;padding:5px 10px;border-radius:999px;cursor:pointer;margin:0}
   .quiet{background:transparent;border-color:transparent;color:var(--sc-muted,#526078)}
   .quiet:hover{background:var(--sc-button,#edf1f8);color:var(--sc-text,#182238)}
   .card strong{font-size:13px}.card p{margin:0;font-weight:500;color:var(--sc-muted,#526078)}
   .track{height:6px;border-radius:999px;background:var(--sc-button,#edf1f8);overflow:hidden}
   .track i{display:block;height:100%;width:0;background:var(--sc-accent,#294cc7);transition:width .6s}
   .row{display:flex;gap:6px;justify-content:flex-end}
   .primary{background:var(--sc-accent,#294cc7);color:var(--sc-surface,#fff);border-color:var(--sc-accent,#294cc7)}
   [hidden]{display:none!important}`;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
  // Recording pill
  const pill = el('div', 'pill'); pill.setAttribute('role', 'status');
  const label = el('span', '', 'Recording'), time = el('span', 'time', '0:00');
  const ask = el('button', 'ask'), hide = el('button', 'quiet', 'Hide'), skip = el('button', 'quiet', 'Discard');
  // Built node by node: Meet's pages refuse HTML strings (Trusted Types).
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  icon.setAttribute('viewBox', '0 0 24 24'); icon.setAttribute('aria-hidden', 'true'); path.setAttribute('d', 'M21 12a8 8 0 01-11.6 7.1L4 20l1.1-4.6A8 8 0 1121 12z'); icon.append(path);
  ask.append(icon, el('span', '', 'Ask')); ask.hidden = true; ask.setAttribute('aria-expanded', 'false');
  ask.title = 'Ask the AI about this call. It answers from what was said so far.';
  hide.title = 'Hide this bar and Call Coach, for example while sharing your screen. Recording continues. Show it again from the SuperChrome icon.';
  skip.title = "Stop recording and delete this call's recording";
  // Freeze and Loop: everyone sees a still of you, or ten seconds of you on repeat, until you go live.
  const freezer = globalThis.SuperChromeMeetFreeze, instead = el('span', 'frozen', '');
  const freeze = el('button', 'quiet freeze', 'Freeze'), loop = el('button', 'quiet freeze', 'Loop'), live = el('button', 'quiet freeze', 'Go live');
  freeze.title = `Everyone sees a still of you until you go live (${freezer?.keys.freeze}). Your microphone is not changed.`;
  loop.title = `Records 10 seconds of you, then everyone sees them on repeat until you go live (${freezer?.keys.loop}). Your microphone is not changed.`;
  const showFreeze = () => {
   const mode = freezer?.mode() || '', left = freezer?.left() || 0, busy = !!mode || !!left;
   freeze.hidden = loop.hidden = busy || !freezer?.available(); instead.hidden = live.hidden = !busy;
   instead.textContent = left ? `Loop in ${left}s` : mode === 'loop' ? 'You are on loop' : 'You look frozen';
   live.textContent = left ? 'Cancel' : 'Go live'; live.setAttribute('aria-pressed', String(!!mode));
  };
  freeze.addEventListener('click', () => freezer?.toggle('freeze')); loop.addEventListener('click', () => freezer?.toggle('loop')); live.addEventListener('click', () => freezer?.toggle());
  freezer?.onChange(showFreeze); showFreeze();
  pill.append(el('i', 'dot'), label, time, ask, instead, live, freeze, loop, hide, skip);
  // After-call card
  const card = el('div', 'card'); card.setAttribute('role', 'status');
  const cardTitle = el('strong'), cardText = el('p'), bar = el('div', 'track'), fill = el('i');
  bar.append(fill);
  const view = el('button', 'primary', 'View transcript'), close = el('button', 'quiet', 'Close');
  const row = el('div', 'row'); row.append(close, view);
  card.append(cardTitle, cardText, bar, row);
  pill.hidden = card.hidden = true;
  shadow.append(style, pill, card);
  (document.body || document.documentElement).append(host);
  globalThis.SuperChromeTheme?.attach(host, shadow);
  // Colors follow what Meet paints at the top of the page, light or dark, whatever the system theme is.
  const retheme = () => globalThis.SuperChromeTheme?.apply(host, globalThis.SuperChromeTheme.at?.(Math.round(innerWidth / 2), 3, host));
  retheme();
  const hold = () => { skippedCode = meetingCode(); send({ type: 'meetSkip', code: skippedCode }); };
  skip.addEventListener('click', () => { hold(); finish(true); });
  const coach = () => globalThis.SuperChromeMeetCoach;
  ask.addEventListener('click', () => { ask.setAttribute('aria-expanded', String(!!coach()?.toggleAsk())); });
  hide.addEventListener('click', () => { pill.hidden = true; if (call) call.barHidden = true; coach()?.setHidden(true); });
  close.addEventListener('click', () => { card.hidden = true; watchedCallId = ''; });
  view.addEventListener('click', () => { send({ type: 'openCall', callId: card.dataset.callId }); card.hidden = true; watchedCallId = ''; });
  return {
   recording(resumed) { label.textContent = resumed ? 'Recording again (same transcript)' : 'Recording'; label.title = ''; pill.hidden = !!call?.barHidden; card.hidden = true; },
   // Shown when nobody else's audio reaches the recording, so a one-sided transcript never comes as a surprise.
   micOnly() { label.textContent = 'Recording only your microphone'; label.title = `SuperChrome can't hear the other people in this call. Reload the ${site.name} tab to fix it.`; pill.hidden = false; if (call) call.barHidden = false; }, // Call Coach stays hidden: what it shows may be private
   tick(ms) { time.textContent = clock(ms); showFreeze(); ask.hidden = !coach()?.canAsk?.(); ask.setAttribute('aria-expanded', String(!!coach()?.askOpen?.())); },
   theme: retheme,
   showPill() { if (call) { call.barHidden = false; pill.hidden = false; coach()?.setHidden(false); } },
   stopped() { pill.hidden = true; },
   bar() { return !call || call.ending ? '' : pill.hidden ? 'hidden' : 'shown'; },
   progress(p) {
    card.dataset.callId = p.callId;
    card.hidden = false;
    if (p.status === 'transcribing') {
     cardTitle.textContent = 'Transcribing your call';
     cardText.textContent = p.waiting ? 'Your internet connection dropped. SuperChrome keeps trying.' : p.etaMs > 4000 ? `About ${Math.max(1, Math.round(p.etaMs / 1000 / 10) * 10)} seconds left. You can close this tab; SuperChrome keeps going.` : 'Almost done…';
     bar.hidden = false; fill.style.width = (p.percent || 5) + '%'; view.hidden = true;
    } else if (p.status === 'ready') {
     cardTitle.textContent = 'Transcript ready'; cardText.textContent = p.title || `${site.name} call`;
     bar.hidden = true; view.hidden = false;
    } else if (p.status === 'error') {
     cardTitle.textContent = 'Transcript needs attention'; cardText.textContent = p.error || 'Part of the call could not be transcribed.';
     bar.hidden = true; view.hidden = false;
    }
   }
  };
 }

 // ---- recording ---------------------------------------------------------------------------------
 function recorder(stream, name, onPiece) {
  const state = { name, seg: 0, recorder: null, queue: Promise.resolve(), voicedMs: 0 };
  state.start = (seg, startMs) => {
   state.seg = seg;
   const rec = new MediaRecorder(stream, { mimeType: MIME, audioBitsPerSecond: 24000 });
   let n = 0;
   rec.ondataavailable = event => {
    if (!event.data?.size) return;
    const piece = { track: name, seg, n: n++, startMs, final: rec.state === 'inactive', voicedMs: state.voicedMs };
    state.voicedMs = 0;
    state.queue = state.queue.then(async () => onPiece(piece, event.data)).catch(() => {});
   };
   rec.start(SLICE_MS);
   state.recorder = rec;
  };
  state.stop = () => new Promise(resolve => {
   const rec = state.recorder;
   if (!rec || rec.state === 'inactive') return resolve();
   rec.addEventListener('stop', () => setTimeout(resolve, 0), { once: true });
   rec.stop();
  });
  return state;
 }

 async function start() {
  const code = meetingCode();
  const reply = await send({ type: 'meetStart', title: title(), code, site: site.id });
  if (reply?.skipped) { skippedCode = code; return; }
  if (!reply?.ok || !inCall() || call) return;
  const offsetMs = Number(reply.offsetMs) || 0;
  const ctx = new AudioContext();
  ctx.resume().catch(() => {}); // Chrome may hold audio until the page was clicked; the watcher retries below
  const mix = ctx.createMediaStreamDestination();
  const mixLevel = ctx.createAnalyser(), micLevel = ctx.createAnalyser(), othersLevel = ctx.createAnalyser();
  mixLevel.fftSize = micLevel.fftSize = othersLevel.fftSize = 1024;
  const micGain = ctx.createGain(), others = ctx.createGain();
  micGain.gain.value = micMuted() ? 0 : 1; // muted from the first moment, not only from the next check
  micGain.connect(mix); micGain.connect(micLevel); micGain.connect(mixLevel);
  others.connect(mix); others.connect(mixLevel); others.connect(othersLevel);
  let mic = null;
  try {
   // Meet already has microphone access on this page, so this asks for nothing new.
   mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
   ctx.createMediaStreamSource(mic).connect(micGain);
  } catch { /* no microphone: the others are still recorded */ }
  ui ??= makeUI();
  const id = reply.callId;
  call = { id, code, ctx, mic, micGain, others, sources: new Map(), heardOthers: false, startedAt: Date.now() - offsetMs, joinedAt: Date.now(), micSeconds: new Set(), speech: new Map(), people: new Set(), selfName: '', sawSilent: false, barHidden: false, warned: false };
  watchedCallId = id;
  const onPiece = async (piece, blob) => {
   const mine = piece.track === 'part' && call?.id === id;
   const micSeconds = mine ? [...call.micSeconds] : [];
   const speech = mine ? Object.fromEntries([...call.speech].map(([name, secs]) => [name, [...secs]])) : {};
   if (mine) { call.micSeconds.clear(); call.speech.clear(); }
   return send({ type: 'meetPiece', callId: id, ...piece, micSeconds, speech, people: mine ? [...call.people] : [], selfName: mine ? call.selfName : '', mime: MIME || blob.type, data: await base64(blob) });
  };
  call.part = recorder(mix.stream, 'part', onPiece);
  call.full = recorder(mix.stream, 'full', onPiece);
  // Measure speech four times a second: on the mix (to skip silent parts) and on your microphone (to find you).
  const mixData = new Float32Array(1024), micData = new Float32Array(1024), othersData = new Float32Array(1024);
  const rms = (analyser, data) => { analyser.getFloatTimeDomainData(data); let sum = 0; for (const v of data) sum += v * v; return Math.sqrt(sum / data.length); };
  call.meter = setInterval(() => {
   if (!call) return;
   if (rms(mixLevel, mixData) > VOICE_LEVEL) { call.part.voicedMs += 250; call.full.voicedMs += 250; }
   const second = Math.floor((Date.now() - call.startedAt) / 1000);
   if (!micMuted() && rms(micLevel, micData) > VOICE_LEVEL) call.micSeconds.add(second);
   for (const name of talking(call)) { if (!call.speech.has(name)) call.speech.set(name, new Set()); call.speech.get(name).add(second); }
   ui.tick(Date.now() - call.startedAt);
   if (!call.heardOthers && rms(othersLevel, othersData) > VOICE_LEVEL) call.heardOthers = true;
   // Others are in the call but not a sound of theirs has reached the recording: say so while it can still be fixed.
   if (!call.warned && !call.heardOthers && Date.now() - call.joinedAt > OTHERS_MS && othersPresent()) { call.warned = true; ui.micOnly(); }
  }, 250);
  attachRemoteAudio();
  call.part.start(Number(reply.seg) || 0, offsetMs);
  call.full.start(Number(reply.session) || 0, offsetMs);
  call.partAt = Date.now();
  call.rotate = setInterval(rotate, PART_MS);
  // At most SHOT_MAX per call, counting what was taken before a reconnect.
  call.shots = Number(reply.shots) || 0;
  if (call.shots < SHOT_MAX) call.shotTimer = setTimeout(function next() { if (!call || call.id !== id) return; screenshot(); if (call.shots < SHOT_MAX) call.shotTimer = setTimeout(next, SHOT_EVERY_MS); }, SHOT_FIRST_MS);
  ui.recording(reply.resumed);
  globalThis.SuperChromeMeetCoach?.start({ callId: id, startedAt: call.startedAt, hidden: call.barHidden }); // Call Coach, under the bar
 }

 const othersPresent = site.othersPresent;

 // The other people's audio, from the hidden <audio> elements meet-audio-tap.js keeps in the page.
 // What Meet plays to your speakers ("output") is exactly what you hear, so once there is one it is the only
 // source; incoming call tracks and any <audio> element Meet itself uses are the fallback. Each track mixes in once.
 function attachRemoteAudio() {
  if (!call) return;
  const elements = [...document.querySelectorAll('audio')];
  const outputs = elements.filter(element => element.dataset.superchromeRemote === 'output');
  if (outputs.length) for (const [id, source] of call.sources) if (!source.output) { try { source.node.disconnect(); } catch { /* already gone */ } call.sources.delete(id); }
  for (const element of outputs.length ? outputs : elements) {
   const stream = element.srcObject;
   if (!stream || typeof stream.getAudioTracks !== 'function') continue;
   for (const track of stream.getAudioTracks()) {
    if (call.sources.has(track.id) || track.readyState !== 'live') continue;
    try {
     const node = call.ctx.createMediaStreamSource(new MediaStream([track]));
     node.connect(call.others);
     call.sources.set(track.id, { node, output: element.dataset.superchromeRemote === 'output' });
    } catch { /* skip that track */ }
   }
  }
 }

 // A picture of the whole call as it shows on screen: every video Meet shows (the shared screen, the people's tiles,
 // your own camera) drawn where it sits, so everyone is in it. Zoom draws its videos and shared screens on canvases,
 // so there those count too. Meet's videos are live streams from the call, so they can be drawn even while the tab is
 // in the background; the page itself (names, buttons) is not part of the picture.
 async function screenshot() {
  if (!shotsOn || !call || call.ending) return;
  const W = innerWidth, H = innerHeight;
  const shown = element => {
   const r = element.getBoundingClientRect(), style = getComputedStyle(element);
   const x = Math.max(0, r.left), y = Math.max(0, r.top), w = Math.min(W, r.right) - x, h = Math.min(H, r.bottom) - y;
   return w >= 40 && h >= 40 && style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0.05 ? { element, r, fit: style.objectFit } : null;
  };
  const videos = [...document.querySelectorAll('video')].filter(v => v.videoWidth && v.readyState >= 2);
  const canvases = site.id === 'zoom' ? [...document.querySelectorAll('canvas')].filter(c => c.width >= 160 && c.height >= 90) : [];
  // The biggest first, so a small tile over a big one (your own camera over a shared screen) stays on top.
  const media = [...videos, ...canvases].map(shown).filter(Boolean).sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height);
  if (!media.length) return; // everyone's camera is off and nothing is shared
  // Cropped to the part of the window that has video in it, with a small margin.
  const pad = 8, left = Math.max(0, Math.min(...media.map(m => m.r.left)) - pad), top = Math.max(0, Math.min(...media.map(m => m.r.top)) - pad);
  const right = Math.min(W, Math.max(...media.map(m => m.r.right)) + pad), bottom = Math.min(H, Math.max(...media.map(m => m.r.bottom)) + pad);
  const scale = Math.min(1, SHOT_WIDTH / (right - left)), canvas = document.createElement('canvas');
  canvas.width = Math.round((right - left) * scale); canvas.height = Math.round((bottom - top) * scale);
  const g = canvas.getContext('2d');
  g.fillStyle = SHOT_BACKGROUND; g.fillRect(0, 0, canvas.width, canvas.height);
  let drawn = 0;
  for (const { element, r, fit } of media) {
   const sw = element.videoWidth || element.width, sh = element.videoHeight || element.height;
   // Like the page shows it: "contain" fits the whole picture in the box (a shared screen), "cover" fills the box and
   // crops what is outside it (a person's tile).
   const box = { x: (r.left - left) * scale, y: (r.top - top) * scale, w: r.width * scale, h: r.height * scale };
   const k = fit === 'contain' || fit === 'scale-down' ? Math.min(box.w / sw, box.h / sh) : fit === 'fill' ? null : Math.max(box.w / sw, box.h / sh);
   const dw = k ? sw * k : box.w, dh = k ? sh * k : box.h;
   g.save(); g.beginPath(); g.rect(box.x, box.y, box.w, box.h); g.clip();
   try { g.drawImage(element, box.x + (box.w - dw) / 2, box.y + (box.h - dh) / 2, dw, dh); drawn++; } catch { /* that one can not be drawn */ }
   g.restore();
  }
  if (!drawn) return;
  call.shots = (call.shots || 0) + 1;
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  if (blob && call) await send({ type: 'meetShot', callId: call.id, t: Date.now() - call.startedAt, data: await base64(blob) });
 }

 async function rotate() {
  const current = call;
  if (!current || current.ending) return;
  if (current.rotating) return current.rotating;
  current.rotating = (async () => {
   const next = current.part.seg + 1, startMs = Date.now() - current.startedAt;
   await current.part.stop();
   if (!current.ending) { current.part.start(next, startMs); current.partAt = Date.now(); }
  })().finally(() => { current.rotating = null; });
  return current.rotating;
 }
 // Ask about the call: end the live part now and wait until the background has it, so it can be transcribed first.
 // Questions asked together share one flush.
 function flush() {
  const current = call;
  if (!current || current.ending) return Promise.resolve();
  current.flushing ??= (async () => {
   if (Date.now() - current.partAt >= FLUSH_MIN_MS) {
    clearInterval(current.rotate);
    try { await rotate(); } finally { if (!current.ending) current.rotate = setInterval(rotate, PART_MS); }
   } else if (current.rotating) await current.rotating;
   await current.part.queue; // also a part still on its way from the last rotation
  })().finally(() => { current.flushing = null; });
  return current.flushing;
 }
 globalThis.SuperChromeMeetRecorder = { flush, bar: () => ui?.bar() || '' };

 async function finish(discard = false) {
  const current = call;
  if (!current || current.ending) return;
  current.ending = true;
  clearInterval(current.rotate);
  clearTimeout(current.shotTimer);
  await current.rotating?.catch(() => {}); // a part ending right now reaches the background before the end
  ui?.stopped();
  globalThis.SuperChromeMeetCoach?.stop();
  await Promise.all([current.part.stop(), current.full.stop()]);
  await Promise.all([current.part.queue, current.full.queue]); // the last pieces reach the background first
  clearInterval(current.meter);
  call = null;
  current.mic?.getTracks().forEach(track => track.stop());
  current.ctx.close().catch(() => {});
  if (discard) { watchedCallId = ''; await send({ type: 'meetDiscard', callId: current.id }); }
  else await send({ type: 'meetEnd', callId: current.id });
 }

 // ---- background messages: progress after the call, and "show the bar" from the popup --------------
 chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type === 'meetProgress' && message.callId === watchedCallId && message.status !== 'recording') { ui ??= makeUI(); ui.progress(message); }
  if (message?.type === 'meetShowBar') { ui?.showPill(); respond({ ok: !!call }); }
  if (message?.type === 'meetStatus') respond({ recording: !!call && !call.ending, hidden: !!call?.barHidden, elapsedMs: call ? Date.now() - call.startedAt : 0 });
 });

 // ---- watch the page ----------------------------------------------------------------------------
 let busy = false;
 async function tick() {
  if (busy) return;
  busy = true;
  try {
   if (call?.ending) return;
   if (call) {
    call.micGain.gain.value = micMuted() ? 0 : 1; // never record you while you are muted in Meet
    if (call.ctx.state === 'suspended') call.ctx.resume().catch(() => {});
    ui?.theme();
    attachRemoteAudio();
    if (!inCall() || meetingCode() !== call.code || !enabled) await finish();
   } else if (enabled && inCall() && meetingCode() !== skippedCode && MIME) await start();
  } finally { busy = false; }
 }
 chrome.storage.local.get({ meetRecord: false, meetShots: true }).then(s => { enabled = s.meetRecord === true; shotsOn = s.meetShots !== false; });
 chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.meetRecord) enabled = changes.meetRecord.newValue === true;
  if (changes.meetShots) shotsOn = changes.meetShots.newValue !== false;
 });
 setInterval(tick, TICK_MS);
 // Closing the tab: send what is already recorded. The background finishes the call when the tab is gone.
 addEventListener('pagehide', () => { if (call) for (const r of [call.part, call.full]) try { r.recorder?.requestData(); } catch { /* closing */ } });
})();
