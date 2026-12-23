// After an AI replaces SuperChrome's files in place, finish the update without a click.
// An unpacked extension serves its files from disk, so a newer manifest there means new
// files are installed but the old version is still running. Browsers block tools from
// pressing Reload on chrome://extensions, but an extension may reload itself.
(() => {
  const running = chrome.runtime.getManifest().version;
  let lastCheck = 0, reloading = false, retry = 0;
  // Restarting cuts the call's page off from SuperChrome and stops its recording, so an update waits for the call to
  // end and its transcript to be made. A call whose tab is gone, or a transcript that is stuck, never holds it for long.
  const RECORDING_MS = 3 * 60 * 1000, TRANSCRIBING_MS = 15 * 60 * 1000, RETRY_MS = 10 * 1000;
  async function callInProgress() {
    try {
      const now = Date.now();
      return (await globalThis.SuperChromeCalls.listCalls()).some(c =>
        (c.status === 'recording' && now - (c.lastAudioAt || c.startedAt) < RECORDING_MS) ||
        (c.status === 'transcribing' && now - Math.max(c.endedAt || 0, c.progress?.finalStartedAt || 0) < TRANSCRIBING_MS));
    } catch { return false; }
  }
  // Events may be rare during a call: keep looking until the update can start.
  function later() { clearTimeout(retry); retry = setTimeout(() => checkForInstalledUpdate(true), RETRY_MS); return 'waiting'; }
  async function diskVersion() {
    try { return (await (await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' })).json()).version || null; }
    catch { return null; } // Half-written or missing manifest: try again later.
  }
  // force: the helper just finished installing, so look now even inside the 3-second window.
  async function checkForInstalledUpdate(force = false) {
    if (reloading || (!force && Date.now() - lastCheck < 3000)) return;
    lastCheck = Date.now();
    const version = await diskVersion();
    if (!version || version === running) return;
    if (await callInProgress()) return later();
    if (reloading) return;
    reloading = true;
    // Give a file copy still in progress a moment, then confirm before reloading.
    await new Promise(resolve => setTimeout(resolve, 2000));
    if (await callInProgress()) { reloading = false; return later(); } // a call that began meanwhile
    if (await diskVersion() === version) chrome.runtime.reload();
    else reloading = false;
  }
  globalThis.checkForInstalledUpdate = checkForInstalledUpdate;
  // The popup asks before it offers to restart.
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type !== 'superChromeUpdateWaits' || sender.id !== chrome.runtime.id) return;
    callInProgress().then(waiting => respond({ waiting }));
    return true;
  });
  chrome.windows.onFocusChanged.addListener(id => { if (id !== chrome.windows.WINDOW_ID_NONE) checkForInstalledUpdate(); });
  chrome.tabs.onActivated.addListener(() => checkForInstalledUpdate());
  chrome.webNavigation.onCommitted.addListener(details => { if (details.frameId === 0) checkForInstalledUpdate(); });
  checkForInstalledUpdate();
})();
