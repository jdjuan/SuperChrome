(() => {
 if (globalThis.__superChromeMeetCoachOpen) return;
 globalThis.__superChromeMeetCoachOpen = true;
 // Call Coach shows in Chrome's side panel unless "Where Call Coach shows" (Calls page, Settings) says the Meet page.
 // Chrome opens a side panel only from a click, so the first click on a meeting's page opens it: usually "Join now".
 // Each meeting opens it once; closed by hand it stays closed (the small Call Coach bar on the call opens it again).
 // Before joining, a small button on Meet's "Ready to join?" screen names the playbook the call will start with.
 // It opens the side panel, where you can pick another one, or say what the call is about, before you join.
 // Said out loud: this page records the microphone for it (Meet already has access to it here, so nothing new is
 // asked) and hands the recording to the background, which transcribes it.
 const TICK_MS = 4000;
 const meetingCode = () => location.pathname.match(/^\/([a-z]{3,4}-[a-z]{4}-[a-z]{3,4})(?:$|[/?])/i)?.[1] || '';
 // The red hang-up button only exists while you are inside a call (the same test as meet-recorder.js).
 const leaveButton = () => document.querySelector('[jsname="CQylAd"], button[aria-label*="leave call" i], button[aria-label*="salir de la llamada" i], button[aria-label*="abandonar la llamada" i], button[aria-label*="anruf verlassen" i]');
 const title = () => document.title.replace(/^\s*(google\s+)?meet\s*[-–—:]\s*/i, '').trim();
 let on = false, joined = false, waiting = '', host = null, els = null;
 const opened = new Set(); // meetings whose side panel was opened on this page

 function send(message) {
  return new Promise(resolve => {
   try { chrome.runtime.sendMessage(message, reply => { void chrome.runtime.lastError; resolve(reply); }); }
   catch { resolve(null); } // SuperChrome was reloaded; this page needs a refresh
  });
 }
 // Runs straight from a click: Chrome only opens a side panel while a click is fresh.
 const openSide = () => send({ type: 'meetCoachSide' });

 async function read() {
  const s = await chrome.storage.local.get({ meetRecord: false, meetSuggest: true, meetChecklist: true, meetCoachPlace: 'side', aiKeys: {} });
  on = s.meetRecord === true && !!s.aiKeys?.gateway && (s.meetSuggest !== false || s.meetChecklist !== false) && s.meetCoachPlace !== 'page';
 }

 document.addEventListener('click', event => {
  const code = meetingCode();
  if (!on || !event.isTrusted || !code || opened.has(code) || leaveButton()?.contains(event.target)) return;
  opened.add(code);
  openSide();
 }, true);

 function build() {
  host = document.createElement('superchrome-coach-next');
  host.style.cssText = 'position:fixed;inset:auto auto 0 0;width:0;height:0;z-index:2147483646;';
  const shadow = host.attachShadow({ mode: 'closed' }), style = document.createElement('style');
  style.textContent = `
   button{position:fixed;left:16px;bottom:16px;display:flex;align-items:center;gap:8px;max-width:min(380px,calc(100vw - 32px));padding:8px 14px 8px 10px;border:1px solid var(--sc-border,#bdc8da);border-radius:999px;
    color:var(--sc-text,#182238);background:var(--sc-surface,#fff);box-shadow:0 6px 20px #0003;font:600 12.5px/1.3 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;cursor:pointer;text-align:left}
   button:hover{border-color:var(--sc-accent,#294cc7)}
   button:focus-visible{outline:2px solid var(--sc-accent,#294cc7);outline-offset:2px}
   svg{width:18px;height:18px;flex:none;fill:none;stroke:var(--sc-accent,#294cc7);stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
   span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
   b{font-weight:700}
   small{flex:none;font-size:11.5px;font-weight:700;color:var(--sc-accent,#294cc7)}
   [hidden]{display:none!important}`;
  const button = document.createElement('button'), name = document.createElement('span'), change = document.createElement('small');
  button.type = 'button';
  // Built node by node: Meet's pages refuse HTML strings (Trusted Types).
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); path.setAttribute('d', 'M9 12.5l2.2 2.2L15.5 10M12 21a9 9 0 100-18 9 9 0 000 18z'); svg.append(path);
  button.append(svg);
  change.textContent = 'Change';
  button.append(name, change);
  button.title = 'Call Coach opens in the side panel. Pick the kind of call there before you join.';
  button.addEventListener('click', () => { opened.add(meetingCode()); openSide(); });
  shadow.append(style, button);
  (document.body || document.documentElement).append(host);
  globalThis.SuperChromeTheme?.attach(host, shadow);
  els = { button, name };
 }
 function show(type) {
  if (!type) { if (host) host.hidden = true; return; }
  if (!host) build();
  host.hidden = false;
  els.name.replaceChildren(document.createTextNode('Call Coach: '), Object.assign(document.createElement('b'), { textContent: type }));
  els.button.setAttribute('aria-label', `Call Coach: ${type}. Open the side panel to change the kind of call`);
  // Colors follow what Meet paints at the bottom left of its "Ready to join?" screen.
  globalThis.SuperChromeTheme?.apply(host, globalThis.SuperChromeTheme.at?.(8, innerHeight - 8, host));
 }

 // While the page waits to join: tell the background (the side panel shows this call) and name its playbook.
 async function tick() {
  const code = meetingCode(), inCall = !!leaveButton();
  if (inCall) joined = true;
  const now = on && code && !inCall && !joined ? code : '';
  if (!now) { if (waiting) { waiting = ''; send({ type: 'meetUpcoming', gone: true }); } show(''); return; }
  waiting = now;
  const reply = await send({ type: 'meetUpcoming', code: now, title: title() });
  show(waiting === now && reply?.ok ? reply.type : '');
 }
 // Saying what the call is about: start, stop (answers with the recording) or cancel, asked by the side panel.
 // Never kept longer than 2 minutes, and the microphone is let go as soon as it stops.
 const DICTATE_MS = 2 * 60 * 1000;
 let dictation = null;
 function release() {
  if (!dictation) return;
  clearTimeout(dictation.timer);
  for (const track of dictation.stream.getTracks()) track.stop();
  dictation = null;
 }
 function cancel() { try { if (dictation && dictation.recorder.state !== 'inactive') dictation.recorder.stop(); } catch { /* already stopped */ } release(); }
 async function base64(blob) {
  const data = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < data.length; i += 0x8000) text += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(text);
 }
 async function dictate(action) {
  if (action === 'start') {
   cancel();
   let stream;
   try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
   catch { return { ok: false, error: 'Meet has no access to your microphone. Allow it for Meet, then try again.' }; }
   const type = globalThis.MediaRecorder?.isTypeSupported?.('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
   const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined), chunks = [];
   recorder.addEventListener('dataavailable', event => { if (event.data?.size) chunks.push(event.data); });
   recorder.start();
   dictation = { stream, recorder, chunks, timer: setTimeout(cancel, DICTATE_MS) };
   return { ok: true };
  }
  if (action !== 'stop' || !dictation) { cancel(); return { ok: true, data: '' }; }
  const { recorder, chunks } = dictation, stopped = new Promise(resolve => recorder.addEventListener('stop', resolve, { once: true }));
  recorder.stop(); await stopped; release();
  const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
  return { ok: true, data: blob.size ? await base64(blob) : '', mime: blob.type };
 }
 try {
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
   if (message?.type !== 'coachDictate') return;
   dictate(message.action).then(respond, error => { cancel(); respond({ ok: false, error: error.message }); });
   return true;
  });
 } catch { /* SuperChrome was reloaded */ }

 read().then(tick);
 chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local') read().then(tick); });
 setInterval(tick, TICK_MS);
 globalThis.SuperChromeCoachOpen = { tick }; // for tests
})();
