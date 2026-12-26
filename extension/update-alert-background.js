// Update alerts: without opening the popup, notice when a new SuperChrome release is out.
// Shows "NEW" on the toolbar icon and one Chrome notification per version. Clicking either
// opens the popup with the update box ready, where "Copy update prompt" hands the job to an AI.
// Asks GitHub when Chrome starts or opens a new window, and otherwise at most hourly (cache shared with the popup).
(() => {
  const API = 'https://api.github.com/repos/jdjuan/SuperChrome/releases/latest';
  const ROOT = 'https://github.com/jdjuan/SuperChrome/releases';
  const MAX_AGE = 3600000, // reuse GitHub's answer for an hour; Chrome starting or a new window asks fresh
    RETRY_AGE = 600000, // offline or GitHub busy: ask again after ten minutes
    NOTE = 'superchrome-update';
  const current = chrome.runtime.getManifest().version;
  let lastRun = 0, running = null, again = false, againFresh = false;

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
    // Even a fresh check reuses an answer from the last minute, so a burst of windows asks GitHub once.
    if (cache && age >= 0 && age < (force ? 60000 : MAX_AGE)) return cache.release || null;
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
      // Keep the last answer, so an update already announced does not vanish because the Mac was offline for a moment.
      await chrome.storage.local.set({ superChromeUpdateCache: { ...cache, checkedAt: Date.now() - MAX_AGE + RETRY_AGE } }).catch(() => {});
      return cache?.release || null;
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
          message: `You have v${current}. Update now, or click for the update prompt.`,
          buttons: [{ title: 'Update now' }]
        });
        await chrome.storage.local.set({ superChromeUpdateNotified: available }); // only once it was shown
      } catch { /* macOS may block Chrome notifications; the badge still shows it */ }
    }
    await offerPopup(available);
    return available;
  }

  // Notifications can be blocked (macOS, Chrome settings), so SuperChrome also opens its own popup with the
  // update ready, once per version. Chrome only opens it over a focused window; otherwise it tries on the next focus.
  async function offerPopup(version) {
    const { superChromeUpdatePopped } = await chrome.storage.local.get({ superChromeUpdatePopped: '' });
    if (!version || superChromeUpdatePopped === version || !chrome.action.openPopup) return;
    try {
      await chrome.storage.local.set({ superChromeOpenUpdateBox: true });
      await chrome.action.openPopup();
      await chrome.storage.local.set({ superChromeUpdatePopped: version });
    } catch { /* no focused window yet */ }
  }

  // Events wake the service worker often; check at most every 10 minutes (the cache keeps GitHub to hourly).
  // now: skip the 10-minute wait (a setting or the cache changed). It never forces a GitHub request.
  // fresh: ask GitHub even if the saved answer is recent (Chrome just started or SuperChrome was updated).
  function check(now = false, fresh = false) {
    if (running) { if (now) again = true; if (fresh) againFresh = true; return running; }
    if (!now && Date.now() - lastRun < 600000) return Promise.resolve();
    lastRun = Date.now();
    running = evaluate(fresh).catch(() => null).finally(() => {
      running = null;
      if (again) { const f = againFresh; again = againFresh = false; check(true, f); } // something changed mid-check: look again
    });
    return running;
  }

  async function openUpdate() {
    await chrome.storage.local.set({ superChromeOpenUpdateBox: true });
    try { await chrome.action.openPopup(); }
    catch { chrome.tabs.create({ url: chrome.runtime.getURL('popup.html') }); }
  }

  // ---- One-click update through the local helper (native messaging, no new permission) -----------
  // The helper downloads the latest release, checks its SHA-256, backs up and replaces the files in place
  // (or runs git pull in a git checkout). self-update-background.js then sees the new manifest and reloads.
  const HELPER = 'io.jdjuan.local_video';
  let installing = null;
  const job = value => chrome.storage.local.set({ superChromeUpdateJob: { ...value, at: Date.now() } }).catch(() => {});
  function explainHelperError(text) {
    if (/Unknown action/i.test(text)) return 'Your SuperChrome helper is from before one-click updates. Use Copy update prompt this time; it also updates the helper, so next time is one click.';
    if (/not found|forbidden|Access to the specified native messaging host/i.test(text)) return 'One-click updates need the SuperChrome helper, which isn’t set up. Use Copy update prompt instead.';
    return text || 'The update stopped before it finished. Nothing was changed if no files were copied.';
  }
  function installUpdate() {
    if (installing) return installing;
    installing = new Promise(resolve => {
      let done = false;
      job({ state: 'running', message: 'Starting the update…' });
      let port;
      try { port = chrome.runtime.connectNative(HELPER); }
      catch (error) { job({ state: 'error', message: explainHelperError(error.message) }); return resolve(false); }
      port.onMessage.addListener(async result => {
        if (typeof result.ok !== 'boolean') { if (result.message) job({ state: 'running', message: result.message }); return; }
        done = true; port.disconnect();
        if (!result.ok) { await job({ state: 'error', message: explainHelperError(result.error || result.message) }); return resolve(false); }
        if (result.installed === false) { await job({ state: 'current', message: result.message || 'Already up to date.' }); return resolve(true); }
        await chrome.storage.local.set({ superChromeJustUpdated: result.version || '' });
        await job({ state: 'done', message: result.message || 'Installed. SuperChrome restarts itself now.' });
        // Reload as soon as the new manifest is stable, or once the call in progress is over.
        Promise.resolve(globalThis.checkForInstalledUpdate?.(true)).then(outcome => { if (outcome === 'waiting') job({ state: 'waiting', message: 'Installed. It starts when your call or download ends, so nothing is cut off.' }); });
        resolve(true);
      });
      port.onDisconnect.addListener(() => {
        if (!done) { job({ state: 'error', message: explainHelperError(chrome.runtime.lastError?.message || '') }); resolve(false); }
      });
      port.postMessage({ action: 'update' });
    }).finally(() => { installing = null; });
    return installing;
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    // From the popup, or the popup opened in a tab when the toolbar popup can't open; never from websites.
    if (message?.type !== 'superChromeUpdateNow' || sender.id !== chrome.runtime.id || (sender.tab && !String(sender.url || '').startsWith(chrome.runtime.getURL('popup.html')))) return;
    installUpdate(); respond({ ok: true });
  });
  chrome.notifications?.onButtonClicked.addListener(async id => {
    if (id !== NOTE) return;
    chrome.notifications.clear(id);
    if (!await installUpdate()) openUpdate(); // show what went wrong, with the prompt as the fallback
  });
  // After the reload: say it worked, once.
  (async () => {
    const { superChromeJustUpdated: v } = await chrome.storage.local.get('superChromeJustUpdated');
    if (!v) return;
    await chrome.storage.local.remove(['superChromeJustUpdated', 'superChromeUpdateJob']);
    if (v !== current) return;
    try { await chrome.notifications.create('superchrome-updated', { type: 'basic', iconUrl: 'icons/128.png', title: `SuperChrome is now v${current}`, message: 'Refresh open websites to use the new version.' }); } catch {}
  })().catch(() => {});

  chrome.notifications?.onClicked.addListener(id => {
    if (id !== NOTE) return;
    chrome.notifications.clear(id);
    openUpdate();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    // The popup's own check or the Update alerts switch: repaint without asking GitHub again.
    if (area === 'local' && (changes.updateAlerts || changes.superChromeUpdateCache)) check(true);
  });
  chrome.runtime.onStartup.addListener(() => check(true, true));
  // On macOS, closing the last window leaves Chrome running, so a new window counts as starting again.
  chrome.windows.onCreated.addListener(() => check(true, true));
  chrome.runtime.onInstalled?.addListener(() => check(true, true));
  chrome.windows.onFocusChanged.addListener(id => {
    if (id === chrome.windows.WINDOW_ID_NONE) return;
    check();
    if (globalThis.superChromeUpdateBadge?.version) offerPopup(globalThis.superChromeUpdateBadge.version).catch(() => {});
  });
  chrome.tabs.onActivated.addListener(() => check());
  globalThis.SuperChromeUpdateAlerts = { check, evaluate, newer, versionOf };
  check();
})();
