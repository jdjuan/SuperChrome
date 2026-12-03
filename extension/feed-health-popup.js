// Shows a warning in a feed blocker's tile when feed-watch.js had to use its backup rule,
// which means the site changed its page and SuperChrome's main rule needs an update.
(() => {
  const tiles = {x:['x-focus-controls','X'], instagram:['instagram-focus-controls','Instagram'], linkedin:['linkedin-focus-controls','LinkedIn'], youtube:['youtube-focus-controls','YouTube']};
  function render(feedHealth = {}) {
    for (const [site, [id, name]] of Object.entries(tiles)) {
      const tile = document.getElementById(id);
      if (!tile) continue;
      let note = tile.querySelector('.feed-health');
      if (feedHealth[site]?.status !== 'fallback') { note?.remove(); continue; }
      if (!note) {
        note = document.createElement('p');
        note.className = 'feed-health';
        note.setAttribute('role', 'alert');
        const status = tile.querySelector(':scope > [role=status]:last-child');
        status ? tile.insertBefore(note, status) : tile.append(note);
      }
      const text = `${name} changed its page. A backup rule is hiding the feed until SuperChrome gets an update.`;
      if (note.textContent !== text) note.textContent = text;
    }
  }
  chrome.storage.local.get('feedHealth').then(value => render(value.feedHealth)).catch(() => {});
  chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.feedHealth) render(changes.feedHealth.newValue); });
})();
