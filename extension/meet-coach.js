(() => {
 if (globalThis.SuperChromeMeetCoach) return;
 // Call Coach on a recorded Meet or Zoom call. It has no panel of its own: it hangs under SuperChrome's recording bar
 // (meet-recorder.js), which has the Ask button.
 //  - One suggested question at a time, only when there is something worth asking or saying, or a talk-time nudge.
 //    It only closes (× or Escape). When you ask it in the call, the AI notices in the transcript and it leaves by
 //    itself, counted as used; closed, it counts as not helpful at that moment. The AI reads both during the call,
 //    and Call Coach learns from them across calls.
 //  - Ask: a field to ask the AI about the call ("what did she say about the budget?"), answered from the transcript
 //    so far. Only the last answer shows; every question and answer stays with the call.
 //    A question you or your agents prepared for this call (calls-agents.js) shows the same way, marked "Your question".
 // You never say what a call is about or pick a kind of call: the AI guesses both from the title, the conversation
 // and your recent calls. Hiding the recording bar hides this too, and so does sharing your whole screen or a window:
 // what it says is only for you. The background sends the state after every change.
 const CUE_MS = 3 * 60 * 1000, TALK_CUE_MS = 2 * 60 * 1000, TALK_GAP_MS = 10 * 60 * 1000;
 const ICON = { close: 'M6 6l12 12M18 6L6 18', send: 'M12 19V5M6 11l6-6 6 6', flag: 'M6 21V4M6 4h12l-2.5 4L18 12H6' };
 const CSS = `
  :host{--wash:#e7eefc;--line:#d6deeb;--warn:#8a5300;--warnwash:#fff1d6;--q:#edf1f8;--shadow:0 12px 36px #0f1b3333}
  :host([data-superchrome-theme=dark]){--wash:#2a3d61;--line:#3b4b68;--warn:#ffd28a;--warnwash:#43361c;--q:#2a3a57;--shadow:0 12px 36px #0009}
  *{box-sizing:border-box}
  .stack{position:fixed;top:calc(58px + var(--push,0px));left:50%;transform:translateX(-50%);width:min(380px,calc(100vw - 24px));max-height:calc(100vh - 74px - var(--push,0px));display:flex;flex-direction:column;gap:8px;
   font:500 12.5px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased;color:var(--sc-text,#182238)}
  .box{border:1px solid var(--line);border-radius:14px;background:var(--sc-surface,#fff);box-shadow:var(--shadow)}
  button,input{font:inherit;color:inherit;margin:0}
  button:focus-visible{outline:2px solid var(--sc-accent,#294cc7);outline-offset:2px}
  svg{fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
  button.close{position:absolute;top:6px;right:6px;display:grid;place-items:center;width:24px;height:24px;padding:0;border:0;border-radius:7px;background:transparent;color:var(--sc-muted,#526078);cursor:pointer}
  button.close:hover{background:var(--sc-button,#edf1f8);color:var(--sc-text,#182238)}
  button.close svg{width:14px;height:14px}
  .cue{position:relative;flex:none;max-height:40vh;overflow-y:auto;padding:11px 36px 11px 14px;background:var(--wash)}
  .cue[data-warn]{background:var(--warnwash)}
  .cue .yours{display:flex;align-items:center;gap:6px;margin-bottom:2px;font-size:11.5px;font-weight:700;color:var(--sc-accent,#294cc7)}
  .cue .yours svg{width:13px;height:13px;flex:none}
  .cue .text{font-size:14px;font-weight:650;line-height:1.35;overflow-wrap:anywhere}
  .cue .why{margin:4px 0 0;font-size:11.5px;color:var(--sc-muted,#526078)}
  .cue[data-warn] .why{color:var(--sc-text,#182238)}
  .ask{display:flex;flex-direction:column;min-height:0;padding:6px}
  .answer{position:relative;min-height:0;overflow-y:auto;overscroll-behavior:contain;margin:0 0 6px;padding:6px 32px 6px 8px}
  .answer .q{margin:0 0 3px;font-size:11.5px;font-weight:650;color:var(--sc-muted,#526078);overflow-wrap:anywhere}
  .answer .a{margin:0;font-size:13px;line-height:1.5;white-space:pre-line;overflow-wrap:anywhere}
  .answer[data-busy] .a,.answer[data-error] .a{color:var(--sc-muted,#526078)}
  .answer .a strong{font-weight:700;color:inherit}
  .answer .ts{padding:0 5px;border-radius:5px;background:var(--q);font-size:11px;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap}
  .answer button.close{top:2px;right:2px}
  form{flex:none;display:flex;align-items:center;gap:4px;margin:0;padding:3px 3px 3px 10px;border:1px solid var(--line);border-radius:10px}
  form:focus-within{border-color:var(--sc-accent,#294cc7)}
  input{flex:1;min-width:0;padding:5px 0;border:0;outline:0;background:transparent;font-size:13px}
  input::placeholder{color:var(--sc-muted,#526078);opacity:1}
  button.send{display:grid;place-items:center;width:28px;height:28px;padding:0;border:0;border-radius:8px;background:var(--sc-accent,#294cc7);color:var(--sc-surface,#fff);cursor:pointer;flex:none}
  button.send:disabled{opacity:.45;cursor:default}
  button.send svg{width:14px;height:14px}
  [hidden]{display:none!important}
  @media (prefers-reduced-motion:no-preference){.cue,.ask{animation:in .22s ease-out}@keyframes in{from{opacity:0;transform:translateY(-4px)}}}`;

 let host = null, root = null, els = null, callId = '', startedAt = 0, state = null, timer = 0;
 let hiddenCue = -1, talkCue = null, talkSeen = new Set(), talkAt = -Infinity;
 let open = false, hidden = false;
 // Your question from the moment you send it until the background has it: { id, q }. After that the state's answer
 // (the last question asked) shows, waiting, answered or failed.
 let asking = null, closedAsks = new Set();

 function send(message) {
  return new Promise(resolve => {
   try { chrome.runtime.sendMessage(message, reply => { void chrome.runtime.lastError; resolve(reply); }); }
   catch { resolve(null); } // SuperChrome was reloaded; this page needs a refresh
  });
 }
 const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
 function svg(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', ICON[name]); s.append(p);
  return s;
 }
 const elapsed = () => Date.now() - startedAt;
 // What shows: AI's suggestion first, then a talk time nudge.
 function current() {
  if (!state) return null;
  const live = state.cues && state.cue && state.cue.i !== hiddenCue && elapsed() - state.cue.t < CUE_MS ? state.cue : null;
  return live || talkCue;
 }

 function build() {
  host = document.createElement('superchrome-call-coach');
  host.style.cssText = 'position:fixed;inset:0 auto auto 0;width:0;height:0;z-index:2147483646;';
  const shadow = root = host.attachShadow({ mode: 'closed' }), style = document.createElement('style');
  style.textContent = CSS;
  const stack = el('div', 'stack'); stack.setAttribute('role', 'complementary'); stack.setAttribute('aria-label', 'Call Coach');
  // The suggestion on show: it only closes.
  const cue = el('div', 'box cue'); cue.setAttribute('role', 'status'); cue.setAttribute('aria-live', 'polite');
  const cueYours = el('div', 'yours'), cueText = el('div', 'text'), cueWhy = el('p', 'why'), cueClose = el('button', 'close');
  cueYours.append(svg('flag'), 'Your question');
  cueClose.append(svg('close')); cueClose.setAttribute('aria-label', 'Close this suggestion'); cueClose.title = 'Close (Esc). Once you ask it, it goes away by itself.';
  cue.append(cueYours, cueText, cueWhy, cueClose);
  // Ask about this call: the last answer, and the field.
  const ask = el('div', 'box ask'), answerBox = el('div', 'answer'), answerQ = el('p', 'q'), answerA = el('p', 'a'), answerClose = el('button', 'close');
  answerBox.setAttribute('aria-live', 'polite');
  answerClose.append(svg('close')); answerClose.setAttribute('aria-label', 'Close this answer'); answerClose.title = 'Close';
  answerBox.append(answerQ, answerA, answerClose);
  const form = el('form'), input = el('input'), sendButton = el('button', 'send');
  input.type = 'text'; input.maxLength = 300; input.placeholder = 'Ask about this call'; input.setAttribute('aria-label', 'Ask the AI about this call'); input.autocomplete = 'off';
  sendButton.type = 'submit'; sendButton.append(svg('send')); sendButton.setAttribute('aria-label', 'Ask'); sendButton.title = 'Ask (Enter)';
  form.append(input, sendButton);
  ask.append(answerBox, form);
  stack.append(cue, ask);
  shadow.append(style, stack);
  (document.body || document.documentElement).append(host);
  els = { stack, cue, cueYours, cueText, cueWhy, ask, answerBox, answerQ, answerA, form, input, sendButton };

  cueClose.addEventListener('click', dismiss);
  // Closing closes that question: one asked after it still shows when its answer comes.
  answerClose.addEventListener('click', () => {
   const id = shownAsk()?.id;
   if (!id) return;
   closedAsks.add(id); if (asking?.id === id) asking = null;
   render(); send({ type: 'meetCoachAsk', callId, id, close: true });
  });
  input.addEventListener('input', () => { sendButton.disabled = !input.value.trim(); });
  form.addEventListener('submit', event => { event.preventDefault(); askAI(); });
 }

 let asked = Promise.resolve();
 async function flushSoon() {
  const flush = globalThis.SuperChromeMeetRecorder?.flush;
  if (!flush) return;
  let timer;
  try { await Promise.race([flush(), new Promise(resolve => { timer = setTimeout(resolve, 4000); })]); } catch { /* answer from what is there */ } finally { clearTimeout(timer); }
 }
 async function askAI() {
  const q = els.input.value.trim();
  if (!q) return;
  const mine = callId, id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  asking = { id, q, pending: true }; els.input.value = ''; render();
  // What was said in the last seconds goes to the transcript first (meet-recorder.js), never waiting long for it.
  // One question at a time through this step, so they reach the background in the order asked.
  const turn = asked.then(flushSoon); asked = turn;
  await turn;
  if (mine !== callId || !els || closedAsks.has(id)) return; // closed before it left: never asked
  const reply = await send({ type: 'meetCoachAsk', callId, id, question: q });
  if (mine !== callId || !els) return;
  if (reply?.state) state = reply.state;
  if (asking?.id === id) asking = reply?.state ? null : { id, q, error: reply?.error || 'No answer this time. Try again.' };
  render();
 }
 // The question on show: yours while it is on its way, then the last one asked, until it is closed.
 function shownAsk() {
  const last = state?.answer;
  const ask = asking && (asking.error || last?.id !== asking.id) ? asking : last;
  return ask && !ask.closed && !closedAsks.has(ask.id) ? ask : null;
 }

 // Closing the Ask box closes the question on show too (waiting or answered): the box goes away for real.
 function closeAsk() {
  const shown = shownAsk();
  if (shown?.id) { closedAsks.add(shown.id); if (asking?.id === shown.id) asking = null; send({ type: 'meetCoachAsk', callId, id: shown.id, close: true }); }
  open = false; els.input.blur(); render();
 }
 // Closing a suggestion: kept with the call as not helpful at that moment. A talk nudge only goes away.
 function dismiss() {
  const showing = current();
  if (showing?.kind === 'talk') { talkCue = null; render(); return; }
  const cue = state?.cue;
  if (!cue) return;
  hiddenCue = cue.i; state.cue = null;
  render();
  send({ type: 'meetCoachSet', callId, action: 'cue', i: cue.i, used: false }).then(reply => { if (reply?.state && host) { state = reply.state; render(); } });
 }
 // Out of sight: you hid the bar, or everyone sees your whole screen or a window (meet-audio-tap.js notes what you
 // share). The background hears of it, so none of your questions comes up while you cannot see it.
 const page = document.documentElement, sharing = () => /^(monitor|window)$/.test(page.dataset.superchromeSharing || '');
 const outOfSight = () => hidden || sharing();
 let told = false;
 function tellHidden() {
  if (!callId || outOfSight() === told) return;
  told = !told; send({ type: 'meetCoachSet', callId, action: 'hidden', value: told });
 }
 new MutationObserver(() => { if (host) render(); }).observe(page, { attributes: true, attributeFilter: ['data-superchrome-sharing'] });
 const typing = () => !!(host && els && root?.activeElement === els.input);
 // Keys typed in the field stay in the field: Meet's shortcuts (listening on the document) never see them. Enter asks,
 // Escape closes the field. Escape elsewhere closes the suggestion, while it shows.
 for (const kind of ['keydown', 'keyup', 'keypress']) {
  addEventListener(kind, event => {
   if (!typing()) return;
   event.stopImmediatePropagation();
   if (kind !== 'keydown' || event.isComposing) return;
   if (event.key === 'Enter') { event.preventDefault(); askAI(); }
   else if (event.key === 'Escape') { event.preventDefault(); els.input.value = ''; closeAsk(); }
  }, true);
 }
 addEventListener('keydown', event => { if (event.key === 'Escape' && host && els && !outOfSight() && !els.cue.hidden && !typing()) dismiss(); }, true);

 // The same colors as the bar it hangs under (meet-recorder.js): what is painted at the top of the page.
 function theme() {
  if (host && els) globalThis.SuperChromeTheme?.apply(host, globalThis.SuperChromeTheme.at?.(Math.round(innerWidth / 2), 3, host));
 }

 // Runs every second: the suggestion on show and the talk nudge.
 function tick() {
  if (!els || !state) return;
  const ms = elapsed();
  // Talk time: a new nudge shows when nothing else does, once, and at most one every 10 minutes.
  const nudge = state.talk?.cue;
  if (nudge && !talkSeen.has(nudge.key) && !talkCue && ms - talkAt >= TALK_GAP_MS && !(state.cues && state.cue && state.cue.i !== hiddenCue && ms - state.cue.t < CUE_MS)) { talkSeen.add(nudge.key); talkCue = { ...nudge, at: ms }; talkAt = ms; }
  if (talkCue && ms - talkCue.at > TALK_CUE_MS) talkCue = null;
  const cue = current();
  els.cue.hidden = !cue;
  if (cue && els.cueText.textContent !== cue.text) {
   els.cue.toggleAttribute('data-warn', cue.kind === 'talk'); els.cueYours.hidden = !cue.mine;
   els.cueText.textContent = cue.text; els.cueWhy.textContent = cue.why || ''; els.cueWhy.hidden = !cue.why;
  }
 }

 // An answer, with its key words in bold and the times it quotes ([12:40]) set apart.
 function answerText(node, text) {
  const times = part => part.split(/(\[\d{1,2}:\d{2}(?::\d{2})?\])/).filter(Boolean).map(bit => (/^\[\d/.test(bit) ? el('span', 'ts', bit.slice(1, -1)) : document.createTextNode(bit)));
  // **words** are the answer's anchors, in bold so it reads at a glance.
  node.replaceChildren(...String(text || '').split(/(\*\*[^*\n]+?\*\*)/).filter(Boolean).flatMap(part => {
   if (!/^\*\*[^*]/.test(part) || !part.endsWith('**')) return times(part.replace(/\*\*/g, ''));
   const strong = el('strong'); strong.append(...times(part.slice(2, -2))); return [strong];
  }));
 }

 function render() {
  if (!els || !state) return;
  host.style.display = outOfSight() ? 'none' : ''; tellHidden();
  tick();
  // Ask: open from the bar's button, and while a question waits or its answer shows.
  const shown = state.ask !== false ? shownAsk() : null;
  els.ask.hidden = state.ask === false || !(open || shown);
  els.answerBox.hidden = !shown;
  els.answerBox.toggleAttribute('data-busy', !!shown?.pending); els.answerBox.toggleAttribute('data-error', !!shown?.error);
  if (shown) {
   els.answerQ.textContent = shown.q;
   if (shown.pending) els.answerA.textContent = 'Looking through the call…';
   else if (shown.error) els.answerA.textContent = shown.error;
   else answerText(els.answerA, shown.a);
  }
  els.sendButton.disabled = !els.input.value.trim();
 }

 chrome.runtime.onMessage.addListener(message => {
  if (message?.type !== 'meetCoach' || !host || message.callId !== callId) return;
  state = message.state; render();
 });

 globalThis.SuperChromeMeetCoach = {
  async start(call) {
   this.stop();
   callId = call.callId; startedAt = call.startedAt; state = null; hiddenCue = -1;
   talkCue = null; talkSeen = new Set(); talkAt = -Infinity; asking = null; closedAsks = new Set(); open = false; hidden = !!call.hidden; told = false;
   let reply = null;
   try { reply = await send({ type: 'meetCoachGet', callId }); } catch { /* reloaded */ }
   if (callId !== call.callId || !reply?.state || (!reply.state.cues && !reply.state.ask && !reply.state.talk)) return; // all switched off: nothing to show
   state = reply.state;
   build(); theme(); render();
   timer = setInterval(() => { theme(); tick(); }, 1000);
  },
  // Whether the bar should offer Ask.
  canAsk() { return !!(host && state && state.ask !== false); },
  // The bar's Ask button: opens the field (focused), or closes it.
  toggleAsk() {
   if (!els) return false;
   if (!els.ask.hidden) { closeAsk(); return false; }
   open = true; render(); els.input.focus();
   return true;
  },
  askOpen() { return !!(els && !els.ask.hidden); },
  // What is open under the bar (its menu, a note) takes this much room: Call Coach starts below it.
  setPush(px) { host?.style.setProperty('--push', `${px}px`); },
  setHidden(value) { hidden = !!value; if (host) render(); },
  stop() {
   clearInterval(timer); timer = 0; callId = '';
   host?.remove(); host = null; root = null; els = null; state = null;
  }
 };
})();
