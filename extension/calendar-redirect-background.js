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
      const s = await chrome.storage.local.get({ labsEnabled: false, calendarToNotion: true, calendarToNotionAsked: false });
      if (s.labsEnabled !== true || s.calendarToNotion === false) return;
      const before = (await chrome.webNavigation.getFrame({ tabId, frameId: 0 }).catch(() => null))?.url || '';
      await chrome.tabs.update(tabId, { url: 'cron://' });
      // The first time, Chrome asks to open Notion Calendar. Leave that tab open so the question stays visible.
      if (!s.calendarToNotionAsked) { await chrome.storage.local.set({ calendarToNotionAsked: true }); return; }
      // Close only the empty tab the user opened for Calendar. A tab that had a page keeps it.
      if (EMPTY.test(before)) setTimeout(() => chrome.tabs.remove(tabId).catch(() => {}), 800);
    } catch { /* The tab may already have closed. */ }
  }, { url: [{ hostEquals: 'calendar.google.com' }] });
})();
