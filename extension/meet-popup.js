(() => {
 // Google Meet panel: what is happening now, the one setup step (the AI key) until it is done, the latest calls,
 // and three doors into the Calls page (calls.html), where transcripts, playbooks and settings live.
 const $ = id => document.getElementById(id);
 const panel = $('meet-app');
 if (!panel) return;
 const status = $('meet-status'), setup = $('meet-setup'), state = $('meet-state');
 const now = $('meet-now'), nowTitle = $('meet-now-title'), nowMeta = $('meet-now-meta'), nowTrack = $('meet-now-track'), nowFill = $('meet-now-fill'), showBar = $('meet-show-bar');
 const list = $('meet-calls'), empty = $('meet-calls-empty'), count = $('meet-calls-count');
 const ORIGIN = 'https://ai-gateway.vercel.sh/*';
 const say = text => { status.textContent = text; };
 const page = where => chrome.tabs.create({ url: chrome.runtime.getURL('calls.html' + (where ? '#' + where : '')) });
 const clock = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
 let settings = { meetRecord: false, meetPlaybooks: '', meetPlaybooksDefault: false, aiKeys: {} }, activeTab = null;

 async function hasKey() {
  try { return !!settings.aiKeys?.gateway && await chrome.permissions.contains({ origins: [ORIGIN] }); } catch { return false; }
 }
 // Set up means a key to transcribe with. Playbooks are optional: Call Coach works out each call by itself.
 async function paint() {
  const key = await hasKey();
  $('meet-step-key').dataset.done = String(key);
  setup.hidden = key;
  $('meet-setup-go').textContent = 'Set up';
  $('meet-setup-go').dataset.where = '';
  state.textContent = !key ? 'Recording, coach, key' : settings.meetRecord ? 'Recording is on' : 'Recording is off';
 }
 $('meet-setup-go').addEventListener('click', event => page(event.currentTarget.dataset.where));
 $('meet-open-transcripts').addEventListener('click', () => page('transcripts'));
 $('meet-open-playbooks').addEventListener('click', () => page('playbooks'));
 $('meet-open-settings').addEventListener('click', () => page('settings'));

 // What is happening right now: a call being recorded or transcribed.
 async function showNow(calls) {
  const live = calls.find(c => c.status === 'recording') || calls.find(c => c.status === 'transcribing');
  let bar = null;
  try { if (activeTab?.id != null && /^https:\/\/(meet\.google\.com|([a-z0-9-]+\.)*zoom\.us)\//.test(activeTab.url || '')) bar = await chrome.tabs.sendMessage(activeTab.id, { type: 'meetStatus' }); } catch { /* not the call's tab */ }
  // A call you chose not to record can have its bar hidden too.
  const idle = !!bar?.hidden && !bar.recording;
  now.hidden = !live && !idle;
  if (now.hidden) return;
  now.dataset.phase = idle ? 'idle' : live.status;
  nowTitle.textContent = (!idle && (live.label || live.title)) || 'This call';
  if (idle || live.status === 'recording') {
   nowTrack.hidden = true;
   nowMeta.textContent = idle ? 'Not recording · the bar is hidden' : 'Recording · ' + clock(Date.now() - live.startedAt);
   showBar.hidden = !bar?.hidden;
  } else {
   showBar.hidden = true; nowTrack.hidden = false;
   nowMeta.textContent = `Transcribing · ${live.live?.percent ?? 0}%`;
   nowFill.style.width = (live.live?.percent ?? 0) + '%';
  }
 }
 showBar.addEventListener('click', async () => {
  try { await chrome.tabs.sendMessage(activeTab.id, { type: 'meetShowBar' }); showBar.hidden = true; } catch { say('Open the Meet or Zoom tab first.'); }
 });

 // Screenshot of the whole call tab, the same as the camera on the recording bar (meet-recorder.js).
 const shoot = $('meet-shot'), shotText = $('meet-shot-text'); let shotSaid = 0;
 async function showShot() {
  let reply = null;
  try { if (activeTab?.id != null && /^https:\/\/(meet\.google\.com|([a-z0-9-]+\.)*zoom\.us)\//.test(activeTab.url || '')) reply = await chrome.tabs.sendMessage(activeTab.id, { type: 'meetStatus' }); } catch { /* the tab was open before SuperChrome was updated */ }
  shoot.disabled = !reply?.recording;
  if (Date.now() > shotSaid) shotText.textContent = reply?.recording ? 'Saves a picture of the whole call tab to Downloads and the transcript. Also the camera on the recording bar.' : 'During a recorded call, saves a picture of the whole call tab.';
 }
 shoot.addEventListener('click', async () => {
  shoot.disabled = true;
  let reply = null;
  try { reply = await chrome.tabs.sendMessage(activeTab.id, { type: 'meetTakeShot' }); } catch { /* answered below */ }
  shotSaid = Date.now() + 5000;
  shotText.textContent = reply?.ok ? 'Saved to Downloads/SuperChrome/Meet and the transcript.' : reply?.error || 'Reload the call tab, then try again.';
  shoot.disabled = false;
 });

 // Freeze or loop my video: works in the Google Meet call of this tab, recorded or not (meet-freeze.js).
 const freeze = $('meet-freeze'), loop = $('meet-loop'), live = $('meet-live'), freezeText = $('meet-freeze-text'), PRESS = /Mac/.test(navigator.platform) ? '⌥⇧' : 'Alt+Shift+';
 freeze.title = `Shortcut in Meet: ${PRESS}F`; loop.title = `Shortcut in Meet: ${PRESS}L`;
 let freezeTimer = 0;
 async function showFreeze(toggle = '') {
  let reply = null;
  const onMeet = activeTab?.id != null && /^https:\/\/meet\.google\.com\//.test(activeTab.url || '');
  try { if (onMeet) reply = await chrome.tabs.sendMessage(activeTab.id, { type: 'meetFreeze', toggle }); } catch { /* the tab was open before SuperChrome was updated */ }
  clearTimeout(freezeTimer);
  if (reply?.left) freezeTimer = setTimeout(showFreeze, 500);
  const busy = !!reply?.mode || !!reply?.left;
  freeze.hidden = loop.hidden = busy; live.hidden = !busy;
  freeze.disabled = loop.disabled = !reply?.available;
  live.textContent = reply?.left ? 'Cancel' : 'Go live';
  freezeText.textContent = reply?.left ? `Recording you: ${reply.left}s left. You are still live.`
   : reply?.mode === 'loop' ? 'Everyone in the call sees your loop.' : reply?.mode === 'freeze' ? 'You look frozen to everyone in the call.'
   : onMeet && (!reply || (reply.inCall && !reply.available)) ? 'Reload the Meet tab once to use this.'
   : `In a Google Meet call, Freeze shows everyone a still of you (${PRESS}F). Loop records 10 seconds of you and repeats them (${PRESS}L). Your microphone is not changed.`;
 }
 for (const [button, what] of [[freeze, 'freeze'], [loop, 'loop'], [live, 'live']]) button.addEventListener('click', async () => { await showFreeze(what); setTimeout(showFreeze, 300); });

 // Calls with my AI agents (calls-agents.js): one button, to turn it on or to copy the text that sets an AI up. The
 // switch to turn it off is with the other call settings, on the Calls page.
 const agents = $('meet-agents'), agentsText = $('meet-agents-text'), A = globalThis.SuperChromeCallAgents, AGENTS_SAY = agentsText.textContent, COPY = 'Copy the instructions for my AI';
 let agentsOn = false;
 async function paintAgents() { agentsOn = await A.on(); agents.disabled = false; agents.textContent = agentsOn ? COPY : 'Turn on'; }
 agents.addEventListener('click', async () => {
  if (!agentsOn) {
   agents.disabled = true; agents.textContent = 'Setting up…';
   const reply = await A.turnOn();
   agentsText.textContent = reply.ok ? AGENTS_SAY : reply.error;
   return paintAgents();
  }
  try { await navigator.clipboard.writeText(A.prompt(await A.folder())); agents.textContent = 'Copied. Paste it into your AI'; } catch { agents.textContent = 'Could not copy. Try again'; }
  setTimeout(() => { agents.textContent = COPY; }, 2500);
 });
 paintAgents().catch(() => {});

 // The technical report of the last call (calls-transcribe.js), for when somebody asks why something is missing in it.
 const reportButton = $('meet-report'), reportText = $('meet-report-text'), REPORT = reportButton.textContent, REPORT_SAY = reportText.textContent;
 reportButton.addEventListener('click', async () => {
  let reply = null;
  try { reply = await chrome.runtime.sendMessage({ type: 'callReport' }); if (reply?.ok) await navigator.clipboard.writeText(reply.text); } catch { reply = null; }
  reportButton.textContent = reply?.ok ? 'Copied' : REPORT;
  reportText.textContent = reply?.ok ? `The report of “${reply.title}” is ready to paste.` : reply ? 'There is no report yet: they start with the next call you record.' : 'Could not copy it. Try again.';
  setTimeout(() => { reportButton.textContent = REPORT; reportText.textContent = REPORT_SAY; }, 4000);
 });

 const PILL = { recording: ['Recording', 'rec'], transcribing: ['Transcribing', ''], error: ['Needs attention', 'error'] };
 function showCalls(calls) {
  list.textContent = '';
  empty.hidden = calls.length > 0;
  count.textContent = calls.length ? String(calls.length) : '';
  for (const call of calls.slice(0, 5)) {
   const button = document.createElement('button'), text = document.createElement('span'), name = document.createElement('span'), meta = document.createElement('small');
   name.className = 'meet-name'; name.textContent = call.label || call.title || 'Google Meet call';
   meta.textContent = new Date(call.startedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + (call.endedAt ? ' · ' + Math.max(1, Math.round((call.endedAt - call.startedAt) / 60000)) + ' min' : '') + (call.with ? ' · ' + call.with : '');
   text.append(name, meta); button.append(text);
   const [label, cls] = call.status === 'ready' ? (call.seen ? [] : ['New', 'new']) : (PILL[call.status] || []);
   if (label) { const pill = document.createElement('span'); pill.className = 'meet-pill ' + cls; pill.textContent = call.status === 'transcribing' ? `${call.live?.percent ?? 0}%` : label; button.append(pill); }
   button.addEventListener('click', () => page(call.id));
   const item = document.createElement('li'); item.append(button); list.append(item);
  }
 }

 let shownCalls = null, markedSeen = false, moving = true;
 async function refresh() {
  let calls = [];
  try { calls = (await chrome.runtime.sendMessage({ type: 'callsList', brief: true }))?.calls || []; } catch { /* background asleep or reloading */ }
  shownCalls ??= new Set(calls.filter(c => c.status === 'ready' && !c.seen).map(c => c.id));
  for (const c of calls) if (shownCalls.has(c.id)) c.seen = false;
  // Something changes every second only while a call is recorded or transcribed, or when a call tab is in front.
  moving = calls.some(c => c.status === 'recording' || c.status === 'transcribing') || /^https:\/\/(meet\.google\.com|([a-z0-9-]+\.)*zoom\.us)\//.test(activeTab?.url || '');
  showCalls(calls);
  await showNow(calls);
  await showShot();
  await showFreeze();
  // Opening the popup counts as seeing new transcripts and problems: the "New" tag shows this time, then clears.
  if (!markedSeen && calls.some(c => (c.status === 'ready' || c.status === 'error') && !c.seen)) { markedSeen = true; chrome.runtime.sendMessage({ type: 'callsSeen' }).catch?.(() => {}); }
 }

 chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => { activeTab = tab || null; refresh(); });
 chrome.storage.local.get(settings).then(stored => { settings = stored; return paint(); }).catch(() => say('Could not read the Google Meet settings. Reopen SuperChrome to retry.'));
 chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  let touched = false;
  for (const key of Object.keys(settings)) if (changes[key]) { settings[key] = changes[key].newValue; touched = true; }
  if (touched) paint();
 });
 chrome.runtime.onMessage.addListener(message => { if (message?.type === 'meetProgress') refresh(); });
 setInterval(() => { if (moving) refresh(); }, 1000);
})();
