(() => {
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const shared = document.getElementById('shared-tools');
  const tools = [...shared.children];
  let currentApp = 'tools';

  function select(tab) {
    const panel = document.getElementById(tab.getAttribute('aria-controls'));
    // Move the original controls so listeners, entered URLs and job status survive tab changes.
    for (const tool of tools) {
      const destination = panel.querySelector(`[data-tool-slot="${tool.id}"]`) || shared;
      if (tool.parentElement !== destination) destination.append(tool);
      if (tool.classList.contains('video-actions')) {
        tool.hidden = destination === shared ||
          (panel.id !== 'tools-app' && panel.id !== currentApp + '-app');
        tool.dispatchEvent(new Event('appchange'));
      }
    }
    for (const item of tabs) {
      const active = item === tab;
      item.setAttribute('aria-selected', String(active));
      item.tabIndex = active ? 0 : -1;
      document.getElementById(item.getAttribute('aria-controls')).hidden = !active;
    }
  }

  let chosen = false;
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => {
      chosen = true;
      select(tab);
    });
    tab.addEventListener('keydown', event => {
      // Labs tabs stay out of the keyboard order until they are unlocked.
      const open = tabs.filter(item => !item.hidden), at = open.indexOf(tab);
      let next;
      if (['ArrowRight', 'ArrowDown'].includes(event.key)) next = (at + 1) % open.length;
      if (['ArrowLeft', 'ArrowUp'].includes(event.key)) next = (at + open.length - 1) % open.length;
      if (event.key === 'Home') next = 0;
      if (event.key === 'End') next = open.length - 1;
      if (next === undefined) return;
      event.preventDefault();
      chosen = true;
      select(open[next]);
      open[next].focus();
    });
  });

  function appFor(url) {
    const host = new URL(url).hostname;
    if (host === 'mail.google.com') return 'gmail';
    if (host === 'meet.google.com' || /(^|\.)zoom\.us$/.test(host)) return 'meet';
    if (/(^|\.)(x\.com|twitter\.com)$/.test(host)) return 'x';
    if (host === 'youtu.be') return 'youtube';
    return host.match(/(?:^|\.)(instagram|youtube|linkedin|facebook|netflix)\.com$/)?.[1] || 'tools';
  }

  // Google Meet opens first, unless the current website has its own app.
  select(document.getElementById('meet-tab'));
  chrome.tabs.query({active:true, currentWindow:true}, ([tab]) => {
    try { currentApp = appFor(tab?.url); } catch {}
    if (currentApp !== 'tools') document.getElementById(currentApp + '-app')?.setAttribute('data-here', '');
    select(chosen ? tabs.find(tab => tab.getAttribute('aria-selected') === 'true') : document.getElementById((currentApp === 'tools' ? 'meet' : currentApp) + '-tab'));
  });
})();
