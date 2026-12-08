(() => {
 // Call Coach in Chrome's side panel: the same panel as on the Meet page (meet-coach.js), for the call being
 // recorded now. It stays in view while you present another tab and is not part of a tab you share.
 // The open connection tells the background the side panel is showing, so the panel on the Meet page hides.
 const Coach = globalThis.SuperChromeMeetCoach;
 const empty = document.getElementById('empty'), title = document.getElementById('empty-title'), text = document.getElementById('empty-text'), last = document.getElementById('last');
 let current = '', lastId = '', busy = false, shown = false; // shown: this panel has had a call in it

 function connect() {
  // The connection carries this window's id: only a Meet tab in the same window hides its own panel.
  Promise.resolve(chrome.windows?.getCurrent?.()).catch(() => null).then(win => {
   try { chrome.runtime.connect({ name: 'coach-side:' + (win?.id ?? '') }).onDisconnect.addListener(() => setTimeout(connect, 1000)); }
   catch { /* SuperChrome was reloaded: this panel reloads with it */ }
  });
 }
 async function check() {
  if (busy) return;
  busy = true;
  try {
   let reply = null;
   try { reply = await chrome.runtime.sendMessage({ type: 'coachLive' }); } catch { /* background asleep or reloading */ }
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
   empty.hidden = showing;
   if (showing) return;
   document.body.style.background = '';
   const off = id && reply?.state && !reply.state.cues && !reply.state.checklist;
   title.textContent = off ? 'Call Coach is switched off' : 'No call is being recorded';
   text.hidden = !!off;
   lastId = reply?.last?.id || '';
   last.hidden = !lastId || !!id;
   last.textContent = reply?.last?.title ? `Open "${reply.last.title}"` : 'Open the last call';
  } finally { busy = false; }
 }
 last.addEventListener('click', () => chrome.runtime.sendMessage({ type: 'openCall', callId: lastId }));
 connect(); check();
 setInterval(check, 2000);
})();
