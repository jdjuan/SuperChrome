(() => {
 // Call playbooks page: the private file (read-only, if it exists) and the user's own playbooks (saved as they type).
 const own = document.getElementById('own'), saved = document.getElementById('saved');
 document.getElementById('builtin').textContent = globalThis.SuperChromePlaybooks.BUILTIN.trim();
 fetch(chrome.runtime.getURL('private/call-playbooks.md'))
  .then(response => (response.ok ? response.text() : ''))
  .catch(() => '')
  .then(text => { if (text.trim()) { document.getElementById('file').textContent = text; document.getElementById('file-box').hidden = false; } });
 chrome.storage.local.get({ meetPlaybooks: '' }).then(s => { own.value = s.meetPlaybooks || ''; });
 let timer = 0;
 own.addEventListener('input', () => {
  saved.textContent = '';
  clearTimeout(timer);
  timer = setTimeout(async () => {
   try { await chrome.storage.local.set({ meetPlaybooks: own.value.slice(0, 20000) }); saved.textContent = 'Saved'; }
   catch { saved.textContent = 'Could not save. Try again.'; }
  }, 500);
 });
})();
