(() => {
 // Google Meet panel: one switch, a key box only when a key is needed, what is happening now, and the transcripts.
 const $ = id => document.getElementById(id);
 const toggle = $('meet-record');
 if (!toggle) return;
 const setup = $('meet-setup'), keyInput = $('meet-key'), keySave = $('meet-key-save'), keyChange = $('meet-key-change');
 const status = $('meet-status'), language = $('meet-language'), shots = $('meet-shots'), suggestions = $('meet-suggest'), checklist = $('meet-checklist');
 const now = $('meet-now'), nowTitle = $('meet-now-title'), nowMeta = $('meet-now-meta'), nowTrack = $('meet-now-track'), nowFill = $('meet-now-fill'), showBar = $('meet-show-bar');
 const list = $('meet-calls'), empty = $('meet-calls-empty'), count = $('meet-calls-count'), keyHint = $('meet-key-hint'), panel = $('meet-app');
 const ORIGIN = 'https://ai-gateway.vercel.sh/*';
 const say = text => { status.textContent = text; };
 const open = id => chrome.runtime.sendMessage({ type: 'openCall', callId: id });
 const clock = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
 let settings = { meetRecord: false, meetShots: true, meetSuggest: true, meetChecklist: true, meetLanguage: '', aiKeys: {} }, activeTab = null;

 async function hasKey() {
  try { return !!settings.aiKeys?.gateway && await chrome.permissions.contains({ origins: [ORIGIN] }); } catch { return false; }
 }
 async function paint() {
  toggle.checked = settings.meetRecord === true;
  toggle.disabled = false; language.disabled = false;
  shots.checked = settings.meetShots !== false; shots.disabled = false;
  suggestions.checked = settings.meetSuggest !== false; suggestions.disabled = false;
  checklist.checked = settings.meetChecklist !== false; checklist.disabled = false;
  language.value = settings.meetLanguage || '';
  // Without a key the panel is the setup guide; with one, the last characters show which key is in use.
  const key = await hasKey();
  panel.dataset.nokey = String(!key);
  keyHint.textContent = key ? '••••' + settings.aiKeys.gateway.slice(-4) : 'Not set';
  if (!key) setup.hidden = false;
  if (settings.meetRecord && !key) say('Add your Vercel AI Gateway key so calls can be transcribed.');
 }

 toggle.addEventListener('change', async () => {
  if (!toggle.checked) { await chrome.storage.local.set({ meetRecord: false }); setup.hidden = true; say('Calls are not recorded.'); return; }
  if (await hasKey()) { await chrome.storage.local.set({ meetRecord: true }); say('On. Your next Meet call is recorded.'); return; }
  toggle.checked = false; setup.hidden = false; keyInput.focus();
  say('Paste your Vercel AI Gateway API key to turn this on.');
 });
 keyChange.addEventListener('click', () => { setup.hidden = false; keyInput.focus(); });

 keySave.addEventListener('click', async () => {
  // Pasted keys often carry extras: "Bearer ", quotes, a variable name, spaces or line breaks.
  const key = keyInput.value.trim().replace(/^[A-Z_]*API_KEY\s*=\s*/i, '').replace(/^bearer\s+/i, '').replace(/^["'`]+|["'`]+$/g, '').replace(/\s+/g, '');
  if (!key) { say('Paste your API key first.'); return; }
  keySave.disabled = true; say('Checking your key…');
  try {
   const granted = await chrome.permissions.request({ origins: [ORIGIN] });
   if (!granted) { say('SuperChrome needs permission to contact Vercel AI Gateway to transcribe calls.'); return; }
   let response;
   try { response = await fetch('https://ai-gateway.vercel.sh/v1/credits', { headers: { authorization: 'Bearer ' + key } }); }
   catch { say('Could not reach Vercel AI Gateway. Check your connection and try again.'); return; }
   if (!response.ok) {
    let reason = '';
    try { const body = await response.json(); reason = body?.error?.message || body?.message || ''; } catch { /* no body */ }
    say(`Vercel AI Gateway answered ${response.status}${reason ? ': ' + reason : ''}. The key you pasted is ${key.length} characters long.` +
     (response.status === 401 || response.status === 403 ? '\nCopy the full key from where you saved it when you created it. The key list in Vercel only shows part of it.' : ''));
    return;
   }
   const { aiKeys } = await chrome.storage.local.get({ aiKeys: {} });
   settings.aiKeys = { ...aiKeys, gateway: key };
   await chrome.storage.local.set({ aiKeys: settings.aiKeys, meetRecord: true });
   keyInput.value = ''; setup.hidden = true; toggle.checked = true; paint();
   say('Key saved. Your next Meet call is recorded.');
  } finally { keySave.disabled = false; }
 });
 keyInput.addEventListener('keydown', event => { if (event.key === 'Enter') keySave.click(); });
 shots.addEventListener('change', async () => {
  await chrome.storage.local.set({ meetShots: shots.checked });
  say(shots.checked ? 'Screenshots on. One every 5 minutes while a call is recorded.' : 'Screenshots off.');
 });
 suggestions.addEventListener('change', async () => {
  await chrome.storage.local.set({ meetSuggest: suggestions.checked });
  say(suggestions.checked ? 'Suggestions on. You only see one when there is something worth asking or saying.' : 'Suggestions off.');
 });
 checklist.addEventListener('change', async () => {
  await chrome.storage.local.set({ meetChecklist: checklist.checked });
  say(checklist.checked ? 'Call checklist on. It shows on your next recorded call.' : 'Call checklist off.');
 });
 $('meet-playbooks').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('playbooks.html') }));
 // Opening the side panel needs this click, so nothing may be awaited before it.
 $('meet-side').addEventListener('click', () => {
  if (activeTab?.windowId == null || !chrome.sidePanel?.open) { say('Open the side panel from Chrome\'s side panel button and pick SuperChrome.'); return; }
  chrome.sidePanel.open({ windowId: activeTab.windowId }).then(() => window.close(), () => say('Could not open the side panel. Open it from Chrome\'s side panel button and pick SuperChrome.'));
 });
 language.addEventListener('change', () => chrome.storage.local.set({ meetLanguage: language.value }));

 // What is happening right now: a call being recorded or transcribed.
 async function showNow(calls) {
  const live = calls.find(c => c.status === 'recording') || calls.find(c => c.status === 'transcribing');
  now.hidden = !live;
  if (!live) return;
  now.dataset.phase = live.status;
  nowTitle.textContent = live.label || live.title || 'Google Meet call';
  if (live.status === 'recording') {
   nowTrack.hidden = true;
   nowMeta.textContent = 'Recording · ' + clock(Date.now() - live.startedAt);
   let bar = null;
   try { if (activeTab?.id != null && /^https:\/\/meet\.google\.com\//.test(activeTab.url || '')) bar = await chrome.tabs.sendMessage(activeTab.id, { type: 'meetStatus' }); } catch { /* not the Meet tab */ }
   showBar.hidden = !(bar?.recording && bar.hidden);
  } else {
   showBar.hidden = true; nowTrack.hidden = false;
   nowMeta.textContent = `Transcribing · ${live.live?.percent ?? 0}%`;
   nowFill.style.width = (live.live?.percent ?? 0) + '%';
  }
 }
 showBar.addEventListener('click', async () => {
  try { await chrome.tabs.sendMessage(activeTab.id, { type: 'meetShowBar' }); showBar.hidden = true; } catch { say('Open the Meet tab first.'); }
 });

 const PILL = { recording: ['Recording', 'rec'], transcribing: ['Transcribing', ''], error: ['Needs attention', 'error'] };
 function showCalls(calls) {
  list.textContent = '';
  empty.hidden = calls.length > 0;
  count.textContent = calls.length ? String(calls.length) : '';
  for (const call of calls.slice(0, 5)) {
   const button = document.createElement('button'), text = document.createElement('span'), name = document.createElement('span'), meta = document.createElement('small');
   name.className = 'meet-name'; name.textContent = call.label || call.title || 'Google Meet call';
   meta.textContent = new Date(call.startedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) + (call.endedAt ? ' · ' + clock(call.endedAt - call.startedAt) : '') + (call.with ? ' · ' + call.with : '');
   text.append(name, meta); button.append(text);
   const [label, cls] = call.status === 'ready' ? (call.seen ? [] : ['New', 'new']) : (PILL[call.status] || []);
   if (label) { const pill = document.createElement('span'); pill.className = 'meet-pill ' + cls; pill.textContent = call.status === 'transcribing' ? `${call.live?.percent ?? 0}%` : label; button.append(pill); }
   button.addEventListener('click', () => open(call.id));
   const item = document.createElement('li'); item.append(button); list.append(item);
  }
 }

 let shownCalls = null;
 async function refresh() {
  let calls = [];
  try { calls = (await chrome.runtime.sendMessage({ type: 'callsList' }))?.calls || []; } catch { /* background asleep or reloading */ }
  shownCalls ??= new Set(calls.filter(c => c.status === 'ready' && !c.seen).map(c => c.id));
  for (const c of calls) if (shownCalls.has(c.id)) c.seen = false;
  showCalls(calls);
  await showNow(calls);
  // Opening the popup counts as seeing new transcripts and problems: the "New" tag shows this time, then clears.
  if (!markedSeen && calls.some(c => (c.status === 'ready' || c.status === 'error') && !c.seen)) { markedSeen = true; chrome.runtime.sendMessage({ type: 'callsSeen' }).catch?.(() => {}); }
 }
 let markedSeen = false;

 chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => { activeTab = tab || null; refresh(); });
 chrome.storage.local.get(settings).then(s => { settings = s; return paint(); }).catch(() => say('Could not read the Google Meet settings. Reopen SuperChrome to retry.'));
 chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  for (const key of ['meetRecord', 'meetShots', 'meetSuggest', 'meetChecklist', 'meetLanguage', 'aiKeys']) if (changes[key]) settings[key] = changes[key].newValue;
  if (changes.meetRecord) toggle.checked = settings.meetRecord === true;
  if (changes.meetShots) shots.checked = settings.meetShots !== false;
  if (changes.meetSuggest) suggestions.checked = settings.meetSuggest !== false;
  if (changes.meetChecklist) checklist.checked = settings.meetChecklist !== false;
  if (changes.aiKeys) paint();
 });
 chrome.runtime.onMessage.addListener(message => { if (message?.type === 'meetProgress') refresh(); });
 setInterval(refresh, 1000);
})();
