// After an AI replaces SuperChrome's files in place, finish the update without a click.
// An unpacked extension serves its files from disk, so a newer manifest there means new
// files are installed but the old version is still running. Browsers block tools from
// pressing Reload on chrome://extensions, but an extension may reload itself.
// Files replaced while the browser is closed are worse: it opens with the new manifest, popup and page scripts, but
// keeps running the old background it had saved, for good. Brave ran a seven-week-old one that way. The manifest looks
// right then, so the background also knows the version of its own code (version.js) and restarts when it is older.
(() => {
  const running = chrome.runtime.getManifest().version, code = globalThis.superChromeCodeVersion;
  let lastCheck = 0, reloading = false, retry = 0;
  // Restarting cuts the call's page off from SuperChrome and stops its recording, so an update waits for the call to
  // end and its transcript to be made. A call whose tab is gone, or a transcript that is stuck, never holds it for long.
  // It waits for a video download too: restarting would stop the helper halfway.
  const RECORDING_MS = 3 * 60 * 1000, TRANSCRIBING_MS = 15 * 60 * 1000, RETRY_MS = 10 * 1000;
  async function inProgress() { // what an update waits for: 'call', 'download' or nothing
    try {
      const now = Date.now();
      if ((await globalThis.SuperChromeCalls.listCalls()).some(c =>
        (c.status === 'recording' && now - (c.lastAudioAt || c.startedAt) < RECORDING_MS) ||
        (c.status === 'transcribing' && now - Math.max(c.endedAt || 0, c.progress?.finalStartedAt || 0) < TRANSCRIBING_MS))) return 'call';
    } catch { /* no calls to protect */ }
    return globalThis.superChromeDownloading?.() ? 'download' : '';
  }
  // Events may be rare meanwhile: keep looking until the update can start.
  function later() { clearTimeout(retry); retry = setTimeout(() => checkForInstalledUpdate(true), RETRY_MS); return 'waiting'; }
  const disk = file => fetch(chrome.runtime.getURL(file), { cache: 'no-store' });
  // The version waiting on disk, or null when there is nothing to do.
  async function waitingVersion() {
    try {
      const version = (await (await disk('manifest.json')).json()).version || null;
      if (version !== running) return version;
      if (code === running) return null;
      // Old code under a current manifest. Restart only if the files on disk really hold other code: never in a loop.
      const onDisk = (await (await disk('version.js')).text()).match(/superChromeCodeVersion = '([\d.]+)'/)?.[1];
      return onDisk && onDisk !== code ? version : null;
    } catch { return null; } // Half-written or missing files: try again later.
  }
  // force: the helper just finished installing, so look now even inside the 3-second window.
  async function checkForInstalledUpdate(force = false) {
    if (reloading || (!force && Date.now() - lastCheck < 3000)) return;
    lastCheck = Date.now();
    const version = await waitingVersion();
    if (!version) return;
    if (await inProgress()) return later();
    if (reloading) return;
    reloading = true;
    // Give a file copy still in progress a moment, then confirm before reloading.
    await new Promise(resolve => setTimeout(resolve, 2000));
    if (await inProgress()) { reloading = false; return later(); } // a call or download that began meanwhile
    if (await waitingVersion() === version) chrome.runtime.reload();
    else reloading = false;
  }
  globalThis.checkForInstalledUpdate = checkForInstalledUpdate;
  // The popup asks which code the background runs (an old one does not answer), and whether a call or a download is in
  // progress before it offers to restart.
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message?.type === 'superChromeCode') { respond({ code }); return; }
    if (message?.type !== 'superChromeUpdateWaits') return;
    inProgress().then(what => respond({ waiting: !!what, what }));
    return true;
  });
  chrome.windows.onFocusChanged.addListener(id => { if (id !== chrome.windows.WINDOW_ID_NONE) checkForInstalledUpdate(); });
  chrome.tabs.onActivated.addListener(() => checkForInstalledUpdate());
  chrome.webNavigation.onCommitted.addListener(details => { if (details.frameId === 0) checkForInstalledUpdate(); });
  checkForInstalledUpdate();
})();
