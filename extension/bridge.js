(() => {
  // Use the browser's top-frame URL so protection also reaches foreign players.
  let revision = 0;
  const sync = async () => {
    const current = ++revision;
    try {
      const response = await chrome.runtime.sendMessage({ type: 'guardState' });
      if (current === revision && response) document.dispatchEvent(new CustomEvent('__cuevana_guard_state', { detail: response.enabled }));
    } catch { /* Reload the page after updating the extension. */ }
  };
  sync();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.enabled || changes.sites)) sync();
  });

  // Tabs you open yourself stay: background.js asks here before it closes a new one. Yours are the link you clicked with
  // Cmd, Ctrl, Shift or the middle button, and whatever you pick from the right-click menu. Pages cannot fake either:
  // only real clicks count, the address has to match the link, and a tab that opens in the very instant of the right
  // click comes from the page, since nobody picks from a menu that fast.
  const CLICK_MS = 1000, MENU_FROM_MS = 200, MENU_MS = 2 * 60 * 1000;
  let click = null, menuAt = 0;
  const onClick = event => {
    if (!event.isTrusted) return;
    if (!(event.type === 'auxclick' ? event.button === 1 : event.metaKey || event.ctrlKey || event.shiftKey)) return;
    const link = event.composedPath().find(node => /^(A|AREA)$/.test(node.tagName) && node.href);
    click = { at: Date.now(), link, url: link?.href || '' };
  };
  window.addEventListener('click', onClick, true);
  window.addEventListener('auxclick', onClick, true);
  window.addEventListener('contextmenu', event => { if (event.isTrusted) menuAt = Date.now(); }, true);
  // The menu is gone once you click or type in the page again.
  for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, event => { if (event.isTrusted) menuAt = 0; }, true);
  function yours(url, at) {
    if (menuAt && at - menuAt > MENU_FROM_MS && at - menuAt < MENU_MS) { menuAt = 0; return true; } // one tab per menu
    if (!click || Math.abs(at - click.at) > CLICK_MS) return false;
    if (url === click.url || url === click.link?.href) return true;
    try { return new URL(url).origin === location.origin; } catch { return false; } // the site opening its own page for you
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type === 'guardOpened') respond({ yours: yours(message.url, message.at) });
  });
})();
