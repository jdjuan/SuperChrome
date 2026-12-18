(() => {
 if (globalThis.SuperChromeMeetCoach) return;
 // Call Coach: the panel on a recorded Meet or Zoom call. It is small on purpose and shows two things:
 //  - one suggestion at a time, only when there is something worth asking or saying: an AI question, an open point
 //    of the call's playbook, a time or talk-time reminder. It only closes (×, or Escape). When you ask it in the
 //    call, the AI notices in the transcript and it leaves by itself, counted as used; closed, it counts as not
 //    helpful at that moment. Both stay with the call, and the AI reads them during it and Call Coach learns from them.
 //  - a field to ask the AI about the call ("what did she say about the budget?"), answered from the transcript so far.
 //    Only the last answer shows; every question and answer stays with the call.
 // The playbook's checklist, the promises and what the call is about stay behind the scenes: they steer the suggestions
 // and the answers, and show on the Calls page after the call. The kind of call and its purpose are set before joining.
 // The same panel runs in two places: on the Meet page (meet-recorder.js starts and stops it) and in Chrome's
 // side panel (coach.js), which stays in view while you present another tab and is not part of a shared tab.
 // While the side panel is open the one on the Meet page hides; when Call Coach is set to live in the side panel
 // (the default), the one on the Meet page is only a small bar that opens it. The background sends the state after
 // every change.
 const LENGTHS = [0, 15, 30, 45, 60, 90], CUE_MS = 3 * 60 * 1000, TALK_CUE_MS = 2 * 60 * 1000, TALK_GAP_MS = 10 * 60 * 1000;
 const WARN = new Set(['time', 'talk']);
 const ICON = {
  logo: 'M9 12.5l2.2 2.2L15.5 10M12 21a9 9 0 100-18 9 9 0 000 18z',
  side: 'M5 4h14a1 1 0 011 1v14a1 1 0 01-1 1H5a1 1 0 01-1-1V5a1 1 0 011-1zM14 4v16',
  fold: 'M6 15l6-6 6 6', close: 'M6 6l12 12M18 6L6 18',
  send: 'M12 19V5M6 11l6-6 6 6'
 };
 const CSS = `
  :host{--wash:#e7eefc;--line:#d6deeb;--warn:#8a5300;--warnwash:#fff1d6;--q:#edf1f8;--shadow:0 18px 48px #0f1b3340}
  :host([data-superchrome-theme=dark]){--wash:#2a3d61;--line:#3b4b68;--warn:#ffd28a;--warnwash:#43361c;--q:#2a3a57;--shadow:0 18px 48px #000a}
  *{box-sizing:border-box}
  .panel{position:fixed;left:var(--x,16px);top:var(--y,16px);width:288px;max-height:calc(100vh - var(--y,16px) - 16px);display:flex;flex-direction:column;border:1px solid var(--line);border-radius:16px;
   color:var(--sc-text,#182238);background:var(--sc-surface,#fff);box-shadow:var(--shadow);font:500 12.5px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased;overflow:hidden}
  :host([data-side]) .panel{position:static;width:auto;height:auto;max-height:none;border:0;border-radius:0;box-shadow:none;background:transparent}
  button,input{font:inherit;color:inherit;margin:0}
  button:focus-visible{outline:2px solid var(--sc-accent,#294cc7);outline-offset:2px}
  .head{display:flex;align-items:center;gap:6px;padding:8px 6px 8px 12px;cursor:grab;user-select:none;touch-action:none}
  :host([data-side]) .head{cursor:default;padding:12px 10px 8px 14px}
  .head svg.logo{width:16px;height:16px;flex:none;color:var(--sc-accent,#294cc7)}
  .head strong{font-size:12.5px;font-weight:700;white-space:nowrap}
  .dot{display:none;width:7px;height:7px;border-radius:50%;background:var(--sc-accent,#294cc7);flex:none}
  .panel[data-collapsed][data-cue] .dot{display:block}
  button.time{margin-left:auto;padding:2px 7px;border:0;border-radius:999px;background:transparent;color:var(--sc-muted,#526078);font-size:11.5px;font-weight:650;font-variant-numeric:tabular-nums;cursor:pointer;white-space:nowrap}
  button.time:hover{background:var(--sc-button,#edf1f8);color:var(--sc-text,#182238)}
  button.time[data-low]{color:var(--warn);background:var(--warnwash)}
  button.icon{display:grid;place-items:center;width:24px;height:24px;padding:0;border:0;border-radius:7px;background:transparent;color:var(--sc-muted,#526078);cursor:pointer;flex:none}
  button.icon:hover{background:var(--sc-button,#edf1f8);color:var(--sc-text,#182238)}
  button.icon svg{width:14px;height:14px}
  .panel[data-collapsed] button.fold svg{transform:rotate(180deg)}
  .panel[data-compact] .head{cursor:pointer}
  .panel[data-compact] button.fold{display:none}
  svg{fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
  .cue{position:relative;max-height:40vh;overflow-y:auto;margin:0 8px 8px;padding:10px 32px 10px 12px;border-radius:12px;background:var(--wash)}
  :host([data-side]) .cue{margin:0 12px 10px}
  .cue[data-warn]{background:var(--warnwash)}
  .cue .text{font-size:14px;font-weight:650;line-height:1.35;overflow-wrap:anywhere}
  .cue .why{margin:4px 0 0;font-size:11.5px;color:var(--sc-muted,#526078)}
  .cue[data-warn] .why{color:var(--sc-text,#182238)}
  .cue button.close{position:absolute;top:6px;right:6px}
  .cue button.close:hover{background:transparent;color:var(--sc-text,#182238)}
  .head,.cue{flex:none}
  .body{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;padding:0 8px 8px}
  :host([data-side]) .body{padding:0 12px 12px}
  .panel[data-collapsed] .body{display:none}
  .answer{position:relative;margin:0 0 8px;padding:8px 30px 8px 10px;border-radius:12px;border:1px solid var(--line)}
  .answer .q{margin:0 0 3px;font-size:11.5px;font-weight:650;color:var(--sc-muted,#526078);overflow-wrap:anywhere}
  .answer .a{margin:0;font-size:13px;line-height:1.5;white-space:pre-line;overflow-wrap:anywhere}
  .answer .ts{padding:0 5px;border-radius:5px;background:var(--q);font-size:11px;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap}
  .answer button.close{position:absolute;top:5px;right:5px}
  .answer[data-busy] .a{color:var(--sc-muted,#526078)}
  .answer[data-error] .a{color:var(--sc-muted,#526078)}
  form{position:sticky;bottom:0;display:flex;align-items:center;gap:4px;margin:0;padding:3px 3px 3px 10px;border:1px solid var(--line);border-radius:12px;background:var(--sc-surface,#fff)}
  :host([data-side]) form{background:transparent}
  form:focus-within{border-color:var(--sc-accent,#294cc7)}
  input{flex:1;min-width:0;padding:5px 0;border:0;outline:0;background:transparent;font-size:12.5px}
  input::placeholder{color:var(--sc-muted,#526078);opacity:1}
  button.send{display:grid;place-items:center;width:26px;height:26px;padding:0;border:0;border-radius:9px;background:var(--sc-accent,#294cc7);color:var(--sc-surface,#fff);cursor:pointer;flex:none}
  button.send:disabled{opacity:.45;cursor:default}
  button.send svg{width:14px;height:14px}
  [hidden]{display:none!important}
  @media (prefers-reduced-motion:no-preference){.cue{animation:in .28s ease-out}@keyframes in{from{opacity:0;transform:translateY(-4px)}}}`;

 // On the Meet page the host takes no room (the panel inside is fixed); in the side panel it is the page.
 const ON_PAGE = 'position:fixed;inset:0 auto auto 0;width:0;height:0;z-index:2147483646;', IN_SIDE = 'display:block;position:static;width:auto;height:auto;';
 let host = null, root = null, els = null, callId = '', startedAt = 0, state = null, timer = 0, side = false;
 let ui = { collapsed: false, x: null, y: null };
 let hiddenCue = -1, timeCue = null, timeWarned = false, dragged = false;
 let talkCue = null, talkSeen = new Set(), talkAt = -Infinity;
 // Your question from the moment you send it until the background has it: { id, q }. After that the state's answer
 // (the last question asked, from here or the other panel) shows, waiting, answered or failed.
 let asking = null, closedAsks = new Set();
 // Call Coach lives in the side panel: on the Meet page only the small bar shows.
 const compact = () => !side && state?.place === 'side';
 // What the suggestion box shows: AI's suggestion first, then a time reminder, then a talk time nudge.
 function current() {
  if (!state) return null;
  const live = state.cues && state.cue && state.cue.i !== hiddenCue && elapsed() - state.cue.t < CUE_MS ? state.cue : null;
  return live || timeCue || talkCue;
 }

 function send(message) {
  return new Promise(resolve => {
   try { chrome.runtime.sendMessage(message, reply => { void chrome.runtime.lastError; resolve(reply); }); }
   catch { resolve(null); } // SuperChrome was reloaded; this page needs a refresh
  });
 }
 const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
 function svg(name, cls) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); if (cls) s.setAttribute('class', cls);
  p.setAttribute('d', ICON[name]); s.append(p);
  return s;
 }
 const clock = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
 const elapsed = () => Date.now() - startedAt;
 // Messages from the Meet page are named meet…; the side panel is an extension page and uses its own names.
 const set = (action, extra) => send({ type: side ? 'coachSet' : 'meetCoachSet', callId, action, ...extra }).then(reply => { if (reply?.state && host) { state = reply.state; render(); } });

 function build() {
  host = document.createElement('superchrome-call-coach');
  host.style.cssText = side ? IN_SIDE : ON_PAGE; host.toggleAttribute('data-side', side);
  const shadow = root = host.attachShadow({ mode: 'closed' }), style = document.createElement('style');
  style.textContent = CSS;
  const panel = el('div', 'panel'); panel.setAttribute('role', 'complementary'); panel.setAttribute('aria-label', 'Call Coach');
  // Header: drag it to move the panel.
  const head = el('div', 'head'), time = el('button', 'time'), toSide = el('button', 'icon'), fold = el('button', 'icon fold');
  toSide.append(svg('side')); fold.append(svg('fold'));
  fold.hidden = side;
  fold.setAttribute('aria-label', 'Collapse or expand Call Coach'); fold.title = 'Collapse or expand';
  head.append(svg('logo', 'logo'), el('strong', '', 'Call Coach'), el('i', 'dot'), time, toSide, fold);
  // The suggestion on show: it only closes.
  const cue = el('div', 'cue'); cue.setAttribute('role', 'status'); cue.setAttribute('aria-live', 'polite');
  const cueText = el('div', 'text'), cueWhy = el('p', 'why'), cueClose = el('button', 'icon close');
  cueClose.append(svg('close')); cueClose.setAttribute('aria-label', 'Close this suggestion'); cueClose.title = 'Close (Esc). Once you ask it, it goes away by itself.';
  cue.append(cueText, cueWhy, cueClose);
  // Ask about this call: the last answer, and the field.
  const body = el('div', 'body'), answerBox = el('div', 'answer'), answerQ = el('p', 'q'), answerA = el('p', 'a'), answerClose = el('button', 'icon close');
  answerBox.setAttribute('aria-live', 'polite');
  answerClose.append(svg('close')); answerClose.setAttribute('aria-label', 'Close this answer'); answerClose.title = 'Close';
  answerBox.append(answerQ, answerA, answerClose);
  const form = el('form'), input = el('input'), sendButton = el('button', 'send');
  input.type = 'text'; input.maxLength = 300; input.placeholder = 'Ask about this call'; input.setAttribute('aria-label', 'Ask the AI about this call'); input.autocomplete = 'off';
  sendButton.type = 'submit'; sendButton.append(svg('send')); sendButton.setAttribute('aria-label', 'Ask'); sendButton.title = 'Ask (Enter)';
  form.append(input, sendButton);
  body.append(answerBox, form);
  panel.append(head, cue, body);
  shadow.append(style, panel);
  (document.body || document.documentElement).append(host);
  els = { panel, head, time, toSide, fold, cue, cueText, cueWhy, body, answerBox, answerQ, answerA, form, input, sendButton };

  fold.addEventListener('click', () => { ui.collapsed = !ui.collapsed; save(); render(); });
  toSide.addEventListener('click', () => (side ? close() : send({ type: 'meetCoachSide' }))); // a side panel closes like a window
  // On the call, when Call Coach lives in the side panel: the small bar opens it with a click anywhere on it.
  head.addEventListener('click', event => { if (!side && compact() && !dragged && !event.target.closest('button')) send({ type: 'meetCoachSide' }); dragged = false; });
  time.addEventListener('click', () => {
   const next = LENGTHS[(LENGTHS.indexOf(state?.plannedMin || 0) + 1) % LENGTHS.length];
   timeWarned = false; timeCue = null;
   if (state) state.plannedMin = next;
   render(); set('length', { minutes: next });
  });
  cueClose.addEventListener('click', dismiss);
  // Closing closes that question: one asked after it still shows when its answer comes.
  answerClose.addEventListener('click', () => {
   const id = shownAsk()?.id;
   if (!id) return;
   closedAsks.add(id); if (asking?.id === id) asking = null;
   render(); send({ type: side ? 'coachAsk' : 'meetCoachAsk', callId, id, close: true });
  });
  input.addEventListener('input', () => { sendButton.disabled = !input.value.trim(); });
  form.addEventListener('submit', event => { event.preventDefault(); askAI(); });
  if (!side) drag(head, panel);
 }

 async function askAI() {
  const q = els.input.value.trim();
  if (!q) return;
  const mine = callId, id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  asking = { id, q, pending: true }; els.input.value = ''; render();
  const reply = await send({ type: side ? 'coachAsk' : 'meetCoachAsk', callId, id, question: q });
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

 // Closing a suggestion: kept with the call as not helpful at that moment. A time or talk reminder only goes away.
 function dismiss() {
  const showing = current();
  if (showing?.kind === 'time') { timeCue = null; render(); return; }
  if (showing?.kind === 'talk') { talkCue = null; render(); return; }
  const cue = state?.cue;
  if (!cue) return;
  hiddenCue = cue.i; state.cue = null;
  render(); set('cue', { i: cue.i, used: false });
 }
 const typing = () => !!(host && els && root?.activeElement === els.input);
 // Keys typed in the field stay in the field: Meet's shortcuts (listening on the document) never see them. Enter asks,
 // Escape clears the field. Escape elsewhere closes the suggestion, when this panel is the one in view.
 for (const kind of ['keydown', 'keyup', 'keypress']) {
  addEventListener(kind, event => {
   if (!typing()) return;
   event.stopImmediatePropagation();
   if (kind !== 'keydown' || event.isComposing) return;
   if (event.key === 'Enter') { event.preventDefault(); askAI(); }
   else if (event.key === 'Escape') { event.preventDefault(); els.input.value = ''; els.sendButton.disabled = true; els.input.blur(); }
  }, true);
 }
 addEventListener('keydown', event => { if (event.key === 'Escape' && host && els && !els.cue.hidden && !typing() && host.style.display !== 'none') dismiss(); }, true);

 function drag(handle, panel) {
  let from = null;
  handle.addEventListener('pointerdown', event => {
   if (event.button !== 0 || event.target.closest('button')) return;
   const box = panel.getBoundingClientRect();
   from = { dx: event.clientX - box.left, dy: event.clientY - box.top };
   handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener('pointermove', event => { if (from) { dragged = true; ui.x = event.clientX - from.dx; ui.y = event.clientY - from.dy; place(); } });
  const end = () => { if (from) { from = null; save(); } };
  handle.addEventListener('pointerup', end); handle.addEventListener('pointercancel', end);
 }
 // Keeps the panel inside the window, wherever it was dragged and however the window was resized.
 function place() {
  if (!els || side) return;
  const w = els.panel.offsetWidth || 312, h = Math.min(els.panel.offsetHeight || 60, 120);
  const x = Math.max(8, Math.min(ui.x ?? 16, innerWidth - w - 8)), y = Math.max(8, Math.min(ui.y ?? 16, innerHeight - h - 8));
  els.panel.style.setProperty('--x', x + 'px'); els.panel.style.setProperty('--y', y + 'px');
 }
 addEventListener('resize', place);
 const save = () => { try { chrome.storage.local.set({ meetCoachUi: ui }); } catch { /* reloaded */ } };

 // Colors follow what is painted behind the panel (Meet's call screen is dark whatever the system theme is),
 // or the system theme in the side panel.
 function theme() {
  if (!host) return;
  const T = globalThis.SuperChromeTheme;
  let measured = null;
  if (side) measured = globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  else if (els) { const box = els.panel.getBoundingClientRect(); measured = T?.at?.(Math.max(1, box.left - 5), box.top + 24, host) || T?.at?.(box.left + 24, Math.max(1, box.top - 5), host) || T?.at?.(1, 1, host); }
  T?.apply(host, measured);
  if (side) document.body.style.background = host.dataset.superchromeTheme === 'dark' ? '#1c2940' : '#ffffff';
 }

 // The parts that move with the clock: time, planned length and the suggestion on show. Runs every second.
 function tick() {
  if (!els || !state) return;
  const items = state.checklist ? state.items || [] : [];
  const ms = elapsed(), planned = (state.plannedMin || 0) * 60000, left = planned ? Math.ceil((planned - ms) / 60000) : 0;
  const low = !!planned && left <= Math.min(10, state.plannedMin / 4);
  els.time.textContent = clock(ms) + (planned ? ` / ${state.plannedMin}` : '');
  els.time.title = (planned ? `Planned length: ${state.plannedMin} minutes` : 'No planned length') + '. Click to change: 15, 30, 45, 60, 90 or none.';
  els.time.toggleAttribute('data-low', low);
  // Little planned time left: say once what is still open at the end of the playbook.
  if (low && left > 0 && !timeWarned) {
   timeWarned = true;
   const last = items.length ? items.at(-1).stage : '', open = items.filter(i => !i.done && !i.skipped && i.stage === last).map(i => i.text);
   timeCue = { kind: 'time', text: `${left} minutes left`, why: open.length ? 'Still open: ' + open.slice(0, 3).join(' · ') : 'Wrap up with a clear next step.' };
  }
  // Talk time: a new nudge shows when nothing else does, once, and at most one every 10 minutes.
  const nudge = state.talk?.cue;
  if (nudge && !talkSeen.has(nudge.key) && !talkCue && ms - talkAt >= TALK_GAP_MS && !(state.cues && state.cue && state.cue.i !== hiddenCue && ms - state.cue.t < CUE_MS) && !timeCue) { talkSeen.add(nudge.key); talkCue = { ...nudge, at: ms }; talkAt = ms; }
  if (talkCue && ms - talkCue.at > TALK_CUE_MS) talkCue = null;
  const cue = current();
  els.cue.hidden = !cue; els.panel.toggleAttribute('data-cue', !!cue);
  if (cue && els.cueText.textContent !== cue.text) {
   els.cue.dataset.kind = cue.kind; els.cue.toggleAttribute('data-warn', WARN.has(cue.kind));
   els.cueText.textContent = cue.text; els.cueWhy.textContent = cue.why || ''; els.cueWhy.hidden = !cue.why;
  }
 }

 // An answer, with the times it quotes ([12:40]) set apart.
 function answerText(node, text) {
  node.replaceChildren(...String(text || '').split(/(\[\d{1,2}:\d{2}(?::\d{2})?\])/).filter(Boolean).map(part => (/^\[\d/.test(part) ? el('span', 'ts', part.slice(1, -1)) : document.createTextNode(part))));
 }

 function render() {
  if (!els || !state) return;
  // While the side panel is open, the panel on the Meet page steps aside.
  if (!side) host.style.display = state.side ? 'none' : '';
  els.panel.toggleAttribute('data-compact', compact());
  els.panel.toggleAttribute('data-collapsed', !side && (compact() || !!ui.collapsed));
  els.toSide.title = side ? (state.place === 'side' ? 'Close the side panel. Call Coach stays as a small bar on the call.' : 'Close the side panel and show Call Coach on the Meet call again')
   : 'Open in the side panel: it stays in view while you present another tab, and people who see a tab you share do not see it';
  els.toSide.setAttribute('aria-label', side ? (state.place === 'side' ? 'Close the side panel' : 'Move Call Coach back onto the Meet call') : 'Open Call Coach in the side panel');
  tick();
  // Ask about this call: only the last answer, until it is closed.
  els.body.hidden = state.ask === false;
  const shown = shownAsk();
  els.answerBox.hidden = !shown;
  els.answerBox.toggleAttribute('data-busy', !!shown?.pending); els.answerBox.toggleAttribute('data-error', !!shown?.error);
  if (shown) {
   els.answerQ.textContent = shown.q;
   if (shown.pending) els.answerA.textContent = 'Looking through the call…';
   else if (shown.error) els.answerA.textContent = shown.error;
   else answerText(els.answerA, shown.a);
  }
  els.sendButton.disabled = !els.input.value.trim();
  place();
 }

 chrome.runtime.onMessage.addListener(message => {
  if (message?.type !== 'meetCoach' || !host || message.callId !== callId) return;
  state = message.state; render();
 });

 globalThis.SuperChromeMeetCoach = {
  async start(call) {
   this.stop();
   callId = call.callId; startedAt = call.startedAt; state = null; hiddenCue = -1; timeCue = null; timeWarned = false;
   talkCue = null; talkSeen = new Set(); talkAt = -Infinity; asking = null; closedAsks = new Set();
   let reply = null, saved = {};
   side = !!call.side;
   try { [reply, saved] = await Promise.all([send({ type: side ? 'coachGet' : 'meetCoachGet', callId }), chrome.storage.local.get({ meetCoachUi: null })]); } catch { /* reloaded */ }
   if (callId !== call.callId || !reply?.state || (!reply.state.cues && !reply.state.checklist && !reply.state.ask)) return; // all switched off: no panel
   if (saved?.meetCoachUi) ui = { ...ui, ...saved.meetCoachUi };
   state = reply.state;
   build(); theme(); render();
   timer = setInterval(() => { theme(); tick(); }, 1000);
  },
  stop() {
   clearInterval(timer); timer = 0; callId = '';
   host?.remove(); host = null; root = null; els = null; state = null;
  }
 };
})();
