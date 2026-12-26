importScripts('version.js', 'policy.js');
async function stateFor(tabId) {
  const [top, settings] = await Promise.all([
    chrome.webNavigation.getFrame({ tabId, frameId: 0 }),
    chrome.storage.local.get({ enabled: true, sites: {} })
  ]);
  const host = guardPolicy.hostname(top?.url);
  return { host, enabled: guardPolicy.enabledFor(host, settings) };
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.type !== 'guardState' || sender.tab?.id == null) return;
  stateFor(sender.tab.id).then(respond, () => respond({ enabled: false }));
  return true;
});
// On a protected site, closes tabs the page opened on its own. bridge.js in the page knows which ones you opened.
chrome.webNavigation.onCreatedNavigationTarget.addListener(async ({ sourceTabId, sourceFrameId, tabId, url, timeStamp }) => {
  try {
    if (!(await stateFor(sourceTabId)).enabled) return;
    const reply = await chrome.tabs.sendMessage(sourceTabId, { type: 'guardOpened', url, at: timeStamp }, { frameId: sourceFrameId }).catch(() => null);
    if (!reply?.yours) await chrome.tabs.remove(tabId);
  } catch { /* The source or target tab may already have closed. */ }
});
chrome.runtime.onInstalled.addListener(async () => {
  // Pages open since before an update lost their link to SuperChrome: give the protected ones a new one, so your own
  // tabs stay there too.
  const settings = await chrome.storage.local.get({ enabled: true, sites: {} });
  for (const tab of await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] })) {
    if (guardPolicy.enabledFor(guardPolicy.hostname(tab.url), settings)) chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['bridge.js'] }).catch(() => {});
  }
  // The AI reply scanner was removed in 3.56.0. Clear what it saved, with the API keys only it used; the AI Gateway key
  // belongs to call transcripts and stays.
  const { aiKeys = {} } = await chrome.storage.local.get('aiKeys');
  if (Object.keys(aiKeys).some(name => name !== 'gateway')) await chrome.storage.local.set({ aiKeys: aiKeys.gateway ? { gateway: aiKeys.gateway } : {} });
  await chrome.storage.local.remove(['aiEngine', 'aiModels', 'aiScan', 'aiAuthors', 'aiLabels', 'aiVerdicts', 'aiProfile']);
});

importScripts('download-background.js');
importScripts('hide-background.js');

importScripts('youtube-recovery-background.js');

importScripts('self-update-background.js');
importScripts('update-alert-background.js');

importScripts('ad-library-background.js');

importScripts('calls-background.js');

importScripts('calendar-redirect-background.js');
