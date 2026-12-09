(() => {
 if (globalThis.SuperChromeMeetCoach) return;
 // Call Coach: the panel on a recorded Meet call. It shows what you said the call is about (you can write or change
 // it here), the kind of call (its playbook), the checklist of what this kind of call should cover, ticked by AI as
 // the conversation gets there (or by you with a click; an item that does not apply to this call can be skipped, and
 // leaves the count), one suggestion at a time when there is something worth asking or saying, and the promises heard
 // so far with their dates. Without a specific playbook ("Any call") the checklist is only the goal and the next steps.
 // Every suggestion can be rated (used it, good, good but not for this call, not useful); the ratings stay with the
 // call, and the AI reads them during it.
 // The same panel runs in two places: on the Meet page (meet-recorder.js starts and stops it) and in Chrome's
 // side panel (coach.js), which stays in view while you present another tab and is not part of a shared tab.
 // While the side panel is open the one on the Meet page hides; when Call Coach is set to live in the side panel
 // (the default), the one on the Meet page is only a small bar that opens it. The background sends the state after
 // every change. Talk time: how much of the talking is yours, against what fits this kind of call, with a nudge
 // when you talk long without a break or too much or too little (at most one every 10 minutes).
 const LENGTHS = [0, 15, 30, 45, 60, 90], CUE_MS = 3 * 60 * 1000, TALK_CUE_MS = 2 * 60 * 1000, TALK_GAP_MS = 10 * 60 * 1000;
 const KIND = { ask: 'Ask', clarify: 'Clarify', mention: 'Mention', confirm: 'Confirm', time: 'Time', talk: 'Talk time' };
 const SOURCE = { default: 'Detecting the kind of call', title: 'From the title', remembered: 'Same as last time', ai: 'Picked by AI', you: '' };
 const ICON = {
  logo: 'M9 12.5l2.2 2.2L15.5 10M12 21a9 9 0 100-18 9 9 0 000 18z',
  side: 'M5 4h14a1 1 0 011 1v14a1 1 0 01-1 1H5a1 1 0 01-1-1V5a1 1 0 011-1zM14 4v16',
  fold: 'M6 15l6-6 6 6', check: 'M5 12.5l4.2 4.2L19 7', close: 'M6 6l12 12M18 6L6 18',
  skip: 'M5.6 5.6l12.8 12.8M12 21a9 9 0 100-18 9 9 0 000 18z', back: 'M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 010 11H11', dash: 'M7 12h10',
  edit: 'M4 20h4L18.5 9.5a2.1 2.1 0 00-4-4L4 16v4zM13.5 6.5l4 4', plus: 'M12 5v14M5 12h14'
 };
 const CSS = `
  :host{--ok:#0b7a43;--okwash:#e3f4ea;--warn:#8a5300;--warnwash:#fff1d6;--wash:#e7eefc;--line:#d6deeb;--shadow:0 18px 48px #0f1b3340}
  :host([data-superchrome-theme=dark]){--ok:#8fe0b0;--okwash:#1f3d33;--warn:#ffd28a;--warnwash:#43361c;--wash:#2a3d61;--line:#3b4b68;--shadow:0 18px 48px #000a}
  *{box-sizing:border-box}
  .panel{position:fixed;left:var(--x,16px);top:var(--y,16px);width:312px;max-height:calc(100vh - var(--y,16px) - 16px);display:flex;flex-direction:column;border:1px solid var(--line);border-radius:18px;
   color:var(--sc-text,#182238);background:var(--sc-surface,#fff);box-shadow:var(--shadow);font:500 12.5px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased;overflow:hidden}
  :host([data-side]) .panel{position:static;width:auto;height:100vh;max-height:none;border:0;border-radius:0;box-shadow:none}
  button,select{font:inherit;color:inherit;margin:0}
  button:focus-visible,select:focus-visible{outline:2px solid var(--sc-accent,#294cc7);outline-offset:2px}
  .head{display:flex;align-items:center;gap:6px;padding:10px 8px 10px 12px;cursor:grab;user-select:none;touch-action:none}
  :host([data-side]) .head{cursor:default}
  .head svg.logo{width:18px;height:18px;flex:none;color:var(--sc-accent,#294cc7)}
  .head strong{font-size:13px;font-weight:700;letter-spacing:-.1px;white-space:nowrap}
  .tally{display:none;font-size:11.5px;font-weight:700;color:var(--sc-muted,#526078);font-variant-numeric:tabular-nums}
  .panel[data-collapsed] .tally{display:inline}
  .dot{display:none;width:7px;height:7px;border-radius:50%;background:var(--sc-accent,#294cc7);flex:none}
  .panel[data-collapsed][data-cue] .dot{display:block}
  button.time{margin-left:auto;padding:3px 8px;border:0;border-radius:999px;background:transparent;color:var(--sc-muted,#526078);font-size:11.5px;font-weight:650;font-variant-numeric:tabular-nums;cursor:pointer;white-space:nowrap}
  button.time:hover{background:var(--sc-button,#edf1f8);color:var(--sc-text,#182238)}
  button.time[data-low]{color:var(--warn);background:var(--warnwash)}
  button.icon{display:grid;place-items:center;width:26px;height:26px;padding:0;border:0;border-radius:8px;background:transparent;color:var(--sc-muted,#526078);cursor:pointer;flex:none}
  button.icon:hover{background:var(--sc-button,#edf1f8);color:var(--sc-text,#182238)}
  button.icon svg{width:15px;height:15px}
  .panel[data-collapsed] button.fold svg{transform:rotate(180deg)}
  svg{fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
  .cue{margin:0 10px 10px;padding:10px 10px 10px 12px;border-radius:12px;background:var(--wash);border-left:3px solid var(--sc-accent,#294cc7)}
  .cue[data-kind=time],.cue[data-kind=talk]{background:var(--warnwash);border-left-color:var(--warn)}
  .cue header{display:flex;align-items:center;gap:4px;margin-bottom:2px}
  .cue .kind{margin-right:auto;font-size:10.5px;font-weight:800;letter-spacing:.07em;text-transform:uppercase;color:var(--sc-accent,#294cc7)}
  .cue[data-kind=time] .kind,.cue[data-kind=talk] .kind{color:var(--warn)}
  .panel[data-compact] .head{cursor:pointer}
  .panel[data-compact] button.fold{display:none}
  .talk{display:flex;align-items:center;gap:8px;margin:0 2px 8px;font-size:11px;font-weight:700;color:var(--sc-muted,#526078);font-variant-numeric:tabular-nums}
  .talk .label{text-transform:uppercase;letter-spacing:.07em;font-size:10.5px;font-weight:800;white-space:nowrap}
  .talk .meter{position:relative;flex:1;height:6px;border-radius:3px;background:var(--line)}
  .talk .fit{position:absolute;top:-2px;bottom:-2px;border:1.5px solid var(--sc-muted,#526078);border-radius:4px;opacity:.55}
  .talk .you{position:absolute;left:0;top:0;bottom:0;border-radius:3px;background:var(--ok)}
  .talk[data-off] .you{background:var(--warn)}
  .talk[data-off] .value{color:var(--warn)}
  .talk .value{white-space:nowrap}
  .cue .text{font-size:14px;font-weight:650;line-height:1.35;overflow-wrap:anywhere}
  .cue .why{margin:4px 0 0;font-size:11.5px;color:var(--sc-muted,#526078)}
  .rate{display:grid;grid-template-columns:repeat(auto-fit,minmax(104px,1fr));gap:5px;margin-top:8px}
  button.chip{white-space:nowrap;text-align:center;padding:3px 8px;border:1px solid var(--sc-accent,#294cc7);border-radius:999px;background:transparent;color:var(--sc-accent,#294cc7);font-size:11px;font-weight:700;cursor:pointer}
  button.chip:hover{background:var(--sc-accent,#294cc7);color:var(--sc-surface,#fff)}
  button.chip.bad{border-color:var(--sc-muted,#526078);color:var(--sc-muted,#526078)}
  button.chip.bad:hover{background:var(--sc-muted,#526078);color:var(--sc-surface,#fff)}
  .cue button.icon{width:22px;height:22px}.cue button.icon:hover{background:transparent;color:var(--sc-text,#182238)}
  .body{display:flex;flex-direction:column;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:0 10px 10px;scrollbar-width:thin}
  .panel[data-collapsed] .body{display:none}
  .type{display:flex;flex-direction:column;gap:3px;margin-bottom:10px}
  select{width:100%;padding:7px 28px 7px 10px;border:1px solid var(--line);border-radius:10px;background-color:var(--sc-button,#edf1f8);font-size:12.5px;font-weight:650;cursor:pointer;appearance:none;text-overflow:ellipsis;
   background-image:linear-gradient(45deg,transparent 50%,currentColor 50%),linear-gradient(135deg,currentColor 50%,transparent 50%);background-position:calc(100% - 15px) 50%,calc(100% - 10px) 50%;background-size:5px 5px;background-repeat:no-repeat}
  select:hover{border-color:var(--sc-accent,#294cc7)}
  .source{padding-left:2px;font-size:11px;color:var(--sc-muted,#526078)}
  .purpose{margin-bottom:10px}
  .purpose .shown{display:flex;align-items:flex-start;gap:4px;padding:7px 4px 7px 10px;border-radius:10px;background:var(--wash)}
  .purpose .label{display:block;font-size:10.5px;font-weight:800;letter-spacing:.07em;text-transform:uppercase;color:var(--sc-muted,#526078)}
  .purpose .said{flex:1;min-width:0;overflow-wrap:anywhere;white-space:pre-line;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}
  .purpose .shown button.icon{width:24px;height:24px}
  button.add{display:flex;align-items:center;gap:6px;width:100%;padding:7px 10px;border:1px dashed var(--line);border-radius:10px;background:transparent;color:var(--sc-muted,#526078);font-size:12px;font-weight:650;text-align:left;cursor:pointer}
  button.add:hover{border-color:var(--sc-accent,#294cc7);color:var(--sc-text,#182238)}
  button.add svg{width:14px;height:14px;flex:none}
  .purpose textarea{display:block;width:100%;min-height:64px;padding:7px 10px;border:1px solid var(--sc-accent,#294cc7);border-radius:10px;resize:vertical;font:inherit;font-size:12.5px;color:inherit;background:var(--sc-surface,#fff)}
  .purpose textarea:focus-visible{outline:2px solid var(--sc-accent,#294cc7);outline-offset:-2px}
  .purpose .actions{display:flex;align-items:center;gap:6px;margin-top:6px}
  .purpose .actions small{margin-left:auto;font-size:11px;color:var(--sc-muted,#526078)}
  button.save{padding:4px 12px;border:0;border-radius:999px;background:var(--sc-accent,#294cc7);color:var(--sc-surface,#fff);font-size:11.5px;font-weight:700;cursor:pointer}
  button.cancel{padding:4px 10px;border:0;border-radius:999px;background:transparent;color:var(--sc-muted,#526078);font-size:11.5px;font-weight:700;cursor:pointer}
  button.cancel:hover{background:var(--sc-button,#edf1f8);color:var(--sc-text,#182238)}
  .progress{display:flex;align-items:center;gap:8px;margin-bottom:8px}
  .bar{display:flex;flex:1;gap:5px}.bar span{display:flex;flex:1;gap:2px}
  .bar i{flex:1;height:5px;border-radius:3px;background:var(--line);transition:background .3s}
  .bar i[data-done]{background:var(--ok)}
  .count{font-size:11px;font-weight:700;color:var(--sc-muted,#526078);font-variant-numeric:tabular-nums;white-space:nowrap}
  .stage{margin:0}
  button.stagehead{display:flex;align-items:center;gap:6px;width:100%;padding:7px 2px 3px;border:0;background:transparent;cursor:pointer;font-size:10.5px;font-weight:800;letter-spacing:.07em;text-transform:uppercase;color:var(--sc-muted,#526078)}
  button.stagehead:hover{color:var(--sc-text,#182238)}
  .stage[data-now] button.stagehead{color:var(--sc-accent,#294cc7)}
  .stagehead .n{margin-left:auto;font-variant-numeric:tabular-nums;letter-spacing:0}
  .stage[data-done] .stagehead .n{color:var(--ok)}
  ul{list-style:none;margin:0;padding:0}
  .stage[data-closed] ul{display:none}
  li.row{display:flex;align-items:flex-start;gap:2px}
  button.item{display:flex;align-items:flex-start;gap:8px;flex:1;min-width:0;padding:5px 6px;border:0;border-radius:8px;background:transparent;text-align:left;cursor:pointer;line-height:1.35}
  button.item span:last-child{min-width:0;overflow-wrap:anywhere}
  button.item:hover{background:var(--sc-button,#edf1f8)}
  button.skip{width:24px;height:24px;margin-top:1px}
  button.skip svg{width:13px;height:13px}
  li.row[data-skipped] button.item{color:var(--sc-muted,#526078)}
  li.row[data-skipped] button.item span:last-child{text-decoration:line-through}
  li.row[data-skipped] .box{border-style:dashed;color:var(--sc-muted,#526078)}
  .box{display:grid;place-items:center;width:16px;height:16px;margin-top:1px;flex:none;border:1.5px solid var(--sc-muted,#526078);border-radius:50%;color:transparent}
  .box svg{width:10px;height:10px;stroke-width:3}
  button.item[aria-checked=true]{color:var(--sc-muted,#526078)}
  button.item[aria-checked=true] .box{border-color:var(--ok);background:var(--ok);color:var(--sc-surface,#fff)}
  button.item[data-next]{font-weight:700}
  button.item[data-next] .box{border-color:var(--sc-accent,#294cc7);box-shadow:0 0 0 3px var(--wash)}
  .follow h3{margin:10px 2px 4px;font-size:10.5px;font-weight:800;letter-spacing:.07em;text-transform:uppercase;color:var(--sc-muted,#526078)}
  .follow li{display:flex;align-items:baseline;gap:6px;padding:4px 6px}
  .follow b{flex:none;max-width:84px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:700}
  .follow .what{flex:1;min-width:0;overflow-wrap:anywhere}
  .when{flex:none;max-width:110px;padding:1px 7px;border-radius:999px;background:var(--okwash);color:var(--ok);font-size:11px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .when[data-none]{background:var(--warnwash);color:var(--warn)}
  .empty{margin:2px 2px 0;font-size:11.5px;color:var(--sc-muted,#526078)}
  [hidden]{display:none!important}
  @media (prefers-reduced-motion:no-preference){
   .cue{animation:in .28s ease-out}@keyframes in{from{opacity:0;transform:translateY(-4px)}}
   button.item[data-fresh] .box{animation:pop .4s ease-out}@keyframes pop{40%{transform:scale(1.35)}}
  }`;

 // On the Meet page the host takes no room (the panel inside is fixed); in the side panel it is the page.
 const ON_PAGE = 'position:fixed;inset:0 auto auto 0;width:0;height:0;z-index:2147483646;', IN_SIDE = 'display:block;position:static;width:auto;height:auto;';
 let host = null, root = null, els = null, callId = '', startedAt = 0, state = null, timer = 0, side = false;
 let ui = { collapsed: false, x: null, y: null };
 const manual = new Map(); // stage name: open or closed by hand
 let hiddenCue = -1, timeCue = null, timeWarned = false, known = new Set(), dragged = false;
 let talkCue = null, talkSeen = new Set(), talkAt = -Infinity, editing = false;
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
  const head = el('div', 'head'), tally = el('span', 'tally'), time = el('button', 'time'), toSide = el('button', 'icon'), fold = el('button', 'icon fold');
  toSide.append(svg('side')); fold.append(svg('fold'));
  // Its label depends on where Call Coach lives: set in render().
  fold.hidden = side;
  fold.setAttribute('aria-label', 'Collapse or expand Call Coach'); fold.title = 'Collapse or expand';
  head.append(svg('logo', 'logo'), el('strong', '', 'Call Coach'), tally, el('i', 'dot'), time, toSide, fold);
  // The suggestion on show.
  const cue = el('div', 'cue'); cue.setAttribute('role', 'status'); cue.setAttribute('aria-live', 'polite');
  const cueKind = el('span', 'kind'), cueClose = el('button', 'icon');
  cueClose.append(svg('close')); cueClose.setAttribute('aria-label', 'Dismiss suggestion without rating it'); cueClose.title = 'Dismiss without rating (Esc)';
  const cueHead = el('header'); cueHead.append(cueKind, cueClose);
  const cueText = el('div', 'text'), cueWhy = el('p', 'why');
  // Rating: one tap, kept with the call. It is what the suggestions learn from.
  const rate = el('div', 'rate'), used = el('button', 'chip used', 'Used it'), good = el('button', 'chip good', 'Good'), misfit = el('button', 'chip misfit', 'Good, not here'), bad = el('button', 'chip bad', 'Not useful');
  used.title = 'I asked or said this'; good.title = 'Right for this moment, even if I did not use it'; misfit.title = 'A good question, but not for this call: it does not fit what the call is about'; bad.title = 'Wrong, late, obvious or beside the point';
  rate.setAttribute('role', 'group'); rate.setAttribute('aria-label', 'Rate this suggestion'); rate.append(used, good, misfit, bad);
  cue.append(cueHead, cueText, cueWhy, rate);
  // What the call is about, in your words: shown, or a button to write it. Suggestions follow it.
  const purpose = el('section', 'purpose'), shown = el('div', 'shown'), saidBox = el('div'), said = el('div', 'said'), editPurpose = el('button', 'icon');
  editPurpose.append(svg('edit')); editPurpose.setAttribute('aria-label', 'Change what this call is about'); editPurpose.title = 'Change it';
  saidBox.style.cssText = 'flex:1;min-width:0'; saidBox.append(el('span', 'label', 'About this call'), said); shown.append(saidBox, editPurpose);
  const addPurpose = el('button', 'add'); addPurpose.append(svg('plus'), el('span', '', 'What is this call about?'));
  addPurpose.title = 'Say in a few words what you want from this call. Suggestions follow it.';
  const purposeForm = el('div', 'form'), purposeInput = el('textarea'), purposeSave = el('button', 'save', 'Save'), purposeCancel = el('button', 'cancel', 'Cancel'), purposeActions = el('div', 'actions');
  purposeInput.rows = 3; purposeInput.maxLength = 600; purposeInput.setAttribute('aria-label', 'What this call is about');
  purposeInput.placeholder = 'Example: show Ana the new onboarding and get her opinion before Friday.';
  purposeActions.append(purposeSave, purposeCancel, el('small', '', 'Enter to save'));
  purposeForm.append(purposeInput, purposeActions); purposeForm.hidden = true;
  purpose.append(shown, addPurpose, purposeForm);
  // The kind of call, the checklist and the follow-ups.
  const body = el('div', 'body'), type = el('div', 'type'), select = el('select'), source = el('span', 'source');
  select.setAttribute('aria-label', 'Kind of call'); select.title = 'The kind of call decides the checklist and what is suggested';
  type.append(select, source);
  const progress = el('div', 'progress'), bar = el('div', 'bar'), count = el('span', 'count');
  bar.setAttribute('role', 'progressbar'); progress.append(bar, count);
  // Talk time: your share of the talking; the outlined part is what fits this kind of call.
  const talk = el('div', 'talk'), meter = el('div', 'meter'), fit = el('i', 'fit'), you = el('i', 'you'), talkValue = el('span', 'value');
  meter.append(fit, you); talk.append(el('span', 'label', 'Talk time'), meter, talkValue);
  const stages = el('div', 'stages'), follow = el('section', 'follow'), followList = el('ul');
  follow.append(el('h3', '', 'Follow-ups'), followList);
  body.append(purpose, type, progress, talk, stages, follow);
  panel.append(head, cue, body);
  shadow.append(style, panel);
  (document.body || document.documentElement).append(host);
  els = { panel, head, tally, time, toSide, fold, cue, cueKind, cueText, cueWhy, rate, body, purpose, shown, said, addPurpose, purposeForm, purposeInput, type, select, source, progress, bar, count, talk, fit, you, talkValue, stages, follow, followList };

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
  select.addEventListener('change', () => { manual.clear(); set('type', { name: select.value }); });
  used.addEventListener('click', () => answer({ used: true }));
  good.addEventListener('click', () => answer({ used: false, rating: 'good' }));
  misfit.addEventListener('click', () => answer({ used: false, rating: 'misfit' }));
  bad.addEventListener('click', () => answer({ used: false, rating: 'bad' }));
  cueClose.addEventListener('click', () => answer({ used: false }));
  // Writing what the call is about. Keys typed here stay here: Meet's shortcuts never see them.
  const openPurpose = () => { editing = true; purposeInput.value = state?.purpose || ''; render(); purposeInput.focus(); };
  const closePurpose = () => { editing = false; render(); };
  const savePurpose = () => { const text = purposeInput.value.trim(); editing = false; if (state) state.purpose = text; render(); set('purpose', { text }); };
  addPurpose.addEventListener('click', openPurpose); editPurpose.addEventListener('click', openPurpose);
  purposeSave.addEventListener('click', savePurpose); purposeCancel.addEventListener('click', closePurpose);
  for (const kind of ['keydown', 'keyup', 'keypress']) purposeInput.addEventListener(kind, event => event.stopPropagation());
  purposeInput.addEventListener('keydown', event => {
   if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); savePurpose(); }
   else if (event.key === 'Escape') { event.preventDefault(); closePurpose(); }
  });
  if (!side) drag(head, panel);
 }

 // A suggestion is answered once: used, rated good or not useful, or dismissed. The answer is kept with the call.
 // A reminder of the time or of the talk time only goes away.
 function answer(given) {
  const showing = current();
  if (showing?.kind === 'time') { timeCue = null; render(); return; }
  if (showing?.kind === 'talk') { talkCue = null; render(); return; }
  const cue = state?.cue;
  if (!cue) return;
  hiddenCue = cue.i; state.cue = null;
  render(); set('cue', { i: cue.i, ...given });
 }
 addEventListener('keydown', event => { if (event.key === 'Escape' && host && els && !els.cue.hidden && !editing) answer({ used: false }); }, true);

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

 // The parts that move with the clock: time, planned length and the suggestion on show. Runs every second,
 // and never rebuilds the checklist (a click in progress would be lost).
 function tick() {
  if (!els || !state) return;
  const items = state.checklist ? state.items || [] : [];
  const ms = elapsed(), planned = (state.plannedMin || 0) * 60000, left = planned ? Math.ceil((planned - ms) / 60000) : 0;
  const low = !!planned && left <= Math.min(10, state.plannedMin / 4);
  els.time.textContent = clock(ms) + (planned ? ` / ${state.plannedMin} min` : '');
  els.time.title = (planned ? `Planned length: ${state.plannedMin} minutes` : 'No planned length') + '. Click to change: 15, 30, 45, 60, 90 or none.';
  els.time.toggleAttribute('data-low', low);
  // Little planned time left: say once what is still open at the end of the checklist.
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
   els.cue.dataset.kind = cue.kind;
   els.cueKind.textContent = KIND[cue.kind] || 'Suggestion';
   els.cueText.textContent = cue.text; els.cueWhy.textContent = cue.why || ''; els.cueWhy.hidden = !cue.why;
   els.rate.hidden = cue.kind === 'time' || cue.kind === 'talk';
  }
 }

 function render() {
  if (!els || !state) return;
  // Items skipped as not needed stay in the list, struck through, and leave the count and the progress bar.
  const items = state.checklist ? state.items || [] : [], counted = items.filter(i => !i.skipped), done = counted.filter(i => i.done).length;
  // While the side panel is open, the panel on the Meet page steps aside.
  if (!side) host.style.display = state.side ? 'none' : '';
  els.panel.toggleAttribute('data-compact', compact());
  els.panel.toggleAttribute('data-collapsed', !side && (compact() || !!ui.collapsed));
  els.toSide.title = side ? (state.place === 'side' ? 'Close the side panel. Call Coach stays as a small bar on the call.' : 'Close the side panel and show Call Coach on the Meet call again')
   : 'Open in the side panel: it stays in view while you present another tab, and people who see a tab you share do not see it';
  els.toSide.setAttribute('aria-label', side ? (state.place === 'side' ? 'Close the side panel' : 'Move Call Coach back onto the Meet call') : 'Open Call Coach in the side panel');
  els.tally.textContent = counted.length ? `${done}/${counted.length}` : '';
  tick();

  // What the call is about: yours to write or change at any time.
  const purpose = state.purpose || '';
  els.shown.hidden = editing || !purpose; els.addPurpose.hidden = editing || !!purpose; els.purposeForm.hidden = !editing;
  els.said.textContent = purpose; els.said.title = purpose;

  // Kind of call. The general one is the call without a specific playbook: only the goal and the next steps.
  els.type.hidden = els.progress.hidden = els.stages.hidden = !state.checklist;
  const names = state.types.join('|') + '|' + (state.generic || '');
  if (els.select.dataset.names !== names) {
   els.select.replaceChildren(...state.types.map(name => { const o = el('option', '', name === state.generic ? `${name} (no playbook)` : name); o.value = name; return o; }));
   els.select.dataset.names = names;
  }
  if (els.select.value !== state.type && root?.activeElement !== els.select) els.select.value = state.type;
  // With what the call is about, nothing detects a playbook any more.
  const source = state.type !== state.generic ? SOURCE[state.source] ?? '' : purpose ? 'Only the goal and the next steps. Suggestions follow what this call is about.' : state.source === 'default' ? SOURCE.default : 'Only the goal and the next steps.';
  els.source.textContent = source; els.source.hidden = !source;

  // Progress: one segment per item, grouped by stage.
  const stageNames = [...new Set(items.map(i => i.stage))], now = stageNames.find(name => counted.some(i => i.stage === name && !i.done));
  els.bar.replaceChildren(...stageNames.filter(name => counted.some(i => i.stage === name)).map(name => { const mine = counted.filter(i => i.stage === name), group = el('span'); group.style.flexGrow = String(mine.length); group.append(...mine.map(i => { const seg = el('i'); seg.toggleAttribute('data-done', i.done); return seg; })); return group; }));
  els.bar.setAttribute('aria-valuemin', '0'); els.bar.setAttribute('aria-valuemax', String(counted.length)); els.bar.setAttribute('aria-valuenow', String(done));
  els.count.textContent = counted.length ? `${done} of ${counted.length}` : '';

  // Talk time, once anyone else has been heard for a minute.
  const talk = state.talk, range = talk?.range || [20, 65];
  els.talk.hidden = !talk || talk.share == null;
  if (talk && talk.share != null) {
   const recent = talk.recentShare ?? talk.share, off = recent < range[0] || recent > range[1];
   els.you.style.width = talk.share + '%'; els.fit.style.left = range[0] + '%'; els.fit.style.width = Math.max(1, range[1] - range[0]) + '%';
   els.talk.toggleAttribute('data-off', off);
   els.talkValue.textContent = `You ${talk.share}%`;
   els.talk.title = `You talked ${talk.share}% of the call and ${recent}% of the last ${Math.min(10, Math.ceil(talk.last / 60))} minutes. In this kind of call ${range[0]}–${range[1]}% fits (the outlined part).` + (talk.longest >= 60 ? ` Your longest stretch without a break: ${clock(talk.longest * 1000)}.` : '');
  }

  // Checklist. Every stage stays open, so what was covered stays in view (a click on a stage's name folds it by hand).
  // The first open item of the first unfinished stage is what comes next.
  const fresh = new Set(items.filter(i => i.done && !known.has(i.id)).map(i => i.id));
  known = new Set(items.filter(i => i.done).map(i => i.id));
  els.stages.replaceChildren(...stageNames.map(name => {
   const mine = items.filter(i => i.stage === name), live = mine.filter(i => !i.skipped), complete = live.length > 0 && live.every(i => i.done), section = el('section', 'stage');
   const closed = manual.get(name) === false;
   section.toggleAttribute('data-done', complete); section.toggleAttribute('data-now', name === now); section.toggleAttribute('data-closed', closed);
   const head = el('button', 'stagehead'); head.setAttribute('aria-expanded', String(!closed));
   head.append(el('span', '', name), el('span', 'n', complete ? '✓' : live.length ? `${live.filter(i => i.done).length}/${live.length}` : '–'));
   head.addEventListener('click', () => { manual.set(name, closed); render(); });
   const list = el('ul'), next = name === now ? live.find(i => !i.done) : null;
   for (const item of mine) {
    const li = el('li', 'row'), button = el('button', 'item'), box = el('span', 'box'); box.append(svg(item.skipped ? 'dash' : 'check'));
    li.toggleAttribute('data-skipped', !!item.skipped);
    button.setAttribute('role', 'checkbox'); button.setAttribute('aria-checked', String(!!item.done));
    button.toggleAttribute('data-next', item === next); button.toggleAttribute('data-fresh', fresh.has(item.id));
    button.title = item.skipped ? 'Skipped: not needed in this call. Click to tick it after all.' : item.done ? (item.by === 'ai' ? 'Ticked by AI. Click to untick.' : 'Click to untick.') : 'Click when it is covered.';
    button.append(box, el('span', '', item.text));
    button.addEventListener('click', () => { item.done = !item.done; item.skipped = false; item.by = 'you'; render(); set('check', { id: item.id, done: item.done }); });
    li.append(button);
    // Not needed in this call: the item leaves the count and nothing more is suggested about it. Again brings it back.
    if (!item.done) {
     const skip = el('button', 'icon skip'); skip.append(svg(item.skipped ? 'back' : 'skip'));
     skip.title = item.skipped ? 'Bring it back' : 'Not needed in this call';
     skip.setAttribute('aria-label', (item.skipped ? 'Bring back: ' : 'Not needed in this call: ') + item.text);
     skip.addEventListener('click', () => { item.skipped = !item.skipped; item.by = 'you'; render(); set('skip', { id: item.id, skipped: item.skipped }); });
     li.append(skip);
    }
    list.append(li);
   }
   section.append(head, list);
   return section;
  }));

  // Follow-ups: what each person said they will do, and by when.
  const followups = state.followups || [];
  els.follow.hidden = !followups.length;
  els.followList.replaceChildren(...followups.map(f => {
   const li = el('li'), when = el('span', 'when', f.when || 'no date');
   when.toggleAttribute('data-none', !f.when); when.title = f.when ? '' : (f.mine ? 'Say when you will do it.' : 'Ask when.');
   li.append(el('b', '', f.who), el('span', 'what', f.what), when);
   return li;
  }));
  place();
 }

 chrome.runtime.onMessage.addListener(message => {
  if (message?.type !== 'meetCoach' || !host || message.callId !== callId) return;
  state = message.state; render();
 });

 globalThis.SuperChromeMeetCoach = {
  async start(call) {
   this.stop();
   callId = call.callId; startedAt = call.startedAt; state = null; hiddenCue = -1; timeCue = null; timeWarned = false; known = new Set(); manual.clear();
   talkCue = null; talkSeen = new Set(); talkAt = -Infinity; editing = false;
   let reply = null, saved = {};
   side = !!call.side;
   try { [reply, saved] = await Promise.all([send({ type: side ? 'coachGet' : 'meetCoachGet', callId }), chrome.storage.local.get({ meetCoachUi: null })]); } catch { /* reloaded */ }
   if (callId !== call.callId || !reply?.state || (!reply.state.cues && !reply.state.checklist)) return; // both switched off: no panel
   if (saved?.meetCoachUi) ui = { ...ui, ...saved.meetCoachUi };
   state = reply.state; known = new Set(state.items.filter(i => i.done).map(i => i.id));
   build(); theme(); render();
   timer = setInterval(() => { theme(); tick(); }, 1000);
  },
  stop() {
   clearInterval(timer); timer = 0; callId = '';
   host?.remove(); host = null; root = null; els = null; state = null;
  }
 };
})();
