// Feed watch: a safety net for the X, Instagram, LinkedIn and YouTube feed blockers.
// Sites redesign their markup without notice, which silently breaks the specific
// selectors each blocker relies on. While a blocker says Home is hidden, this script
// looks for visible posts through broad, long-lived markers (<article>, post URNs,
// video cards). If posts stay visible, it hides them itself with a backup rule,
// records the site as "fallback" for the popup and the weekly check, and exposes
// the result as html[data-superchrome-feed-health="checking|ok|fallback"].
(() => {
  if (globalThis.superChromeFeedWatch) return;
  globalThis.superChromeFeedWatch = true;
  const host = location.hostname.replace(/^(www|m)\./, '');
  const sites = {
    'x.com': {site:'x', active:'data-superchrome-x-focus', items:'main article, main [role="article"]'},
    'twitter.com': {site:'x', active:'data-superchrome-x-focus', items:'main article, main [role="article"]'},
    'instagram.com': {site:'instagram', active:'data-superchrome-instagram-focus', items:'main article, main [data-pagelet="story_tray"]'},
    'linkedin.com': {site:'linkedin', active:'data-superchrome-linkedin-focus', shadowHost:'#interop-outlet',
      items:':is(main, [role="main"]) :is(article, [role="article"], [data-urn^="urn:li:activity:"], [data-id^="urn:li:activity:"], [componentkey^="update-card"])'},
    'youtube.com': {site:'youtube', active:'data-sc-youtube-feed', home:() => location.pathname === '/',
      items:'ytd-rich-item-renderer, ytm-rich-item-renderer, ytd-browse[page-subtype="home"] yt-lockup-view-model, ytm-browse[tab-identifier="FEwhat_to_watch"] ytm-media-item'}
  };
  const config = sites[host];
  if (!config) return;
  const GRACE = 2000, SETTLE = 5000, mark = 'data-superchrome-feed-fallback', health = 'data-superchrome-feed-health';
  let activeSince = 0, leakSince = 0, fallback = false, reported = null, style, pending = false;
  const version = (() => { try { return chrome.runtime.getManifest().version; } catch { return ''; } })();

  function roots() {
    const list = [document];
    const shadow = config.shadowHost && document.querySelector(config.shadowHost)?.shadowRoot;
    if (shadow) list.push(shadow);
    return list;
  }
  function visible(element) {
    if (element.hasAttribute(mark) || element.closest('[role="dialog"], [data-superchrome]')) return false;
    if (element.querySelector('[contenteditable="true"]')) return false; // never a composer
    const box = element.getBoundingClientRect();
    return box.width > 40 && box.height > 40;
  }
  async function report(status) {
    if (reported === status) return;
    reported = status;
    try {
      const {feedHealth = {}} = await chrome.storage.local.get('feedHealth');
      const previous = feedHealth[config.site];
      if (previous?.status === status && previous.version === version && status === 'ok') return;
      await chrome.storage.local.set({feedHealth: {...feedHealth, [config.site]: {status, at: Date.now(), version}}});
    } catch { reported = null; } // Extension reloaded or storage failed: retry next check.
  }
  function check() {
    pending = false;
    const root = document.documentElement;
    if (!root) return;
    if (!style?.isConnected) {
      style = document.createElement('style');
      style.dataset.superchrome = 'feed-watch';
      style.textContent = `html[${config.active}] [${mark}] { display: none !important; }`;
      root.append(style);
    }
    // Document styles cannot reach into LinkedIn's legacy shadow root, which can attach late.
    const shadow = config.shadowHost && document.querySelector(config.shadowHost)?.shadowRoot;
    if (shadow && !shadow.querySelector('style[data-superchrome="feed-watch"]')) {
      const copy = document.createElement('style');
      copy.dataset.superchrome = 'feed-watch';
      copy.textContent = `:host([data-superchrome-linkedin-shadow-focus]) [${mark}] { display: none !important; }`;
      shadow.append(copy);
    }
    const active = root.hasAttribute(config.active) && (!config.home || config.home());
    if (!active) { activeSince = leakSince = 0; root.removeAttribute(health); return; }
    const now = Date.now();
    if (!activeSince) activeSince = now;
    const leaked = roots().flatMap(r => [...r.querySelectorAll(config.items)]).filter(visible);
    if (leaked.length) {
      if (!leakSince) leakSince = now;
      if (fallback || now - leakSince >= GRACE) {
        fallback = true;
        for (const element of leaked) element.setAttribute(mark, '');
      }
    } else leakSince = 0;
    const status = fallback ? 'fallback' : now - activeSince >= SETTLE && !leakSince ? 'ok' : 'checking';
    if (root.getAttribute(health) !== status) root.setAttribute(health, status);
    if (status !== 'checking') report(status);
  }
  const schedule = () => { if (!pending) { pending = true; setTimeout(check, fallback ? 50 : 250); } };
  new MutationObserver(schedule).observe(document, {childList:true, subtree:true, attributes:true, attributeFilter:[config.active]});
  setInterval(check, 1000);
  schedule();
})();
