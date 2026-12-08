(() => {
  // Labs: opening Google Calendar's main view opens the Notion Calendar app instead.
  // Event links, invites, settings and other Google Calendar pages still open in Chrome.
  const HOME = /^\/(?:calendar(?:\/u\/\d+)?(?:\/r(?:\/(?:day|week|month|year|agenda|schedule|customday|customweek|4day)(?:\/\d+)*)?)?)?\/?$/;
  const EMPTY = /^(?:$|about:blank|chrome:\/\/new-tab-page\/?|chrome:\/\/newtab\/?|chrome-search:\/\/local-ntp)/;
  function isCalendarHome(value) {
    try { const url = new URL(value); return url.protocol === 'https:' && url.hostname === 'calendar.google.com' && HOME.test(url.pathname); }
    catch { return false; }
  }
  globalThis.calendarRedirect = { isCalendarHome };
  chrome.webNavigation.onBeforeNavigate.addListener(async ({ tabId, frameId, url }) => {
    if (frameId !== 0 || tabId < 0 || !isCalendarHome(url)) return;
    try {
      const s = await chrome.storage.local.get({ labsEnabled: false, calendarToNotion: true });
      if (s.labsEnabled !== true || s.calendarToNotion === false) return;
      const before = (await chrome.webNavigation.getFrame({ tabId, frameId: 0 }).catch(() => null))?.url || '';
      // A bare cron:// does nothing while Notion Calendar runs in the background with its window closed;
      // cron://showEvent brings the window back, and launches the app when it is fully quit.
      await chrome.tabs.update(tabId, { url: 'cron://showEvent' });
      // Close only the empty tab the user opened for Calendar, and only once Notion Calendar takes focus.
      // While Chrome still asks "Open Notion Calendar?", Chrome keeps focus and the tab stays.
      if (!EMPTY.test(before)) return;
      const done = () => { chrome.windows.onFocusChanged.removeListener(onFocus); clearTimeout(timer); };
      const onFocus = windowId => { if (windowId !== chrome.windows.WINDOW_ID_NONE) return; done(); chrome.tabs.remove(tabId).catch(() => {}); };
      const timer = setTimeout(done, 60000);
      chrome.windows.onFocusChanged.addListener(onFocus);
    } catch { /* The tab may already have closed. */ }
  }, { url: [{ hostEquals: 'calendar.google.com' }] });
})();
