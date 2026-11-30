(() => {
 if (globalThis.superChromeLinkedInAI || !['linkedin.com', 'www.linkedin.com'].includes(location.hostname) || window !== window.top) return;
 globalThis.superChromeLinkedInAI = true;
 // Anchors are LinkedIn's stable test ids and component keys, never its generated class names.
 const COMMENT = '[componentkey^="replaceableComment_urn:li:comment:"]';
 const TEXT = '[data-testid="expandable-text-box"]';
 const ACCOUNT = '.global-nav__me, button[aria-label="Me"], button[aria-expanded], button[aria-haspopup]';
 const dimAttr = 'data-superchrome-ai-dim';
 const MIN_LENGTH = 10, FLUSH_MS = 120, PER_REQUEST = 4;
 let enabled = false, style, toast, scheduled = false, flushing = false, blockedUntil = 0, io, openState = null;
 const states = new WeakMap(), live = new Set(), queued = new Set(), authorCounts = new Map(), visible = new WeakSet();

 const SVG = path => `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
 const FACES = {
  ai: 'AI',
  maybe: 'AI?',
  ok: SVG('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  short: SVG('<path d="M7 12h10"/>'),
  scan: SVG('<circle cx="12" cy="12" r="1.6"/>')
 };
 const CSS = `
 :host{all:initial;position:absolute;left:0;top:0;width:0;height:0;z-index:3;pointer-events:none;font:12px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--sc-text,#182238);--ai:#5b3fd1;--ai-ink:#fff;--ai-edge:#8b6cf0;--soft-edge:#8793a8;--soft-text:#46546e;--ink:#fff}
 :host([data-superchrome-theme=dark]){--ai:#b9a7ff;--ai-ink:#1b0f4a;--ai-edge:#8b72e0;--soft-edge:#7a89a6;--soft-text:#c3cee3;--ink:#142346}
 [hidden]{display:none!important}
 .rail{position:absolute;width:3px;border-radius:2px;background:var(--ai-edge)}
 .slot{position:absolute;display:flex;flex-direction:column;align-items:center;gap:2px;pointer-events:none}
 .badge{box-sizing:border-box;height:18px;min-width:26px;padding:0 7px;margin:0;border-radius:9px;display:inline-flex;align-items:center;justify-content:center;pointer-events:auto;cursor:pointer;font:800 10px/1 system-ui,-apple-system,"Segoe UI",sans-serif;letter-spacing:.03em;background:var(--page-bg,#fff);color:var(--soft-text);border:1px solid var(--soft-edge);white-space:nowrap}
 .badge svg{width:12px;height:12px;fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}
 .badge.ai{background:var(--ai);color:var(--ai-ink);border-color:var(--ai)}
 .badge.maybe{color:var(--ai);border-color:var(--ai)}
 .badge.mine{box-shadow:0 0 0 2px var(--sc-accent,#294cc7)}
 .badge.scan{opacity:.7}
 .badge.scan svg{animation:pulse 1.1s ease-in-out infinite}
 @keyframes pulse{50%{transform:scale(2.2)}}
 @media(prefers-reduced-motion:reduce){.badge.scan svg{animation:none}}
 .badge:focus-visible{outline:2px solid var(--sc-accent,#294cc7);outline-offset:2px}
 .count{padding:0 4px;border-radius:6px;background:var(--page-bg,#fff);font-size:11px;font-weight:700;line-height:1.3;color:var(--soft-text);white-space:nowrap;pointer-events:auto}
 .pop{position:absolute;width:280px;box-sizing:border-box;padding:12px 14px;border-radius:14px;background:var(--sc-surface,#fff);color:var(--sc-text,#182238);border:1px solid var(--sc-border,#bdc8da);box-shadow:0 10px 30px -8px #18243a59;pointer-events:auto}
 .pop h5{margin:0 0 2px;font-size:13px;font-weight:700;color:var(--sc-text,#182238)}
 .pop h5.ai{color:var(--ai)}
 :host([data-superchrome-theme=light]) .pop h5.ai{color:#4a2fb5}
 .pop p{margin:0 0 8px;color:var(--sc-muted,#526078)}
 .pop .who{padding-top:8px;border-top:1px solid var(--sc-border,#bdc8da)}
 .seg{display:flex;border:1px solid var(--sc-border,#bdc8da);border-radius:10px;overflow:hidden;margin-top:4px}
 .seg button{flex:1;font:inherit;font-size:12px;font-weight:650;padding:6px 0;margin:0;color:var(--sc-text,#182238);background:var(--sc-button,#edf1f8);border:0;cursor:pointer}
 .seg button+button{border-left:1px solid var(--sc-border,#bdc8da)}
 .seg button:hover{background:var(--sc-surface,#fff)}
 .seg button[aria-pressed=true]{background:var(--sc-accent,#294cc7);color:var(--ink)}
 .seg button:focus-visible{outline:2px solid var(--sc-accent,#294cc7);outline-offset:-2px}
 .note{display:flex;align-items:center;gap:10px;max-width:340px;padding:10px 12px;border-radius:12px;background:var(--sc-surface,#fff);border:1px solid var(--sc-border,#bdc8da);box-shadow:0 4px 18px #0003;pointer-events:auto}
 .note button{padding:3px 10px;border-radius:999px;font:inherit;font-size:11px;font-weight:600;color:var(--sc-text,#182238);background:var(--sc-button,#edf1f8);border:1px solid var(--sc-border,#bdc8da);cursor:pointer}`;
 const PAGE_CSS = `[${dimAttr}]{opacity:.55;transition:opacity .15s}[${dimAttr}]:hover,[${dimAttr}]:focus-within{opacity:1}`;

 const words = text => text.split(/\s+/).filter(Boolean).length;
 const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };

 function profileSlug(href) {
  if (!href) return '';
  const url = new URL(href, location.href);
  if (!['linkedin.com', 'www.linkedin.com'].includes(url.hostname)) return '';
  return url.pathname.match(/^\/in\/([^/]+)/i)?.[1].toLowerCase() || '';
 }

 function profilePhoto(img) {
  const source = img?.currentSrc || img?.src;
  if (!source) return '';
  const url = new URL(source, location.href);
  if (!url.hostname.endsWith('.licdn.com')) return '';
  // LinkedIn serves the same photo at different sizes in the nav and thread.
  return url.pathname.match(/\/dms\/image\/(?:v2\/)?([^/]+)\/profile-displayphoto-/)?.[1] || '';
 }

 function account() {
  const control = [...document.querySelectorAll(ACCOUNT)].find(el => !el.closest(COMMENT) &&
   (el.matches('.global-nav__me, [aria-label="Me"]') || el.textContent.trim() === 'Me'));
  const avatar = control?.querySelector('img');
  const menu = document.getElementById(control?.getAttribute('aria-controls')) || control;
  const link = [...(menu?.querySelectorAll('a[href]') || [])].find(a => profileSlug(a.href) &&
   (a.matches('.global-nav__view-profile-link') || /^(view( my)? profile)$/i.test(a.textContent.trim())));
  return { slug: profileSlug(link?.href), photo: profilePhoto(avatar) };
 }

 function isOwn(data, viewer) {
  if (data.own) return true;
  const slug = profileSlug(data.avatar?.href);
  if (viewer.slug && slug) return viewer.slug === slug;
  return !!viewer.photo && viewer.photo === profilePhoto(data.avatar?.querySelector('img'));
 }

 function parse(el) {
  const id = el.getAttribute('componentkey').match(/,(\d+)\)$/)?.[1];
  const box = el.querySelector(TEXT);
  if (!id || !box) return null;
  const links = [...el.querySelectorAll('a[href]')].filter(a => a.closest(COMMENT) === el && !box.contains(a) &&
   /^\/(in|company)\/[^/]+/.test(new URL(a.href, location.href).pathname));
  const nameLink = links.find(a => a.textContent.trim() && !a.querySelector('img,svg'));
  const path = links[0] && new URL(links[0].href, location.href).pathname.match(/^\/(in|company)\/([^/]+)/);
  const optionsLabel = el.querySelector('button[aria-label^="View more options for"]')?.getAttribute('aria-label') || '';
  const name = optionsLabel.match(/^View more options for (.+?)[’']s comment\.?$/)?.[1] || nameLink?.textContent.trim().split('\n')[0].trim() || '';
  let anchor = box.closest('p') || box;
  while (anchor.parentElement && anchor.parentElement.children.length === 1 && anchor.parentElement !== el) anchor = anchor.parentElement;
  // The first profile link is the avatar. The badge rides on its corner.
  const own = /^View more options for your comment\.?$/i.test(optionsLabel);
  return { id, box, anchor, avatar: links[0] || null, slug: path ? (path[1] === 'company' ? 'company:' : '') + path[2] : '', name, own, text: (box.innerText || box.textContent || '').trim() };
 }

 function post(el) {
  for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
   const box = [...node.querySelectorAll(TEXT)].find(b => !b.closest(COMMENT));
   if (box) return (box.innerText || '').trim().slice(0, 600);
  }
  return '';
 }

 function build(el, data) {
  const host = document.createElement('div');
  host.dataset.superchrome = 'linkedin-ai';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `<style>${CSS}</style><div class="rail" hidden></div><div class="slot"><button type="button" class="badge" aria-haspopup="dialog" aria-expanded="false"></button><span class="count" hidden></span></div><div class="pop" role="dialog" aria-label="SuperChrome reply scan" hidden><h5></h5><p class="why"></p><p class="who" hidden></p><div class="seg" role="group" aria-label="Is this reply written by AI?"><button type="button" data-label="ai" aria-pressed="false">AI</button><button type="button" data-label="unsure" aria-pressed="false">Not sure</button><button type="button" data-label="human" aria-pressed="false">Not AI</button></div></div>`;
  const state = { id: data.id, el, host, shadow, data, verdict: null, pending: false, failed: false, open: false };
  shadow.querySelector('.badge').addEventListener('click', event => { event.stopPropagation(); toggle(state); });
  for (const button of shadow.querySelectorAll('.seg button')) button.addEventListener('click', () => choose(el, button.dataset.label));
  shadow.addEventListener('keydown', event => { if (event.key === 'Escape') { setOpen(state, false); shadow.querySelector('.badge').focus(); } });
  return state;
 }

 function setOpen(state, open) {
  if (open && openState && openState !== state) setOpen(openState, false);
  state.open = open;
  openState = open ? state : (openState === state ? null : openState);
  render(state);
 }
 const toggle = state => setOpen(state, !state.open);

 function pageBackground(node) {
  for (; node; node = node.parentElement) {
   const color = getComputedStyle(node).backgroundColor;
   if (color && color !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(color)) return color;
  }
  return '';
 }

 function place(state) {
  const { el, host, data } = state;
  if (!host.isConnected || host.parentElement !== el) {
   if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
   el.append(host);
  }
  const avatar = data.avatar?.isConnected ? data.avatar.getBoundingClientRect() : null;
  const placed = !!avatar && avatar.width > 0;
  host.style.display = placed ? '' : 'none';
  if (placed) {
   const box = el.getBoundingClientRect(), text = data.box.getBoundingClientRect();
   const x = avatar.left - box.left, y = avatar.top - box.top;
   host.style.left = `${x}px`; host.style.top = `${y}px`;
   const s = host.shadowRoot;
   const slot = s.querySelector('.slot'), pop = s.querySelector('.pop'), rail = s.querySelector('.rail');
   // The badge sits in the empty gutter under the photo, so the face stays uncovered.
   slot.style.left = '0px'; slot.style.top = `${avatar.height + 4}px`; slot.style.width = `${avatar.width}px`;
   pop.style.left = '0px'; pop.style.top = `${avatar.height + 48}px`;
   rail.style.left = '-11px'; rail.style.top = '0px'; rail.style.height = `${Math.max(avatar.height, text.bottom - avatar.top)}px`;
  }
  host.style.setProperty('--page-bg', pageBackground(el));
  globalThis.SuperChromeTheme?.apply(host);
 }

 function describe(state) {
  const { verdict, pending, failed, data } = state;
  const mine = !!verdict?.user, flagged = !!verdict?.ai, unsure = !flagged && !!verdict?.maybe && !mine;
  if (verdict) {
   if (mine && !flagged && verdict.maybe) return { kind: 'maybe', mine, title: 'Marked as not sure by you', body: 'You marked this reply as impossible to judge. SuperChrome learns from it.' };
   if (mine) return { kind: flagged ? 'ai' : 'ok', mine, title: flagged ? 'Marked as AI by you' : 'Marked as not AI by you', body: flagged ? 'You marked this reply as written by AI. SuperChrome learns from it.' : 'You marked this reply as written by a person. SuperChrome learns from it.' };
   if (flagged) return { kind: 'ai', title: 'Likely AI', body: verdict.reason || 'This reads like AI-written text.' };
   if (unsure) return { kind: 'maybe', title: 'Not sure', body: verdict.reason || 'Some signs of AI, but not enough to say.' };
   return { kind: 'ok', title: 'Looks human', body: verdict.reason || 'No clear signs of AI-written text.' };
  }
  if (pending) return { kind: 'scan', title: 'Scanning…', body: 'Reading this reply. You can mark it yourself meanwhile.' };
  if (failed) return { kind: 'short', title: 'Not scanned', body: 'Could not scan this reply. Check your AI engine in SuperChrome. You can still mark it yourself.' };
  if (data.text.length < MIN_LENGTH || words(data.text) < 2) return { kind: 'short', title: 'Too short to judge', body: 'Too little text to tell. You can mark it yourself.' };
  return { kind: 'scan', title: 'Waiting to scan', body: 'This reply is in the queue.' };
 }

 function render(state) {
  const { shadow, data, verdict } = state;
  const d = describe(state), flagged = d.kind === 'ai';
  const badge = shadow.querySelector('.badge'), count = shadow.querySelector('.count'), pop = shadow.querySelector('.pop');
  badge.className = ['badge', d.kind === 'ai' ? 'ai' : '', d.kind === 'maybe' ? 'maybe' : '', d.kind === 'scan' ? 'scan' : '', d.mine ? 'mine' : ''].filter(Boolean).join(' ');
  if (badge.dataset.kind !== d.kind) { badge.innerHTML = FACES[d.kind]; badge.dataset.kind = d.kind; }
  badge.setAttribute('aria-label', `${d.title}. Open details`);
  badge.title = d.title;
  badge.setAttribute('aria-expanded', String(state.open));
  pop.hidden = !state.open;
  state.host.style.zIndex = state.open ? '2147483000' : '';
  const h5 = pop.querySelector('h5');
  setText(h5, d.title); h5.className = flagged ? 'ai' : '';
  setText(pop.querySelector('.why'), d.body);
  const n = authorCounts.get(data.slug)?.ai || 0;
  const who = pop.querySelector('.who');
  who.hidden = !n;
  if (n) setText(who, `${data.name || 'This person'}: ${n} repl${n === 1 ? 'y' : 'ies'} flagged as AI so far.`);
  count.hidden = !n;
  if (n) { setText(count, `${n}x`); count.title = `${data.name || 'This person'} has ${n} repl${n === 1 ? 'y' : 'ies'} flagged as AI`; }
  shadow.querySelector('.rail').hidden = !flagged;
  const label = verdict?.user ? (verdict.ai ? 'ai' : (verdict.maybe ? 'unsure' : 'human')) : '';
  for (const button of shadow.querySelectorAll('.seg button')) button.setAttribute('aria-pressed', String(button.dataset.label === label));
  data.anchor.toggleAttribute(dimAttr, flagged);
 }

 function say(text) {
  if (!text) { toast?.remove(); toast = null; return; }
  if (!toast?.isConnected) {
   toast = document.createElement('div');
   toast.dataset.superchrome = 'linkedin-ai-notice';
   toast.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:2147483000';
   const shadow = toast.attachShadow({ mode: 'open' });
   shadow.innerHTML = `<style>${CSS}:host{position:static;width:auto;height:auto}</style><div class="note" role="status"><span></span><button type="button">Dismiss</button></div>`;
   shadow.querySelector('button').addEventListener('click', () => say(''));
   document.documentElement.append(toast);
  }
  setText(toast.shadowRoot.querySelector('span'), 'Reply scanner: ' + text);
  globalThis.SuperChromeTheme?.apply(toast);
 }

 async function send(message) {
  try { return await chrome.runtime.sendMessage(message); }
  catch { return { error: 'internal', message: 'SuperChrome was reloaded. Refresh this page.' }; }
 }

 function adopt(el, viewer) {
  const data = parse(el);
  let state = states.get(el);
  if (!data || isOwn(data, viewer)) { if (state) forget(el); return; }
  if (state && state.id !== data.id) { forget(el); state = null; }
  if (!state) { state = build(el, data); states.set(el, state); live.add(el); io.observe(el); } else { state.data = data; }
  place(state); render(state);
  return state;
 }

 function forget(el) {
  const state = states.get(el);
  if (state) { state.host.remove(); state.data.anchor.removeAttribute(dimAttr); if (openState === state) openState = null; }
  states.delete(el); live.delete(el); queued.delete(el);
  io?.unobserve(el);
 }

 function scan() {
  scheduled = false;
  if (!enabled || !document.documentElement) return;
  const viewer = account();
  for (const el of live) if (!el.isConnected) forget(el);
  for (const el of document.querySelectorAll(COMMENT)) {
   const state = adopt(el, viewer);
   if (state && !state.verdict && !state.pending && !state.failed && state.data.text.length >= MIN_LENGTH && words(state.data.text) >= 2) { state.pending = true; render(state); queued.add(el); }
  }
  if (queued.size) setTimeout(flush, FLUSH_MS);
 }
 const schedule = () => { if (!scheduled) { scheduled = true; setTimeout(scan, 80); } };

 async function flush() {
  if (flushing || !enabled || Date.now() < blockedUntil) return;
  const batch = [...queued].filter(el => el.isConnected && states.get(el) && !states.get(el).verdict).sort((a, b) => visible.has(b) - visible.has(a)).slice(0, PER_REQUEST);
  for (const el of batch) queued.delete(el);
  if (!batch.length) return;
  flushing = true;
  try {
   const groups = new Map();
   for (const el of batch) { const key = post(el); (groups.get(key) || groups.set(key, []).get(key)).push(el); }
   for (const [context, els] of groups) {
    if (!enabled) break;
    const viewer = account();
    const active = els.filter(el => el.isConnected && states.get(el)).map(el => adopt(el, viewer)).filter(s => s && !s.verdict);
    if (!active.length) continue;
    const reply = await send({ type: 'ai:classify', post: context, items: active.map(({ data: { id, slug, name, text } }) => ({ id, slug, name, text })) });
    for (const [slug, counts] of Object.entries(reply?.authors || {})) authorCounts.set(slug, counts);
    const currentViewer = account();
    for (const s of active) {
     if (states.get(s.el) !== s || adopt(s.el, currentViewer) !== s) continue;
     s.pending = false;
     const v = reply?.verdicts?.[s.id];
     if (v) s.verdict = v; else if (reply?.error) s.failed = true;
    }
    if (reply?.error) {
     console.warn('[SuperChrome] Reply scanner:', reply.error, reply.message);
     say(reply.error === 'config' ? 'Choose an AI engine in the SuperChrome popup to scan replies.' : reply.message || 'Something went wrong.');
     blockedUntil = Date.now() + (reply.error === 'config' || reply.error === 'auth' ? 5 * 60000 : 60000);
    } else say('');
    for (const el of live) { const s = states.get(el); if (s) render(s); }
    if (reply?.error) { for (const el of live) { const s = states.get(el); if (s?.pending) { s.pending = false; s.failed = true; render(s); } } queued.clear(); break; }
   }
  } finally { flushing = false; }
  if (queued.size && Date.now() >= blockedUntil) setTimeout(flush, FLUSH_MS);
 }

 async function choose(el, wanted) {
  const state = states.get(el);
  if (!state) return;
  const current = state.verdict?.user ? (state.verdict.ai ? 'ai' : (state.verdict.maybe ? 'unsure' : 'human')) : '';
  const reply = await send({ type: 'ai:label', label: wanted === current ? 'clear' : wanted, id: state.id, slug: state.data.slug, name: state.data.name, text: state.data.text });
  if (reply?.error) { say(reply.message || 'Could not save your answer.'); return; }
  state.verdict = reply.verdict;
  for (const [slug, counts] of Object.entries(reply.authors || {})) authorCounts.set(slug, counts);
  if (!reply.verdict) { state.pending = false; queued.add(el); setTimeout(flush, FLUSH_MS); }
  for (const item of live) { const s = states.get(item); if (s) render(s); }
 }

 function disable() {
  for (const el of [...live]) forget(el);
  queued.clear();
  say('');
 }

 function apply(settings) {
  const next = !!settings.aiEngine && settings.aiScan !== false && settings.labsEnabled !== false;
  if (next === enabled) return;
  enabled = next;
  if (!enabled) { disable(); return; }
  blockedUntil = 0;
  if (!style?.isConnected) { style = document.createElement('style'); style.dataset.superchrome = 'linkedin-ai-style'; style.textContent = PAGE_CSS; document.documentElement.append(style); }
  schedule();
 }

 io = new IntersectionObserver(entries => {
  for (const entry of entries) { if (entry.isIntersecting) visible.add(entry.target); else visible.delete(entry.target); }
  schedule();
 }, { rootMargin: '300px' });
 new MutationObserver(() => { if (enabled) schedule(); }).observe(document, {
  childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label', 'aria-controls', 'href', 'src', 'srcset']
 });
 // LinkedIn lays comments out lazily, so keep each badge glued to its avatar.
 setInterval(() => { if (enabled) for (const el of live) { const s = states.get(el); if (s) place(s); } if (enabled && toast) globalThis.SuperChromeTheme?.apply(toast); }, 1000);
 addEventListener('resize', () => { if (enabled) for (const el of live) { const s = states.get(el); if (s) place(s); } });
 document.addEventListener('click', event => { if (openState && !event.composedPath().includes(openState.host)) setOpen(openState, false); }, true);
 chrome.storage.local.get({ aiEngine: '', aiScan: true, labsEnabled: null }).then(apply).catch(() => {});
 chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !(changes.aiEngine || changes.aiScan || changes.labsEnabled)) return;
  chrome.storage.local.get({ aiEngine: '', aiScan: true, labsEnabled: null }).then(settings => { if (changes.aiEngine && enabled) { blockedUntil = 0; for (const el of live) { const s = states.get(el); if (s) s.failed = false; } schedule(); } apply(settings); }).catch(() => {});
 });
})();
