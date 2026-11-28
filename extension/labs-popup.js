(() => {
 // Labs: features still in development. Hidden for everyone until the owner unlocks them.
 // Unlock or lock: click the version text in the footer five times within three seconds.
 const items = [...document.querySelectorAll('[data-labs]')], status = document.getElementById('update-status');
 let taps = [];
 async function paint() {
  const s = await chrome.storage.local.get({ labsEnabled: null, aiEngine: '' });
  // Whoever already set up an engine before Labs existed keeps their feature.
  if (s.labsEnabled === null && s.aiEngine) { s.labsEnabled = true; await chrome.storage.local.set({ labsEnabled: true }); }
  for (const item of items) item.hidden = s.labsEnabled !== true;
  return s.labsEnabled === true;
 }
 status?.addEventListener('click', async () => {
  const now = Date.now();
  taps = taps.filter(time => now - time < 3000);
  taps.push(now);
  if (taps.length < 5) return;
  taps = [];
  const { labsEnabled } = await chrome.storage.local.get({ labsEnabled: false });
  await chrome.storage.local.set({ labsEnabled: labsEnabled !== true });
  const on = await paint(), before = status.textContent;
  status.textContent = on ? 'Labs unlocked' : 'Labs hidden';
  setTimeout(() => { if (status.textContent === (on ? 'Labs unlocked' : 'Labs hidden')) status.textContent = before; }, 2500);
 });
 paint().catch(() => {});
})();
