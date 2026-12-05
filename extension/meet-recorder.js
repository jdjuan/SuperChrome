(() => {
 if (globalThis.__superChromeMeetRecorder) return;
 globalThis.__superChromeMeetRecorder = true;
 // Records Google Meet calls when "Record my Meet calls" is on. Your microphone and the audio Meet plays
 // from everyone else are mixed into one recording, sent to SuperChrome's background in 30-second pieces:
 //  - "part" restarts every 2 minutes, so the call is transcribed while it goes on (and suggestions stay current);
 //  - "full" runs the whole session, so the final transcript can tell the speakers apart consistently.
 // Your microphone's activity is noted per second so the transcript knows which speaker is you,
 // and so is who Meet shows as talking, so the transcript can use everyone's real name.
 // With "Screenshots every 5 minutes" on, a picture of Meet's main video (a shared screen or the person
 // on the big tile) is taken 1 minute in and then every 5 minutes.
 const SHOT_FIRST_MS = 60 * 1000, SHOT_EVERY_MS = 5 * 60 * 1000, SHOT_WIDTH = 1600;
 const SLICE_MS = 30 * 1000, PART_MS = 2 * 60 * 1000, TICK_MS = 2000, VOICE_LEVEL = 0.012, OTHERS_MS = 45 * 1000;
 const MIME = ['audio/webm;codecs=opus', 'audio/webm'].find(type => globalThis.MediaRecorder?.isTypeSupported?.(type)) || '';
 let enabled = false, shotsOn = true, call = null, skippedCode = '', ui = null, watchedCallId = '';

 const meetingCode = () => location.pathname.match(/^\/([a-z]{3,4}-[a-z]{4}-[a-z]{3,4})(?:$|[/?])/i)?.[1] || '';
 // The red hang-up button only exists while you are inside a call. jsname is stable across languages.
 const leaveButton = () => document.querySelector('[jsname="CQylAd"], button[aria-label*="leave call" i], button[aria-label*="salir de la llamada" i], button[aria-label*="abandonar la llamada" i], button[aria-label*="anruf verlassen" i]');
 const inCall = () => !!meetingCode() && !!leaveButton();
 const micMuted = () => document.querySelector('button[data-is-muted][aria-label*="micr" i], button[data-is-muted][aria-label*="mikro" i]')?.getAttribute('data-is-muted') === 'true';
 // Each participant tile shows the person's name and a sound indicator that animates while they talk
 // (class gjg47c while silent). Only trusted once that silent state has been seen, so a Meet redesign
 // can never mark everyone as talking all the time; names then fall back to "Speaker 1", "Speaker 2"…
 const SILENT = 'gjg47c';
 function talking(state) {
  const names = new Set();
  for (const tile of document.querySelectorAll('[data-participant-id]')) {
   // "Ana Pérez (Presentation)" is Ana's shared screen.
   const wave = tile.querySelector('[jsname="QgSmzd"]'), name = tile.querySelector('span.notranslate')?.textContent.replace(/\s*\([^)]*\)\s*$/, '').trim().slice(0, 60);
   if (name) state.people.add(name);
   // Only your own tile has "Backgrounds and effects" and "Reframe"; their icon names are the same in every language.
   if (name && [...tile.querySelectorAll('i')].some(i => /^(visual_effects|frame_person)$/.test(i.textContent.trim()))) state.selfName = name;
   if (!wave || !name) continue;
   if (wave.classList.contains(SILENT)) state.sawSilent = true;
   else names.add(name);
  }
  return state.sawSilent ? names : new Set();
 }
 const title = () => document.title.replace(/^\s*(google\s+)?meet\s*[-–—:]\s*/i, '').trim() || meetingCode();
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

 // ---- on-page UI: one small pill at the top while recording, one card after the call ---------------
 function makeUI() {
  const host = document.createElement('superchrome-meet-recorder');
  host.style.cssText = 'position:fixed;inset:0 auto auto 0;width:0;height:0;z-index:2147483647;';
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `
   .pill,.card{position:fixed;display:flex;align-items:center;gap:8px;border:1px solid var(--sc-border,#bdc8da);font:600 12px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;box-shadow:0 6px 20px #0004}
   .pill{top:12px;left:50%;transform:translateX(-50%);padding:5px 6px 5px 12px;border-radius:999px;white-space:nowrap}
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
   .tip{position:fixed;left:16px;bottom:96px;width:300px;padding:10px 12px 12px;border-radius:14px;color:var(--sc-text,#182238);background:var(--sc-surface,#fff);flex-direction:column;align-items:stretch;gap:4px}
   .tip header{display:flex;align-items:center;gap:6px}.tip .kind{font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--sc-accent,#294cc7)}
   .tip header button{margin-left:auto}.tip header button+button{margin-left:0}.tip .text{font-size:13.5px;font-weight:650;line-height:1.4}
   .tip .why{margin:0;font-weight:500;color:var(--sc-muted,#526078)}
   [hidden]{display:none!important}`;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
  // Recording pill
  const pill = el('div', 'pill'); pill.setAttribute('role', 'status');
  const label = el('span', '', 'Recording'), time = el('span', 'time', '0:00');
  const hide = el('button', 'quiet', 'Hide'), stop = el('button', '', 'Stop'), skip = el('button', 'quiet', "Don't record");
  hide.title = 'Hide this bar, for example while sharing your screen. Recording continues. Show it again from the SuperChrome icon.';
  skip.title = "Stop and delete this call's recording";
  pill.append(el('i', 'dot'), label, time, stop, hide, skip);
  // After-call card
  const card = el('div', 'card'); card.setAttribute('role', 'status');
  const cardTitle = el('strong'), cardText = el('p'), bar = el('div', 'track'), fill = el('i');
  bar.append(fill);
  const view = el('button', 'primary', 'View transcript'), close = el('button', 'quiet', 'Close');
  const row = el('div', 'row'); row.append(close, view);
  card.append(cardTitle, cardText, bar, row);
  // Suggestion card: one quiet line, closes with ✕ or Esc and fades away by itself.
  const tip = el('div', 'card tip'); tip.setAttribute('role', 'status'); tip.setAttribute('aria-live', 'polite');
  const tipKind = el('span', 'kind'), whyButton = el('button', 'quiet', 'Why?'), tipClose = el('button', 'quiet', '✕');
  tipClose.setAttribute('aria-label', 'Dismiss suggestion'); tipClose.title = 'Dismiss (Esc)';
  const tipHead = el('header'); tipHead.append(tipKind, whyButton, tipClose);
  const tipText = el('div', 'text'), tipWhy = el('p', 'why');
  tip.append(tipHead, tipText, tipWhy);
  let tipTimer = 0;
  const hideTip = () => { tip.hidden = true; clearTimeout(tipTimer); };
  const fadeTip = () => { clearTimeout(tipTimer); tipTimer = setTimeout(() => { if (!tip.matches(':hover')) hideTip(); else fadeTip(); }, 60000); };
  tipClose.addEventListener('click', hideTip);
  whyButton.addEventListener('click', () => { tipWhy.hidden = !tipWhy.hidden; fadeTip(); });
  addEventListener('keydown', event => { if (event.key === 'Escape' && !tip.hidden) hideTip(); }, true);
  pill.hidden = card.hidden = tip.hidden = true;
  shadow.append(style, pill, card, tip);
  (document.body || document.documentElement).append(host);
  globalThis.SuperChromeTheme?.attach(host, shadow); // colors follow Meet's background, light or dark
  const hold = () => { skippedCode = meetingCode(); send({ type: 'meetSkip', code: skippedCode }); };
  stop.addEventListener('click', () => { hold(); finish(); });
  skip.addEventListener('click', () => { hold(); finish(true); });
  hide.addEventListener('click', () => { pill.hidden = true; if (call) call.barHidden = true; });
  close.addEventListener('click', () => { card.hidden = true; watchedCallId = ''; });
  view.addEventListener('click', () => { send({ type: 'openCall', callId: card.dataset.callId }); card.hidden = true; watchedCallId = ''; });
  return {
   recording(resumed) { label.textContent = resumed ? 'Recording again (same transcript)' : 'Recording'; label.title = ''; pill.hidden = !!call?.barHidden; card.hidden = true; },
   // Shown when nobody else's audio reaches the recording, so a one-sided transcript never comes as a surprise.
   micOnly() { label.textContent = 'Recording only your microphone'; label.title = "SuperChrome can't hear the other people in this call. Reload the Meet tab to fix it."; pill.hidden = false; if (call) call.barHidden = false; },
   tick(ms) { time.textContent = clock(ms); },
   suggest(s) {
    tipKind.textContent = { ask: 'Ask', clarify: 'Clarify', mention: 'Mention', confirm: 'Confirm' }[s.kind] || 'Suggestion';
    tipText.textContent = s.text; tipWhy.textContent = s.why || ''; tipWhy.hidden = true; whyButton.hidden = !s.why;
    tip.hidden = false; fadeTip();
   },
   showPill() { if (call) { call.barHidden = false; pill.hidden = false; } },
   stopped() { pill.hidden = true; hideTip(); },
   progress(p) {
    card.dataset.callId = p.callId;
    card.hidden = false;
    if (p.status === 'transcribing') {
     cardTitle.textContent = 'Transcribing your call';
     cardText.textContent = p.etaMs > 4000 ? `About ${Math.max(1, Math.round(p.etaMs / 1000 / 10) * 10)} seconds left. You can close this tab; SuperChrome keeps going.` : 'Almost done…';
     bar.hidden = false; fill.style.width = (p.percent || 5) + '%'; view.hidden = true;
    } else if (p.status === 'ready') {
     cardTitle.textContent = 'Transcript ready'; cardText.textContent = p.title || 'Google Meet call';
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
  const reply = await send({ type: 'meetStart', title: title(), code });
  if (reply?.skipped) { skippedCode = code; return; }
  if (!reply?.ok || !inCall() || call) return;
  const offsetMs = Number(reply.offsetMs) || 0;
  const ctx = new AudioContext();
  ctx.resume().catch(() => {}); // Chrome may hold audio until the page was clicked; the watcher retries below
  const mix = ctx.createMediaStreamDestination();
  const mixLevel = ctx.createAnalyser(), micLevel = ctx.createAnalyser(), othersLevel = ctx.createAnalyser();
  mixLevel.fftSize = micLevel.fftSize = othersLevel.fftSize = 1024;
  const micGain = ctx.createGain(), others = ctx.createGain();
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
  call.rotate = setInterval(rotate, PART_MS);
  call.shotTimer = setTimeout(function next() { if (!call || call.id !== id) return; screenshot(); call.shotTimer = setTimeout(next, SHOT_EVERY_MS); }, SHOT_FIRST_MS);
  ui.recording(reply.resumed);
 }

 // Someone else is in the call: Meet shows more than one participant tile.
 const othersPresent = () => document.querySelectorAll('[data-participant-id]').length > 1;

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

 // The biggest playing video on the page is what Meet shows in the middle: a shared screen, or the main tile.
 // Meet's videos are live streams from the call, so they can be drawn even while the tab is in the background.
 async function screenshot() {
  if (!shotsOn || !call || call.ending) return;
  const video = [...document.querySelectorAll('video')]
   .filter(v => v.videoWidth && v.readyState >= 2 && !v.paused)
   .map(v => { const r = v.getBoundingClientRect(); return { v, area: r.width * r.height }; })
   .sort((a, b) => b.area - a.area)[0]?.v;
  if (!video) return; // everyone's camera is off and nothing is shared
  const scale = Math.min(1, SHOT_WIDTH / video.videoWidth), canvas = document.createElement('canvas');
  canvas.width = Math.round(video.videoWidth * scale); canvas.height = Math.round(video.videoHeight * scale);
  try { canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height); } catch { return; }
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  if (blob && call) await send({ type: 'meetShot', callId: call.id, t: Date.now() - call.startedAt, data: await base64(blob) });
 }

 async function rotate() {
  const current = call;
  if (!current || current.ending) return;
  const next = current.part.seg + 1, startMs = Date.now() - current.startedAt;
  await current.part.stop();
  if (!current.ending) current.part.start(next, startMs);
 }

 async function finish(discard = false) {
  const current = call;
  if (!current || current.ending) return;
  current.ending = true;
  clearInterval(current.rotate);
  clearTimeout(current.shotTimer);
  ui?.stopped();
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
  if (message?.type === 'meetSuggestion' && call && message.callId === call.id && !call.ending) ui?.suggest(message);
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
