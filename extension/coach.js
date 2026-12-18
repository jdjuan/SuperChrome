(() => {
 // Call Coach in Chrome's side panel: the same panel as on the Meet page (meet-coach.js), for the call being
 // recorded now. It stays in view while you present another tab and is not part of a tab you share.
 // The open connection tells the background the side panel is showing, so the panel on the Meet page hides.
 // Before joining, it shows the call the Meet tab in this window waits to join: you say what it is about (typed, or
 // out loud through the Meet tab's microphone) and pick its playbook, or none.
 const Coach = globalThis.SuperChromeMeetCoach;
 const $ = id => document.getElementById(id);
 const empty = $('empty'), title = $('empty-title'), text = $('empty-text'), last = $('last');
 // Before joining: the call the Meet tab in this window waits to join, and the kind of call it will start as.
 const next = $('next'), nextTitle = $('next-title'), nextType = $('next-type'), nextSource = $('next-source'), nextItems = $('next-items');
 const purpose = $('next-purpose'), say = $('next-say'), sayStatus = $('next-say-status'), saved = $('next-saved');
 const SOURCE = { you: 'You picked it.', remembered: 'The same as last time on this meeting link.', title: 'From the title of the meeting.', default: 'Nothing in the title points to a playbook.' };
 const SAY_MS = 90 * 1000; // a spoken purpose stops by itself after this long
 let current = '', lastId = '', busy = false, shown = false, windowId = null, upcoming = null; // shown: this panel has had a call in it
 let purposeCode = '', saveTimer = 0, savedTimer = 0, dictation = null; // dictation: { code, startedAt, timer, stopping }

 function connect() {
  // The connection carries this window's id: only a Meet tab in the same window hides its own panel.
  Promise.resolve(chrome.windows?.getCurrent?.()).catch(() => null).then(win => {
   windowId = win?.id ?? null;
   try { chrome.runtime.connect({ name: 'coach-side:' + (win?.id ?? '') }).onDisconnect.addListener(() => setTimeout(connect, 1000)); }
   catch { /* SuperChrome was reloaded: this panel reloads with it */ }
  });
 }
 async function check() {
  if (busy) return;
  busy = true;
  try {
   let reply = null;
   try { reply = await chrome.runtime.sendMessage({ type: 'coachLive', windowId }); } catch { /* background asleep or reloading */ }
   const id = reply?.callId || '';
   // The call this panel was showing is over: the panel closes by itself (only when the background says so,
   // never because it did not answer). Opened with no call on, it stays and says there is none.
   if (shown && reply?.ok && !id) { close(); return; }
   if (id) shown = true;
   if (id !== current) {
    current = id;
    if (id) await Coach.start({ callId: id, startedAt: reply.startedAt, side: true }); else Coach.stop();
   }
   const showing = !!document.querySelector('superchrome-call-coach');
   upcoming = !showing && !id ? reply?.next || null : null;
   // Joined while still talking: what you said goes to the call.
   if (reply?.ok && dictation && !dictation.stopping && (!upcoming || upcoming.code !== dictation.code)) finishSaying();
   if (next) next.hidden = !upcoming;
   empty.hidden = showing || !!upcoming;
   if (upcoming) paintNext(upcoming);
   if (showing || upcoming) return;
   document.body.style.background = '';
   const off = id && reply?.state && !reply.state.cues && !reply.state.checklist && !reply.state.ask;
   title.textContent = off ? 'Call Coach is switched off' : 'No call is being recorded';
   text.hidden = !!off;
   lastId = reply?.last?.id || '';
   last.hidden = !lastId || !!id;
   last.textContent = reply?.last?.title ? `Open "${reply.last.title}"` : 'Open the last call';
  } finally { busy = false; }
 }
 function paintNext(call) {
  nextTitle.textContent = call.title;
  // What the call is about: from the background, unless you are writing or saying it right now.
  if (purposeCode !== call.code) { purposeCode = call.code; purpose.value = call.purpose || ''; saved.textContent = ''; }
  else if (document.activeElement !== purpose && !saveTimer && !dictation && purpose.value !== (call.purpose || '')) purpose.value = call.purpose || '';
  // The general playbook is the call without a specific one: only the goal at the start and the next steps at the end.
  const names = call.types.join('|') + '|' + (call.generic || '');
  if (nextType.dataset.names !== names) {
   nextType.replaceChildren(...call.types.map(name => Object.assign(document.createElement('option'), { value: name, textContent: name === call.generic ? `${name} (no playbook)` : name })));
   nextType.dataset.names = names;
  }
  if (document.activeElement !== nextType) nextType.value = call.type;
  const general = call.type === call.generic;
  nextSource.textContent = general ? (call.source === 'default' ? SOURCE.default + ' ' : '') + 'Without one, the checklist is only the goal and the next steps, and the suggestions follow what you wrote above.' : SOURCE[call.source] || '';
  const key = call.type + '|' + call.items.map(i => i.stage + i.text).join('|');
  if (nextItems.dataset.key === key) return;
  nextItems.dataset.key = key;
  nextItems.replaceChildren(...[...new Set(call.items.map(i => i.stage))].flatMap(stage => {
   const list = document.createElement('ul');
   list.append(...call.items.filter(i => i.stage === stage).map(i => Object.assign(document.createElement('li'), { textContent: i.text })));
   return [Object.assign(document.createElement('h2'), { textContent: stage }), list];
  }));
 }
 nextType?.addEventListener('change', async () => {
  if (!upcoming) return;
  let reply = null;
  try { reply = await chrome.runtime.sendMessage({ type: 'coachPick', code: upcoming.code, name: nextType.value, windowId }); } catch { /* reloading */ }
  if (reply?.next) { upcoming = reply.next; paintNext(upcoming); }
 });
 // What the call is about, saved as you type. Saved after you joined, it goes to the call.
 async function savePurpose(code = purposeCode) {
  clearTimeout(saveTimer); saveTimer = 0;
  if (!code) return;
  let reply = null;
  try { reply = await chrome.runtime.sendMessage({ type: 'coachPurpose', code, text: purpose.value }); } catch { /* reloading */ }
  if (!reply?.ok) return;
  saved.textContent = purpose.value.trim() ? 'Saved' : '';
  clearTimeout(savedTimer); savedTimer = setTimeout(() => { saved.textContent = ''; }, 2500);
 }
 purpose?.addEventListener('input', () => { saved.textContent = ''; clearTimeout(saveTimer); saveTimer = setTimeout(() => savePurpose(), 500); });
 purpose?.addEventListener('change', () => savePurpose());

 // Saying it out loud: the Meet tab records the microphone until you click again, then it is written down here.
 const tell = (text, error) => { sayStatus.textContent = text; sayStatus.toggleAttribute('data-error', !!error); };
 const clock = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
 function paintSay() {
  say.toggleAttribute('data-recording', !!dictation && !dictation.stopping);
  say.disabled = !!dictation?.stopping;
  say.querySelector('span').textContent = !dictation ? 'Say it' : dictation.stopping ? 'Writing it down…' : 'Stop ' + clock(Date.now() - dictation.startedAt);
  say.setAttribute('aria-label', !dictation ? 'Say what this call is about' : dictation.stopping ? 'Writing down what you said' : 'Stop and write it down');
 }
 async function startSaying() {
  if (!upcoming) return;
  tell('');
  dictation = { code: upcoming.code, startedAt: Date.now(), stopping: false, timer: 0 };
  paintSay();
  let reply = null;
  try { reply = await chrome.runtime.sendMessage({ type: 'coachDictate', action: 'start', windowId }); } catch { /* reloading */ }
  if (!reply?.ok) { dictation = null; paintSay(); tell(reply?.error || 'Could not start. Try again.', true); return; }
  tell('Listening. Say what you want from this call.');
  dictation.timer = setInterval(() => { paintSay(); if (Date.now() - dictation.startedAt >= SAY_MS) finishSaying(); }, 500);
 }
 async function finishSaying() {
  if (!dictation || dictation.stopping) return;
  dictation.stopping = true; clearInterval(dictation.timer); paintSay(); tell('');
  const code = dictation.code;
  let reply = null;
  try { reply = await chrome.runtime.sendMessage({ type: 'coachDictate', action: 'stop' }); } catch { /* reloading */ }
  dictation = null; paintSay();
  if (!reply?.ok) { tell(reply?.error || 'Could not write it down. Try again or type it.', true); return; }
  if (!reply.text) { tell('Nothing was heard. Try again or type it.', true); return; }
  purpose.value = (purpose.value.trim() ? purpose.value.trim() + ' ' : '') + reply.text;
  await savePurpose(code);
 }
 say?.addEventListener('click', () => (dictation ? finishSaying() : startSaying()));
 addEventListener('pagehide', () => { if (dictation) chrome.runtime.sendMessage({ type: 'coachDictate', action: 'cancel' }).catch?.(() => {}); });

 last.addEventListener('click', () => chrome.runtime.sendMessage({ type: 'openCall', callId: lastId }));
 connect(); check();
 setInterval(check, 2000);
})();
