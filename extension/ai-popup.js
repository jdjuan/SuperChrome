(() => {
 const $ = id => document.getElementById(id);
 const S = globalThis.SuperChromeAI, P = globalThis.SuperChromeAIProviders;
 const scan = $('ai-scan'), status = $('ai-status'), nanoBox = $('ai-nano'), nanoText = $('ai-nano-text'), nanoDownload = $('ai-nano-download'), nanoProgress = $('ai-nano-progress');
 const keyBox = $('ai-key-box'), keyLabel = $('ai-key-label'), keyInput = $('ai-key'), keySave = $('ai-key-save'), modelRow = $('ai-model-row'), model = $('ai-model'), modelHint = $('ai-model-hint'), keyRemove = $('ai-key-remove');
 const engines = [...document.querySelectorAll('#ai-engines [data-engine]')];
 const guide = $('ai-guide'), guideUpdate = $('ai-guide-update'), guideMeta = $('ai-guide-meta'), learnedCount = $('ai-learned-count');
 const watch = $('ai-watch'), watchCount = $('ai-watch-count'), watchEmpty = $('ai-watch-empty'), exportButton = $('ai-export'), reset = $('ai-reset');
 let settings = { aiEngine: '', aiKeys: {}, aiModels: {}, aiScan: true }, viewing = '';
 const say = text => { status.textContent = text || ''; };

 async function save(patch) { Object.assign(settings, patch); await chrome.storage.local.set(patch); }

 function paint() {
  for (const button of engines) {
   button.setAttribute('aria-checked', String(button.dataset.engine === viewing));
   button.tabIndex = button.dataset.engine === (viewing || settings.aiEngine || 'nano') ? 0 : -1;
   button.dataset.active = String(button.dataset.engine === settings.aiEngine);
  }
  nanoBox.hidden = viewing !== 'nano';
  keyBox.hidden = !viewing || viewing === 'nano';
 }

 // ---- Chrome's built-in model -------------------------------------------------
 async function nanoState() {
  if (!globalThis.LanguageModel) return 'unsupported';
  try { return await LanguageModel.availability({ expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] }); }
  catch { return 'unsupported'; }
 }
 async function showNano() {
  nanoDownload.hidden = true; nanoProgress.hidden = true;
  const state = await nanoState();
  if (state === 'available') {
   nanoText.textContent = 'The on-device model is ready. Replies are judged on this computer and never leave it.';
   if (settings.aiEngine !== 'nano') { await save({ aiEngine: 'nano' }); paint(); }
  } else if (state === 'downloadable') {
   nanoText.textContent = 'Chrome needs to download its on-device model once (about 2 GB, free). After that it works offline and keeps your replies private.';
   nanoDownload.hidden = false;
  } else if (state === 'downloading') {
   nanoText.textContent = 'Chrome is downloading the on-device model. Reopen this panel in a few minutes, or download again to see progress.';
   nanoDownload.hidden = false; nanoDownload.textContent = 'Show download progress';
  } else if (state === 'unavailable') {
   nanoText.textContent = 'This computer cannot run Chrome’s on-device model. It needs a recent desktop Chrome, about 22 GB of free disk and a capable graphics card or 16 GB of memory. Pick an API key engine instead.';
  } else {
   nanoText.textContent = 'This browser has no built-in AI. It needs desktop Chrome 138 or newer. Pick an API key engine instead.';
  }
 }
 nanoDownload.addEventListener('click', async () => {
  nanoDownload.disabled = true; nanoProgress.hidden = false; nanoProgress.value = 0; say('');
  try {
   const session = await LanguageModel.create({
    expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }],
    monitor(m) { m.addEventListener('downloadprogress', event => { nanoProgress.value = Math.round(event.loaded * 100); }); }
   });
   session.destroy?.();
   await save({ aiEngine: 'nano' });
   say('On-device model ready. Scanning is on.');
  } catch (error) { say('The download did not finish: ' + (error?.message || 'unknown error') + '. Try again.'); }
  finally { nanoDownload.disabled = false; nanoDownload.textContent = 'Download the on-device model'; await showNano(); paint(); }
 });

 // ---- API key engines -----------------------------------------------------------
 function fillModels(provider, list, chosen) {
  model.textContent = '';
  for (const m of list) { const option = document.createElement('option'); option.value = m.id; option.textContent = m.label === m.id ? m.id : `${m.label} (${m.id})`; model.append(option); }
  if (chosen && !list.some(m => m.id === chosen)) { const option = document.createElement('option'); option.value = chosen; option.textContent = chosen; model.append(option); }
  model.value = chosen || '';
  modelHint.textContent = S.PROVIDERS[provider].hint;
  modelRow.hidden = false;
 }
 async function showProvider(provider) {
  const name = S.PROVIDERS[provider].name, key = settings.aiKeys[provider];
  keyLabel.textContent = `${name} API key`;
  keyInput.value = '';
  keyInput.placeholder = key ? 'Key saved. Paste a new one to replace it' : 'Paste your API key';
  keySave.textContent = key ? 'Replace key' : 'Save key and choose model';
  modelRow.hidden = true;
  if (!key) return;
  fillModels(provider, [], settings.aiModels[provider] || '');
  try {
   const has = await chrome.permissions.contains({ origins: [S.PROVIDERS[provider].origin] });
   if (!has) { say('SuperChrome lost access to ' + name + '. Paste your key again to allow it.'); return; }
   fillModels(provider, await P.list(provider, key), settings.aiModels[provider] || '');
  } catch (error) { say(explain(error)); }
 }
 function explain(error) {
  if (error?.code === 'auth') return 'That key was rejected. Check that you copied all of it and that it is active.';
  if (error?.code === 'rate') return 'The provider says this key is out of quota or rate limited.';
  return error?.message || 'Something went wrong.';
 }
 keySave.addEventListener('click', async () => {
  const provider = viewing, key = keyInput.value.trim();
  if (!key) { say('Paste your API key first.'); return; }
  keySave.disabled = true; say('Checking your key…');
  try {
   const granted = await chrome.permissions.request({ origins: [S.PROVIDERS[provider].origin] });
   if (!granted) { say('SuperChrome needs permission to contact ' + S.PROVIDERS[provider].name + '. Without it the key cannot be used.'); return; }
   const list = await P.list(provider, key);
   if (!list.length) { say('The key works but no usable models were found.'); return; }
   const chosen = list.some(m => m.id === settings.aiModels[provider]) ? settings.aiModels[provider] : S.pickDefaultModel(provider, list.map(m => m.id));
   await save({ aiKeys: { ...settings.aiKeys, [provider]: key }, aiModels: { ...settings.aiModels, [provider]: chosen }, aiEngine: provider });
   keyInput.value = ''; keyInput.placeholder = 'Key saved. Paste a new one to replace it'; keySave.textContent = 'Replace key';
   fillModels(provider, list, chosen); paint();
   say('Key saved. Scanning with ' + S.PROVIDERS[provider].name + '.');
  } catch (error) { say(explain(error)); }
  finally { keySave.disabled = false; }
 });
 model.addEventListener('change', async () => { await save({ aiModels: { ...settings.aiModels, [viewing]: model.value } }); say(''); });
 keyRemove.addEventListener('click', async () => {
  const keys = { ...settings.aiKeys }; delete keys[viewing];
  const patch = { aiKeys: keys }; if (settings.aiEngine === viewing) patch.aiEngine = '';
  await save(patch);
  try { await chrome.permissions.remove({ origins: [S.PROVIDERS[viewing].origin] }); } catch { /* the permission may already be gone */ }
  await showProvider(viewing); paint(); say('Key removed.');
 });

 async function choose(engine) {
  viewing = engine; say(''); paint();
  if (engine === 'nano') await showNano(); else await showProvider(engine);
  if (engine !== 'nano' && settings.aiKeys[engine] && settings.aiModels[engine] && settings.aiEngine !== engine) await save({ aiEngine: engine });
  paint();
  (engine === 'nano' ? nanoBox : keyBox).scrollIntoView?.({ block: 'nearest' });
 }
 for (const button of engines) button.addEventListener('click', () => choose(button.dataset.engine));
 for (const [index, button] of engines.entries()) button.addEventListener('keydown', event => {
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
  if (!step) return;
  event.preventDefault();
  const next = engines[(index + step + engines.length) % engines.length];
  next.focus(); choose(next.dataset.engine);
 });

 scan.addEventListener('change', async () => {
  scan.disabled = true;
  try { await save({ aiScan: scan.checked }); say(''); }
  catch (error) { scan.checked = !scan.checked; say(error.message); }
  finally { scan.disabled = false; }
 });

 // ---- The learned guide ---------------------------------------------------------
 async function learned() {
  const { aiProfile = {}, aiLabels = [] } = await chrome.storage.local.get({ aiProfile: {}, aiLabels: [] });
  if (document.activeElement !== guide) guide.value = aiProfile.t || '';
  learnedCount.textContent = aiLabels.length ? `(${aiLabels.length} marks)` : '';
  const waiting = aiLabels.filter(l => l.q > (aiProfile.done || 0)).length;
  guideMeta.textContent = aiProfile.u ? `Updated ${new Date(aiProfile.u).toLocaleString()}. ${waiting ? waiting + ' newer mark' + (waiting === 1 ? '' : 's') + ' not used yet.' : 'Up to date.'}` : (waiting ? `${waiting} mark${waiting === 1 ? '' : 's'} so far. It writes the guide after a few more.` : '');
  guideUpdate.disabled = !waiting;
 }
 guide.addEventListener('change', async () => {
  const { aiProfile = {} } = await chrome.storage.local.get({ aiProfile: {} });
  await chrome.storage.local.set({ aiProfile: { next: 0, done: 0, n: 0, ...aiProfile, t: guide.value.trim().slice(0, 1100), u: Date.now() } });
  say('Guide saved. Your edits are used from the next scan.');
 });
 guideUpdate.addEventListener('click', async () => {
  guideUpdate.disabled = true; say('Updating the guide…');
  try {
   const reply = await chrome.runtime.sendMessage({ type: 'ai:distill', force: true });
   say(reply?.error ? (reply.message || 'Could not update the guide.') : 'Guide updated.');
  } catch (error) { say('Could not update the guide: ' + (error?.message || 'unknown error')); }
  await learned();
 });

 // ---- People flagged and what it learned ---------------------------------------
 async function people() {
  const { aiAuthors = {} } = await chrome.storage.local.get({ aiAuthors: {} });
  const rows = Object.entries(aiAuthors).filter(([, a]) => a.ai > 0).sort((a, b) => b[1].ai - a[1].ai || (b[1].t || 0) - (a[1].t || 0)).slice(0, 100);
  watch.textContent = '';
  for (const [slug, author] of rows) {
   const li = document.createElement('li'), link = document.createElement('a'), count = document.createElement('span');
   link.textContent = author.n || slug;
   if (/^[\w%.-]+$/.test(slug)) { link.href = `https://www.linkedin.com/in/${slug}/`; link.target = '_blank'; link.rel = 'noreferrer'; }
   count.textContent = `AI ×${author.ai}`;
   li.append(link, count); watch.append(li);
  }
  watchCount.textContent = rows.length ? `(${rows.length})` : '';
  watchEmpty.hidden = rows.length > 0;
 }
 exportButton.addEventListener('click', async () => {
  const data = await chrome.storage.local.get({ aiAuthors: {}, aiLabels: [], aiProfile: {} });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify({ guide: data.aiProfile.t || '', authors: data.aiAuthors, labels: data.aiLabels }, null, 2)], { type: 'application/json' }));
  link.download = 'superchrome-reply-scanner.json';
  document.body.append(link); link.click(); link.remove();
 });
 reset.addEventListener('click', async () => {
  if (reset.dataset.confirm !== 'true') { reset.dataset.confirm = 'true'; reset.textContent = 'Click again to erase everything it learned'; setTimeout(() => { reset.dataset.confirm = ''; reset.textContent = 'Reset what it learned'; }, 5000); return; }
  await chrome.storage.local.remove(['aiAuthors', 'aiLabels', 'aiVerdicts', 'aiProfile']);
  reset.dataset.confirm = ''; reset.textContent = 'Reset what it learned'; say('Cleared your flagged people, your marks and the learned guide.'); await people(); await learned();
 });
 chrome.storage.onChanged.addListener((changes, area) => { if (area !== 'local') return; if (changes.aiAuthors) people(); if (changes.aiProfile || changes.aiLabels) learned(); });

 (async () => {
  settings = { ...settings, ...(await chrome.storage.local.get({ aiEngine: '', aiKeys: {}, aiModels: {}, aiScan: true })) };
  scan.checked = settings.aiScan !== false; scan.disabled = false;
  await people(); await learned();
  paint();
  if (settings.aiEngine) await choose(settings.aiEngine);
 })().catch(() => { say('Could not read your settings. Reopen SuperChrome to retry.'); });
})();
