// Update alerts: without opening the popup, notice when a new SuperChrome release is out.
// Shows "NEW" on the toolbar icon and one Chrome notification per version. Clicking either
// opens the popup with the update box ready, where "Copy update prompt" hands the job to an AI.
// Uses the popup's daily cache (superChromeUpdateCache), so GitHub is asked at most once a day.
(() => {
  const API = 'https://api.github.com/repos/jdjuan/SuperChrome/releases/latest';
  const ROOT = 'https://github.com/jdjuan/SuperChrome/releases';
  const DAY = 86400000, NOTE = 'superchrome-update';
  const current = chrome.runtime.getManifest().version;
  let lastRun = 0, running = null, again = false;

  const parts = v => /^\d+(\.\d+){0,3}$/.test(v) ? v.split('.').map(Number) : null;
  function newer(a, b) { a = parts(a); b = parts(b); if (!a || !b) return false; for (let i = 0; i < 4; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0); return false; }
  function versionOf(r) {
    const version = String(r?.tag_name || '').replace(/^v/, '');
    if (!parts(version) || r.draft || r.prerelease) return null;
    const asset = r.assets?.find(a => a.name === 'SuperChrome.zip');
    return asset?.browser_download_url === `${ROOT}/download/v${version}/SuperChrome.zip` ? version : null;
  }

  async function latestRelease(force) {
    const { superChromeUpdateCache: cache } = await chrome.storage.local.get('superChromeUpdateCache');
    const age = Date.now() - (cache?.checkedAt || 0);
    if (!force && cache && age >= 0 && age < DAY) return cache.release || null;
    const started = Date.now();
    try {
      const response = await fetch(API, { credentials: 'omit', cache: 'no-store', headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw Error('unavailable');
      const release = await response.json();
      // The popup may have saved a newer answer while this request was out: keep that one.
      const { superChromeUpdateCache: now } = await chrome.storage.local.get('superChromeUpdateCache');
      if (now?.checkedAt > started) return now.release || null;
      await chrome.storage.local.set({ superChromeUpdateCache: { checkedAt: Date.now(), release } });
      return release;
    } catch {
      await chrome.storage.local.set({ superChromeUpdateCache: { checkedAt: Date.now() } }).catch(() => {});
      return null;
    }
  }

  // The calls badge (recording, transcribing) wins; this shows only when it has nothing to say.
  globalThis.superChromeUpdateBadge = null;
  async function paintBadge() {
    if (globalThis.SuperChromeCallsBackground?.badge) return globalThis.SuperChromeCallsBackground.badge();
    try {
      const b = globalThis.superChromeUpdateBadge;
      await chrome.action.setBadgeBackgroundColor({ color: b?.color || '#254fd1' });
      await chrome.action.setBadgeText({ text: b?.text || '' });
    } catch {}
  }

  async function diskVersion() {
    try { return (await (await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' })).json()).version || current; }
    catch { return current; }
  }
  const enabled = async () => (await chrome.storage.local.get({ updateAlerts: true })).updateAlerts !== false;

  async function evaluate(force = false) {
    const release = await enabled() ? await latestRelease(force) : null;
    const version = release && versionOf(release);
    // Files already on disk (an update waiting for SuperChrome to reload itself) count as installed.
    const installed = await diskVersion(), base = newer(installed, current) ? installed : current;
    // The switch may have been turned off while GitHub answered.
    const available = version && newer(version, base) && await enabled() ? version : null;
    globalThis.superChromeUpdateBadge = available ? { text: 'NEW', color: '#c2410c', version: available } : null;
    await paintBadge();
    try { await chrome.action.setTitle({ title: available ? `SuperChrome: v${available} is ready. Click to update.` : 'SuperChrome' }); } catch {}
    if (!available) { chrome.notifications?.clear(NOTE); return null; }
    const { superChromeUpdateNotified } = await chrome.storage.local.get({ superChromeUpdateNotified: '' });
    if (superChromeUpdateNotified !== available) {
      try {
        await chrome.notifications.create(NOTE, {
          type: 'basic', iconUrl: 'icons/128.png', priority: 1,
          title: `SuperChrome v${available} is ready`,
          message: `You have v${current}. Click to get the update prompt for your AI assistant.`
        });
        await chrome.storage.local.set({ superChromeUpdateNotified: available }); // only once it was shown
      } catch { /* macOS may block Chrome notifications; the badge still shows it */ }
    }
    return available;
  }

  // Events wake the service worker often; check at most every 10 minutes (the cache keeps GitHub to once a day).
  // now: skip the 10-minute wait (a setting or the cache changed). It never forces a GitHub request.
  function check(now = false) {
    if (running) { if (now) again = true; return running; }
    if (!now && Date.now() - lastRun < 600000) return Promise.resolve();
    lastRun = Date.now();
    running = evaluate().catch(() => null).finally(() => {
      running = null;
      if (again) { again = false; check(true); } // something changed mid-check: look again
    });
    return running;
  }

  async function openUpdate() {
    await chrome.storage.local.set({ superChromeOpenUpdateBox: true });
    try { await chrome.action.openPopup(); }
    catch { chrome.tabs.create({ url: chrome.runtime.getURL('popup.html') }); }
  }

  chrome.notifications?.onClicked.addListener(id => {
    if (id !== NOTE) return;
    chrome.notifications.clear(id);
    openUpdate();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    // The popup's own check or the Update alerts switch: repaint without asking GitHub again.
    if (area === 'local' && (changes.updateAlerts || changes.superChromeUpdateCache)) check(true);
  });
  chrome.runtime.onStartup.addListener(() => check());
  chrome.windows.onFocusChanged.addListener(id => { if (id !== chrome.windows.WINDOW_ID_NONE) check(); });
  chrome.tabs.onActivated.addListener(() => check());
  globalThis.SuperChromeUpdateAlerts = { check, evaluate, newer, versionOf };
  check();
})();
