// Download button over YouTube and X videos, like the one on Instagram.
// Each site has its own switch in the SuperChrome popup (default on).
(() => {
  const site = /(^|\.)youtube\.com$/.test(location.hostname) ? 'youtube' : /(^|\.)(x|twitter)\.com$/.test(location.hostname) ? 'x' : null;
  if (!site) return;
  const key = site === 'youtube' ? 'youtubeDownloadButton' : 'xDownloadButton';
  const host = document.createElement('div');
  host.dataset.superchrome = 'video-download';
  const shadow = host.attachShadow({mode: 'open'});
  // Colors are owned here so the button reads on any video, in light or dark mode.
  const BADGE = `.g { display: grid; place-items: center; }
    .badge { position: absolute; right: 1px; bottom: 1px; width: 14px; height: 14px; pointer-events: none; }`;
  const STYLE = `
    :host { all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483646; }
    button { all: initial; box-sizing: border-box; position: fixed; width: 34px; height: 34px; display: grid; place-items: center; border: 1px solid #606060; border-radius: 50%; background: #202020; color: #fff; cursor: pointer; pointer-events: auto; font: 16px/1 system-ui; }
    button svg { width: 18px; height: 18px; fill: none; stroke: #fff; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    button:hover, button:focus-visible { background: #383838; outline: 2px solid #fff; outline-offset: 2px; }
    button:disabled { cursor: wait; }
    .status { all: initial; box-sizing: border-box; position: fixed; max-width: 260px; padding: 7px 10px; border: 1px solid #606060; border-radius: 6px; background: #202020; color: #fff; font: 12px/1.4 system-ui; overflow-wrap: anywhere; pointer-events: none; }
    .status[hidden] { display: none; }
    .g { display: grid; place-items: center; }
    .badge { position: absolute; right: 1px; bottom: 1px; width: 14px; height: 14px; pointer-events: none; }`;
  // Inline mode sits in the site's own action row and takes its colors from the page, so it reads in light and dark.
  const INLINE_STYLE = `
    :host { display: inline-flex; align-items: center; flex: none; margin-left: 8px; }
    button { all: initial; box-sizing: border-box; position: relative; width: 40px; height: 40px; display: grid; place-items: center; border-radius: 50%; cursor: pointer; color: #0f0f0f; background: rgba(0, 0, 0, .05); font: 16px/1 system-ui; }
    :host([data-superchrome-theme="dark"]) button { color: #f1f1f1; background: rgba(255, 255, 255, .1); }
    :host(.x) { margin-left: 0; }
    :host(.x) button { width: 34px; height: 34px; background: transparent; color: rgb(113, 118, 123); }
    button svg { width: 22px; height: 22px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    button:hover { background: rgba(127, 127, 127, .25); }
    button:focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
    button:disabled { cursor: wait; opacity: .7; }
    ${BADGE}`;
  shadow.innerHTML = `<style>${STYLE}</style>`;
  const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0l-4-4m4 4l4-4M5 20h14"/></svg>';
  const entries = new Map();
  let enabled = false, revision = 0, scheduled = false, latestJob = null;

  function youtubeTargets() {
    const path = location.pathname;
    const id = path === '/watch' ? new URLSearchParams(location.search).get('v') : null;
    if (!id && !/^\/(shorts|live)\/[^/]+/.test(path)) return [];
    const url = id ? `${location.origin}/watch?v=${encodeURIComponent(id)}` : location.origin + path;
    let best = null, bestArea = 0;
    for (const video of document.querySelectorAll('video')) {
      if (video.closest('ytd-miniplayer, ytd-video-preview')) continue;
      const r = video.getBoundingClientRect();
      const area = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
      if (area > bestArea) { best = video; bestArea = area; }
    }
    return best ? [{video: best, url, scope: best.closest('#movie_player, ytd-reel-video-renderer') || best.parentElement, anchor: id ? youtubeAnchor() : null}] : [];
  }
  function xTargets() {
    const targets = [];
    for (const video of document.querySelectorAll('article video')) {
      const article = video.closest('article');
      const path = xPostPath(article);
      if (!path) continue;
      targets.push({video, url: location.origin + path, scope: article, anchor: xAnchor(article)});
    }
    return targets;
  }

  // The post's own link is its date. The 2026 layout has no <time>, so take the page's own post when the article links
  // to it (an open post can quote another one above its date), else the first link to a post.
  function xPostPath(article) {
    const id = path => path.match(/\/status\/(\d+)/)?.[1];
    const links = [...article.querySelectorAll('a[href*="/status/"]')].map(a => ({dated: !!a.querySelector('time'), path: new URL(a.href, location.href).pathname}));
    const posts = links.filter(link => /\/status\/\d+\/?$/.test(link.path)), open = id(location.pathname);
    const link = links.find(link => link.dated) || (open && posts.find(link => id(link.path) === open)) || posts[0];
    return link && id(link.path) ? link.path : open ? location.pathname : '';
  }

  // The site's own row of action buttons (like, share…), when it is on the page.
  function youtubeAnchor() {
    return [...document.querySelectorAll('ytd-watch-metadata #top-level-buttons-computed')].find(el => el.offsetParent !== null) || null;
  }
  function xAnchor(article) {
    // data-testid is the older X layout, data-engagement-action the 2026 one.
    const groups = [...article.querySelectorAll('[role="group"]')].filter(g => g.querySelector('[data-testid="like"], [data-testid="unlike"], [data-engagement-action="like"], [data-engagement-action="unlike"]'));
    return groups.at(-1) || null;
  }
  function place(entry) {
    const r = entry.button.getBoundingClientRect();
    entry.status.style.left = `${Math.max(8, r.right - 255)}px`;
    entry.status.style.top = `${r.bottom + 8}px`;
  }
  function show(entry, job) {
    const done = typeof job.ok === 'boolean';
    const {button, status} = entry;
    clearTimeout(entry.timer);
    button.disabled = !done;
    entry.glyph.textContent = done ? (job.ok ? '✓' : '!') : '…';
    const raw = job.message || job.error || 'Downloading…';
    const percent = job.percent || raw.match(/\[download\]\s+(\d+(?:\.\d+)?%)/)?.[1];
    const message = done ? (job.ok ? 'Saved to Downloads' : `${raw}${job.needsHelper ? '' : ' Click to retry.'}`)
      : raw.includes('Preparing compatible') ? 'Preparing compatible MP4…'
      : percent ? `Downloading ${percent}` : raw.startsWith('Starting') ? raw : 'Downloading…';
    button.title = message;
    status.textContent = message;
    status.hidden = false;
    place(entry);
    if (done && job.ok) entry.timer = setTimeout(() => reset(entry), 6000);
  }
  function reset(entry) {
    entry.glyph.innerHTML = ICON;
    entry.button.disabled = false;
    entry.button.title = 'Download video · SuperChrome';
    entry.status.hidden = true;
  }
  async function save(entry) {
    show(entry, {message: 'Starting download…'});
    try {
      const result = await chrome.runtime.sendMessage({action: 'download', url: entry.url});
      if (!result?.ok) throw Error(result?.error || 'Download unavailable.');
      // Background job updates report progress and completion.
    } catch (error) {
      show(entry, {ok: false, message: error.message});
    }
  }
  function drop(entry) { clearTimeout(entry.timer); entry.button.remove(); entry.status.remove(); entry.inline?.remove(); }
  function clear() {
    for (const entry of entries.values()) drop(entry);
    entries.clear();
  }
  function reconcile() {
    scheduled = false;
    if (!enabled) { clear(); return; }
    if (!host.isConnected) document.documentElement.append(host);
    const found = new Set();
    for (const {video, url, scope, anchor} of site === 'youtube' ? youtubeTargets() : xTargets()) {
      const rect = video.getBoundingClientRect();
      let x = 0, y = 0;
      if (!anchor) {
        if (rect.width < 160 || rect.height < 90 || rect.bottom <= 0 || rect.top >= innerHeight || rect.right <= 0 || rect.left >= innerWidth || !video.getClientRects().length) continue;
        x = Math.min(rect.right, innerWidth) - 30; y = Math.max(rect.top, 0) + 30;
        const hit = document.elementFromPoint?.(x, y);
        if (hit && hit !== host && hit !== video && !scope?.contains(hit)) continue;
      }
      found.add(video);
      let entry = entries.get(video);
      if (!entry) {
        const button = document.createElement('button'), status = document.createElement('span');
        button.type = 'button';
        const glyph = document.createElement('span');
        glyph.className = 'g';
        glyph.innerHTML = ICON;
        button.append(glyph);
        if (globalThis.SuperChromeBrandIcon) {
          const badge = document.createElement('img');
          badge.className = 'badge'; badge.alt = ''; badge.src = globalThis.SuperChromeBrandIcon;
          button.append(badge);
        }
        button.title = 'Download video · SuperChrome';
        button.setAttribute('aria-label', 'Download video');
        status.className = 'status';
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');
        status.hidden = true;
        entry = {video, url, button, glyph, status, timer: 0, inline: null, themedAt: 0};
        button.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); save(entry); });
        shadow.append(status);
        entries.set(video, entry);
      }
      if (entry.url !== url) { entry.url = url; reset(entry); }
      if (anchor) {
        if (!entry.inline) {
          entry.inline = document.createElement('div');
          entry.inline.dataset.superchrome = 'video-download-inline';
          entry.inline.className = site;
          // Inline styles beat the site's own spacing rules for children of its action row.
          entry.inline.style.cssText = `display: inline-flex; flex: none; margin: 0 0 0 ${site === 'x' ? 0 : 8}px; padding: 0;`;
          entry.inline.attachShadow({mode: 'open'}).innerHTML = `<style>${INLINE_STYLE}</style>`;
        }
        if (entry.inline.parentElement !== anchor) anchor.append(entry.inline);
        if (entry.button.parentNode !== entry.inline.shadowRoot) {
          // Drop the floating coordinates: in the row they would push the button out of sight and add a scrollbar.
          entry.button.style.left = entry.button.style.top = '';
          entry.inline.shadowRoot.append(entry.button);
        }
        if (Date.now() - entry.themedAt > 1000) { entry.themedAt = Date.now(); globalThis.SuperChromeTheme?.apply(entry.inline); }
      } else {
        entry.inline?.remove();
        if (entry.button.parentNode !== shadow) shadow.append(entry.button);
        entry.button.style.left = `${x - 17}px`;
        entry.button.style.top = `${y - 17}px`;
      }
      if (latestJob?.url === url && typeof latestJob.ok !== 'boolean') show(entry, latestJob);
      place(entry);
    }
    for (const [video, entry] of entries) if (!found.has(video)) { drop(entry); entries.delete(video); }
  }
  function schedule() {
    if (!scheduled) { scheduled = true; requestAnimationFrame(reconcile); }
  }
  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[key]) { revision++; enabled = changes[key].newValue !== false; schedule(); }
    const job = changes.job?.newValue;
    if (job?.url) {
      latestJob = job;
      for (const entry of entries.values()) if (entry.url === job.url) show(entry, job);
    }
  });
  const initialRevision = revision;
  chrome.storage?.local?.get({[key]: true}).then(settings => {
    if (revision === initialRevision) enabled = settings[key] !== false;
    schedule();
  }).catch(() => {});
  new MutationObserver(schedule).observe(document, {childList: true, subtree: true});
  addEventListener('scroll', schedule, true);
  addEventListener('resize', schedule);
  addEventListener('yt-navigate-finish', schedule);
  addEventListener('popstate', schedule);
  setInterval(schedule, 1500);
  schedule();
})();
