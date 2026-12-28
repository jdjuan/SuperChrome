(() => {
 if (globalThis.__superChromeMeetRecorder) return;
 globalThis.__superChromeMeetRecorder = true;
 // Records Google Meet and Zoom (web) calls when "Record my Meet calls" is on. Your microphone and the audio Meet plays
 // from everyone else are mixed into one recording, sent to SuperChrome's background in 30-second pieces:
 //  - "part" restarts every 30 seconds (and when you ask about the call), so the call is transcribed while it goes on (and Call Coach stays current);
 //  - "full" runs the whole session, so the final transcript can tell the speakers apart consistently.
 // Your microphone's activity is noted per second so the transcript knows which speaker is you,
 // and so is who Meet shows as talking, so the transcript can use everyone's real name.
 // Pictures of the call are only taken when you press the camera button.
 // Live parts are 30 seconds, so the transcript is never far behind. Asking about the call sends the part so far at
 // once (FLUSH_MIN_MS keeps tiny parts away): the answer then covers what was said seconds ago.
 const FLUSH_MIN_MS = 3000;
 const SLICE_MS = 30 * 1000, PART_MS = 30 * 1000, TICK_MS = 2000, VOICE_LEVEL = 0.012;
 // Hearing the others (hear, below). A source without voices is exactly silent, so anything above SOUND is a real sound.
 // Lost: Meet shows them talking and nothing arrives. Fixed by itself first, then said.
 const SOUND = 0.001, LOST_FIX_MS = 3000, LOST_SAY_MS = 8000, FIX_AGAIN_MS = 15000, QUIET_SAY_MS = 2 * 60 * 1000;
 const MIC_AGAIN_MS = 10000, MIC_SETTLE_MS = 700, NO_MIC_SAY_MS = 8000; // your microphone (openMic, below)
 const MIME = ['audio/webm;codecs=opus', 'audio/webm'].find(type => globalThis.MediaRecorder?.isTypeSupported?.(type)) || '';
 let enabled = false, call = null, skippedCode = '', ui = null, watchedCallId = '', barHidden = false;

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

 // ---- on-page UI: one bar at the top for the whole call, and one card after it -----------------------
 // The bar has three parts that do not depend on each other: the recording (its menu deletes it, starts it again and
 // hides the bar), Ask and the camera (they need the recording), and what everyone sees of you: Live, Freeze or Loop
 // (Google Meet: meet-freeze.js). Deleting the recording never takes the rest away. There is no plain Stop: a
 // recording ends with the call. Its menu, questions and notes open under the bar, and Call Coach moves below them.
 const HIDE_KEYS = /Mac/.test(navigator.platform) ? '⌥⇧H' : 'Alt+Shift+H';
 const ICONS = {
  ask: 'M21 12a8 8 0 01-11.6 7.1L4 20l1.1-4.6A8 8 0 1121 12z', down: 'M6 9l6 6 6-6',
  camera: 'M4 7h3l2-3h6l2 3h3a1 1 0 011 1v11a1 1 0 01-1 1H4a1 1 0 01-1-1V8a1 1 0 011-1zM15.5 13a3.5 3.5 0 11-7 0 3.5 3.5 0 017 0z'
 };
 function makeUI() {
  const host = document.createElement('superchrome-meet-recorder');
  host.style.cssText = 'position:fixed;inset:0 auto auto 0;width:0;height:0;z-index:2147483647;';
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `
   :host{--track:#e4eaf4;--on:#fff;--danger:#b3261e;--warn:#8a5300}
   :host([data-superchrome-theme=dark]){--track:#131c2d;--on:#33476b;--danger:#ffb3bf;--warn:#ffd28a}
   *{box-sizing:border-box}
   .col{position:fixed;top:10px;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:8px;width:max-content;max-width:calc(100vw - 16px);font:600 12.5px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased;color:var(--sc-text,#182238)}
   .bar,.box{border:1px solid var(--sc-border,#bdc8da);background:var(--sc-surface,#fff);box-shadow:0 6px 22px #0005}
   .bar{display:flex;align-items:center;gap:3px;padding:4px;border-radius:999px;white-space:nowrap}
   .bar[data-away]{border-color:#e0a63a;box-shadow:0 0 0 1px #e0a63a,0 6px 22px #0005}
   .col button{display:inline-flex;align-items:center;justify-content:center;gap:6px;margin:0;padding:6px 11px;border:0;border-radius:999px;background:transparent;color:var(--sc-text,#182238);font:inherit;cursor:pointer}
   .col button:hover,.col button[aria-expanded=true]{background:var(--sc-button,#edf1f8)}
   .col button:focus-visible{outline:2px solid var(--sc-accent,#294cc7);outline-offset:1px}
   .col button:disabled{background:transparent;color:var(--sc-muted,#526078);opacity:.55;cursor:default}
   svg{width:15px;height:15px;flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
   .rec svg{width:13px;height:13px}
   .dot{width:9px;height:9px;border-radius:50%;background:#e5443a;flex:none}
   .bar[data-idle] .dot{background:transparent;border:2px solid var(--sc-muted,#526078)}
   @media (prefers-reduced-motion:no-preference){.bar:not([data-idle]) .dot{animation:pulse 1.6s ease-in-out infinite}@keyframes pulse{50%{opacity:.35}}}
   .time{font-variant-numeric:tabular-nums}
   .only{color:var(--warn)}
   .sep{width:1px;height:20px;margin:0 3px;background:var(--sc-border,#bdc8da);opacity:.7}
   .seg{display:inline-flex;padding:2px;border-radius:999px;background:var(--track)}
   .col .seg button{padding:4px 11px}
   .col .seg button:hover:not(:disabled):not([data-on=away]),.col .seg button[data-on]{background:var(--on)}
   .col .seg button[data-on=away],.col .seg button[data-on=away]:hover{background:#ffd28a;color:#3a2a08;opacity:1}
   .box{border-radius:14px}
   .menu{display:grid;gap:1px;min-width:250px;padding:6px}
   .col .menu button{justify-content:space-between;gap:18px;padding:9px 11px;border-radius:9px;text-align:left}
   .menu kbd{font:inherit;font-weight:500;color:var(--sc-muted,#526078)}
   .col .danger{color:var(--danger)}
   .confirm,.card{width:320px;max-width:100%;padding:13px 14px}
   .box strong{display:block;font-size:13.5px}
   .box p{margin:3px 0 0;font-weight:500;color:var(--sc-muted,#526078)}
   .box p.yours{margin-top:9px;padding-top:9px;border-top:1px solid var(--track);color:var(--sc-text,#182238)}
   .row{display:flex;justify-content:flex-end;gap:6px;margin-top:10px}
   .col .row button{background:var(--sc-button,#edf1f8)}
   .col .row .primary{background:var(--sc-accent,#294cc7);color:var(--sc-surface,#fff)}
   .note{display:flex;align-items:center;gap:8px;max-width:420px;padding:9px 14px}
   .track{height:6px;margin-top:10px;border-radius:999px;background:var(--track);overflow:hidden}
   .track i{display:block;height:100%;width:0;background:var(--sc-accent,#294cc7);transition:width .6s}
   @media (max-width:560px){.bar .word{display:none}.col button{padding:6px 8px}.col .seg button{padding:4px 8px}.sep{margin:0}}
   [hidden]{display:none!important}`;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
  const button = (text, title, cls = '') => { const n = el('button', cls, text); n.type = 'button'; if (title) n.title = title; return n; };
  // Built node by node: Meet's pages refuse HTML strings (Trusted Types).
  const draw = name => {
   const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
   icon.setAttribute('viewBox', '0 0 24 24'); icon.setAttribute('aria-hidden', 'true'); path.setAttribute('d', ICONS[name]); icon.append(path);
   return icon;
  };
  const coach = () => globalThis.SuperChromeMeetCoach, freezer = globalThis.SuperChromeMeetFreeze;
  const col = el('div', 'col'), bar = el('div', 'bar'); bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Call Coach');

  // The recording
  const rec = button('', '', 'rec'), time = el('span', 'time', '0:00'), only = el('span', 'only', 'Only you');
  only.hidden = true;
  rec.append(el('i', 'dot'), time, only, draw('down')); rec.setAttribute('aria-haspopup', 'true');
  const menu = el('div', 'box menu'), remove = button('Stop and delete recording', '', 'danger'), record = button('Record from now'), hide = button('Hide everything', 'For example while sharing your screen. The recording continues.');
  hide.append(el('kbd', '', HIDE_KEYS)); menu.append(remove, record, hide);
  const confirm = el('div', 'box confirm'), keep = button('Keep recording'), sure = button('Delete', '', 'danger'), sureRow = el('div', 'row'); confirm.setAttribute('role', 'alertdialog'); confirm.setAttribute('aria-label', 'Delete this recording?');
  sureRow.append(keep, sure);
  confirm.append(el('strong', '', 'Delete this recording?'), el('p', '', `There will be no transcript, and Ask turns off.${freezer ? ' Freeze and Loop keep working.' : ''}`), sureRow);

  // Ask, and the camera with whether the picture was saved
  const ask = button('', '', 'ask'), shoot = button('', '', 'shot'), shotText = el('span'); let noteTimer = 0;
  ask.append(draw('ask'), el('span', 'word', 'Ask'));
  shoot.append(draw('camera'), shotText); shoot.setAttribute('aria-label', 'Take a screenshot'); shotText.setAttribute('role', 'status'); shotText.hidden = true;
  const note = el('div', 'box note'); note.setAttribute('role', 'alert'); note.hidden = true;

  // What everyone sees of you
  const seg = el('span', 'seg'), live = button('Live'), freeze = button('Freeze', `Everyone sees a still of you until you go live (${freezer?.keys.freeze}). Your microphone is not changed.`), loop = button('Loop', `Records 10 seconds of you, then everyone sees them on repeat until you go live (${freezer?.keys.loop}). Your microphone is not changed.`), segSep = el('i', 'sep');
  seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'What everyone sees of you'); seg.append(live, freeze, loop);
  const mark = (node, text, on, disabled) => { if (node.textContent !== text) node.textContent = text; if (on) node.dataset.on = on; else delete node.dataset.on; node.setAttribute('aria-pressed', String(!!on)); node.disabled = !!disabled; };
  const showFreeze = () => {
   const mode = freezer?.mode() || '', left = freezer?.left() || 0;
   seg.hidden = segSep.hidden = !mode && !left && !freezer?.available();
   mark(live, left ? 'Cancel' : mode ? 'Go live' : 'Live', !mode && !left ? 'live' : '');
   mark(freeze, mode === 'freeze' ? 'Frozen' : 'Freeze', mode === 'freeze' ? 'away' : '', left || mode === 'loop');
   mark(loop, left ? `Loop in ${left}s` : mode === 'loop' ? 'On loop' : 'Loop', left ? 'live' : mode === 'loop' ? 'away' : '', mode === 'freeze');
   bar.toggleAttribute('data-away', !!mode);
  };
  live.addEventListener('click', () => { if (freezer?.mode() || freezer?.left()) freezer.toggle(); });
  freeze.addEventListener('click', () => freezer?.toggle('freeze')); loop.addEventListener('click', () => freezer?.toggle('loop'));
  freezer?.onChange(showFreeze); showFreeze();
  bar.append(rec, el('i', 'sep'), ask, shoot, segSep, seg);

  // After-call card, in the same place
  const card = el('div', 'box card'); card.setAttribute('role', 'status');
  const cardTitle = el('strong'), cardText = el('p'), cardYours = el('p', 'yours'), track = el('div', 'track'), fill = el('i');
  track.append(fill);
  const view = button('View transcript', '', 'primary'), close = button('Close'), row = el('div', 'row');
  row.append(close, view);
  cardYours.hidden = true; card.append(cardTitle, cardText, cardYours, track, row);
  bar.hidden = card.hidden = menu.hidden = confirm.hidden = true;
  col.append(bar, menu, confirm, note, card);
  shadow.append(style, col);
  (document.body || document.documentElement).append(host);
  globalThis.SuperChromeTheme?.attach(host, shadow);
  // Colors follow what Meet paints at the top of the page, light or dark, whatever the system theme is.
  const retheme = () => globalThis.SuperChromeTheme?.apply(host, globalThis.SuperChromeTheme.at?.(Math.round(innerWidth / 2), 3, host));
  retheme();
  // Call Coach hangs under the bar: it moves down for what is open there.
  if (globalThis.ResizeObserver) new ResizeObserver(() => coach()?.setPush?.(bar.hidden ? 0 : Math.max(0, col.offsetHeight - bar.offsetHeight))).observe(col);

  const recording = () => !!call && !call.ending;
  const open = what => { menu.hidden = what !== 'menu'; confirm.hidden = what !== 'confirm'; rec.setAttribute('aria-expanded', String(!!what)); };
  const say = (text, ms) => { clearTimeout(noteTimer); note.textContent = text; note.hidden = !text; if (text && ms) noteTimer = setTimeout(() => { note.hidden = true; }, ms); };
  let shotTimer = 0;
  const showShot = text => { clearTimeout(shotTimer); shotText.textContent = text; shotText.hidden = !text; };
  function render() {
   const on = recording();
   bar.hidden = !(on || idle()) || barHidden;
   bar.toggleAttribute('data-idle', !on);
   if (!on) time.textContent = 'Not recording';
   only.hidden = !(on && call.lost);
   rec.title = !on ? 'This call is not being recorded. Click for options.' : call.lost ? 'Recording only you: SuperChrome can’t hear the others. Click for options.' : 'Recording this call. Click for options.'; rec.setAttribute('aria-label', !on ? 'Not recording. Options' : call.lost ? 'Recording only you. Options' : 'Recording. Options');
   remove.hidden = !on; record.hidden = on;
   ask.disabled = shoot.disabled = !on; ask.hidden = on && !coach()?.canAsk?.();
   ask.title = on ? 'Ask the AI about this call. It answers from what was said so far.' : 'Ask answers from the recording. Record from now to use it.';
   shoot.title = on ? 'Take a screenshot of the whole call tab. Saved to your Downloads and the transcript.' : 'Screenshots are kept with the recording. Record from now to use them.';
   ask.setAttribute('aria-expanded', String(on && !!coach()?.askOpen?.()));
   if (bar.hidden) { open(''); note.hidden = true; }
   showFreeze();
  }
  rec.addEventListener('click', () => open(menu.hidden && confirm.hidden ? 'menu' : ''));
  remove.addEventListener('click', () => { open('confirm'); keep.focus(); });
  keep.addEventListener('click', () => open(''));
  // No answer means SuperChrome was updated during the call and this page is cut off from it: never say a recording was
  // deleted, or started, when it was not.
  const cutOff = what => say(`SuperChrome was updated during this call, so it could not ${what}. Reload the ${site.name} tab, then try again.`, 15000);
  sure.addEventListener('click', async () => {
   open(''); say(''); showShot('');
   const code = meetingCode();
   if (!(await send({ type: 'meetSkip', code }))?.ok) return cutOff('delete the recording');
   skippedCode = code; finish(true);
  });
  record.addEventListener('click', async () => { open(''); time.textContent = 'Starting…'; if (!(await send({ type: 'meetSkip', code: meetingCode(), undo: true }))?.ok) { render(); return cutOff('record'); } skippedCode = ''; tick(); });
  hide.addEventListener('click', () => setHidden(true));
  ask.addEventListener('click', () => { open(''); ask.setAttribute('aria-expanded', String(!!coach()?.toggleAsk())); });
  shoot.addEventListener('click', () => { screenshot(); });
  close.addEventListener('click', () => { card.hidden = true; watchedCallId = ''; });
  view.addEventListener('click', () => { send({ type: 'openCall', callId: card.dataset.callId }); card.hidden = true; watchedCallId = ''; });
  // A click anywhere else, or Escape, closes the menu and the question.
  addEventListener('pointerdown', event => { if (event.target !== host) open(''); }, true);
  addEventListener('keydown', event => { if (event.key === 'Escape' && !(menu.hidden && confirm.hidden)) { event.preventDefault(); event.stopImmediatePropagation(); open(''); } }, true);
  return {
   render,
   recording(resumed) { card.hidden = true; render(); if (resumed && !barHidden) say('Recording again, in the same transcript.', 6000); },
   // Shown when the others talk and nothing of it reaches the recording, so a one-sided transcript never comes as a
   // surprise. "Only you" stays on the bar for as long as it is true.
   othersLost(text) { barHidden = false; render(); say(text, 30000); }, // Call Coach stays hidden: what it shows may be private
   othersBack() { render(); say(barHidden ? '' : 'The others are being recorded again.', 6000); },
   tell(text, ms) { if (!barHidden) say(text, ms); },
   tick(ms) { time.textContent = clock(ms); render(); },
   shot(reply) {
    showShot(reply.ok ? 'Saved' : 'Not saved');
    if (!reply.ok) say(reply.error || 'Could not take the screenshot. Try again.', 7000);
    shotTimer = setTimeout(() => showShot(''), reply.ok ? 1800 : 7000);
   },
   theme: retheme,
   stopped() { showShot(''); say(''); open(''); render(); },
   bar() { return !(recording() || idle()) ? '' : barHidden ? 'hidden' : 'shown'; },
   progress(p) {
    card.dataset.callId = p.callId;
    card.hidden = false; cardYours.hidden = true;
    if (p.status === 'transcribing') {
     cardTitle.textContent = 'Transcribing your call';
     cardText.textContent = p.waiting ? 'Your internet connection dropped. SuperChrome keeps trying.' : p.etaMs > 4000 ? `About ${Math.max(1, Math.round(p.etaMs / 1000 / 10) * 10)} seconds left. You can close this tab; SuperChrome keeps going.` : 'Almost done…';
     track.hidden = false; fill.style.width = (p.percent || 5) + '%'; view.hidden = true;
    } else if (p.status === 'ready') {
     cardTitle.textContent = 'Transcript ready'; cardText.textContent = (p.title || `${site.name} call`) + (p.missing ? `. Only you were recorded ${p.missing}.` : '');
     track.hidden = true; view.hidden = false;
     // The questions you prepared, and whether your AI agents have the transcript.
     const { asked, total } = p.yours || {}, mine = !total ? '' : total === 1 ? (asked ? 'Your question was covered.' : 'Your question is still open.') : asked === total ? `All ${total} of your questions were covered.` : `${asked} of your ${total} questions were covered.`;
     cardYours.textContent = [mine, p.handed && 'Your AI agents have the transcript.'].filter(Boolean).join(' '); cardYours.hidden = !cardYours.textContent;
    } else if (p.status === 'error') {
     cardTitle.textContent = 'Transcript needs attention'; cardText.textContent = p.error || 'Part of the call could not be transcribed.';
     track.hidden = true; view.hidden = false;
    }
   }
  };
 }
 // In a call you chose not to record: the bar stays, without the recording.
 const idle = () => (!call || call.ending) && enabled && !!skippedCode && meetingCode() === skippedCode && inCall();
 // Hides the bar and Call Coach, or brings them back: from the bar's menu, the popup and Option/Alt+Shift+H.
 function setHidden(value) { barHidden = value; ui?.render(); globalThis.SuperChromeMeetCoach?.setHidden(value); }
 // By key position, since Option changes the letter on a Mac.
 addEventListener('keydown', event => {
  if (event.code !== 'KeyH' || !event.altKey || !event.shiftKey || event.metaKey || event.ctrlKey || event.repeat || !ui?.bar()) return;
  event.preventDefault(); event.stopImmediatePropagation();
  setHidden(!barHidden);
 }, true);

 // ---- the call report ---------------------------------------------------------------------------
 // What the recorder saw, to find out afterwards why something was missing: the browser, the sources of sound, how loud each
 // one got, what it repaired. Never names, nor anything that was said. It stays with the call, in this browser
 // (calls-background.js), and you can copy it from the popup or the Calls page.
 const jot = (text, current = call) => { current?.notes.push([Math.max(0, Date.now() - current.startedAt), text]); };
 const report = (current, extra) => send({ type: 'meetLog', callId: current.id, lines: current.notes.splice(0), ...extra });
 // The browser's version decides which way Meet plays the voices (meet-audio-tap.js).
 function about() {
  const brands = navigator.userAgentData?.brands || [], brand = brands.find(b => !/not.{0,3}a.{0,3}brand|^chromium$/i.test(b.brand)) || brands.find(b => /^chromium$/i.test(b.brand));
  return `SuperChrome ${chrome.runtime.getManifest?.().version || '?'}, ${brand ? `${brand.brand} ${brand.version}` : 'browser not known'} on ${navigator.userAgentData?.platform || navigator.platform || '?'}, ${site.name} in ${document.documentElement.lang || '?'}`;
 }
 const loud = v => (v < 0.0005 ? '0' : (v * 100).toFixed(1)), seconds = ms => Math.round(ms / 1000) + ' s';
 const newMinute = () => ({ at: Date.now(), you: 0, web: 0, tracks: 0, shown: 0, heard: 0, muted: 0, away: 0 });
 function everyMinute(current) {
  const m = current.minute;
  if (Date.now() - m.at < 60000) return;
  jot(`loudest of 100: you ${loud(m.you)}, Web Audio ${loud(m.web)}, call tracks ${loud(m.tracks)}; ${site.showsTalking ? `${site.name} showed the others talking ${seconds(m.shown)}, ` : ''}heard ${seconds(m.heard)}${m.muted ? `, you muted ${seconds(m.muted)}` : ''}${m.away ? `, tab in the background ${seconds(m.away)}` : ''}`, current);
  current.minute = newMinute();
 }
 navigator.mediaDevices?.addEventListener?.('devicechange', () => { jot('a microphone or speaker was connected or removed'); if (call) call.micAgainAt = 0; });
 document.addEventListener('visibilitychange', () => jot(document.hidden ? 'tab in the background' : 'tab in front again'));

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
  const mixLevel = ctx.createAnalyser(), micLevel = ctx.createAnalyser();
  mixLevel.fftSize = micLevel.fftSize = 1024;
  const micGain = ctx.createGain(), others = ctx.createGain();
  micGain.gain.value = micMuted() ? 0 : 1; // muted from the first moment, not only from the next check
  micGain.connect(mix); micGain.connect(micLevel); micGain.connect(mixLevel);
  others.connect(mix); others.connect(mixLevel);
  ui ??= makeUI();
  const id = reply.callId, joinedAt = Date.now();
  call = {
   id, code, ctx, micGain, others, sources: new Map(), startedAt: joinedAt - offsetMs, joinedAt, resumed: !!reply.resumed, micSeconds: new Set(), speech: new Map(), people: new Set(), selfName: '', sawSilent: false,
   // hear(), below: what came out of Web Audio in the last three looks, when the others were last heard, since when they are lost
   // openMic(), below: your microphone, the one that was asked for, and when to try again without one
   mic: null, micNode: null, micAsked: '', micTurn: 0, micOpening: false, micAgainAt: 0, noMicWhy: '', noMicMs: 0, noMicSaid: false,
   web: [0, 0, 0], heardAt: 0, talkedAt: 0, lost: null, lostMs: 0, lostFrom: 0, fixedAt: 0, tries: 0, back: 0, quietMs: 0, quietSaid: false, notes: [], minute: newMinute()
  };
  watchedCallId = id;
  jot(`${reply.resumed ? 'joined again' : 'joined'}: ${about()}`);
  jot(`sound engine ${ctx.state} at ${ctx.sampleRate} Hz${document.documentElement.dataset.superchromeMeetAudio ? '' : ', page not tapped'}${document.hidden ? ', tab in the background' : ''}`);
  ctx.addEventListener?.('statechange', () => jot(`sound engine ${ctx.state}`));
  openMic(call); // not waited for: the others are recorded whatever your microphone does
  const onPiece = async (piece, blob) => {
   const mine = piece.track === 'part' && call?.id === id;
   const micSeconds = mine ? [...call.micSeconds] : [];
   const speech = mine ? Object.fromEntries([...call.speech].map(([name, secs]) => [name, [...secs]])) : {};
   const log = mine ? call.notes.splice(0) : [];
   if (mine) { call.micSeconds.clear(); call.speech.clear(); }
   return send({ type: 'meetPiece', callId: id, ...piece, micSeconds, speech, log, people: mine ? [...call.people] : [], selfName: mine ? call.selfName : '', mime: MIME || blob.type, data: await base64(blob) });
  };
  call.part = recorder(mix.stream, 'part', onPiece);
  call.full = recorder(mix.stream, 'full', onPiece);
  // Measure speech four times a second: on the mix (to skip silent parts) and on your microphone (to find you).
  let looked = Date.now();
  call.meter = setInterval(() => {
   if (!call) return;
   // A tab in the background may only get to look once a second: count the time that passed, not the looks.
   const now = Date.now(), passed = Math.min(now - looked, 2000), muted = micMuted(), you = muted ? 0 : rms(micLevel);
   looked = now;
   micGain.gain.value = muted ? 0 : 1; // never record you while you are muted in Meet
   missMic(call, muted, passed);
   if (rms(mixLevel) > VOICE_LEVEL) { call.part.voicedMs += passed; call.full.voicedMs += passed; }
   const second = Math.floor((now - call.startedAt) / 1000), names = talking(call);
   if (you > VOICE_LEVEL) call.micSeconds.add(second);
   for (const name of names) { if (!call.speech.has(name)) call.speech.set(name, new Set()); call.speech.get(name).add(second); }
   if (ctx.state === 'suspended' && now - call.joinedAt > 6000 && !call.asked) { call.asked = true; ui.tell('Click anywhere on this page: Chrome lets SuperChrome record its sound only after a click.', 20000); }
   call.minute.you = Math.max(call.minute.you, you); if (muted) call.minute.muted += passed; if (document.hidden) call.minute.away += passed;
   hear(call, names, you > VOICE_LEVEL, now, passed);
   everyMinute(call);
   ui.tick(now - call.startedAt);
  }, 250);
  attachRemoteAudio();
  call.part.start(Number(reply.seg) || 0, offsetMs);
  call.full.start(Number(reply.session) || 0, offsetMs);
  call.partAt = Date.now();
  call.rotate = setInterval(rotate, PART_MS);
  ui.recording(reply.resumed);
  globalThis.SuperChromeMeetCoach?.start({ callId: id, startedAt: call.startedAt, hidden: barHidden }); // Call Coach, under the bar
 }

 // ---- your microphone ----------------------------------------------------------------------------
 // You are recorded with the microphone the call uses (meet-audio-tap.js notes which). Left to choose, the browser may open
 // another: your Bluetooth headphones', which also drops everything you hear to phone quality. It follows when you pick
 // another one in the call, and when one is unplugged your side goes on with the next.
 const micInCall = () => document.documentElement.dataset.superchromeMic || '';
 // For the call report. Never the name: headphones are often called after their owner.
 const micKind = label => (/\(bluetooth\)/i.test(label) ? 'Bluetooth' : /\(built-in\)/i.test(label) ? 'built-in' : /\([0-9a-f]{4}:[0-9a-f]{4}\)/i.test(label) ? 'USB' : 'another kind');
 function dropMic(current) {
  const { mic, micNode } = current;
  current.mic = current.micNode = null;
  try { micNode?.disconnect(); } catch { /* already gone */ }
  mic?.getTracks().forEach(track => track.stop());
 }
 async function openMic(current) {
  const turn = ++current.micTurn, wanted = current.micAsked = micInCall(), clean = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  current.micOpening = true;
  let mic = null, same = false, why = '';
  // Meet already has microphone access on this page, so this asks for nothing new. When its microphone cannot be opened,
  // any other is better than losing your side.
  for (const device of wanted ? [{ deviceId: { exact: wanted } }, {}] : [{}]) {
   try { mic = await navigator.mediaDevices.getUserMedia({ audio: { ...clean, ...device } }); same = !!device.deviceId; break; } catch (error) { why = error?.name || 'error'; }
  }
  if (turn !== current.micTurn || current.ending) { mic?.getTracks().forEach(track => track.stop()); return; } // you picked another meanwhile, or the call is over
  current.micOpening = false;
  if (!mic) {
   if (!current.noMicWhy) jot(`no microphone (${why})`, current);
   current.noMicWhy = why;
   current.micAgainAt = why === 'NotAllowedError' ? Infinity : Date.now() + MIC_AGAIN_MS; // or as soon as one is connected
   return;
  }
  dropMic(current); // the one before, now that there is another
  current.mic = mic; current.noMicWhy = '';
  current.micNode = current.ctx.createMediaStreamSource(mic); current.micNode.connect(current.micGain);
  const track = mic.getAudioTracks?.()[0], rate = track?.getSettings?.().sampleRate;
  jot(`microphone on: ${same ? `the one ${site.name} uses` : wanted ? `not the one ${site.name} uses, which could not be opened (${why})` : 'the browser’s choice'}, ${micKind(track?.label || '')}${rate ? `, ${rate} Hz` : ''}`, current);
  track?.addEventListener?.('ended', () => {
   if (current.mic !== mic || current.ending) return;
   jot('your microphone was disconnected', current);
   dropMic(current); openMic(current);
  });
 }
 // A moment later, because the call may only look at another one in passing, and opening headphones for that changes what you hear.
 let micTimer = 0;
 new MutationObserver(() => { clearTimeout(micTimer); micTimer = setTimeout(() => { if (call && !call.ending && micInCall() !== call.micAsked) openMic(call); }, MIC_SETTLE_MS); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-superchrome-mic'] });
 // You can be heard in the call and there is no microphone in the recording.
 function missMic(current, muted, passed) {
  if (current.mic || muted) { if (current.mic && current.noMicSaid) { current.noMicSaid = false; ui.tell('Your side is being recorded again.', 6000); } current.noMicMs = 0; return; }
  current.noMicMs += passed;
  if (current.noMicMs < NO_MIC_SAY_MS || current.noMicSaid) return;
  current.noMicSaid = true;
  jot('your side is not being recorded', current);
  ui.tell(`Your side is not being recorded: SuperChrome can’t open your microphone. It keeps trying. If this stays, reload the ${site.name} tab.`, 30000);
 }

 // ---- hearing the others ------------------------------------------------------------------------
 const samples = { 1024: new Float32Array(1024), 8192: new Float32Array(8192) };
 const rms = analyser => { const data = samples[analyser.fftSize] || samples[1024]; analyser.getFloatTimeDomainData(data); let sum = 0; for (const v of data) sum += v * v; return Math.sqrt(sum / data.length); };
 const letGo = source => { try { source.node.disconnect(); source.gain.disconnect(); } catch { /* already gone */ } };

 // The other people's audio, from the hidden <audio> elements meet-audio-tap.js keeps in the page and any <audio> element
 // of the page itself. All of it is mixed in, because which source has the voices depends on the computer and can change
 // during the call: picking one by its kind once lost everyone's voice for the rest of the call.
 function attachRemoteAudio() {
  if (!call) return;
  const here = new Set();
  for (const element of document.querySelectorAll('audio')) {
   const stream = element.srcObject;
   if (!stream || typeof stream.getAudioTracks !== 'function') continue;
   for (const track of stream.getAudioTracks()) {
    if (track.readyState !== 'live') continue;
    here.add(track.id);
    if (call.sources.has(track.id)) continue;
    try {
     const node = call.ctx.createMediaStreamSource(new MediaStream([track])), level = call.ctx.createAnalyser(), gain = call.ctx.createGain();
     level.fftSize = 8192; // everything since the last look, not a moment of it
     node.connect(level); node.connect(gain); gain.connect(call.others);
     call.sources.set(track.id, { node, level, gain, web: element.dataset.superchromeRemote === 'output', now: 0, was: 0, twice: 0, alone: 0, left: false });
    } catch { /* skip that track */ }
   }
  }
  for (const [id, source] of call.sources) if (!here.has(id)) { letGo(source); call.sources.delete(id); }
  const web = [...call.sources.values()].filter(source => source.web).length, count = `sources: ${call.sources.size - web} call tracks, ${web} Web Audio`;
  if (count !== call.count) { call.count = count; jot(count); }
 }
 new MutationObserver(attachRemoteAudio).observe(document.documentElement, { attributes: true, attributeFilter: ['data-superchrome-meet-audio'] });

 // Four times a second: how loud each source is, whether a voice comes in twice, and whether the others are heard at all.
 function hear(current, names, youTalk, now, passed) {
  let web = 0, tracks = 0;
  for (const source of current.sources.values()) { source.was = source.now; source.now = rms(source.level); if (source.web) web = Math.max(web, source.now); else tracks = Math.max(tracks, source.now); }
  // On some computers Meet plays the call tracks through Web Audio, and then the same voice is in both. It comes out of
  // Web Audio a little later, so each track is compared with the looks around it. What a track had in common lately
  // counts, not one moment: a sound of Meet itself during someone's words does not take them away.
  current.web = [...current.web.slice(-2), web];
  for (const source of current.sources.values()) {
   if (source.web || source.was < VOICE_LEVEL) continue;
   const both = Math.max(...current.web) >= source.was / 4;
   source.twice = source.twice * 0.9 + (both ? 1 : 0); source.alone = source.alone * 0.9 + (both ? 0 : 1);
   const left = source.twice > 3 && source.twice > 4 * source.alone;
   if (left !== source.left) { source.left = left; source.gain.gain.value = left ? 0 : 1; jot(left ? 'a call track left out: its voice also comes through Web Audio' : 'that call track is back in: its voice stopped coming through Web Audio', current); }
  }
  const minute = current.minute, heard = Math.max(web, tracks) > SOUND, theirs = !!site.showsTalking && [...names].some(name => name !== current.selfName);
  minute.web = Math.max(minute.web, web); minute.tracks = Math.max(minute.tracks, tracks); if (theirs) minute.shown += passed; if (heard) minute.heard += passed;
  if (youTalk) current.talkedAt = now;
  if (heard) {
   if (!current.heardAt) jot(`first sound of the others, from ${web >= tracks ? 'Web Audio' : 'the call tracks'}`, current);
   current.heardAt = now; current.lostMs = current.quietMs = current.tries = 0;
   if (current.lost) { current.back += passed; if (current.back >= 500) found(current); }
   return;
  }
  current.back = 0;
  if (current.ctx.state !== 'running') return; // nothing is recorded yet, not only them: Chrome waits for a click
  // Meet shows somebody else talking and there is not a sound. Your own voice does not count, in case your tile is not known.
  if (theirs && now - current.talkedAt > 1500) {
   if (!current.lostMs) current.lostFrom = now;
   current.lostMs += passed;
   if (current.lostMs >= LOST_FIX_MS && now - current.fixedAt > FIX_AGAIN_MS) { current.fixedAt = now; reconnect(current); }
   if (current.lostMs >= LOST_SAY_MS && !current.lost) lose(current);
  }
  // Without that sign (Zoom, or a new design of Meet), all there is to say is that nobody else was heard so far.
  if (!current.heardAt && !current.quietSaid && !(site.showsTalking && current.sawSilent) && site.othersPresent(current)) {
   current.quietMs += passed;
   if (current.quietMs >= QUIET_SAY_MS) { current.quietSaid = true; jot('nobody else heard in two minutes', current); ui.tell(`SuperChrome has not heard anyone else yet. If they have been talking, reload the ${site.name} tab.`, 20000); }
  }
 }
 // Starts over with every source, which is what reloading the page would do for them.
 function reconnect(current) {
  if (++current.tries <= 2) jot('no sound while the others talk: connecting to every source again', current); // it goes on trying
  for (const source of current.sources.values()) letGo(source);
  current.sources.clear();
  for (const element of document.querySelectorAll('audio[data-superchrome-remote]')) element.play?.()?.catch?.(() => {});
  attachRemoteAudio();
 }
 function lose(current) {
  current.lost = { from: current.lostFrom - current.startedAt };
  const tracks = [...current.sources.values()].some(source => !source.web), tapped = !!document.documentElement.dataset.superchromeMeetAudio;
  const why = !tapped ? `SuperChrome was installed or updated after this page opened. Reload the ${site.name} tab to fix it.`
   : !tracks ? 'this tab plays no sound from the others. Companion mode works that way.'
   : current.resumed ? 'SuperChrome still can’t hear the others. Its popup has a call report that says why.'
   : `SuperChrome can’t hear the others. Reload the ${site.name} tab to fix it.`;
  jot(`the others are not being recorded (${!tapped ? 'page not tapped' : !tracks ? 'no call tracks' : 'every source silent'})`, current);
  ui.othersLost('Only you are being recorded: ' + why);
  report(current, { missing: [current.lost.from, null] });
 }
 function found(current) {
  const { from } = current.lost;
  current.lost = null; current.back = 0;
  jot('the others are being recorded again', current);
  ui.othersBack();
  report(current, { missing: [from, Date.now() - current.startedAt] });
 }

 // The camera button: a picture of everything in the call tab as you see it (the people, names, the shared screen, the
 // chat), saved at once. SuperChrome's own bar and Call Coach step aside for it: what they show is only for you.
 const OVERLAYS = 'superchrome-meet-recorder,superchrome-call-coach,superchrome-meet-freeze';
 const painted = () => new Promise(resolve => { const late = setTimeout(resolve, 300); requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(late); resolve(); })); });
 let shooting = null;
 function screenshot() {
  if (!call || call.ending) return Promise.resolve({ ok: false, error: 'Screenshots work while a call is being recorded.' });
  const current = call;
  shooting ??= (async () => {
   const overlays = [...document.querySelectorAll(OVERLAYS)], t = Date.now() - current.startedAt;
   let reply = null;
   try {
    for (const overlay of overlays) overlay.style.visibility = 'hidden';
    await painted();
    reply = await send({ type: 'meetShot', callId: current.id, t });
   } finally { for (const overlay of overlays) overlay.style.visibility = ''; }
   reply ??= { ok: false, error: `SuperChrome was updated. Reload the ${site.name} tab to take screenshots.` };
   ui?.shot(reply);
   return reply;
  })().finally(() => { shooting = null; });
  return shooting;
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
  await current.rotating?.catch(() => {}); // a part ending right now reaches the background before the end
  ui?.stopped();
  globalThis.SuperChromeMeetCoach?.stop();
  await Promise.all([current.part.stop(), current.full.stop()]);
  await Promise.all([current.part.queue, current.full.queue]); // the last pieces reach the background first
  clearInterval(current.meter);
  call = null;
  dropMic(current);
  current.ctx.close().catch(() => {});
  if (discard) { watchedCallId = ''; await send({ type: 'meetDiscard', callId: current.id }); }
  else await send({ type: 'meetEnd', callId: current.id, log: current.notes.splice(0) });
 }

 // ---- background messages: progress after the call, and "show the bar" from the popup --------------
 chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type === 'meetProgress' && message.callId === watchedCallId && message.status !== 'recording') { ui ??= makeUI(); ui.progress(message); }
  if (message?.type === 'meetShowBar') { setHidden(false); respond({ ok: !!ui?.bar() }); }
  if (message?.type === 'meetTakeShot') { screenshot().then(respond); return true; } // from the popup
  if (message?.type === 'meetStatus') respond({ recording: !!call && !call.ending, hidden: ui?.bar() === 'hidden', elapsedMs: call ? Date.now() - call.startedAt : 0 });
 });

 // ---- watch the page ----------------------------------------------------------------------------
 let busy = false;
 async function tick() {
  if (busy) return;
  busy = true;
  try {
   if (call?.ending) return;
   if (!inCall()) barHidden = false; // the next call starts with the bar on show
   if (call) {
    if (!call.mic && !call.micOpening && Date.now() >= call.micAgainAt) openMic(call);
    if (call.ctx.state === 'suspended') call.ctx.resume().catch(() => {});
    ui?.theme();
    attachRemoteAudio();
    if (!inCall() || meetingCode() !== call.code || !enabled) await finish();
   } else if (enabled && inCall() && meetingCode() !== skippedCode && MIME) await start();
   if (idle()) ui ??= makeUI();
   if (!call && ui) { ui.theme(); ui.render(); }
  } finally { busy = false; }
 }
 chrome.storage.local.get({ meetRecord: false }).then(s => { enabled = s.meetRecord === true; });
 chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.meetRecord) enabled = changes.meetRecord.newValue === true;
 });
 setInterval(tick, TICK_MS);
 // Closing the tab: send what is already recorded. The background finishes the call when the tab is gone.
 addEventListener('pagehide', () => {
  if (!call) return;
  jot('the page was closed or reloaded'); report(call);
  for (const r of [call.part, call.full]) try { r.recorder?.requestData(); } catch { /* closing */ }
 });
})();
