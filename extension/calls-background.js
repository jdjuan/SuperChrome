importScripts('calls-store.js', 'calls-transcribe.js', 'calls-playbooks.js', 'calls-suggest.js', 'calls-agents.js');
(() => {
 // Google Meet call recorder, background side. meet-recorder.js sends 30-second audio pieces of the
 // call (your microphone and everyone else mixed) in two recordings:
 //  - "part": restarts every 30 seconds, or at once when you ask about the call. Each part is transcribed during the call, for Call Coach, progress and as a backup.
 //  - "full": one continuous recording per session. When the call ends it is transcribed in one request,
 //    which keeps the speakers consistent from start to end (diarization). That becomes the transcript.
 // Transcription: Vercel AI Gateway with ElevenLabs Scribe v2, called straight from this browser.
 const S = globalThis.SuperChromeCalls, T = globalThis.SuperChromeCallText, G = globalThis.SuperChromeCallSuggest, P = globalThis.SuperChromePlaybooks, A = globalThis.SuperChromeCallAgents;
 const GATEWAY = 'https://ai-gateway.vercel.sh/v4/ai/transcription-model', MODEL = 'elevenlabs/scribe-v2';
 const MIN_VOICE_MS = 1500; // a part with less speech than this is silence and is never sent
 const STALE_MS = 3 * 60 * 1000; // no audio for this long while "recording" means the tab went away
 const TAB = 'callTab:'; // in session storage: the call being recorded in that tab
 const LOG_MAX = 600;
 const RESUME_MS = 30 * 60 * 1000; // rejoining the same meeting within this time continues the same call
 const SKIP_MS = 12 * 60 * 60 * 1000; // a meeting you chose not to record stays skipped this long

 // Queues per call: one for incoming audio and call-row changes, one for saving screenshots, one for the slow uploads,
 // so a long upload never holds up the audio that keeps arriving during the call.
 const chains = { data: new Map(), work: new Map(), shots: new Map() };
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

 // The call report: short technical notes with their moment in the call, from the page that records it (meet-recorder.js) and
 // from here. Never names, nor anything that was said. T.report turns them into text.
 const noted = (call, lines) => {
  const good = (Array.isArray(lines) ? lines : []).filter(line => Array.isArray(line) && Number.isFinite(line[0])).map(([t, text]) => [Math.max(0, Math.round(t)), String(text).slice(0, 300)]);
  return good.length ? { log: [...(call.log || []), ...good].slice(-LOG_MAX) } : {};
 };
 const nowIn = call => Date.now() - call.startedAt;
 // The stretches where the others talked and nothing reached the recording: [from, to] in the call, to null while it lasts.
 const missed = (call, gap) => {
  if (!Array.isArray(gap) || !Number.isFinite(gap[0])) return {};
  const [from, to] = [Math.round(gap[0]), Number.isFinite(gap[1]) ? Math.round(gap[1]) : null];
  return { missing: [...(call.missing || []).filter(([start]) => start !== from), [from, to]].slice(-50) };
 };
 // The recording stopped with such a stretch still open: it ends there.
 const closeMissed = (call, at) => (call.missing?.some(([, to]) => to == null) ? { missing: call.missing.map(([from, to]) => [from, to ?? Math.max(from, at)]) } : {});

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

 // The final transcript survives a dropped connection: it is tried again for about 12 minutes before the call needs
 // attention. Stops early (null) when the call is discarded or continues because you rejoined.
 const RETRY_WAITS_MS = [5, 15, 30, 60, 120, 180, 300].map(s => s * 1000);
 async function transcribeFinal(callId, blob, key, language) {
  for (let attempt = 0; ; attempt++) {
   try { return await transcribe(blob, key, language); } catch (error) {
    if (error.code !== 'network' || attempt >= RETRY_WAITS_MS.length) throw error;
   }
   await updateCall(callId, c => (c.status === 'transcribing' ? { progress: { ...(c.progress || {}), waiting: true } } : {}));
   for (let left = RETRY_WAITS_MS[attempt]; left > 0; left -= 2000) {
    await new Promise(resolve => setTimeout(resolve, Math.min(left, 2000)));
    if ((await S.get('calls', callId))?.status !== 'transcribing') return null;
   }
   await updateCall(callId, c => (c.status === 'transcribing' ? { progress: { ...(c.progress || {}), waiting: false, finalStartedAt: Date.now() } } : {}));
  }
 }

 // ---- progress: the toolbar badge, the Meet tab and the popup all show the same state ----------------
 function progressOf(call) {
  if (call.status === 'recording') return { phase: 'recording' };
  if (call.status === 'transcribing') {
   const p = call.progress || {};
   const elapsed = Date.now() - (p.finalStartedAt || Date.now()), eta = p.etaMs || 30000;
   // Parts are quick; the final diarized pass is most of the wait, so the bar follows its expected time.
   const percent = p.finalStartedAt ? Math.min(95, Math.round(20 + 75 * elapsed / eta)) : Math.min(20, Math.round(20 * (p.partsDone || 0) / Math.max(1, p.partsTotal || 1)));
   return { phase: 'transcribing', percent, waiting: !!p.waiting, etaMs: p.finalStartedAt ? Math.max(0, eta - elapsed) : eta };
  }
  return { phase: call.status, percent: 100 };
 }
 async function badge() {
  try {
   const calls = await S.listCalls();
   // Kept small so the logo stays visible: a red dot while recording, the percentage while transcribing,
   // "!" when a transcript needs attention. Nothing once it is ready (the popup and Meet tab say so).
   const recording = calls.find(c => c.status === 'recording'), working = calls.find(c => c.status === 'transcribing'), failed = calls.find(c => c.status === 'error' && !c.seen);
   const [text, color] = recording ? ['●', '#d93025'] : working ? [progressOf(working).percent + '%', '#254fd1'] : failed ? ['!', '#b62e45'] : [globalThis.superChromeUpdateBadge?.text || '', globalThis.superChromeUpdateBadge?.color || '#254fd1']; // otherwise "NEW" when an update is out
   await chrome.action.setBadgeBackgroundColor({ color });
   await chrome.action.setBadgeText({ text });
  } catch { /* the badge is a convenience */ }
 }
 function announce(call) {
  badge();
  const message = { type: 'meetProgress', callId: call.id, status: call.status, title: T.titleOf(call), error: call.error || '', yours: T.yours(call), missing: T.missingText(call), handed: !!call.handed, ...progressOf(call) };
  if (call.tabId != null) chrome.tabs.sendMessage(call.tabId, message)?.catch?.(() => {}); // the Meet tab may be gone
  chrome.runtime.sendMessage(message)?.catch?.(() => {}); // an open popup or Calls page
 }
 // While transcribing, keep the percentage moving. The rest of the time the calls are not read at all: they hold every
 // transcript.
 setInterval(async () => { if (running.size) for (const call of await S.listCalls()) if (call.status === 'transcribing') announce(call); }, 2000);

 async function notify(call) {
  try {
   await chrome.notifications.create('call:' + call.id, {
    type: 'basic', iconUrl: 'icons/128.png', requireInteraction: true,
    title: call.status === 'ready' ? 'Transcript ready' : 'Transcript needs attention',
    message: T.titleOf(call) + (call.status !== 'ready' ? '\n' + (call.error || 'Part of the call could not be transcribed.') : T.missingText(call) ? `\nOnly you were recorded ${T.missingText(call)}.` : '\nClick to read it.')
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
   // 1. 30-second parts, during and after the call (each one also triggers a Call Coach check).
   for (const part of (await S.parts(callId)).filter(p => p.track === 'part')) {
    if (!part.done || part.status !== 'pending' || blocked) continue;
    if ((part.voicedMs || 0) < MIN_VOICE_MS) { await S.put('parts', { ...part, status: 'silent', lines: [] }); continue; }
    if (!key) { blocked = 'Add your Vercel AI Gateway API key in Calls, Settings.'; continue; }
    const audio = await S.audio(callId, 'part', part.seg);
    if (!audio) { await S.put('parts', { ...part, status: part.lines?.length ? 'done' : 'silent', lines: part.lines || [] }); continue; } // only in the full recording by now
    try {
     const result = await transcribe(audio, key, meetLanguage);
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
      const audio = await S.audio(callId, 'full', session.seg);
      if (!audio) throw new Error('The recording of this call is missing.');
      const result = await transcribeFinal(callId, audio, key, meetLanguage);
      if (!result) return;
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
   const updated = await updateCall(callId, c => ({
    ...noted(c, [[(c.endedAt || Date.now()) - c.startedAt, status === 'error' ? 'transcript not finished: ' + (finalError || `${failedParts} parts failed`) : final ? `transcript made: ${new Set(finalLines.map(l => l.speaker)).size} voices` : 'no transcript: hardly any sound was recorded']]),
    status, final, turns: T.merge(lines), defaultNames: final ? T.nameSpeakers(finalLines, call.micSeconds, call.speech) : partNames(), you: T.findYou(lines, call.micSeconds),
    error: status === 'error' ? (finalError || 'Part of the call could not be transcribed.') : '', failedParts: final ? 0 : failedParts, seen: false, progress: null
   }));
   // Remember your own name from Meet, so your next calls are named after the others from the start.
   const self = updated && T.selfOf(updated);
   if (self) await chrome.storage.local.set({ meetSelfName: self });
   if (updated) await notify(updated);
   if (final) await dropLiveAudio(callId).catch(() => {});
   if (final) handOver(callId).catch(() => {}); // never holds up the next call
  });
 }

 // ---- your AI agents: each finished call goes to private/calls/inbox as text, for an agent to file (calls-agents.js) --
 // Only calls from the day this was turned on: older ones stay where they are.
 async function handingSince() {
  if (!(await A.on())) return Infinity;
  const { meetAgentsSince = 0 } = await chrome.storage.local.get({ meetAgentsSince: 0 });
  if (meetAgentsSince) return meetAgentsSince;
  const today = new Date().setHours(0, 0, 0, 0);
  await chrome.storage.local.set({ meetAgentsSince: today });
  return today;
 }
 const waitsForAgents = (call, since) => call?.status === 'ready' && call.final && !call.handed && call.startedAt >= since && !!call.turns?.length;
 const handing = new Set();
 // The agent that files the calls can start right away. If nobody answers, the call waits in the inbox for the next one
 // or for the daily round, and Settings says why.
 async function tellAgents() {
  const told = await A.tell();
  await chrome.storage.local.set({ meetAgentsTell: told.ok ? '' : told.error });
 }
 async function handOver(callId, tell = true) {
  if (handing.has(callId)) return false;
  handing.add(callId);
  try {
   const call = await S.get('calls', callId);
   if (!waitsForAgents(call, await handingSince())) return false;
   const name = T.handName(call), reply = await A.helper({ action: 'calls-save', name, text: T.toFile(call) });
   // The reason stays with the call, so Settings can say what is wrong. It is tried again when the browser starts.
   const kept = await updateCall(callId, c => (c.status !== 'ready' ? {} : reply.ok ? { handed: name, handError: '' } : { handError: A.why(reply.error) }));
   if (!reply.ok || !kept) return false;
   if (tell) await tellAgents();
   return true;
  } finally { handing.delete(callId); }
 }
 async function handOverAll() {
  const since = await handingSince();
  if (since === Infinity) return;
  let any = false;
  for (const call of (await S.listCalls()).reverse()) if (waitsForAgents(call, since) && await handOver(call.id, false)) any = true;
  if (any) await tellAgents(); // once for all of them
 }

 // The live parts are the same sound as the full recording, kept apart so the call can be read while it goes on. Once
 // the final transcript is made from the full recording their audio goes, which halves what a call takes on disk. The
 // full recording stays to listen to or download, so nothing goes unless all of it is really there.
 const dropLiveAudio = callId => serial('data', callId, async () => {
  const call = await S.get('calls', callId);
  if (call?.status !== 'ready' || !call.final) return false;
  const parts = await S.parts(callId), live = parts.filter(p => p.track === 'part' && p.status !== 'pending');
  let full = 0;
  for (const session of parts.filter(p => p.track === 'full')) {
   const size = await S.audioSize(callId, 'full', session.seg);
   if (!size) return false;
   full += size;
  }
  const copies = await S.audioSize(callId, 'part');
  if (!copies || full < copies * 0.8) return false;
  for (const part of live) await S.removeAudio(callId, 'part', part.seg);
  return true;
 });

 // Screenshots are taken only when you press the camera. Each is kept with the call and saved right away to
 // Downloads/SuperChrome/Meet/<date and title>/; one that could not be saved is tried again when the call ends.
 const folderOf = call => ('SuperChrome/Meet/' + (new Date(call.startedAt - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace('T', ' ').replace(':', '-') + ' ' + T.titleOf(call)).replace(/[\\/:*?"<>|~.]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120));
 const shotName = t => T.clock(t).replace(/:/g, '-') + '.jpg';
 const saveShots = callId => serial('shots', callId, async () => {
  const unsaved = (await S.shots(callId)).filter(shot => !shot.saved);
  if (!unsaved.length) return true;
  // One folder per call, even when its title changes as people join.
  const call = await updateCall(callId, c => ({ shotFolder: c.shotFolder || folderOf(c) }));
  if (!call) return false;
  let all = true;
  for (const shot of unsaved) {
   try {
    await chrome.downloads.download({ url: 'data:image/jpeg;base64,' + await base64(shot.blob), filename: call.shotFolder + '/' + shotName(shot.t), conflictAction: 'uniquify', saveAs: false });
    await S.put('shots', { ...shot, saved: true });
   } catch { all = false; }
  }
  return all;
 });
 async function shot(message, sender) {
  // Chrome photographs whichever tab is in front, so make sure that is still the call.
  const tab = await chrome.tabs.get(sender.tab.id);
  if (!tab.active) return { ok: false, error: 'Bring the call tab to the front, then try again.' };
  let image = '';
  try { image = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 92 }); }
  catch (error) { return { ok: false, error: 'Chrome could not take the screenshot: ' + error.message }; }
  const data = String(image || '').split(',')[1], t = Math.max(0, Math.round(Number(message.t) || 0));
  if (!data) return { ok: false, error: 'Chrome could not take the screenshot. Try again.' };
  const kept = await serial('data', message.callId, async () => {
   const call = await S.get('calls', message.callId);
   if (!call || call.status !== 'recording') return false;
   await S.put('shots', { key: S.shotKey(call.id, t), callId: call.id, t, blob: new Blob([bytes(data)], { type: 'image/jpeg' }), saved: false });
   await S.put('calls', { ...call, shotCount: (call.shotCount || 0) + 1 });
   return true;
  });
  if (!kept) return { ok: false, error: 'This call is no longer being recorded.' };
  return await saveShots(message.callId) ? { ok: true } : { ok: false, error: 'Kept in the transcript, but not saved to Downloads yet. SuperChrome tries again when the call ends.' };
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
 const SUGGEST_EVERY_MS = 55 * 1000;
 const AI_MAY_REPICK_MS = 8 * 60 * 1000; // a playbook the AI picked can still change in the first minutes
 // source: where the playbook came from. 'default' (none yet), 'title' or 'ai'. You never pick one: Call Coach guesses
 // the kind of call, and what it is about ("about", the AI's guess from the conversation and your earlier calls).
 const coachFor = (type, source, previous) => ({
  type: type.name, source, items: P.checklist(type, previous?.items), followups: previous?.followups || [],
  plannedMin: previous?.lengthSet ? previous.plannedMin : type.minutes || 0, ...(previous?.lengthSet && { lengthSet: true }), ...(previous?.about && { about: previous.about })
 });
 // A call your AI agents prepared: its goal is what the call is for, your questions come before any checklist, and the
 // kind of call is the one the prep names, never a guess from the title. previous keeps what was already ticked.
 function prepared(prep, types, previous) {
  const kind = P.find(types, prep.kind) || P.generic(types);
  const coach = coachFor({ ...kind, minutes: prep.minutes || kind.minutes, items: [...prep.questions.map(text => ({ stage: P.YOURS, text, mine: true })), ...kind.items] }, 'prep', previous);
  return { ...coach, about: prep.goal || coach.about || '', prep };
 }
 const rangeOf = (coach, types) => coach?.prep?.talk || P.talkRange(P.find(types, coach?.type));
 // What the Meet tab draws: the suggestion on show, the talk time nudge and the last question asked about the call.
 async function coachState(call, types) {
  const { meetSuggest, meetTalk, meetAsk } = await chrome.storage.local.get({ meetSuggest: true, meetTalk: true, meetAsk: true });
  const coach = call.coach || coachFor(P.generic(types), 'default'), all = call.suggestions || [], last = all.length - 1;
  // Talk time: a nudge when your share is outside what fits this kind of call.
  const range = rangeOf(coach, types), stats = meetTalk !== false ? T.talk(call) : null;
  return {
   cues: meetSuggest !== false, ask: meetAsk !== false, talk: meetTalk !== false ? { ...(stats || {}), range, cue: G.talkCue(stats, range) } : null,
   answer: meetAsk !== false ? (call.asks || []).at(-1) || null : null,
   cue: meetSuggest !== false && last >= 0 && all[last].used == null && all[last].rating == null && !all[last].moot ? { i: last, ...all[last] } : null
  };
 }
 async function pushCoach(call, types) {
  if (!call || call.status !== 'recording') return;
  const message = { type: 'meetCoach', callId: call.id, state: await coachState(call, types || await playbooks()) };
  if (call.tabId != null) chrome.tabs.sendMessage(call.tabId, message)?.catch?.(() => {}); // the Meet tab may be gone
 }
 const suggesting = new Set();
 async function suggest(callId) {
  if (suggesting.has(callId)) return;
  suggesting.add(callId);
  try {
   const { meetSuggest, aiKeys = {}, meetSelfName = '' } = await chrome.storage.local.get({ meetSuggest: true, aiKeys: {}, meetSelfName: '' });
   let call = await S.get('calls', callId);
   // Suggestions off: no check at all (the checklist and the guess of what the call is about only serve them).
   if (meetSuggest === false || !aiKeys.gateway || !call || call.status !== 'recording') return;
   const { types, lessons } = await library();
   if (!call.coach) call = (await updateCall(callId, c => (c.coach ? {} : { coach: coachFor(P.generic(types), 'default') }))) || call; // a call from before Call Coach
   // The prep is read again at every check: a question an agent adds during the call counts, and so does a late prep.
   const prep = await A.prepFor(call.code, call.startedAt);
   if (prep && JSON.stringify(prep) !== JSON.stringify(call.coach.prep)) call = (await updateCall(callId, c => ({ coach: prepared(prep, types, c.coach), playbook: P.find(types, prep.kind)?.name || P.generic(types).name }))) || call;
   if (meetSelfName && !call.selfName) call = { ...call, selfName: meetSelfName };
   const { total, ready } = G.due(call);
   // Parts come every 30 seconds, the check at most once a minute (it reads the whole call each time).
   if (!ready || Date.now() - (call.suggestedAt || 0) < SUGGEST_EVERY_MS) return;
   const seen = call.coach.type, source = call.coach.source;
   // The AI looks for a playbook only while none was picked and you did not say what the call is about.
   const wantType = source === 'default' || (source === 'ai' && Date.now() - call.startedAt < AI_MAY_REPICK_MS);
   const history = await recentCalls(call.id);
   let answer;
   const checkedAt = Date.now();
   try {
    const response = await fetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
     method: 'POST', headers: { authorization: 'Bearer ' + aiKeys.gateway, 'content-type': 'application/json' },
     body: JSON.stringify(G.request(call, T, { playbooks: P.forModel(call.coach.prep ? types.filter(t => t.name === seen) : types), names: types.map(t => t.name), generic: P.generic(types).name, wantType, lessons, history, talk: rangeOf(call.coach, types) }))
    });
    if (response.ok) answer = (await response.json())?.choices?.[0]?.message?.content;
   } catch { /* offline: handled below */ }
   // A missed check is fine, the next one comes in a minute. Your own questions still come up without the AI.
   if (answer == null) return void await pushCoach(await updateCall(callId, c => overdue(c)), types);
   const { show, urgent, type, covered, followups, asked, answered, about } = G.parse(answer, call);
   // The suggestion the model read as on screen: asked by you, it leaves the screen as used; answered by the other
   // person first, it leaves without counting as used. One that had already expired or been closed is left alone.
   const shownBefore = G.visible(call, checkedAt), onScreen = shownBefore ? call.suggestions.length - 1 : -1;
   const picked = wantType && type ? P.find(types, type) : null;
   let shown = false;
   const updated = await updateCall(callId, c => {
    const t = Date.now() - c.startedAt;
    let coach = c.coach || coachFor(P.generic(types), 'default');
    // The ids belong to the checklist the model read: if you changed the playbook meanwhile, its ticks are dropped.
    if (coach.type === seen) coach = { ...coach, items: coach.items.map(i => (!i.done && !i.skipped && i.by !== 'you' && covered.includes(i.id) ? { ...i, done: true, by: 'ai', t } : i)) };
    if (followups) coach = { ...coach, followups };
    if (about) coach = { ...coach, about };
    if (picked && P.norm(picked.name) !== P.norm(P.generic(types).name) && (coach.source === 'default' || coach.source === 'ai') && P.norm(picked.name) !== P.norm(coach.type)) coach = coachFor(picked, 'ai', coach);
    let suggestions = c.suggestions || [];
    const open = suggestions[onScreen], waiting = !!open && onScreen === suggestions.length - 1 && open.used == null && open.rating == null && !open.moot;
    // One of your own questions, asked or answered: ticked on the list too. Ticked there, it leaves the screen.
    const same = i => open?.mine && i.mine && P.norm(i.text) === P.norm(open.text);
    if (waiting && (asked || answered)) coach = { ...coach, items: coach.items.map(i => (same(i) && !i.done ? { ...i, done: true, by: 'ai', t } : i)) };
    const covers = waiting && coach.items.some(i => same(i) && i.done);
    if (waiting && (asked || answered || covers)) suggestions = suggestions.map((s, i) => (i === onScreen ? (asked ? { ...s, used: true, by: 'ai', at: t } : { ...s, moot: true, at: t }) : s));
    // Hidden (you share your screen, or hid the bar): nothing new comes up where you would not see it.
    shown = !!show && !c.coachHidden && G.paced({ ...c, suggestions }, urgent, t);
    if (shown) suggestions = [...suggestions, { t, ...show, ...(urgent && { urgent: true }) }];
    const next = { ...c, coach, suggestions }, late = shown ? {} : overdue(next);
    return { suggestWords: total, suggestedAt: checkedAt, coach, playbook: coach.type, ...(suggestions !== c.suggestions && { suggestions }), ...late };
   });
   await pushCoach(updated, types);
  } finally { suggesting.delete(callId); }
 }
 // One of your own questions that has not come up by itself late in the call: it shows now.
 function overdue(call) {
  const t = Date.now() - call.startedAt, show = call.coachHidden || G.visible(call) ? null : G.overdue(call, t);
  return show && G.paced(call, false, t) ? { suggestions: [...(call.suggestions || []), { t, ...show }] } : {};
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
 // What you do on the call: close a suggestion ('cue', used: false), kept with the call for the AI to read. 'hidden' is
 // the page saying that Call Coach is out of sight.
 async function coachSet(message) {
  const types = await playbooks();
  const updated = await updateCall(message.callId, c => {
   if (c.status !== 'recording') return {};
   if (message.action === 'hidden') return { coachHidden: !!message.value };
   if (message.action !== 'cue') return {};
   return { suggestions: (c.suggestions || []).map((s, i) => (i === message.i ? rated(s, message) : s)) };
  });
  await pushCoach(updated, types);
  return { ok: !!updated, state: updated ? await coachState(updated, types) : null };
 }
 // What Call Coach knows about your calls: your recent ones, with the kind of call and what each was about. It is how
 // it learns which calls you usually have, so it can guess what a new one is about without being told.
 async function recentCalls(exceptId, max = 12) {
  const calls = (await S.listCalls()).filter(c => c.id !== exceptId && c.status !== 'recording').sort((a, b) => b.startedAt - a.startedAt).slice(0, max);
  return calls.map(c => `- ${new Date(c.startedAt).toISOString().slice(0, 10)} "${T.titleOf(c)}"` + (c.coach?.type ? ` (${c.coach.type})` : '') + (c.coach?.about ? `: ${c.coach.about}` : '')).join('\n');
 }

 // Ask about this call: your question, answered from the transcript so far. It is kept with the call at once, in the
 // order asked (from the Meet page or the side panel), and its answer fills in when it comes: the panel shows the
 // last question asked, waiting or answered, until you close it.
 const ASKS_KEPT = 40, NO_ANSWER = 'No answer this time. Try again.', CATCH_UP_MS = 15000;
 // Waits, at most maxMs, until every finished live part is transcribed into the call.
 async function caughtUp(callId, maxMs) {
  const until = Date.now() + maxMs;
  const waitFor = run => { let timer; return Promise.race([run.catch(() => {}), new Promise(resolve => { timer = setTimeout(resolve, Math.max(0, until - Date.now())); })]).finally(() => clearTimeout(timer)); };
  let tried = false;
  while (Date.now() < until) {
   const run = running.get(callId);
   if (run) { await waitFor(run); continue; } // a run already going (it runs once more by itself if a part came meanwhile)
   const waiting = (await S.parts(callId)).some(p => p.track === 'part' && p.done && p.status === 'pending');
   if (!waiting || tried) return; // tried once and still waiting: no key or out of credit, answer from what is there
   tried = true;
   await waitFor(process(callId));
  }
 }
 const askId = message => String(message.id || '').slice(0, 64) || crypto.randomUUID();
 async function coachAsk(message) {
  const question = String(message.question || '').replace(/\s+/g, ' ').trim().slice(0, G.MAX_QUESTION), id = askId(message);
  const { meetAsk, aiKeys = {}, meetSelfName = '' } = await chrome.storage.local.get({ meetAsk: true, aiKeys: {}, meetSelfName: '' });
  let call = await S.get('calls', message.callId);
  if (!question || meetAsk === false || !aiKeys.gateway || !call || call.status !== 'recording') return { ok: false, error: !aiKeys.gateway ? 'Add your AI key in Calls settings first.' : 'This call is not being recorded.' };
  const types = await playbooks(), type = P.find(types, call.coach?.type);
  const asked = await updateCall(message.callId, c => ({ asks: [...(c.asks || []), { id, t: Date.now() - c.startedAt, q: question, pending: true }].slice(-ASKS_KEPT) }));
  if (asked) { call = asked; pushCoach(asked, types).catch(() => {}); }
  // The part the Meet page just sent (what was said seconds ago) is transcribed before the answer.
  await caughtUp(message.callId, CATCH_UP_MS);
  call = await S.get('calls', message.callId);
  if (!call) return { ok: false, error: 'This call is not being recorded.' }; // discarded meanwhile: its words go nowhere
  if (meetSelfName && !call.selfName) call = { ...call, selfName: meetSelfName };
  let answer = '', why = NO_ANSWER;
  try {
   const response = await fetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
    method: 'POST', headers: { authorization: 'Bearer ' + aiKeys.gateway, 'content-type': 'application/json' },
    body: JSON.stringify(G.ask({ ...call, asks: (call.asks || []).filter(a => a.a) }, T, question, { playbook: type ? P.forModel([type]) : '', history: await recentCalls(call.id, 8) }))
   });
   const data = await response.json().catch(() => null), choice = data?.choices?.[0];
   if (response.ok) answer = G.answerOf(choice?.message?.content);
   // Says why, so a failure is never a mystery: the AI service's own error, or an answer cut off or empty.
   if (!response.ok) why = `The AI service said no (${response.status}${data?.error?.message ? ': ' + String(data.error.message).slice(0, 120) : ''}). Try again.`;
   else if (!answer) why = choice?.finish_reason === 'length' ? 'The AI ran out of room before answering. Try again.' : 'The AI sent back an empty answer. Try again.';
  } catch { why = 'Could not reach the AI service. Check the internet connection and try again.'; }
  if (!answer) console.warn('[Call Coach] question not answered:', why);
  const updated = await updateCall(message.callId, c => ({ asks: (c.asks || []).map(a => { if (a.id !== id) return a; const { pending, ...rest } = a; return answer ? { ...rest, a: answer } : { ...rest, error: why }; }) }));
  await pushCoach(updated, types);
  return { ok: !!answer, ...(!answer && { error: why }), state: updated ? await coachState(updated, types) : null };
 }
 // Closing an answer on the panel (or the question still waiting for one): it stays with the call, marked as closed.
 async function coachAskClose(message) {
  const updated = await updateCall(message.callId, c => ({ asks: (c.asks || []).map((a, i, all) => ((message.id ? a.id === message.id : i === all.length - 1) ? { ...a, closed: true } : a)) }));
  await pushCoach(updated);
  return { ok: !!updated, state: updated ? await coachState(updated, await playbooks()) : null };
 }

 async function end(callId, why, log) {
  const ended = await serial('data', callId, async () => {
   const call = await S.get('calls', callId);
   if (!call || call.status !== 'recording') return false;
   for (const part of await S.parts(callId)) if (!part.done) await S.put('parts', { ...part, done: true });
   const endedAt = call.lastAudioAt || Date.now();
   const updated = { ...call, ...closeMissed(call, endedAt - call.startedAt), ...noted(call, [...(log || []), [nowIn(call), 'recording over: ' + why]]), status: 'transcribing', endedAt, progress: { partsDone: 0, partsTotal: 0 } };
   await S.put('calls', updated);
   announce(updated);
   return true;
  });
  if (ended) { saveShots(callId).catch(() => {}); await process(callId); }
 }

 // A call still marked recording but with no audio for a while lost its tab (it crashed, or the browser did). When the
 // browser has just started nothing can be recording, however recent the audio is.
 async function sweep(started = false) {
  for (const call of await S.listCalls()) {
   if (call.status === 'recording' && (started || Date.now() - (call.lastAudioAt || call.startedAt) > STALE_MS)) await end(call.id, started ? 'the browser was closed' : 'no sound arrived for a while');
   else if (call.status === 'transcribing') process(call.id);
  }
 }

 async function piece(message) {
  const { callId, track, seg, n, startMs, voicedMs, final, mime, data, micSeconds, speech, people, selfName, log } = message;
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
   await S.put('calls', { ...call, ...noted(call, log), people: joined, ...(self && { selfName: self }), lastAudioAt: call.status === 'recording' ? Date.now() : call.lastAudioAt, micSeconds: mic.length ? [...new Set([...(call.micSeconds || []), ...mic])] : call.micSeconds, speech: talked });
   return true;
  });
  if (stored && final && track === 'part') process(callId);
  // Every 30 seconds of the call: the panel on the Meet page gets the new talk time.
  if (stored && track === 'part') S.get('calls', callId).then(call => pushCoach(call)).catch(() => {});
 }

 const handlers = {
  async meetStart(message, sender) {
   const { meetRecord, meetSkipped = {}, aiKeys = {}, meetSelfName = '' } = await chrome.storage.local.get({ meetRecord: false, meetSkipped: {}, aiKeys: {}, meetSelfName: '' });
   if (!meetRecord || !aiKeys.gateway) return { ok: false };
   const code = String(message.code || '');
   if (code && Date.now() - (meetSkipped[code] || 0) < SKIP_MS) return { ok: false, skipped: true };
   const inTab = async callId => { try { await chrome.storage.session.set({ [TAB + sender.tab?.id]: callId }); } catch { /* the recording goes on without it */ } };
   // Rejoining the same meeting soon after (browser closed by mistake, page reloaded, dropped connection)
   // continues the same call: new audio is added after the old and one transcript covers both.
   const previous = code && (await S.listCalls()).find(c => c.code === code && Date.now() - (c.lastAudioAt || c.startedAt) < RESUME_MS);
   if (previous) {
    const all = await S.parts(previous.id);
    const seg = Math.max(-1, ...all.filter(p => p.track === 'part').map(p => p.seg)) + 1;
    const session = Math.max(-1, ...all.filter(p => p.track === 'full').map(p => p.seg)) + 1;
    end(previous.id, 'joined again').catch(() => {}); // closes off parts that never got their last piece; queued before the update below
    const resumed = await updateCall(previous.id, c => ({ ...closeMissed(c, (c.lastAudioAt || Date.now()) - c.startedAt), status: 'recording', tabId: sender.tab?.id, endedAt: null, progress: null, resumes: (previous.resumes || 0) + 1, coachHidden: false, handed: '' }));
    if (resumed) { await inTab(previous.id); return { ok: true, callId: previous.id, seg, session, offsetMs: Date.now() - previous.startedAt, resumed: true }; }
   }
   sweep().catch(() => {});
   // Call Coach starts with what your agents prepared for this call. Without a prep, with the kind of call its title
   // points to, or none: the AI guesses it from the conversation.
   const types = await playbooks(), prep = await A.prepFor(code), hinted = P.guess(types, message.title);
   const coach = prep ? prepared(prep, types) : coachFor(hinted || P.generic(types), hinted ? 'title' : 'default');
   const call = { id: crypto.randomUUID(), title: String(message.title || '').slice(0, 200), code, tabId: sender.tab?.id, startedAt: Date.now(), status: 'recording', micSeconds: [], coach, playbook: coach.type, ...(meetSelfName && { selfName: String(meetSelfName) }) };
   await S.put('calls', call);
   await inTab(call.id);
   announce(call);
   return { ok: true, callId: call.id, seg: 0, session: 0, offsetMs: 0 };
  },
  // Deleting the recording holds for that meeting for a while, even after a reload, until you choose "Record from now".
  async meetSkip(message) {
   const code = String(message.code || '');
   if (!code) return { ok: false };
   const { meetSkipped = {} } = await chrome.storage.local.get({ meetSkipped: {} });
   for (const [key, at] of Object.entries(meetSkipped)) if (Date.now() - at > SKIP_MS) delete meetSkipped[key];
   if (message.undo) delete meetSkipped[code]; else meetSkipped[code] = Date.now();
   await chrome.storage.local.set({ meetSkipped });
   return { ok: true };
  },
  async meetPiece(message) { await piece(message); return { ok: true }; },
  async meetShot(message, sender) { return shot(message, sender); },
  async meetEnd(message) { end(message.callId, 'you left the call', message.log).catch(() => {}); return { ok: true }; },
  // Something for the call report that should not wait for the next piece of sound.
  async meetLog(message) { return { ok: !!(await updateCall(message.callId, c => ({ ...noted(c, message.lines), ...missed(c, message.missing) }))) }; },
  // The report of a call, or of the last one that has any, as text to copy.
  async callReport(message) {
   const call = (await S.listCalls()).find(c => (message.callId ? c.id === message.callId : c.log?.length));
   return call ? { ok: true, text: T.report(call), title: T.titleOf(call) } : { ok: false };
  },
  // The page where you join a call asks what is prepared for it.
  async meetPrep(message) {
   const prep = await A.prepFor(String(message.code || ''));
   return { ok: true, prep: prep && { title: prep.title, goal: prep.goal, questions: prep.questions, remember: prep.remember } };
  },
  async meetCoachGet(message) { const call = await S.get('calls', message.callId); return call ? { ok: true, state: await coachState(call, await playbooks()) } : { ok: false }; },
  async meetCoachSet(message) { return coachSet(message); },
  async meetCoachAsk(message) { return message.close ? coachAskClose(message) : coachAsk(message); },
  // Rating a suggestion afterwards, on the Calls page.
  async callRate(message) {
   const updated = await updateCall(message.callId, c => ({ suggestions: (c.suggestions || []).map((s, i) => (i === message.i ? rated(s, message) : s)) }));
   return { ok: !!updated };
  },
  async meetDiscard(message) { await S.removeCall(message.callId); badge(); return { ok: true }; },
  async openCall(message) { await chrome.tabs.create({ url: chrome.runtime.getURL('calls.html' + (message.callId ? '#' + message.callId : '')) }); return { ok: true }; },
  async callsList(message) {
   await sweep();
   // Calls from before your name was known still leave you out of their names.
   const { meetSelfName = '' } = await chrome.storage.local.get({ meetSelfName: '' });
   const calls = (await S.listCalls()).map(c => (meetSelfName && !c.selfName ? { ...c, selfName: meetSelfName } : c));
   const extra = c => ({ live: progressOf(c), label: T.titleOf(c), with: T.withWhom(c) });
   // The popup asks often and only lists the calls: without their transcripts, which are megabytes after a few months.
   return { ok: true, calls: calls.map(c => (message.brief ? { id: c.id, title: c.title, status: c.status, seen: c.seen, startedAt: c.startedAt, endedAt: c.endedAt, ...extra(c) } : { ...c, ...extra(c) })) };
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
  // Deleted for good: also the copy still waiting in the agents' inbox. What an agent already filed is not touched.
  async callDelete(message) {
   const call = await S.get('calls', message.callId);
   await S.removeCall(message.callId); badge();
   if (call?.handed) await A.helper({ action: 'calls-forget', name: call.handed });
   return { ok: true };
  }
 };

 chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const handler = handlers[message?.type];
  if (!handler || (message.type.startsWith('meet') && !sender.tab)) return;
  handler(message, sender).then(respond, error => respond({ ok: false, error: error.message }));
  return true;
 });
 chrome.tabs.onRemoved.addListener(async tabId => {
  for (const call of await S.listCalls()) if (call.status === 'recording' && call.tabId === tabId) await end(call.id, 'its tab was closed');
 });
 // The call's tab went to another page or was reloaded: what recorded it is gone, so the call is over (joining the same
 // meeting again soon goes on with it). This runs for every page you open, and the calls are heavy to read, so which tab
 // has one is kept apart.
 chrome.webNavigation.onCommitted.addListener(async ({ tabId, frameId, documentLifecycle }) => {
  if (frameId !== 0 || documentLifecycle === 'prerender') return;
  const key = TAB + tabId, { [key]: callId } = await chrome.storage.session.get(key);
  if (!callId) return;
  await chrome.storage.session.remove(key);
  if ((await S.get('calls', callId))?.tabId === tabId) await end(callId, 'its tab was reloaded or went to another page'); // it may go on in another tab
 });
 chrome.notifications?.onClicked.addListener(id => {
  if (!id.startsWith('call:')) return;
  chrome.tabs.create({ url: chrome.runtime.getURL('calls.html#' + id.slice(5)) });
  chrome.notifications.clear(id);
 });
 chrome.runtime.onStartup.addListener(() => { sweep(true).catch(() => {}); handOverAll().catch(() => {}); });
 chrome.runtime.onInstalled?.addListener(async () => {
  sweep().catch(() => {}); // a transcript cut short by an update goes on
  for (const call of await S.listCalls()) await dropLiveAudio(call.id).catch(() => {}); // calls from before 3.57.0
  handOverAll().catch(() => {});
  if (await A.on()) A.helper({ action: 'calls-setup', readme: A.readme() }); // the instructions of this version
 });
 // The switch turned on: today's calls go to the inbox at once.
 chrome.storage.onChanged?.addListener((changes, area) => { if (area === 'local' && changes.meetAgents?.newValue === true) handOverAll().catch(() => {}); });
 badge();
 // A transcript cut short because the browser stopped this background goes on by itself, without opening the popup.
 S.listCalls().then(calls => { for (const call of calls) if (call.status === 'transcribing') process(call.id); }).catch(() => {});
 globalThis.SuperChromeCallsBackground = { badge, handlers, process, end, sweep, progressOf, saveShots, folderOf, suggest, playbooks, coachState, dropLiveAudio, handOver, handOverAll };
})();
