(() => {
 if (globalThis.superChromeLinkedInAI || !['linkedin.com', 'www.linkedin.com'].includes(location.hostname) || window !== window.top) return;
 globalThis.superChromeLinkedInAI = true;
 // Anchors are LinkedIn's stable test ids and component keys, never its generated class names.
 const COMMENT = '[componentkey^="replaceableComment_urn:li:comment:"]';
 const TEXT = '[data-testid="expandable-text-box"]';
 const dimAttr = 'data-superchrome-ai-dim';
 const MIN_LENGTH = 10, FLUSH_MS = 120, PER_REQUEST = 4;
 let enabled = false, style, toast, scheduled = false, flushing = false, blockedUntil = 0, io;
 const states = new WeakMap(), live = new Set(), queued = new Set(), authorCounts = new Map();

 const CSS = `
 :host{display:block;margin:2px 0 4px;font:12px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--sc-text,#182238);--ink:#fff;--badge-bg:#fff1e6;--badge-text:#8a3b00;--maybe-bg:#eaeef5;--maybe-text:#33415c}
 :host([data-superchrome-theme=dark]){--ink:#142346;--badge-bg:#4a2a12;--badge-text:#ffd2a8;--maybe-bg:#34405a;--maybe-text:#e1e8f6}
 :host(.chip){display:inline-flex;margin:0 0 0 6px;vertical-align:middle}
 .row{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;min-height:22px}
 .badge,.chip-badge{display:inline-flex;align-items:center;font-weight:650;padding:1px 9px;border-radius:999px;background:var(--badge-bg);color:var(--badge-text);white-space:nowrap}
 .badge[hidden],.chip-badge[hidden]{display:none}
 .badge.maybe{background:var(--maybe-bg);color:var(--maybe-text)}
 .why{color:var(--sc-muted,#526078)}
 .seg{display:inline-flex;margin-left:auto;border:1px solid var(--sc-border,#bdc8da);border-radius:999px;overflow:hidden}
 button{font:inherit;font-size:11px;font-weight:600;line-height:1.5;padding:0 10px;cursor:pointer;color:var(--sc-muted,#526078);background:transparent;border:0;margin:0}
 button+button{border-left:1px solid var(--sc-border,#bdc8da)}
 button:hover{color:var(--sc-text,#182238);background:var(--sc-button,#edf1f8)}
 button[aria-pressed=true]{background:var(--sc-accent,#294cc7);color:var(--ink)}
 button:focus-visible{outline:2px solid var(--sc-accent,#294cc7);outline-offset:-2px}`;
 const PAGE_CSS = `[${dimAttr}]{opacity:.55;transition:opacity .15s}[${dimAttr}]:hover,[${dimAttr}]:focus-within{opacity:1}`;

 const words = text => text.split(/\s+/).filter(Boolean).length;
 const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };

 function parse(el) {
  const id = el.getAttribute('componentkey').match(/,(\d+)\)$/)?.[1];
  const box = el.querySelector(TEXT);
  if (!id || !box) return null;
  const links = [...el.querySelectorAll('a[href]')].filter(a => /^\/(in|company)\/[^/]+/.test(new URL(a.href, location.href).pathname));
  const nameLink = links.find(a => a.textContent.trim() && !a.querySelector('img,svg'));
  const path = links[0] && new URL(links[0].href, location.href).pathname.match(/^\/(in|company)\/([^/]+)/);
  const optionsLabel = el.querySelector('button[aria-label^="View more options for"]')?.getAttribute('aria-label') || '';
  const name = optionsLabel.match(/^View more options for (.+?)[’']s comment\.?$/)?.[1] || nameLink?.textContent.trim().split('\n')[0].trim() || '';
  let anchor = box.closest('p') || box;
  while (anchor.parentElement && anchor.parentElement.children.length === 1 && anchor.parentElement !== el) anchor = anchor.parentElement;
  return { id, box, anchor, nameLink, slug: path ? (path[1] === 'company' ? 'company:' : '') + path[2] : '', name, text: (box.innerText || box.textContent || '').trim() };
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
  shadow.innerHTML = `<style>${CSS}</style><div class="row"><span class="badge" hidden></span><span class="why"></span><span class="seg" role="group" aria-label="Is this reply written by AI?"><button type="button" data-label="ai" aria-pressed="false" title="Mark as written by AI. SuperChrome learns from this.">AI</button><button type="button" data-label="human" aria-pressed="false" title="Mark as written by a person. SuperChrome learns from this.">Not AI</button></span></div>`;
  for (const button of shadow.querySelectorAll('button')) button.addEventListener('click', () => choose(el, button.dataset.label));
  const chip = document.createElement('span');
  chip.dataset.superchrome = 'linkedin-ai-chip';
  chip.className = 'chip';
  const chipShadow = chip.attachShadow({ mode: 'open' });
  chipShadow.innerHTML = `<style>${CSS}</style><span class="chip-badge" role="status" hidden></span>`;
  return { id: data.id, host, shadow, chip, chipShadow, data, verdict: null, pending: false };
 }

 function place(state) {
  const { host, chip, data } = state;
  if (!host.isConnected || host.previousElementSibling !== data.anchor) data.anchor.after(host);
  if (data.nameLink && (!chip.isConnected || chip.previousElementSibling !== data.nameLink)) data.nameLink.after(chip);
  // Line the status up with the reply text, whatever indentation LinkedIn gives that wrapper.
  const dx = data.box.getBoundingClientRect().left - host.getBoundingClientRect().left;
  if (Math.abs(dx) > 1 && Math.abs(dx) < 80) host.style.marginLeft = `${(parseFloat(host.style.marginLeft) || 0) + dx}px`;
  globalThis.SuperChromeTheme?.apply(host);
  globalThis.SuperChromeTheme?.apply(chip);
 }

 function render(state) {
  const { shadow, chipShadow, data, verdict } = state;
  const badge = shadow.querySelector('.badge'), why = shadow.querySelector('.why');
  const flagged = !!verdict?.ai, unsure = !flagged && !!verdict?.maybe && !verdict?.user;
  badge.hidden = !flagged && !unsure;
  badge.classList.toggle('maybe', unsure);
  if (flagged) setText(badge, verdict.user ? 'Marked as AI' : 'Likely AI');
  if (unsure) setText(badge, 'Not sure');
  let note = '';
  if (verdict?.user && !flagged) note = 'Marked as not AI';
  else if ((flagged && !verdict.user) || unsure) note = verdict.reason || '';
  else if (verdict && !flagged) note = 'Looks human';
  else if (state.pending) note = 'Scanning…';
  else if (data.text.length < MIN_LENGTH || words(data.text) < 2) note = 'Too short to judge';
  setText(why, note);
  const label = verdict?.user ? (flagged ? 'ai' : 'human') : '';
  for (const button of shadow.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.label === label));
  data.anchor.toggleAttribute(dimAttr, flagged);
  const count = authorCounts.get(data.slug)?.ai || 0;
  const chipBadge = chipShadow.querySelector('.chip-badge');
  chipBadge.hidden = !count;
  if (count) {
   setText(chipBadge, `AI ×${count}`);
   chipBadge.title = `You or SuperChrome flagged ${count} comment${count === 1 ? '' : 's'} by ${data.name || 'this person'} as AI-written.`;
  }
 }

 function say(text) {
  if (!text) { toast?.remove(); toast = null; return; }
  if (!toast?.isConnected) {
   toast = document.createElement('div');
   toast.dataset.superchrome = 'linkedin-ai-notice';
   toast.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:2147483000';
   const shadow = toast.attachShadow({ mode: 'open' });
   shadow.innerHTML = `<style>${CSS}.box{display:flex;align-items:center;gap:10px;max-width:340px;padding:10px 12px;border-radius:12px;background:var(--sc-surface,#fff);border:1px solid var(--sc-border,#bdc8da);box-shadow:0 4px 18px #0003;color:var(--sc-text,#182238);font-size:12px;line-height:1.45}</style><div class="box" role="status"><span></span><button type="button">Dismiss</button></div>`;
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

 function adopt(el) {
  const data = parse(el);
  let state = states.get(el);
  if (!data) { if (state) forget(el); return; }
  if (state && state.id !== data.id) { forget(el); state = null; }
  if (!state) {
   state = build(el, data);
   states.set(el, state);
   live.add(el);
   io.observe(el);
  } else {
   state.data = data;
  }
  place(state);
  render(state);
  return state;
 }

 function forget(el) {
  const state = states.get(el);
  if (state) { state.host.remove(); state.chip.remove(); state.data.anchor.removeAttribute(dimAttr); }
  states.delete(el); live.delete(el); queued.delete(el);
  io?.unobserve(el);
 }

 function scan() {
  scheduled = false;
  if (!enabled || !document.documentElement) return;
  for (const el of live) if (!el.isConnected) forget(el);
  for (const el of document.querySelectorAll(COMMENT)) {
   const state = adopt(el);
   if (state && !state.verdict && !state.pending && !state.failed && state.data.text.length >= MIN_LENGTH && words(state.data.text) >= 2) { state.pending = true; render(state); queued.add(el); }
  }
  if (queued.size) setTimeout(flush, FLUSH_MS);
 }
 const visible = new WeakSet();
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
    const reply = await send({ type: 'ai:classify', post: context, items: els.map(el => { const { id, slug, name, text } = states.get(el).data; return { id, slug, name, text }; }) });
    for (const [slug, counts] of Object.entries(reply?.authors || {})) authorCounts.set(slug, counts);
    for (const el of els) {
     const s = states.get(el);
     if (!s) continue;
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
  const current = state.verdict?.user ? (state.verdict.ai ? 'ai' : 'human') : '';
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
  const next = !!settings.aiEngine && settings.aiScan !== false;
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
 new MutationObserver(() => { if (enabled) schedule(); }).observe(document, { childList: true, subtree: true });
 setInterval(() => { if (enabled) for (const el of live) { const s = states.get(el); if (s) place(s); } if (enabled && toast) globalThis.SuperChromeTheme?.apply(toast); }, 1500);
 chrome.storage.local.get({ aiEngine: '', aiScan: true }).then(apply).catch(() => {});
 chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !(changes.aiEngine || changes.aiScan)) return;
  chrome.storage.local.get({ aiEngine: '', aiScan: true }).then(settings => { if (changes.aiEngine && enabled) { blockedUntil = 0; for (const el of live) { const s = states.get(el); if (s) s.failed = false; } schedule(); } apply(settings); }).catch(() => {});
 });
})();
