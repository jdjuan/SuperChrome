(() => {
  const toggle = document.querySelector('#calendar-to-notion'), status = document.querySelector('#calendar-notion-status');
  if (!toggle) return;
  let saving = false;
  chrome.storage.local.get({ calendarToNotion: true }).then(s => {
    toggle.checked = s.calendarToNotion !== false; toggle.disabled = false;
  }).catch(() => { status.textContent = 'Could not read this setting. Reopen SuperChrome to retry.'; });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.calendarToNotion && !saving) toggle.checked = changes.calendarToNotion.newValue !== false;
  });
  toggle.addEventListener('change', async () => {
    saving = true; toggle.disabled = true;
    try { await chrome.storage.local.set({ calendarToNotion: toggle.checked }); status.textContent = ''; }
    catch { toggle.checked = !toggle.checked; status.textContent = 'Could not save. Try again.'; }
    finally { saving = false; toggle.disabled = false; }
  });
})();
