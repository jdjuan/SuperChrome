(() => {
 if (globalThis.SuperChromeMeetPrep) return;
 // A call your AI agents prepared (calls-agents.js): on the page where you join it, next to "Join now", its goal, your
 // questions and the one thing to remember. It is read again every few seconds, so a prep written at the last minute
 // shows too. Once you are in the call it is gone: your questions come up one at a time (meet-coach.js), and nothing else
 // stays on screen.
 const site = globalThis.SuperChromeCallSite;
 if (!site) return;
 const ASK_MS = 4000, WIDTHS = [420, 320]; // wide and low when it fits, narrow otherwise
 // Meet's "Join now" or "Ask to join" (these marks are the same in every language), and Zoom's Join.
 const JOIN = 'button[data-promo-anchor-id="w5gBed"], button[jsname="Qx7uuf"], .preview-join-button, #joinBtn', JOIN_TEXT = /^(join now|ask to join|join here too|switch here|unirme ahora|unirse ahora|solicitar unirme|solicitar unirse|jetzt teilnehmen|teilnahme anfragen|join)$/i;
 const CSS = `
  :host{--line:#d6deeb}
  :host([data-superchrome-theme=dark]){--line:#3b4b68}
  *{box-sizing:border-box}
  .card{position:fixed;width:min(${WIDTHS[0]}px,calc(100vw - 24px));max-height:calc(100vh - 24px);overflow-y:auto;padding:11px 14px 11px;border:1px solid var(--line);border-radius:14px;background:var(--sc-surface,#fff);color:var(--sc-text,#182238);box-shadow:0 10px 28px #0f1b332b;
   font:500 13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased;text-align:left}
  .label{display:flex;align-items:center;gap:6px;margin:0;font-size:11.5px;font-weight:700;color:var(--sc-accent,#294cc7)}
  .label svg{width:13px;height:13px}
  svg{flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
  .goal{margin:1px 22px 0 0;font-size:15px;font-weight:650;line-height:1.3;overflow-wrap:anywhere}
  ul{display:grid;gap:5px;margin:8px 0 0;padding:0;list-style:none}
  li{position:relative;padding-left:18px;line-height:1.38;overflow-wrap:anywhere}
  li::before{content:"";position:absolute;left:1px;top:5px;width:9px;height:9px;border-radius:50%;border:1.5px solid var(--sc-accent,#294cc7);box-sizing:border-box}
  .remember{margin:8px 0 0;padding-top:8px;border-top:1px solid var(--line);font-size:12.5px;color:var(--sc-muted,#526078);overflow-wrap:anywhere}
  button{position:absolute;top:7px;right:7px;display:grid;place-items:center;width:24px;height:24px;margin:0;padding:0;border:0;border-radius:7px;background:transparent;color:var(--sc-muted,#526078);cursor:pointer}
  button:hover{background:var(--sc-button,#edf1f8);color:var(--sc-text,#182238)}
  button:focus-visible{outline:2px solid var(--sc-accent,#294cc7);outline-offset:1px}
  button svg{width:14px;height:14px}
  [hidden]{display:none!important}`;
 let host = null, els = null, prep = null, code = '', askedAt = 0, asking = false, shown = '';
 let spot = null; // where the card is, relative to the Join button, kept while that place stays free
 const done = new Set(); // calls you closed the card of, or already joined on this page

 const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
 // Built node by node: Meet's pages refuse HTML strings (Trusted Types).
 function icon(d) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', d); s.append(p);
  return s;
 }
 function build() {
  host = document.createElement('superchrome-call-prep');
  host.style.cssText = 'position:fixed;inset:0 auto auto 0;width:0;height:0;z-index:2147483646;';
  const shadow = host.attachShadow({ mode: 'closed' }), style = el('style');
  style.textContent = CSS;
  const card = el('section', 'card'), label = el('p', 'label'), goal = el('p', 'goal'), list = el('ul'), remember = el('p', 'remember'), close = el('button');
  card.setAttribute('aria-label', 'What you prepared for this call');
  label.append(icon('M6 21V4M6 4h12l-2.5 4L18 12H6'), 'Goal');
  close.type = 'button'; close.append(icon('M6 6l12 12M18 6L6 18')); close.setAttribute('aria-label', 'Close'); close.title = 'Close';
  close.addEventListener('click', () => { done.add(code); render(); });
  card.append(label, goal, list, remember, close); shadow.append(style, card);
  (document.body || document.documentElement).append(host);
  els = { card, label, goal, list, remember };
 }
 function remove() { host?.remove(); host = els = spot = null; shown = ''; }

 // By its name, its words, or, in any other language, as the page's one big coloured button.
 const joinButton = () => {
  const named = [...document.querySelectorAll(JOIN)].find(b => b.offsetWidth);
  if (named) return named;
  const buttons = [...document.querySelectorAll('button')].filter(b => b.offsetWidth);
  const coloured = b => { const [r, g, bl] = (getComputedStyle(b).backgroundColor.match(/[\d.]+/g) || []).map(Number); return b.offsetWidth >= 140 && b.offsetHeight >= 40 && Math.max(r, g, bl) - Math.min(r, g, bl) > 80; };
  return buttons.find(b => JOIN_TEXT.test((b.innerText || '').trim())) || buttons.find(coloured) || null;
 };
 // What the page shows, as rectangles: its words and controls, and its pictures, which matter less.
 const CONTROL = 'button, a[href], input, select, [role=button], [role=menuitem]', PICTURE = 'video, canvas, img, svg';
 function onPage() {
  const out = [], range = document.createRange();
  for (const node of document.body?.querySelectorAll('*') || []) {
   if (node === host) continue;
   const words = [...node.childNodes].filter(c => c.nodeType === 3 && c.textContent.trim()), control = node.matches(CONTROL), picture = !control && node.matches(PICTURE);
   if (!words.length && !control && !picture) continue;
   if (node.checkVisibility && !node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
   if (control || picture) out.push([node.getBoundingClientRect(), picture ? 0.1 : 1]);
   for (const text of words) { range.selectNodeContents(text); for (const r of range.getClientRects?.() || []) out.push([r, 1]); }
  }
  return out;
 }
 // How much of it a card there would cover, with some air around the card. 0: nothing.
 const AIR = 8, EDGE = 6;
 const covered = (things, left, top, w, h) => things.reduce((sum, [r, weight]) => sum + weight * Math.max(0, Math.min(r.right, left + w + AIR) - Math.max(r.left, left - AIR)) * Math.max(0, Math.min(r.bottom, top + h + AIR) - Math.max(r.top, top - AIR)), 0);
 // Next to the Join button without covering anything: under it, over it, or at its side. When no place is free, the one
 // that covers least, and never the button. Without the button (a page that changed), the bottom right corner.
 function place() {
  const { card } = els, button = joinButton(), b = button?.getBoundingClientRect();
  const size = width => { card.style.width = `min(${width}px, calc(100vw - 24px))`; const r = card.getBoundingClientRect(); return [r.width, r.height]; };
  const move = (x, y) => { card.style.left = Math.round(Math.max(EDGE, x)) + 'px'; card.style.top = Math.round(Math.max(EDGE, y)) + 'px'; };
  if (!b) { const [w, h] = size(WIDTHS[1]); spot = null; return move(innerWidth - w - 24, innerHeight - h - 24); }
  const fits = (x, y, w, h) => y >= EDGE && y + h + EDGE <= innerHeight && x >= EDGE && x + w + EDGE <= innerWidth;
  // It follows the button, and looks again every two seconds whether its place is still free.
  if (spot) {
   const [w, h] = size(spot.width), x = b.left + spot.x, y = b.top + spot.y;
   if (fits(x, y, w, h) && (Date.now() - spot.at < 2000 || covered(onPage(), x, y, w, h) <= spot.cost)) { if (Date.now() - spot.at >= 2000) spot.at = Date.now(); return move(x, y); }
  }
  const things = onPage();
  let best = null;
  for (const width of WIDTHS) {
   const [w, h] = size(width), middle = Math.min(Math.max(b.left + b.width / 2 - w / 2, 12), innerWidth - w - 12), places = [];
   for (let y = b.bottom + AIR; y + h + EDGE <= innerHeight; y += 4) places.push([middle, y]);
   for (let y = b.top - h - AIR; y >= EDGE; y -= 4) places.push([middle, y]);
   for (const y of [b.top + b.height / 2 - h / 2, innerHeight - h - 24, 72]) places.push([b.right + 24, y], [b.left - w - 24, y]);
   for (const [x, y] of places) {
    if (!fits(x, y, w, h) || covered([[b, 1]], x, y, w, h) > 0) continue;
    const cost = covered(things, x, y, w, h);
    if (!best || cost < best.cost) best = { x: x - b.left, y: y - b.top, width, cost, at: Date.now() };
    if (!cost) break;
   }
   if (best && !best.cost) break;
  }
  const [w, h] = size(best?.width || WIDTHS[1]);
  best ??= { x: innerWidth - w - 12 - b.left, y: innerHeight - h - 12 - b.top, width: WIDTHS[1], cost: Infinity, at: Date.now() };
  spot = best; move(b.left + best.x, b.top + best.y);
 }
 function render() {
  if (!prep || done.has(code)) { if (host) remove(); return; }
  if (!host?.isConnected) { remove(); build(); }
  const key = JSON.stringify(prep);
  if (key !== shown) {
   shown = key; spot = null;
   els.label.lastChild.textContent = prep.goal ? 'Goal' : 'Your questions'; els.goal.textContent = prep.goal; els.goal.hidden = !prep.goal;
   els.list.replaceChildren(...prep.questions.map(q => el('li', '', q))); els.list.hidden = !prep.questions.length;
   els.remember.textContent = prep.remember; els.remember.hidden = !prep.remember;
  }
  place();
  const box = els.card.getBoundingClientRect();
  globalThis.SuperChromeTheme?.apply(host, globalThis.SuperChromeTheme.at?.(Math.round(box.left + box.width / 2), Math.round(box.top + 4), host));
 }
 function ask() {
  asking = true; askedAt = Date.now();
  const mine = code;
  try {
   chrome.runtime.sendMessage({ type: 'meetPrep', code }, reply => {
    asking = false;
    if (chrome.runtime.lastError || mine !== code) return;
    prep = reply?.prep || null; tick();
   });
  } catch { asking = false; prep = null; clearInterval(timer); remove(); } // SuperChrome was updated: this page needs a reload
 }
 function tick() {
  const now = site.code();
  if (now !== code) { code = now; prep = null; askedAt = 0; }
  if (code && site.inCall()) done.add(code); // also covers the page that says you left
  if (!code || done.has(code)) { if (host) remove(); return; }
  if (!asking && !document.hidden && Date.now() - askedAt >= ASK_MS) ask();
  render();
 }
 const timer = setInterval(tick, 500);
 addEventListener('resize', () => { if (host) render(); });
 globalThis.SuperChromeMeetPrep = { tick, shown: () => !!host };
 tick();
})();
