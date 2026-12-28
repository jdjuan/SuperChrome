(() => {
 // The Calls page around the transcripts (calls.js): its three views, the two-step setup, Playbooks and Settings.
 const $ = id => document.getElementById(id), P = globalThis.SuperChromePlaybooks;
 const ORIGIN = 'https://ai-gateway.vercel.sh/*', VIEWS = ['transcripts', 'playbooks', 'settings'];
 const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children.filter(c => c != null)); return node; };
 let settings = { meetRecord: false, meetSuggest: true, meetTalk: true, meetAsk: true, meetLanguage: '', meetPlaybooks: '', meetPlaybooksDefault: false, aiKeys: {} };
 let fileText = '', keyOk = false;

 // ---- views: #transcripts (or a call's id), #playbooks, #settings ------------------------------------
 function route() {
  const hash = location.hash.slice(1), view = VIEWS.includes(hash) ? hash : 'transcripts';
  document.body.dataset.view = view;
  for (const link of document.querySelectorAll('.nav a')) { if (link.dataset.view === view) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current'); }
  document.title = `${view[0].toUpperCase() + view.slice(1)} · Calls · SuperChrome`;
 }
 addEventListener('hashchange', route);

 // ---- the key: what turns recording on -------------------------------------------------------------
 async function hasKey() {
  try { return !!settings.aiKeys?.gateway && await chrome.permissions.contains({ origins: [ORIGIN] }); } catch { return false; }
 }
 // The same small form in the setup and in Settings: paste the key, it is checked, recording turns on.
 function keyForm(host, say) {
  const input = el('input', { className: 'field', type: 'password', autocomplete: 'off', spellcheck: false, placeholder: 'Vercel AI Gateway API key' });
  input.setAttribute('aria-label', 'Vercel AI Gateway API key');
  const save = el('button', { className: 'action primary', type: 'button', textContent: 'Save key and turn on recording' });
  const status = el('p', { className: 'status' }); status.setAttribute('role', 'status');
  const tell = (text, ok) => { status.textContent = text; status.toggleAttribute('data-ok', !!ok); say?.(text, ok); };
  save.addEventListener('click', async () => {
   // Pasted keys often carry extras: "Bearer ", quotes, a variable name, spaces or line breaks.
   const key = input.value.trim().replace(/^[A-Z_]*API_KEY\s*=\s*/i, '').replace(/^bearer\s+/i, '').replace(/^["'`]+|["'`]+$/g, '').replace(/\s+/g, '');
   if (!key) { tell('Paste your API key first.'); return; }
   save.disabled = true; tell('Checking your key…');
   try {
    const granted = await chrome.permissions.request({ origins: [ORIGIN] });
    if (!granted) { tell('SuperChrome needs permission to contact Vercel AI Gateway to transcribe calls.'); return; }
    let response;
    try { response = await fetch('https://ai-gateway.vercel.sh/v1/credits', { headers: { authorization: 'Bearer ' + key } }); }
    catch { tell('Could not reach Vercel AI Gateway. Check your connection and try again.'); return; }
    if (!response.ok) {
     let reason = '';
     try { const body = await response.json(); reason = body?.error?.message || body?.message || ''; } catch { /* no body */ }
     tell(`Vercel AI Gateway answered ${response.status}${reason ? ': ' + reason : ''}. The key you pasted is ${key.length} characters long.` +
      (response.status === 401 || response.status === 403 ? '\nCopy the full key from where you saved it when you created it. The key list in Vercel only shows part of it.' : ''));
     return;
    }
    const { aiKeys } = await chrome.storage.local.get({ aiKeys: {} });
    settings.aiKeys = { ...aiKeys, gateway: key }; settings.meetRecord = true;
    await chrome.storage.local.set({ aiKeys: settings.aiKeys, meetRecord: true });
    input.value = ''; tell('Key saved. Your next Meet call is recorded.', true);
    await paint();
   } finally { save.disabled = false; }
  });
  input.addEventListener('keydown', event => { if (event.key === 'Enter') save.click(); });
  host.append(el('div', { className: 'row keyform' }, input, save), status);
  return input;
 }

 // ---- playbooks ---------------------------------------------------------------------------------------
 const own = $('own'), saved = $('saved');
 async function readFile() {
  try { const response = await fetch(chrome.runtime.getURL('private/call-playbooks.md'), { cache: 'no-store' }); fileText = response.ok ? await response.text() : ''; }
  catch { fileText = ''; }
 }
 function paintPlaybooks() {
  const mine = P.library(fileText, settings.meetPlaybooks), builtin = new Set(P.parse(P.BUILTIN).map(t => P.norm(t.name)));
  const yours = new Set([...P.parse(fileText), ...P.parse(settings.meetPlaybooks)].filter(t => t.items.length || t.notes.some(line => line.trim())).map(t => P.norm(t.name)));
  $('kinds').replaceChildren(...mine.map(type => { const li = el('li', {}, type.name, el('small', { textContent: `${type.items.length} to cover` })); li.toggleAttribute('data-own', yours.has(P.norm(type.name))); li.title = yours.has(P.norm(type.name)) ? 'Yours' : builtin.has(P.norm(type.name)) ? 'Built in' : ''; return li; }));
  $('kinds-note').textContent = yours.size ? `${mine.length} kinds of call, ${yours.size} of them yours.` : `${mine.length} kinds of call, all built in. Add your own to make Call Coach yours.`;
  $('kinds-tick').hidden = $('nav-playbooks-done').hidden = !yours.size;
  $('file-box').hidden = !fileText.trim(); $('file').textContent = fileText.trim();
 }
 let timer = 0;
 own.addEventListener('input', () => {
  saved.textContent = ''; saved.removeAttribute('data-ok');
  clearTimeout(timer);
  timer = setTimeout(async () => {
   settings.meetPlaybooks = own.value.slice(0, 20000);
   try { await chrome.storage.local.set({ meetPlaybooks: settings.meetPlaybooks }); saved.textContent = own.value.length > 20000 ? 'Saved the first 20,000 characters: this is too long.' : 'Saved'; saved.toggleAttribute('data-ok', own.value.length <= 20000); }
   catch { saved.textContent = 'Could not save. Try again.'; }
   paint();
  }, 500);
 });
 for (const button of document.querySelectorAll('.copy-prompt')) button.addEventListener('click', async () => {
  const text = P.prompt([fileText, settings.meetPlaybooks].filter(t => (t || '').trim()).join('\n\n'));
  const status = $('copy-status');
  let copied = false;
  try { await navigator.clipboard.writeText(text); copied = true; } catch { /* shown below to copy by hand */ }
  location.hash = 'playbooks';
  $('prompt-text').textContent = text; $('prompt-box').hidden = copied;
  if (!copied) $('prompt-box').open = true;
  status.textContent = copied ? 'Copied. Paste it into your AI, answer its questions, then paste its playbooks below.' : 'Could not copy by itself. Copy the prompt below by hand.';
  status.toggleAttribute('data-ok', copied);
 });

 // ---- settings ----------------------------------------------------------------------------------------
 const say = (text, ok) => { const status = $('settings-status'); status.textContent = text; status.toggleAttribute('data-ok', !!ok); };
 const record = $('meet-record'), suggestions = $('meet-suggest'), talk = $('meet-talk'), askField = $('meet-ask'), language = $('meet-language');
 record.addEventListener('change', async () => {
  if (!record.checked) { await chrome.storage.local.set({ meetRecord: false }); say('Calls are not recorded.'); return; }
  if (await hasKey()) { await chrome.storage.local.set({ meetRecord: true }); say('On. Your next Meet call is recorded.', true); return; }
  record.checked = false; $('settings-key').hidden = false; settingsKey.focus();
  say('Paste your Vercel AI Gateway API key to turn this on.');
 });
 const toggle = (input, key, on, off) => input.addEventListener('change', async () => { await chrome.storage.local.set({ [key]: input.checked }); say(input.checked ? on : off, input.checked); });
 toggle(suggestions, 'meetSuggest', 'Suggestions on. You only see one when there is something worth asking or saying.', 'Suggestions off.');
 toggle(askField, 'meetAsk', 'Ask about the call on. The Ask button shows on the recording bar of your next recorded call.', 'Ask about the call off.');
 toggle(talk, 'meetTalk', 'Talk time on. Call Coach nudges you when your share of the talking is off.', 'Talk time off.');
 // Your AI agents (calls-agents.js): what they prepare for your calls, and the transcripts they get.
 const A = globalThis.SuperChromeCallAgents, agents = $('meet-agents'), agentsCopy = $('agents-copy'), agentsFolder = $('agents-folder'), agentsHook = $('agents-hook');
 async function paintAgents() {
  const on = await A.on();
  agents.checked = on; agents.disabled = false; $('agents-more').hidden = !on;
  // The last call that could not be handed over says why, until one goes through.
  const last = on ? (await globalThis.SuperChromeCalls.listCalls().catch(() => [])).find(c => c.handed || c.handError) : null;
  const failed = last?.handError && !last.handed ? 'The last transcript did not get there: ' + last.handError : '', folder = on && !failed ? await A.folder() : '';
  agentsFolder.textContent = failed || (folder && agents.checked ? 'Folder: ' + folder : '');
  const { meetAgentsTell = '' } = await chrome.storage.local.get({ meetAgentsTell: '' }), told = on && await A.hook();
  agentsHook.textContent = !told ? '' : meetAgentsTell ? 'Your AI was not told about the last call, so it waits for its daily round: ' + meetAgentsTell : 'When a call is ready, your AI is told right away (webhook.txt in the folder).';
 }
 agents.addEventListener('change', async () => {
  const wanted = agents.checked;
  agents.disabled = true;
  const reply = wanted ? await A.turnOn() : (await A.turnOff(), { ok: true });
  say(!reply.ok ? reply.error : wanted ? 'On. Copy the instructions for your AI to start.' : 'Your AI agents get no more transcripts, and what they prepare does not show.', reply.ok && wanted);
  await paintAgents();
 });
 agentsCopy.addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(A.prompt(await A.folder())); say('Copied. Paste it into your AI.', true); } catch { say('Could not copy. Try again.'); }
 });
 paintAgents().catch(() => {});
 language.addEventListener('change', () => chrome.storage.local.set({ meetLanguage: language.value }));
 const settingsKey = keyForm($('settings-key'), say);
 $('meet-key-change').addEventListener('click', () => { $('settings-key').hidden = false; settingsKey.focus(); });
 keyForm($('setup-key'));

 // ---- everything that depends on what is set up -------------------------------------------------------
 async function paint() {
  keyOk = await hasKey();
  // Set up means a key to transcribe with. Playbooks are optional: Call Coach works out each call by itself.
  $('setup').hidden = keyOk;
  { const step = $('step-key'); step.dataset.done = String(keyOk); step.querySelector('.num').textContent = keyOk ? '✓' : '1'; step.querySelector('.done-note').hidden = !keyOk; }
  record.checked = settings.meetRecord === true && keyOk; suggestions.checked = settings.meetSuggest !== false; talk.checked = settings.meetTalk !== false; askField.checked = settings.meetAsk !== false;
  record.disabled = suggestions.disabled = talk.disabled = askField.disabled = language.disabled = false;
  language.value = settings.meetLanguage || '';
  $('meet-key-hint').textContent = keyOk ? '••••' + settings.aiKeys.gateway.slice(-4) : 'Not set';
  $('meet-key-change').textContent = keyOk ? 'Change key' : 'Add key';
  if (keyOk && $('settings-key').querySelector('.status[data-ok]')) $('settings-key').hidden = true;
  if (document.activeElement !== own && own.value !== (settings.meetPlaybooks || '')) own.value = settings.meetPlaybooks || '';
  paintPlaybooks();
 }

 $('builtin').textContent = P.BUILTIN.trim();
 route();
 Promise.all([chrome.storage.local.get(settings), readFile()]).then(([stored]) => { settings = stored; return paint(); }).catch(() => say('Could not read the settings. Reload this page to retry.'));
 chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  let touched = false;
  for (const key of Object.keys(settings)) if (changes[key]) { settings[key] = changes[key].newValue; touched = true; }
  if (touched) paint();
 });
 // An AI that edits files saves playbooks in SuperChrome's folder: they show here without a reload.
 setInterval(async () => { const before = fileText; await readFile(); if (fileText !== before) paint(); }, 4000);
})();
