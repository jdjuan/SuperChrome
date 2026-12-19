(() => {
  // Tools > Update alerts: the toolbar "NEW" badge and the notification for new versions.
  const toggle = document.querySelector('#update-alerts'), status = document.querySelector('#update-alerts-status');
  if (!toggle) return;
  let saving = false;
  chrome.storage.local.get({ updateAlerts: true }).then(s => {
    toggle.checked = s.updateAlerts !== false; toggle.disabled = false;
  }).catch(() => { status.textContent = 'Could not read this setting. Reopen SuperChrome to retry.'; });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.updateAlerts && !saving) toggle.checked = changes.updateAlerts.newValue !== false;
  });
  toggle.addEventListener('change', async () => {
    saving = true; toggle.disabled = true;
    try { await chrome.storage.local.set({ updateAlerts: toggle.checked }); status.textContent = ''; }
    catch { toggle.checked = !toggle.checked; status.textContent = 'Could not save. Try again.'; }
    finally { saving = false; toggle.disabled = false; }
  });
})();
