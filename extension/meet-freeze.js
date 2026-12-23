(() => {
 if (globalThis.SuperChromeMeetFreeze) return;
 // "Loop my video" in Google Meet (called freeze in the code, which is how it began): the button on the recording bar, the popup's button and Option/Alt+Shift+F all
 // end here; meet-freeze-page.js does the work inside the page. When the recording bar is not there (calls are not
 // recorded), a small bar of its own says you are on loop. When you hid the bar, nothing shows: you may be sharing.
 const site = globalThis.SuperChromeCallSite;
 if (site?.id !== 'meet') return;
 const KEYS = /Mac/.test(navigator.platform) ? '⌥⇧F' : 'Alt+Shift+F';
 const PROBLEM = { camera: 'Turn your camera on first, then start the loop.', changed: 'Your camera changed while recording. Start the loop again.', failed: 'Could not loop your video. Reload the Meet tab and try again.' };
 const root = document.documentElement, listeners = new Set();
 let ui = null, problem = '', problemTimer = 0;
 const state = () => root.dataset.superchromeFreeze || '';
 const frozen = () => state() === 'on';
 const left = () => Number(state().match(/^rec:(\d+)/)?.[1]) || 0; // seconds still to record, 0 when not recording
 // Not there until this tab is reloaded after installing or updating SuperChrome.
 const available = () => !!state() && site.inCall();
 function set(on) { document.dispatchEvent(new CustomEvent('superchrome-freeze', { detail: on ? 'on' : 'off' })); }
 function toggle() {
  if (frozen() || left()) set(false);
  else if (available()) set(true);
 }

 function makeUI() {
  const host = document.createElement('superchrome-meet-freeze');
  host.style.cssText = 'position:fixed;inset:0 auto auto 0;width:0;height:0;z-index:2147483647;';
  const shadow = host.attachShadow({ mode: 'closed' }), style = document.createElement('style');
  style.textContent = `
   .pill{position:fixed;top:12px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:10px;max-width:calc(100vw - 24px);padding:6px 6px 6px 14px;border:1px solid var(--sc-border,#bdc8da);border-radius:999px;font:600 12px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;box-shadow:0 6px 20px #0004}
   .pill[data-problem]{padding:9px 14px}
   .pill.low{top:56px}
   button{font:inherit;padding:5px 12px;border-radius:999px;cursor:pointer;margin:0}
   [hidden]{display:none!important}`;
  const pill = document.createElement('div'), text = document.createElement('span'), button = document.createElement('button');
  pill.className = 'pill'; pill.setAttribute('role', 'status');
  button.addEventListener('click', () => set(false));
  pill.append(text, button); shadow.append(style, pill);
  (document.body || root).append(host);
  globalThis.SuperChromeTheme?.attach(host, shadow);
  return { host, pill, text, button };
 }
 function render() {
  const bar = globalThis.SuperChromeMeetRecorder?.bar?.() || ''; // '', 'shown' or 'hidden'
  const show = problem || ((frozen() || left()) && !bar);
  if (!show) { if (ui) ui.pill.hidden = true; return; }
  ui ??= makeUI();
  ui.pill.hidden = false;
  ui.pill.classList.toggle('low', bar === 'shown');
  ui.pill.toggleAttribute('data-problem', !!problem);
  ui.button.hidden = !!problem;
  const text = problem || (left() ? `Recording your loop: ${left()}s` : 'Everyone sees your loop');
  ui.button.textContent = left() ? 'Cancel' : 'Go live'; ui.button.title = left() ? 'You stay live' : `Send your live video again (${KEYS})`;
  if (ui.text.textContent !== text) ui.text.textContent = text;
  globalThis.SuperChromeTheme?.apply(ui.host, globalThis.SuperChromeTheme.at?.(Math.round(innerWidth / 2), 3, ui.host));
 }
 new MutationObserver(() => {
  const why = state().match(/^error:(.*)/)?.[1];
  clearTimeout(problemTimer); problem = why ? PROBLEM[why] || PROBLEM.failed : '';
  if (problem) problemTimer = setTimeout(() => { problem = ''; render(); }, 5000);
  render();
  for (const listener of listeners) listener();
 }).observe(root, { attributes: true, attributeFilter: ['data-superchrome-freeze'] });

 // By key position, since Option changes the letter on a Mac. Meet does not use this shortcut.
 addEventListener('keydown', event => {
  if (event.code !== 'KeyF' || !event.altKey || !event.shiftKey || event.metaKey || event.ctrlKey || event.repeat || !available()) return;
  event.preventDefault(); event.stopImmediatePropagation();
  toggle();
 }, true);
 chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type !== 'meetFreeze') return;
  if (message.toggle) toggle();
  respond({ inCall: site.inCall(), available: available(), frozen: frozen(), left: left() });
 });
 // Leaving the call ends the loop, so the next call never starts on it.
 let gone = 0;
 setInterval(() => {
  gone = (frozen() || left()) && !site.inCall() ? gone + 1 : 0;
  if (gone >= 3) { gone = 0; set(false); }
  render();
 }, 1000);
 globalThis.SuperChromeMeetFreeze = { available, frozen, left, toggle, keys: KEYS, onChange(listener) { listeners.add(listener); } };
})();
