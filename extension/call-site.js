(() => {
 if (globalThis.SuperChromeCallSite) return;
 // What the call recorder and Call Coach need to know about the page they run on, for each video-call site:
 // the meeting's code, whether you are inside the call, whether your microphone is muted, who is in it and who talks.
 // Google Meet and the Zoom web client (zoom.us/wc/…) are supported.

 // ---- Google Meet ---------------------------------------------------------------------------------
 const meetCode = () => location.pathname.match(/^\/([a-z]{3,4}-[a-z]{4}-[a-z]{3,4})(?:$|[/?])/i)?.[1] || '';
 // The red hang-up button only exists while you are inside a call. jsname is stable across languages.
 const meetLeave = () => document.querySelector('[jsname="CQylAd"], button[aria-label*="leave call" i], button[aria-label*="salir de la llamada" i], button[aria-label*="abandonar la llamada" i], button[aria-label*="anruf verlassen" i]');
 // Each participant tile shows the person's name and a sound indicator that animates while they talk
 // (class gjg47c while silent). Only trusted once that silent state has been seen, so a Meet redesign
 // can never mark everyone as talking all the time; names then fall back to "Speaker 1", "Speaker 2"…
 const SILENT = 'gjg47c';
 // A tile's icons are text too ("devices", "mic_off"), in the same kind of element as the name: skip them.
 const ICON_TEXT = /^(devices|computer|smartphone|videocam|mic|keep|[a-z0-9]+(_[a-z0-9]+)+)$/;
 function meetTileName(tile) {
  for (const span of tile.querySelectorAll('span.notranslate')) {
   const text = span.textContent.replace(/\s*\([^)]*\)\s*$/, '').trim().slice(0, 60);
   if (text && !ICON_TEXT.test(text) && !span.closest('i, .google-symbols, .material-icons, .google-material-icons')) return text;
  }
  return '';
 }
 // Only your own tile has "Backgrounds and effects" and "Reframe"; their icon names are the same in every language.
 const meetMine = tile => [...tile.querySelectorAll('i')].some(i => /^(visual_effects|frame_person)$/.test(i.textContent.trim()));
 const meet = {
  id: 'meet',
  name: 'Google Meet',
  code: meetCode,
  leaveButton: meetLeave,
  inCall: () => !!meetCode() && !!meetLeave(),
  micMuted: () => document.querySelector('button[data-is-muted][aria-label*="micr" i], button[data-is-muted][aria-label*="mikro" i]')?.getAttribute('data-is-muted') === 'true',
  talking(state) {
   const names = new Set();
   for (const tile of document.querySelectorAll('[data-participant-id]')) {
    // "Ana Pérez (Presentation)" is Ana's shared screen.
    const wave = tile.querySelector('[jsname="QgSmzd"]'), name = meetTileName(tile);
    if (name) state.people.add(name);
    if (name && meetMine(tile)) state.selfName = name;
    if (!wave || !name) continue;
    if (wave.classList.contains(SILENT)) state.sawSilent = true;
    else names.add(name);
   }
   return state.sawSilent ? names : new Set();
  },
  // Somebody else is in the call. With the people panel open everyone is on the page twice, you too, with the same id;
  // your own shared screen is one more tile with your name.
  othersPresent(state) {
   const you = new Set(), all = new Set();
   for (const tile of document.querySelectorAll('[data-participant-id]')) {
    const id = tile.getAttribute('data-participant-id');
    all.add(id);
    if (meetMine(tile) || (state?.selfName && meetTileName(tile) === state.selfName)) you.add(id);
   }
   return you.size ? all.size > you.size : all.size > 1; // your tile not recognized: one of them is you
  },
  // The wave on a tile moves only while that person talks, so it is known when there is something to hear.
  showsTalking: true,
  title: () => document.title.replace(/^\s*(google\s+)?meet\s*[-–—:]\s*/i, '').trim() || meetCode()
 };

 // ---- Zoom web client -----------------------------------------------------------------------------
 // app.zoom.us/wc/84512345678/join, zoom.us/wc/join/84512345678, us02web.zoom.us/wc/84512345678/start…
 const zoomCode = () => location.pathname.match(/\/wc\/(?:join\/)?(\d{9,12})(?:$|[/?])/)?.[1] || '';
 // Zoom's red "Leave" (or "End" for the host) button sits in the call's footer only while you are in the call.
 const zoomLeave = () => document.querySelector('.footer__leave-btn, [class*="footer__leave-btn"] button, button[class*="leave-meeting"], button[aria-label="Leave"], button[aria-label="End"], button[aria-label*="leave meeting" i], button[aria-label="Salir"], button[aria-label="Finalizar"]');
 const zoomText = element => (element?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
 // Names on the video tiles (gallery and speaker view) and in the participants list when it is open.
 function zoomNames() {
  const names = new Set();
  for (const label of document.querySelectorAll('.video-avatar__avatar-footer, .video-avatar__avatar-name, .participants-item__display-name, [class*="avatar-name"]')) {
   const text = zoomText(label).replace(/\s*\((host|me|you|co-host|guest|anfitrión|yo|tú)[^)]*\)\s*/ig, ' ').trim();
   if (text) names.add(text);
  }
  return names;
 }
 const zoom = {
  id: 'zoom',
  name: 'Zoom',
  code: zoomCode,
  leaveButton: zoomLeave,
  inCall: () => !!zoomCode() && !!zoomLeave(),
  // The microphone button says "unmute" while you are muted ("mute my microphone" while you are heard).
  // Private by default: you only count as heard when Zoom's button clearly says it can mute you. No button,
  // "Join Audio", or a label in a language not known here all count as muted, so nothing is recorded by mistake.
  micMuted() {
   const button = document.querySelector('.join-audio-container__btn, button[aria-label*="microphone" i], button[aria-label*="micrófono" i], button[aria-label*="audio" i]');
   const label = (button?.getAttribute('aria-label') || button?.textContent || '').trim().toLowerCase();
   if (!label || /unmute|join audio|unirse al audio|reactivar|^activar/.test(label)) return true;
   return !/^(mute|silenciar|desactivar)\b/.test(label);
  },
  // Zoom marks the active speaker's tile; without that mark, speakers are named "Speaker 1", "Speaker 2"… The mark stays
  // on the last one who talked, also in silence.
  showsTalking: false,
  talking(state) {
   for (const name of zoomNames()) state.people.add(name);
   const names = new Set();
   for (const tile of document.querySelectorAll('.video-avatar__avatar--active, [class*="speaker-active"], [class*="active-speaker"]')) {
    const name = zoomText(tile.querySelector('.video-avatar__avatar-footer, .video-avatar__avatar-name, [class*="avatar-name"]'));
    if (name) names.add(name);
   }
   return names;
  },
  othersPresent() {
   const counter = Number(zoomText(document.querySelector('.footer-button__number-counter, [class*="number-counter"]')));
   return counter > 1 || document.querySelectorAll('.video-avatar__avatar').length > 1;
  },
  title() {
   const topic = zoomText(document.querySelector('.meeting-info-container__topic, [class*="meeting-topic"], [class*="meeting-title"]'));
   const page = document.title.replace(/\s*[-–—|:]?\s*zoom(\s+(meeting|reunión|workplace))?\s*$/i, '').replace(/^\s*zoom(\s+(meeting|reunión|workplace))?\s*$/i, '').trim();
   return topic || page || `Zoom call ${zoomCode()}`;
  }
 };

 const site = /(^|\.)zoom\.us$/.test(location.hostname) ? zoom : meet;
 globalThis.SuperChromeCallSite = site;
 if (site === zoom) document.documentElement.dataset.superchromeCallSite = 'zoom';
})();
