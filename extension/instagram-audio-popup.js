(() => {
  const toggle = document.querySelector('#instagram-audio-enabled');
  const status = document.querySelector('#instagram-audio-status');
  const version = (() => { try { return chrome.runtime.getManifest().version; } catch { return ''; } })();
  let revision = 0, health = null;
  // instagram-audio.js reports "failing" when Instagram changed its video player; this version's report only.
  function warn() {
    const tile = toggle.closest('.tile');
    let note = tile.querySelector('.feed-health');
    if (!toggle.checked || health?.status !== 'failing' || (health.version && version && health.version !== version)) { note?.remove(); return; }
    if (!note) {
      note = document.createElement('p');
      note.className = 'feed-health';
      note.setAttribute('role', 'alert');
      tile.insertBefore(note, status);
    }
    note.textContent = 'Instagram changed its video player. Videos may start muted until SuperChrome gets an update.';
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.instagramAutoUnmute) {
      revision++;
      toggle.checked = changes.instagramAutoUnmute.newValue !== false;
    }
    if (changes.instagramAudioHealth) health = changes.instagramAudioHealth.newValue || null;
    if (changes.instagramAutoUnmute || changes.instagramAudioHealth) warn();
  });
  const initialRevision = revision;
  chrome.storage.local.get({instagramAutoUnmute:true, instagramAudioHealth:null}).then(settings => {
    if (revision === initialRevision) toggle.checked = settings.instagramAutoUnmute !== false;
    health = settings.instagramAudioHealth;
    toggle.disabled = false;
    warn();
  }).catch(() => { status.textContent = 'Could not read settings. Reopen SuperChrome to try again.'; });
  toggle.addEventListener('change', async () => {
    const previous = !toggle.checked;
    toggle.disabled = true;
    try {
      await chrome.storage.local.set({instagramAutoUnmute:toggle.checked});
      status.textContent = '';
    } catch (_) {
      toggle.checked = previous;
      status.textContent = 'Could not save. Try again.';
    } finally { toggle.disabled = false; warn(); }
  });
})();
