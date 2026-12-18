importScripts('calls-store.js', 'calls-transcribe.js', 'calls-playbooks.js', 'calls-suggest.js');
(() => {
 // Google Meet call recorder, background side. meet-recorder.js sends 30-second audio pieces of the
 // call (your microphone and everyone else mixed) in two recordings:
 //  - "part": restarts every minute. Each part is transcribed during the call, for Call Coach, progress and as a backup.
 //  - "full": one continuous recording per session. When the call ends it is transcribed in one request,
 //    which keeps the speakers consistent from start to end (diarization). That becomes the transcript.
 // Transcription: Vercel AI Gateway with ElevenLabs Scribe v2, called straight from this browser.
 const S = globalThis.SuperChromeCalls, T = globalThis.SuperChromeCallText, G = globalThis.SuperChromeCallSuggest, P = globalThis.SuperChromePlaybooks;
 const GATEWAY = 'https://ai-gateway.vercel.sh/v4/ai/transcription-model', MODEL = 'elevenlabs/scribe-v2';
 const MIN_VOICE_MS = 1500; // a part with less speech than this is silence and is never sent
 const STALE_MS = 3 * 60 * 1000; // no audio for this long while "recording" means the tab went away
 const RESUME_MS = 30 * 60 * 1000; // rejoining the same meeting within this time continues the same call
 const SKIP_MS = 12 * 60 * 60 * 1000; // a meeting you chose not to record stays skipped this long

 // Two queues per call: one for incoming audio and call-row changes, one for the slow uploads,
 // so a long upload never holds up the audio that keeps arriving during the call.
 const chains = { data: new Map(), work: new Map() };
 function serial(kind, callId, work) {
  const map = chains[kind], next = (map.get(callId) || Promise.resolve()).then(work, work);
  map.set(callId, next.catch(() => {}));
  return next;
 }
 const updateCall = (callId, change) => serial('data', callId, async () => {
  const call = await S.get('calls', callId);
  if (!call) return null;
  const updated = { ...call, ...change(call) };
  await S.put('calls', updated);
  announce(updated);
  return updated;
 });

 function bytes(base64) {
  const raw = atob(base64), out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
 }
 async function base64(blob) {
  const data = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < data.length; i += 0x8000) text += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(text);
 }
 const settings = () => chrome.storage.local.get({ meetRecord: false, meetLanguage: '', aiKeys: {} });

 async function transcribe(blob, key, language) {
  let response;
  try {
   response = await fetch(GATEWAY, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', 'ai-gateway-protocol-version': '0.0.1', 'ai-gateway-auth-method': 'api-key', 'ai-transcription-model-specification-version': '4', 'ai-model-id': MODEL },
    body: JSON.stringify({ audio: await base64(blob), mediaType: blob.type || 'audio/webm', providerOptions: { elevenlabs: { diarize: true, ...(language && { languageCode: language }) } } })
   });
  } catch { const e = new Error('Could not reach Vercel AI Gateway. Check your internet connection.'); e.code = 'network'; throw e; }
  if (response.ok) return response.json();
  let detail = '';
  try { detail = (await response.json())?.error?.message || ''; } catch { /* no body */ }
  const status = response.status;
  const e = new Error(status === 401 || status === 403 ? 'Vercel AI Gateway rejected the API key. Paste it again in Calls, Settings.'
   : status === 402 || status === 429 ? `Vercel AI Gateway says the key is out of credit, over its budget or rate limited. ${detail}`.trim()
   : detail || `Vercel AI Gateway answered ${status}.`);
  e.code = status === 401 || status === 403 ? 'auth' : status === 402 || status === 429 ? 'rate' : 'provider';
  throw e;
 }

 // ---- progress: the toolbar badge, the Meet tab and the popup all show the same state ----------------
 function progressOf(call) {
  if (call.status === 'recording') return { phase: 'recording' };
  if (call.status === 'transcribing') {
   const p = call.progress || {};
   const elapsed = Date.now() - (p.finalStartedAt || Date.now()), eta = p.etaMs || 30000;
   // Parts are quick; the final diarized pass is most of the wait, so the bar follows its expected time.
   const percent = p.finalStartedAt ? Math.min(95, Math.round(20 + 75 * elapsed / eta)) : Math.min(20, Math.round(20 * (p.partsDone || 0) / Math.max(1, p.partsTotal || 1)));
   return { phase: 'transcribing', percent, etaMs: p.finalStartedAt ? Math.max(0, eta - elapsed) : eta };
  }
  return { phase: call.status, percent: 100 };
 }
 async function badge() {
  try {
   const calls = await S.listCalls();
   // Kept small so the logo stays visible: a red dot while recording, the percentage while transcribing,
   // "!" when a transcript needs attention. Nothing once it is ready (the popup and Meet tab say so).
   const recording = calls.find(c => c.status === 'recording'), working = calls.find(c => c.status === 'transcribing'), failed = calls.find(c => c.status === 'error' && !c.seen);
   const [text, color] = recording ? ['●', '#d93025'] : working ? [progressOf(working).percent + '%', '#254fd1'] : failed ? ['!', '#b62e45'] : ['', '#254fd1'];
   await chrome.action.setBadgeBackgroundColor({ color });
   await chrome.action.setBadgeText({ text });
  } catch { /* the badge is a convenience */ }
 }
 function announce(call) {
  badge();
  const message = { type: 'meetProgress', callId: call.id, status: call.status, title: T.titleOf(call), error: call.error || '', ...progressOf(call) };
  if (call.tabId != null) chrome.tabs.sendMessage(call.tabId, message)?.catch?.(() => {}); // the Meet tab may be gone
  chrome.runtime.sendMessage(message)?.catch?.(() => {}); // an open popup or Calls page
 }
 // While transcribing, keep the percentage moving.
 setInterval(async () => { for (const call of await S.listCalls()) if (call.status === 'transcribing') announce(call); }, 2000);

 async function notify(call) {
  try {
   await chrome.notifications.create('call:' + call.id, {
    type: 'basic', iconUrl: 'icons/128.png', requireInteraction: true,
    title: call.status === 'ready' ? 'Transcript ready' : 'Transcript needs attention',
    message: T.titleOf(call) + (call.status === 'ready' ? '\nClick to read it.' : '\n' + (call.error || 'Part of the call could not be transcribed.'))
   });
  } catch { /* macOS may block Chrome notifications; the badge, popup and Meet tab still show it */ }
 }

 // ---- transcription ------------------------------------------------------------------------------
 // One run per call at a time. A request while it runs (a new part, a sweep) makes it run once more after.
 const running = new Map(), again = new Set();
 function process(callId) {
  if (running.has(callId)) { again.add(callId); return running.get(callId); }
  const run = work(callId).finally(() => { running.delete(callId); if (again.delete(callId)) process(callId); });
  running.set(callId, run);
  return run;
 }
 function work(callId) {
  return serial('work', callId, async () => {
   let call = await S.get('calls', callId);
   if (!call) return;
   const { aiKeys, meetLanguage } = await settings();
   const key = aiKeys.gateway;
   let blocked = '';
   // 1. 1-minute parts, during and after the call (each one also triggers a Call Coach check).
   for (const part of (await S.parts(callId)).filter(p => p.track === 'part')) {
    if (!part.done || part.status !== 'pending' || blocked) continue;
    if ((part.voicedMs || 0) < MIN_VOICE_MS) { await S.put('parts', { ...part, status: 'silent', lines: [] }); continue; }
    if (!key) { blocked = 'Add your Vercel AI Gateway API key in Calls, Settings.'; continue; }
    try {
     const result = await transcribe(await S.audio(callId, 'part', part.seg), key, meetLanguage);
     await S.put('parts', { ...(await S.get('parts', part.key)), status: 'done', error: '', lines: T.linesFrom(result, part.startMs, `p${part.seg}:`) });
    } catch (error) {
     await S.put('parts', { ...part, status: 'error', error: error.message });
     if (error.code === 'auth' || error.code === 'rate') blocked = error.message;
    }
   }
   call = await S.get('calls', callId);
   if (!call) return;
   const parts = (await S.parts(callId)).filter(p => p.track === 'part');
   const partLines = parts.flatMap(p => p.lines || []);
   // Before the final pass, speakers Meet didn't show as talking are "Other speaker" (each part numbers its speakers on its own).
   const partNames = () => T.nameSpeakers(partLines, call.micSeconds, call.speech, 'Other speaker');
   if (call.status === 'recording') {
    await updateCall(callId, c => c.status === 'recording' ? { turns: T.merge(partLines), defaultNames: partNames(), you: T.findYou(partLines, call.micSeconds), final: false } : {});
    suggest(callId).catch(() => {}); // never holds up the transcript
    return;
   }
   if (call.status !== 'transcribing') return;
   const doneParts = parts.filter(p => p.status !== 'pending').length;
   await updateCall(callId, c => ({ progress: { ...(c.progress || {}), partsDone: doneParts, partsTotal: parts.length } }));
   // 2. The whole call in one diarized request per session, for consistent speakers.
   const sessions = (await S.parts(callId)).filter(p => p.track === 'full').sort((a, b) => a.seg - b.seg);
   let finalLines = [], finalError = blocked;
   if (!key) finalError = 'Add your Vercel AI Gateway API key in Calls, Settings.';
   else if (!finalError && sessions.some(s => (s.voicedMs || 0) >= MIN_VOICE_MS)) {
    const durationMs = (call.endedAt || Date.now()) - call.startedAt;
    await updateCall(callId, c => ({ progress: { ...(c.progress || {}), finalStartedAt: Date.now(), etaMs: Math.max(8000, durationMs / 80) } }));
    for (const session of sessions) {
     if ((session.voicedMs || 0) < MIN_VOICE_MS) continue;
     try {
      const result = await transcribe(await S.audio(callId, 'full', session.seg), key, meetLanguage);
      finalLines.push(...T.linesFrom(result, session.startMs, `s${session.seg}:`));
     } catch (error) { finalError = error.message; finalLines = []; break; }
    }
   }
   call = await S.get('calls', callId);
   if (!call || call.status !== 'transcribing') return;
   const final = !finalError && finalLines.length > 0;
   const lines = final ? finalLines : partLines;
   const failedParts = parts.filter(p => p.status === 'error').length;
   const status = final || (!finalError && !failedParts) ? 'ready' : 'error';
   const updated = await updateCall(callId, () => ({
    status, final, turns: T.merge(lines), defaultNames: final ? T.nameSpeakers(finalLines, call.micSeconds, call.speech) : partNames(), you: T.findYou(lines, call.micSeconds),
    error: status === 'error' ? (finalError || 'Part of the call could not be transcribed.') : '', failedParts: final ? 0 : failedParts, seen: false, progress: null
   }));
   // Remember your own name from Meet, so your next calls are named after the others from the start.
   const self = updated && T.selfOf(updated);
   if (self) await chrome.storage.local.set({ meetSelfName: self });
   if (updated) await notify(updated);
  });
 }

 // Screenshots are kept with the call and, once it ends, saved to Downloads/SuperChrome/Meet/<date and title>/.
 // Saved all at once when the call ends, so Chrome's download bubble never pops up during the call.
 const folderOf = call => ('SuperChrome/Meet/' + (new Date(call.startedAt - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace('T', ' ').replace(':', '-') + ' ' + T.titleOf(call)).replace(/[\\/:*?"<>|~.]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120));
 const shotName = t => T.clock(t).replace(/:/g, '-') + '.jpg';
 async function saveShots(callId) {
  const call = await S.get('calls', callId);
  if (!call) return;
  for (const shot of await S.shots(callId)) {
   if (shot.saved) continue;
   try {
    await chrome.downloads.download({ url: 'data:image/jpeg;base64,' + await base64(shot.blob), filename: folderOf(call) + '/' + shotName(shot.t), conflictAction: 'uniquify', saveAs: false });
    await S.put('shots', { ...shot, saved: true });
   } catch { /* stays unsaved; the next call end saves it */ }
  }
 }
 async function shot(message) {
  const t = Math.max(0, Math.round(Number(message.t) || 0));
  if (typeof message.data !== 'string' || !message.data) return;
  await serial('data', message.callId, async () => {
   const call = await S.get('calls', message.callId);
   if (!call || call.status !== 'recording') return;
   await S.put('shots', { key: S.shotKey(call.id, t), callId: call.id, t, blob: new Blob([bytes(message.data)], { type: 'image/jpeg' }), saved: false });
   await S.put('calls', { ...call, shotCount: (call.shotCount || 0) + 1 });
  });
 }

 // ---- Call Coach: playbook, checklist, follow-ups and suggestions during the call --------------------
 // The playbooks: built-in ones, Juan's private file next to the extension (never in a release) and what the user wrote in Call playbooks.
 async function library() {
  const { meetPlaybooks = '' } = await chrome.storage.local.get({ meetPlaybooks: '' });
  let file = '';
  try { const response = await fetch(chrome.runtime.getURL('private/call-playbooks.md')); if (response.ok) file = await response.text(); } catch { /* no private file */ }
  return { types: P.library(file, meetPlaybooks), lessons: P.lessons(file, meetPlaybooks) };
 }
 const playbooks = async () => (await library()).types;
 // Call Coach also lives in Chrome's side panel (coach.html), which keeps a connection open while it shows.
 // While it does, the panel on the Meet page steps aside, but only for a Meet tab in the same window:
 // a side panel open in another window is not next to that call.
 const sidePorts = new Map(); // connection: the id of the window its side panel is in ("coach-side:<windowId>")
 const tellTabs = async () => { for (const call of await S.listCalls()) if (call.status === 'recording') pushCoach(call).catch(() => {}); };
 chrome.runtime.onConnect?.addListener(port => {
  if (!String(port.name).startsWith('coach-side')) return;
  sidePorts.set(port, Number(port.name.split(':')[1]) || null); tellTabs();
  port.onDisconnect.addListener(() => { sidePorts.delete(port); tellTabs(); });
 });
 async function sideShowsFor(call) {
  const windows = [...sidePorts.values()];
  if (!windows.length) return false;
  let mine = null;
  try { mine = (await chrome.tabs.get(call.tabId)).windowId; } catch { /* the Meet tab is gone, or unknown */ }
  return mine == null || windows.includes(null) || windows.includes(mine);
 }
 const AI_MAY_REPICK_MS = 8 * 60 * 1000; // a playbook the AI picked can still change in the first minutes; yours never does
 // source: who picked the playbook. 'default' (none yet), 'title', 'remembered' (same meeting link as before), 'ai' or 'you'.
 // purpose: what you said the call is about, in your words. It stays when the playbook changes.
 const coachFor = (type, source, previous) => ({
  type: type.name, source, items: P.checklist(type, previous?.items), followups: previous?.followups || [],
  plannedMin: previous?.lengthSet ? previous.plannedMin : type.minutes || 0, ...(previous?.lengthSet && { lengthSet: true }), ...(previous?.purpose && { purpose: previous.purpose })
 });
 const cleanPurpose = text => String(text || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, 600);
 // What the Meet tab draws: the playbook, its checklist, the promises heard so far and the suggestion on show.
 async function coachState(call, types) {
  const { meetSuggest, meetChecklist, meetTalk, meetCoachPlace, meetAsk } = await chrome.storage.local.get({ meetSuggest: true, meetChecklist: true, meetTalk: true, meetCoachPlace: 'side', meetAsk: true });
  const coach = call.coach || coachFor(P.generic(types), 'default'), all = call.suggestions || [], last = all.length - 1;
  // Talk time: your share so far and lately, and a nudge when it is outside what fits this kind of call.
  const range = P.talkRange(P.find(types, coach.type)), stats = meetTalk !== false ? T.talk(call) : null;
  return {
   cues: meetSuggest !== false, checklist: meetChecklist !== false, type: coach.type, source: coach.source, types: types.map(t => t.name), generic: P.generic(types).name, purpose: coach.purpose || '',
   place: meetCoachPlace === 'page' ? 'page' : 'side', talk: meetTalk !== false ? { ...(stats || {}), range, cue: G.talkCue(stats, range) } : null,
   plannedMin: coach.plannedMin || 0, items: coach.items || [], followups: coach.followups || [], side: await sideShowsFor(call),
   ask: meetAsk !== false, answer: meetAsk !== false ? (call.asks || []).at(-1) || null : null,
   cue: meetSuggest !== false && last >= 0 && all[last].used == null && all[last].rating == null && !all[last].moot ? { i: last, ...all[last] } : null
  };
 }
 async function pushCoach(call, types) {
  if (!call || call.status !== 'recording') return;
  const message = { type: 'meetCoach', callId: call.id, state: await coachState(call, types || await playbooks()) };
  if (call.tabId != null) chrome.tabs.sendMessage(call.tabId, message)?.catch?.(() => {}); // the Meet tab may be gone
  chrome.runtime.sendMessage(message)?.catch?.(() => {}); // the side panel, if it is open
 }
 const suggesting = new Set();
 async function suggest(callId) {
  if (suggesting.has(callId)) return;
  suggesting.add(callId);
  try {
   const { meetSuggest, meetChecklist, aiKeys = {}, meetSelfName = '' } = await chrome.storage.local.get({ meetSuggest: true, meetChecklist: true, aiKeys: {}, meetSelfName: '' });
   let call = await S.get('calls', callId);
   if ((meetSuggest === false && meetChecklist === false) || !aiKeys.gateway || !call || call.status !== 'recording') return;
   const { types, lessons } = await library();
   if (!call.coach) call = (await updateCall(callId, c => (c.coach ? {} : { coach: coachFor(P.generic(types), 'default') }))) || call; // a call from before Call Coach
   if (meetSelfName && !call.selfName) call = { ...call, selfName: meetSelfName };
   const { total, ready } = G.due(call);
   if (!ready) return;
   const seen = call.coach.type, source = call.coach.source;
   // The AI looks for a playbook only while none was picked and you did not say what the call is about.
   const wantType = !call.coach.purpose && (source === 'default' || (source === 'ai' && Date.now() - call.startedAt < AI_MAY_REPICK_MS));
   let answer;
   const checkedAt = Date.now();
   try {
    const response = await fetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
     method: 'POST', headers: { authorization: 'Bearer ' + aiKeys.gateway, 'content-type': 'application/json' },
     body: JSON.stringify(G.request(call, T, { playbooks: P.forModel(types), names: types.map(t => t.name), generic: P.generic(types).name, wantType, lessons, talk: P.talkRange(P.find(types, seen)) }))
    });
    if (!response.ok) return; // a missed check is fine; the next one comes in a minute
    answer = (await response.json())?.choices?.[0]?.message?.content;
   } catch { return; }
   const { show, urgent, type, covered, followups, asked, answered } = G.parse(answer, call);
   // The suggestion the model read as on screen: asked by you, it leaves the screen as used; answered by the other
   // person first, it leaves without counting as used. One that had already expired or been closed is left alone.
   const shownBefore = G.visible(call, checkedAt), onScreen = shownBefore ? call.suggestions.length - 1 : -1;
   const picked = wantType && type ? P.find(types, type) : null;
   let shown = false;
   const updated = await updateCall(callId, c => {
    const t = Date.now() - c.startedAt;
    let coach = c.coach || coachFor(P.generic(types), 'default');
    // The ids belong to the checklist the model read: if you changed the playbook meanwhile, its ticks are dropped.
    if (meetChecklist !== false && coach.type === seen) coach = { ...coach, items: coach.items.map(i => (!i.done && !i.skipped && i.by !== 'you' && covered.includes(i.id) ? { ...i, done: true, by: 'ai', t } : i)) };
    if (followups) coach = { ...coach, followups };
    if (picked && !coach.purpose && P.norm(picked.name) !== P.norm(P.generic(types).name) && (coach.source === 'default' || coach.source === 'ai') && P.norm(picked.name) !== P.norm(coach.type)) coach = coachFor(picked, 'ai', coach);
    let suggestions = c.suggestions || [];
    const open = suggestions[onScreen];
    if ((asked || answered) && open && onScreen === suggestions.length - 1 && open.used == null && open.rating == null && !open.moot) suggestions = suggestions.map((s, i) => (i === onScreen ? (asked ? { ...s, used: true, by: 'ai', at: t } : { ...s, moot: true, at: t }) : s));
    shown = !!show && meetSuggest !== false && G.paced({ ...c, suggestions }, urgent, t);
    if (shown) suggestions = [...suggestions, { t, ...show, ...(urgent && { urgent: true }) }];
    return { suggestWords: total, coach, playbook: coach.type, ...(suggestions !== c.suggestions && { suggestions }) };
   });
   await pushCoach(updated, types);
  } finally { suggesting.delete(callId); }
 }
 // Your answer to a suggestion: used it, rated good, good but not for this call ('misfit') or not useful, an optional
 // note. null clears a field.
 // It stays with the call, during it and afterwards on the Calls page, and is what the suggestions learn from.
 function rated(suggestion, message) {
  const next = { ...suggestion };
  if ('used' in message) { if (message.used == null) delete next.used; else next.used = !!message.used; }
  if ('rating' in message) { if (['good', 'misfit', 'bad'].includes(message.rating)) next.rating = message.rating; else delete next.rating; }
  if ('note' in message) { const note = String(message.note || '').trim().slice(0, 300); if (note) next.note = note; else delete next.note; }
  return next;
 }
 // What you do in the Call Coach panel: tick or skip an item, pick the playbook, say what the call is about, set the
 // planned length, answer a suggestion.
 async function coachSet(message) {
  const types = await playbooks();
  const updated = await updateCall(message.callId, c => {
   if (c.status !== 'recording') return {};
   const t = Date.now() - c.startedAt;
   let coach = c.coach || coachFor(P.generic(types), 'default');
   // A tick of yours stays yours: the AI never changes it back. Removing a tick the AI set is kept as "rejected",
   // and "skip" marks an item as not needed in this call (it leaves the count, and nothing is suggested about it).
   if (message.action === 'check') coach = { ...coach, items: coach.items.map(i => { if (i.id !== message.id) return i; const { skipped, ...rest } = i; return { ...rest, done: !!message.done, by: 'you', t, ...(i.done && i.by === 'ai' && !message.done && { rejected: true }) }; }) };
   else if (message.action === 'skip') coach = { ...coach, items: coach.items.map(i => { if (i.id !== message.id) return i; const { skipped, ...rest } = i; return { ...rest, by: 'you', t, ...(message.skipped ? { done: false, skipped: true } : {}), ...(message.skipped && i.done && i.by === 'ai' && { rejected: true }) }; }) };
   else if (message.action === 'type') { const type = P.find(types, message.name); if (type) coach = coachFor(type, 'you', coach); }
   else if (message.action === 'purpose') coach = { ...coach, purpose: cleanPurpose(message.text) };
   else if (message.action === 'length') coach = { ...coach, plannedMin: Math.max(0, Math.min(600, Math.round(Number(message.minutes) || 0))), lengthSet: true };
   else if (message.action === 'cue') return { suggestions: (c.suggestions || []).map((s, i) => (i === message.i ? rated(s, message) : s)) };
   return { coach, playbook: coach.type };
  });
  // The same meeting link next time starts with the playbook you picked.
  if (updated && message.action === 'type' && updated.code && updated.coach?.source === 'you') {
   const { meetTypes = {} } = await chrome.storage.local.get({ meetTypes: {} });
   const kept = Object.entries({ ...meetTypes, [updated.code]: updated.coach.type }).slice(-200);
   await chrome.storage.local.set({ meetTypes: Object.fromEntries(kept) });
  }
  await pushCoach(updated, types);
  return { ok: !!updated, state: updated ? await coachState(updated, types) : null };
 }

 // Ask about this call: your question, answered from the transcript so far. It is kept with the call at once, in the
 // order asked (from the Meet page or the side panel), and its answer fills in when it comes: the panel shows the
 // last question asked, waiting or answered, until you close it.
 const ASKS_KEPT = 40, NO_ANSWER = 'No answer this time. Try again.';
 const askId = message => String(message.id || '').slice(0, 64) || crypto.randomUUID();
 async function coachAsk(message) {
  const question = String(message.question || '').replace(/\s+/g, ' ').trim().slice(0, G.MAX_QUESTION), id = askId(message);
  const { meetAsk, aiKeys = {}, meetSelfName = '' } = await chrome.storage.local.get({ meetAsk: true, aiKeys: {}, meetSelfName: '' });
  let call = await S.get('calls', message.callId);
  if (!question || meetAsk === false || !aiKeys.gateway || !call || call.status !== 'recording') return { ok: false, error: !aiKeys.gateway ? 'Add your AI key in Calls settings first.' : 'This call is not being recorded.' };
  const types = await playbooks(), type = P.find(types, call.coach?.type);
  const asked = await updateCall(message.callId, c => ({ asks: [...(c.asks || []), { id, t: Date.now() - c.startedAt, q: question, pending: true }].slice(-ASKS_KEPT) }));
  if (asked) { call = asked; pushCoach(asked, types).catch(() => {}); }
  if (meetSelfName && !call.selfName) call = { ...call, selfName: meetSelfName };
  let answer = '';
  try {
   const response = await fetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
    method: 'POST', headers: { authorization: 'Bearer ' + aiKeys.gateway, 'content-type': 'application/json' },
    body: JSON.stringify(G.ask({ ...call, asks: (call.asks || []).filter(a => a.a) }, T, question, { playbook: type ? P.forModel([type]) : '' }))
   });
   if (response.ok) answer = G.answerOf((await response.json())?.choices?.[0]?.message?.content);
  } catch { /* offline */ }
  const updated = await updateCall(message.callId, c => ({ asks: (c.asks || []).map(a => { if (a.id !== id) return a; const { pending, ...rest } = a; return answer ? { ...rest, a: answer } : { ...rest, error: NO_ANSWER }; }) }));
  await pushCoach(updated, types);
  return { ok: !!answer, ...(!answer && { error: NO_ANSWER }), state: updated ? await coachState(updated, types) : null };
 }
 // Closing an answer on the panel (or the question still waiting for one): it stays with the call, marked as closed.
 async function coachAskClose(message) {
  const updated = await updateCall(message.callId, c => ({ asks: (c.asks || []).map((a, i, all) => ((message.id ? a.id === message.id : i === all.length - 1) ? { ...a, closed: true } : a)) }));
  await pushCoach(updated);
  return { ok: !!updated, state: updated ? await coachState(updated, await playbooks()) : null };
 }

 async function end(callId) {
  const ended = await serial('data', callId, async () => {
   const call = await S.get('calls', callId);
   if (!call || call.status !== 'recording') return false;
   for (const part of await S.parts(callId)) if (!part.done) await S.put('parts', { ...part, done: true });
   const updated = { ...call, status: 'transcribing', endedAt: call.lastAudioAt || Date.now(), progress: { partsDone: 0, partsTotal: 0 } };
   await S.put('calls', updated);
   announce(updated);
   return true;
  });
  if (ended) { saveShots(callId).catch(() => {}); await process(callId); }
 }

 // A call still marked recording but with no audio for a while lost its tab (closed, crashed or reloaded).
 async function sweep() {
  for (const call of await S.listCalls()) {
   if (call.status === 'recording' && Date.now() - (call.lastAudioAt || call.startedAt) > STALE_MS) await end(call.id);
   else if (call.status === 'transcribing') process(call.id);
  }
 }

 async function piece(message) {
  const { callId, track, seg, n, startMs, voicedMs, final, mime, data, micSeconds, speech, people, selfName } = message;
  if (!['part', 'full'].includes(track) || !Number.isInteger(seg) || !Number.isInteger(n)) return;
  const stored = await serial('data', callId, async () => {
   const call = await S.get('calls', callId);
   if (!call) return false;
   await S.put('pieces', { key: S.pieceKey(callId, track, seg, n), callId, track, seg, n, mime, blob: new Blob([bytes(data)], { type: mime || 'audio/webm' }) });
   const key = S.partKey(callId, track, seg), part = (await S.get('parts', key)) || { key, callId, track, seg, startMs: Number(startMs) || 0, voicedMs: 0, status: 'pending', done: false };
   await S.put('parts', { ...part, voicedMs: part.voicedMs + (Number(voicedMs) || 0), done: part.done || !!final });
   const mic = Array.isArray(micSeconds) ? micSeconds.filter(Number.isInteger) : [];
   // Who Meet showed as talking, per second: { "Ana Pérez": [12, 13, 14], … }
   const talked = { ...(call.speech || {}) };
   for (const [name, secs] of Object.entries(speech && typeof speech === 'object' ? speech : {})) {
    const clean = String(name).trim().slice(0, 60), list = Array.isArray(secs) ? secs.filter(Number.isInteger) : [];
    if (clean && list.length) talked[clean] = [...new Set([...(talked[clean] || []), ...list])];
   }
   // Everyone Meet showed a tile for, in order of first appearance.
   const joined = [...new Set([...(call.people || []), ...(Array.isArray(people) ? people.map(p => String(p).trim().slice(0, 60)).filter(Boolean) : [])])].slice(0, 50);
   const self = String(selfName || '').trim().slice(0, 60);
   if (self && self !== call.selfName) chrome.storage.local.set({ meetSelfName: self }).catch?.(() => {});
   await S.put('calls', { ...call, people: joined, ...(self && { selfName: self }), lastAudioAt: call.status === 'recording' ? Date.now() : call.lastAudioAt, micSeconds: mic.length ? [...new Set([...(call.micSeconds || []), ...mic])] : call.micSeconds, speech: talked });
   return true;
  });
  if (stored && final && track === 'part') process(callId);
  // Every 30 seconds of the call: the panel on the Meet page gets the new talk time.
  if (stored && track === 'part') S.get('calls', callId).then(call => pushCoach(call)).catch(() => {});
 }

 // ---- before the call: the Meet tab waiting to join, and the playbook you pick for it in the side panel ---------
 const PICK_MS = 12 * 60 * 60 * 1000, UPCOMING_MS = 15 * 1000;
 const upcoming = new Map(); // Meet tab id: { code, title, windowId, at }, sent every few seconds while it waits to join
 async function planned(types, code, title) {
  const { meetPicked = {}, meetTypes = {}, meetPurpose = {} } = await chrome.storage.local.get({ meetPicked: {}, meetTypes: {}, meetPurpose: {} });
  const pick = code && meetPicked[code] && Date.now() - meetPicked[code].at < PICK_MS ? P.find(types, meetPicked[code].name) : null;
  const purpose = code && meetPurpose[code] && Date.now() - meetPurpose[code].at < PICK_MS ? cleanPurpose(meetPurpose[code].text) : '';
  return { picked: pick, remembered: code && meetTypes[code] ? P.find(types, meetTypes[code]) : null, hinted: P.guess(types, title), purpose };
 }
 async function nextCall(windowId) {
  const waiting = [...upcoming.values()].filter(u => Date.now() - u.at < UPCOMING_MS && (windowId == null || u.windowId == null || u.windowId === windowId)).sort((a, b) => b.at - a.at)[0];
  if (!waiting) return null;
  const types = await playbooks(), { picked, remembered, hinted, purpose } = await planned(types, waiting.code, waiting.title), type = picked || remembered || hinted || P.generic(types);
  return { code: waiting.code, title: waiting.title || 'Google Meet call', type: type.name, source: picked ? 'you' : remembered ? 'remembered' : hinted ? 'title' : 'default', types: types.map(t => t.name), generic: P.generic(types).name, purpose, items: type.items.map(i => ({ stage: i.stage, text: i.text })) };
 }
 // The Meet tab that waits to join in a window (the most recent one).
 const waitingTab = windowId => [...upcoming.entries()].filter(([, u]) => Date.now() - u.at < UPCOMING_MS && (windowId == null || u.windowId == null || u.windowId === windowId)).sort((a, b) => b[1].at - a[1].at)[0]?.[0] ?? null;
 let dictating = null; // the Meet tab recording what you say the call is about: { tabId, code }

 const handlers = {
  // A Meet tab that waits to join a call (Meet's "Ready to join?" screen). It hears back the playbook the call will start with.
  async meetUpcoming(message, sender) {
   const code = String(message.code || ''), tabId = sender.tab?.id;
   if (tabId == null) return { ok: false };
   if (!code || message.gone) { upcoming.delete(tabId); return { ok: true }; }
   upcoming.set(tabId, { code, title: String(message.title || '').slice(0, 200), windowId: sender.tab.windowId ?? null, at: Date.now() });
   const next = await nextCall(sender.tab.windowId ?? null);
   return { ok: true, type: next?.type || '', source: next?.source || '' };
  },
  // The playbook you pick before joining: the call starts with it, and the same meeting link starts with it next time.
  async coachPick(message) {
   const types = await playbooks(), type = P.find(types, message.name), code = String(message.code || '');
   if (!type || !code) return { ok: false };
   const { meetPicked = {}, meetTypes = {} } = await chrome.storage.local.get({ meetPicked: {}, meetTypes: {} });
   for (const [key, value] of Object.entries(meetPicked)) if (Date.now() - (value?.at || 0) > PICK_MS) delete meetPicked[key];
   await chrome.storage.local.set({ meetPicked: { ...meetPicked, [code]: { name: type.name, at: Date.now() } }, meetTypes: Object.fromEntries(Object.entries({ ...meetTypes, [code]: type.name }).slice(-200)) });
   return { ok: true, next: await nextCall(message.windowId ?? null) };
  },
  // What the call is about, written or said before joining: the call starts with it. Saved after you joined (you
  // joined while still typing), it goes to the call itself.
  async coachPurpose(message) {
   const code = String(message.code || ''), text = cleanPurpose(message.text);
   if (!code) return { ok: false };
   const live = (await S.listCalls()).find(c => c.status === 'recording' && c.code === code);
   if (live) await updateCall(live.id, c => ({ coach: { ...(c.coach || coachFor(P.generic([]), 'default')), purpose: text } }));
   const { meetPurpose = {} } = await chrome.storage.local.get({ meetPurpose: {} });
   for (const [key, value] of Object.entries(meetPurpose)) if (Date.now() - (value?.at || 0) > PICK_MS) delete meetPurpose[key];
   if (text && !live) meetPurpose[code] = { text, at: Date.now() }; else delete meetPurpose[code];
   await chrome.storage.local.set({ meetPurpose });
   if (live) await pushCoach(await S.get('calls', live.id));
   return { ok: true };
  },
  // Saying what the call is about instead of typing it, before joining: the Meet tab records your microphone (Meet
  // already has access to it there, so nothing new is asked) and the recording is transcribed like a call.
  // start, stop (answers with the text) or cancel. A recording stops by itself after 2 minutes.
  async coachDictate(message) {
   const action = ['start', 'stop', 'cancel'].includes(message.action) ? message.action : 'cancel';
   const tabId = action === 'start' ? waitingTab(message.windowId ?? null) : dictating?.tabId;
   if (action === 'start') dictating = tabId == null ? null : { tabId, code: upcoming.get(tabId)?.code || '' };
   else dictating = null;
   if (tabId == null) return action === 'start' ? { ok: false, error: 'Open the Meet call in this window first.' } : { ok: true, text: '' };
   let reply = null;
   try { reply = await chrome.tabs.sendMessage(tabId, { type: 'coachDictate', action }); } catch { /* the Meet tab is gone or was not refreshed */ }
   if (!reply?.ok) return { ok: false, error: reply?.error || 'Reload the Meet tab and try again.' };
   if (action !== 'stop' || !reply.data) return { ok: true, text: '' };
   const { aiKeys, meetLanguage } = await settings();
   if (!aiKeys.gateway) return { ok: false, error: 'Add your Vercel AI Gateway API key in Calls, Settings.' };
   try {
    const result = await transcribe(new Blob([bytes(reply.data)], { type: reply.mime || 'audio/webm' }), aiKeys.gateway, meetLanguage);
    return { ok: true, text: String(result?.text || T.linesFrom(result, 0).map(line => line.text).join(' ')).replace(/\s+/g, ' ').trim() };
   } catch (error) { return { ok: false, error: error.message }; }
  },
  async meetStart(message, sender) {
   const { meetRecord, meetSkipped = {}, aiKeys = {}, meetSelfName = '', meetTypes = {} } = await chrome.storage.local.get({ meetRecord: false, meetSkipped: {}, aiKeys: {}, meetSelfName: '', meetTypes: {} });
   if (!meetRecord || !aiKeys.gateway) return { ok: false };
   const code = String(message.code || '');
   if (code && Date.now() - (meetSkipped[code] || 0) < SKIP_MS) return { ok: false, skipped: true };
   // Rejoining the same meeting soon after (browser closed by mistake, page reloaded, dropped connection)
   // continues the same call: new audio is added after the old and one transcript covers both.
   const previous = code && (await S.listCalls()).find(c => c.code === code && Date.now() - (c.lastAudioAt || c.startedAt) < RESUME_MS);
   if (previous) {
    const all = await S.parts(previous.id);
    const seg = Math.max(-1, ...all.filter(p => p.track === 'part').map(p => p.seg)) + 1;
    const session = Math.max(-1, ...all.filter(p => p.track === 'full').map(p => p.seg)) + 1;
    end(previous.id).catch(() => {}); // closes off parts that never got their last piece; queued before the update below
    const resumed = await updateCall(previous.id, () => ({ status: 'recording', tabId: sender.tab?.id, endedAt: null, progress: null, resumes: (previous.resumes || 0) + 1 }));
    if (resumed) return { ok: true, callId: previous.id, seg, session, offsetMs: Date.now() - previous.startedAt, resumed: true };
   }
   sweep().catch(() => {});
   // Call Coach starts with a playbook: the one you picked before joining, the one you picked for this meeting link
   // before, the one its title points to, or "Any call". And with what you said the call is about, if you did.
   const types = await playbooks(), { picked, remembered, hinted, purpose } = await planned(types, code, message.title);
   const coach = { ...coachFor(picked || remembered || hinted || P.generic(types), picked ? 'you' : remembered ? 'remembered' : hinted ? 'title' : 'default'), ...(purpose && { purpose }) };
   if (purpose) { const { meetPurpose = {} } = await chrome.storage.local.get({ meetPurpose: {} }); delete meetPurpose[code]; await chrome.storage.local.set({ meetPurpose }); }
   const call = { id: crypto.randomUUID(), title: String(message.title || '').slice(0, 200), code, tabId: sender.tab?.id, startedAt: Date.now(), status: 'recording', micSeconds: [], coach, playbook: coach.type, ...(meetSelfName && { selfName: String(meetSelfName) }) };
   await S.put('calls', call);
   announce(call);
   return { ok: true, callId: call.id, seg: 0, session: 0, offsetMs: 0 };
  },
  // "Stop" or "Don't record this call" holds for that meeting for a while, even after a reload.
  async meetSkip(message) {
   const code = String(message.code || '');
   if (!code) return { ok: false };
   const { meetSkipped = {} } = await chrome.storage.local.get({ meetSkipped: {} });
   for (const [key, at] of Object.entries(meetSkipped)) if (Date.now() - at > SKIP_MS) delete meetSkipped[key];
   await chrome.storage.local.set({ meetSkipped: { ...meetSkipped, [code]: Date.now() } });
   return { ok: true };
  },
  async meetPiece(message) { await piece(message); return { ok: true }; },
  async meetShot(message) { await shot(message); return { ok: true }; },
  async meetEnd(message) { end(message.callId).catch(() => {}); return { ok: true }; },
  async meetCoachGet(message) { const call = await S.get('calls', message.callId); return call ? { ok: true, state: await coachState(call, await playbooks()) } : { ok: false }; },
  async meetCoachSet(message) { return coachSet(message); },
  async meetCoachAsk(message) { return message.close ? coachAskClose(message) : coachAsk(message); },
  // Opening the side panel needs your click: this runs straight from the click on the panel's button.
  async meetCoachSide(message, sender) { await chrome.sidePanel.open({ windowId: sender.tab.windowId }); return { ok: true }; },
  // The side panel (an extension page) asks which call is on, and does what the panel on the Meet page does.
  async coachLive(message) {
   const calls = await S.listCalls(), live = calls.find(c => c.status === 'recording'), last = calls.find(c => c.status !== 'recording');
   if (!live) return { ok: true, callId: null, next: await nextCall(message?.windowId ?? null), last: last ? { id: last.id, title: T.titleOf(last), status: last.status } : null };
   return { ok: true, callId: live.id, startedAt: live.startedAt, title: T.titleOf(live), state: await coachState(live, await playbooks()) };
  },
  async coachGet(message) { return handlers.meetCoachGet(message); },
  async coachSet(message) { return coachSet(message); },
  async coachAsk(message) { return message.close ? coachAskClose(message) : coachAsk(message); },
  // Rating a suggestion afterwards, on the Calls page.
  async callRate(message) {
   const updated = await updateCall(message.callId, c => ({ suggestions: (c.suggestions || []).map((s, i) => (i === message.i ? rated(s, message) : s)) }));
   return { ok: !!updated };
  },
  async meetDiscard(message) { await S.removeCall(message.callId); badge(); return { ok: true }; },
  async openCall(message) { await chrome.tabs.create({ url: chrome.runtime.getURL('calls.html' + (message.callId ? '#' + message.callId : '')) }); return { ok: true }; },
  async callsList() {
   await sweep();
   // Calls from before your name was known still leave you out of their names.
   const { meetSelfName = '' } = await chrome.storage.local.get({ meetSelfName: '' });
   const calls = (await S.listCalls()).map(c => (meetSelfName && !c.selfName ? { ...c, selfName: meetSelfName } : c));
   return { ok: true, calls: calls.map(c => ({ ...c, live: progressOf(c), label: T.titleOf(c), with: T.withWhom(c) })) };
  },
  async callsSeen() {
   for (const call of await S.listCalls()) if ((call.status === 'ready' || call.status === 'error') && !call.seen) await updateCall(call.id, () => ({ seen: true }));
   badge();
   return { ok: true };
  },
  async callRename(message) {
   const name = String(message.name || '').trim().slice(0, 60);
   await updateCall(message.callId, c => { const names = { ...(c.names || {}) }; if (name) names[message.speaker] = name; else delete names[message.speaker]; return { names }; });
   return { ok: true };
  },
  async callRetry(message) {
   const call = await S.get('calls', message.callId);
   if (!call || call.status === 'recording') return { ok: false };
   for (const part of await S.parts(call.id)) if (part.track === 'part' && (part.status === 'error' || message.all)) await S.put('parts', { ...part, status: 'pending', error: '' });
   await updateCall(call.id, () => ({ status: 'transcribing', error: '', progress: { partsDone: 0, partsTotal: 0 } }));
   process(call.id);
   return { ok: true };
  },
  async callDelete(message) { await S.removeCall(message.callId); badge(); return { ok: true }; }
 };

 chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const handler = handlers[message?.type];
  if (!handler || (message.type.startsWith('meet') && !sender.tab)) return;
  handler(message, sender).then(respond, error => respond({ ok: false, error: error.message }));
  return true;
 });
 chrome.tabs.onRemoved.addListener(async tabId => {
  upcoming.delete(tabId);
  for (const call of await S.listCalls()) if (call.status === 'recording' && call.tabId === tabId) await end(call.id);
 });
 chrome.notifications?.onClicked.addListener(id => {
  if (!id.startsWith('call:')) return;
  chrome.tabs.create({ url: chrome.runtime.getURL('calls.html#' + id.slice(5)) });
  chrome.notifications.clear(id);
 });
 chrome.runtime.onStartup.addListener(() => { sweep().catch(() => {}); });
 badge();
 globalThis.SuperChromeCallsBackground = { handlers, process, end, sweep, progressOf, saveShots, folderOf, suggest, playbooks, coachState };
})();
