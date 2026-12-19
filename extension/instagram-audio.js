// Start each Instagram video with sound, without fighting a later manual mute.
// Only Instagram's real players are unmuted: the ones with its own audio button (reels, posts, stories). Previews
// in Explore and on profile grids have no such button and keep playing silently, and so does a player covered by
// another one (the Explore preview under a reel you opened), so two videos never play with sound at once.
// Before your first click or key on the page, Chrome allows sound only on sites you often play media on: one try,
// and if Chrome pauses the video instead, it goes back to playing silently until your first click or key.
// Self-check, for the popup and the weekly check: html[data-superchrome-audio-health] is
//  - "ok": a player was unmuted and still has its sound a moment later,
//  - "needs-click": Chrome waits for your first click or key before any sound,
//  - "failing": Instagram changed its player: a big player on a reel, post or story page has no audio button
//    SuperChrome knows, or a player went silent again by itself. Saved as instagramAudioHealth.
(() => {
  if (!/(^|\.)instagram\.com$/.test(location.hostname)) return;
  // Labels change with Instagram's language ("El audio está silenciado" in Spanish), so the icons are also matched by shape.
  const MUTED = 'svg[aria-label="Audio is muted"], svg:has(> path[d^="M1.5 13.3c"])';
  const ICON = MUTED + ', svg[aria-label="Audio is playing"], svg:has(> path[d^="M16.636 7.028"])';
  const HEALTH = 'data-superchrome-audio-health', VERIFY_MS = 1500, MISSING_MS = 3000, PLAYER_PX = 300;
  const PLAYER_PAGES = /^\/(reels?|p|stories)\//; // pages whose main video always has Instagram's audio button
  const version = (() => { try { return chrome.runtime.getManifest().version; } catch { return ''; } })();
  let enabled = false, revision = 0, refused = false, lastGesture = 0, reported = '';
  let handled = new WeakMap();
  const checking = new Map(), missing = new Map(); // video: { source, at } to check its sound; video: first seen without a button

  const activated = () => !navigator.userActivation || navigator.userActivation.hasBeenActive;
  function onScreen(video) {
    const rect = video.getBoundingClientRect();
    return !!rect.width && !!rect.height && rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth;
  }
  // The player around a video: the largest ancestor that holds only this video, and Instagram's audio icon in it.
  function player(video) {
    let shell = null, icon = null;
    for (let node = video.parentElement, depth = 0; node && depth < 12 && node.querySelectorAll('video').length === 1; node = node.parentElement, depth++) {
      shell = node;
      icon ||= node.querySelector(ICON);
    }
    return { shell, icon };
  }
  // Something else on top of the video's middle (an open reel over an Explore preview). SuperChrome's own badges don't count.
  function covered(video, shell) {
    const rect = video.getBoundingClientRect();
    const x = Math.min(Math.max(rect.left + rect.width / 2, 1), innerWidth - 2), y = Math.min(Math.max(rect.top + rect.height / 2, 1), innerHeight - 2);
    const hit = document.elementFromPoint?.(x, y);
    return !!hit && hit !== video && !shell.contains(hit) && !/^superchrome-/i.test(hit.tagName) && !hit.closest('[data-superchrome]');
  }

  function mark(status, reason = '') {
    const root = document.documentElement;
    if (root && root.getAttribute(HEALTH) !== status) root.setAttribute(HEALTH, status);
    if (status === 'ok' || status === 'failing') report(status, reason);
  }
  async function report(status, reason) {
    if (reported === status + reason) return;
    reported = status + reason;
    try {
      const { instagramAudioHealth: before } = await chrome.storage.local.get('instagramAudioHealth');
      if (before?.status === status && before.reason === reason && before.version === version) return;
      await chrome.storage.local.set({ instagramAudioHealth: { status, reason, at: Date.now(), version } });
    } catch { reported = ''; } // Extension reloaded or storage failed: retry next time.
  }

  function unmute(video) {
    if (!enabled || document.hidden || !(video instanceof HTMLVideoElement) || video.paused || video.ended) return;
    const source = video.currentSrc || video.src || video.querySelector('source')?.src || '';
    if (handled.get(video) === source || !onScreen(video)) return;
    const { shell, icon } = player(video);
    if (!shell || covered(video, shell)) return;
    if (!icon) {
      // A preview: Instagram plays it silently, and so does SuperChrome. A big one on a reel, post or story page is
      // a real player whose audio button changed.
      if (PLAYER_PAGES.test(location.pathname) && video.getBoundingClientRect().height >= PLAYER_PX && !missing.has(video)) missing.set(video, Date.now());
      return;
    }
    missing.delete(video);
    if (!activated() && refused) { mark('needs-click'); return; }
    const wasMuted = video.muted;
    video.muted = false;
    // Chrome refused sound before the first click and paused the video: back to playing silently.
    if (!activated() && wasMuted && video.paused) {
      refused = true; video.muted = true; video.play()?.catch?.(() => {});
      mark('needs-click');
      return;
    }
    handled.set(video, source);
    // Instagram's own button keeps its sound setting in step (it follows its own state, so it leaves the sound on).
    if (icon.matches(MUTED)) icon.closest('button, [role="button"]')?.click();
    if (video.volume === 0) video.volume = 1;
    checking.set(video, { source, at: Date.now() });
  }
  function scan() { document.querySelectorAll('video').forEach(unmute); }

  // Once a second: did the players unmuted a moment ago keep their sound, and is a big player still without a button?
  function check() {
    if (!enabled) return;
    const now = Date.now();
    for (const [video, { source, at }] of checking) {
      if (now - at < VERIFY_MS) continue;
      checking.delete(video);
      const same = video.isConnected && !video.paused && (video.currentSrc || video.src || '') === source;
      if (!same || lastGesture > at) continue; // moved on, or you touched the page: your mute is yours
      if (video.muted) { handled.delete(video); mark('failing', 'muted-again'); } else mark('ok');
    }
    for (const [video, since] of missing) {
      if (!video.isConnected || video.paused || !onScreen(video) || player(video).icon) { missing.delete(video); continue; }
      if (now - since >= MISSING_MS) { missing.delete(video); mark('failing', 'no-button'); }
    }
    if (!document.hidden) scan();
  }

  let scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; scan(); });
  }
  for (const event of ['play', 'playing', 'loadeddata']) document.addEventListener(event, schedule, true);
  // Your first click or key is what lets Chrome play sound; it also catches players shown by Instagram's navigation.
  // Only your own clicks and keys count as you touching the page: Instagram and SuperChrome click by script too.
  for (const event of ['click', 'keydown', 'pointerup']) document.addEventListener(event, e => { if (e.isTrusted) lastGesture = Date.now(); schedule(); }, true);
  document.addEventListener('visibilitychange', scan);
  new MutationObserver(schedule).observe(document, {childList:true, subtree:true, attributes:true, attributeFilter:['src']});
  setInterval(check, 1000);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.instagramAutoUnmute) return;
    revision++;
    enabled = changes.instagramAutoUnmute.newValue !== false;
    if (enabled) { handled = new WeakMap(); scan(); } else { checking.clear(); missing.clear(); document.documentElement?.removeAttribute(HEALTH); }
  });
  const initialRevision = revision;
  chrome.storage.local.get({instagramAutoUnmute:true}).then(settings => {
    if (revision === initialRevision) enabled = settings.instagramAutoUnmute !== false;
    scan();
  }).catch(() => { if (revision === initialRevision) enabled = false; });
})();
