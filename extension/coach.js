(() => {
 // Call Coach in Chrome's side panel: the same panel as on the Meet page (meet-coach.js), for the call being
 // recorded now. It stays in view while you present another tab and is not part of a tab you share.
 // The open connection tells the background the side panel is showing, so the panel on the Meet page hides.
 // Before joining, it shows the call the Meet tab in this window waits to join, and lets you pick its kind of call.
 const Coach = globalThis.SuperChromeMeetCoach;
 const $ = id => document.getElementById(id);
 const empty = $('empty'), title = $('empty-title'), text = $('empty-text'), last = $('last');
 // Before joining: the call the Meet tab in this window waits to join, and the kind of call it will start as.
 const next = $('next'), nextTitle = $('next-title'), nextType = $('next-type'), nextSource = $('next-source'), nextItems = $('next-items');
 const SOURCE = { you: 'You picked it.', remembered: 'The same as last time on this meeting link.', title: 'From the title of the meeting.', default: 'Nothing in the title points to a kind of call. Pick one if it helps.' };
 let current = '', lastId = '', busy = false, shown = false, windowId = null, upcoming = null; // shown: this panel has had a call in it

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
   if (next) next.hidden = !upcoming;
   empty.hidden = showing || !!upcoming;
   if (upcoming) paintNext(upcoming);
   if (showing || upcoming) return;
   document.body.style.background = '';
   const off = id && reply?.state && !reply.state.cues && !reply.state.checklist;
   title.textContent = off ? 'Call Coach is switched off' : 'No call is being recorded';
   text.hidden = !!off;
   lastId = reply?.last?.id || '';
   last.hidden = !lastId || !!id;
   last.textContent = reply?.last?.title ? `Open "${reply.last.title}"` : 'Open the last call';
  } finally { busy = false; }
 }
 function paintNext(call) {
  nextTitle.textContent = call.title;
  if (nextType.dataset.names !== call.types.join('|')) {
   nextType.replaceChildren(...call.types.map(name => Object.assign(document.createElement('option'), { value: name, textContent: name })));
   nextType.dataset.names = call.types.join('|');
  }
  if (document.activeElement !== nextType) nextType.value = call.type;
  nextSource.textContent = SOURCE[call.source] || '';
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
 last.addEventListener('click', () => chrome.runtime.sendMessage({ type: 'openCall', callId: lastId }));
 connect(); check();
 setInterval(check, 2000);
})();
