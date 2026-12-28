(() => {
 const S = globalThis.SuperChromeCalls, T = globalThis.SuperChromeCallText;
 const list = document.getElementById('list'), detail = document.getElementById('detail');
 const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children.filter(c => c != null)); return node; };
 // Transcripts: the list of recorded calls by day, and the call you picked. calls-app.js owns the rest of the page.
 const PAGE = 50; // turns shown at first; the rest come on request (most people download or copy the transcript)
 const hour = ms => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
 const minutes = call => call.endedAt ? Math.max(1, Math.round((call.endedAt - call.startedAt) / 60000)) + ' min' : '';
 // The time on the clock when something was said, with how far into the call as a tooltip.
 const at = (call, t) => { const time = el('time', { textContent: hour(call.startedAt + t), title: T.clock(t) + ' into the call' }); time.dateTime = new Date(call.startedAt + t).toISOString(); return time; };
 function dayOf(ms) {
  const day = new Date(ms), today = new Date(), yesterday = new Date(Date.now() - 86400000);
  if (day.toDateString() === today.toDateString()) return 'Today';
  if (day.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return day.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', ...(day.getFullYear() !== today.getFullYear() && { year: 'numeric' }) });
 }
 const send = message => chrome.runtime.sendMessage(message);
 // The address names a call (#<id>) or one of the page's views.
 const callInHash = () => { const hash = location.hash.slice(1); return /^(transcripts|playbooks|settings)?$/.test(hash) ? '' : hash; };
 let calls = [], selected = callInHash(), editing = '';
 const shown = new Map(); // call id: how many turns are on screen

 function save(blob, name) {
  const url = URL.createObjectURL(blob), a = el('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
 }
 const fileName = call => (new Date(call.startedAt).toISOString().slice(0, 16).replace('T', ' ').replace(':', '-') + ' ' + T.titleOf(call)).replace(/[\\/:*?"<>|]+/g, ' ').trim();

 function pillFor(call) {
  if (call.status === 'recording') return el('span', { className: 'badge rec', textContent: 'Recording' });
  if (call.status === 'transcribing') return el('span', { className: 'badge', textContent: `Transcribing ${call.live?.percent ?? 0}%` });
  if (call.status === 'error') return el('span', { className: 'badge error', textContent: 'Needs attention' });
  return call.seen ? null : el('span', { className: 'badge new', textContent: 'New' });
 }

 function renderList() {
  list.textContent = '';
  list.closest('.two').toggleAttribute('data-empty', !calls.length);
  let day = '';
  for (const call of calls) {
   if (dayOf(call.startedAt) !== day) { day = dayOf(call.startedAt); list.append(el('li', { className: 'day', textContent: day })); }
   const button = el('button', { type: 'button' }, el('strong', {}, T.titleOf(call), pillFor(call)), el('small', { textContent: [hour(call.startedAt), minutes(call), T.withWhom(call)].filter(Boolean).join(', ') }));
   if (call.id === selected) button.setAttribute('aria-current', 'true');
   button.addEventListener('click', () => { selected = call.id; history.replaceState(null, '', '#' + call.id); paint(true); });
   list.append(el('li', {}, button));
  }
 }

 // Each speaker keeps a color; your own speaker is always the first color.
 function speakerOrder(call) {
  const order = [...new Set((call.turns || []).map(t => t.speaker))];
  const isYou = id => call.you ? id === call.you : T.nameOf(call, id) === 'You';
  return order.sort((a, b) => isYou(b) - isYou(a));
 }

 function speakerChips(call) {
  const order = speakerOrder(call);
  if (!order.length) return null;
  const box = el('div', { className: 'speakers' }, el('span', { className: 'hint', textContent: call.final ? 'Speakers. Click a name to rename it.' : 'Names per speaker come when the call ends.' }));
  order.forEach((speaker, i) => {
   const name = T.nameOf(call, speaker);
   if (editing === speaker) {
    const input = el('input', { value: call.names?.[speaker] || name, ariaLabel: 'Speaker name', maxLength: 60 });
    const done = async () => { editing = ''; await send({ type: 'callRename', callId: call.id, speaker, name: input.value }); refresh(true); };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') done(); if (e.key === 'Escape') { editing = ''; paint(true); } });
    input.addEventListener('blur', done);
    box.append(el('span', { className: 'chip c' + (i % 6) }, input));
    setTimeout(() => { input.focus(); input.select(); });
   } else {
    const chip = el('button', { className: 'chip c' + (i % 6), type: 'button', textContent: name, disabled: !call.final, title: call.final ? 'Rename' : '' });
    chip.addEventListener('click', () => { editing = speaker; paint(true); });
    box.append(chip);
   }
  });
  return box;
 }

 // Call Coach after the call: what it worked out the call was about (older calls: what you said), the kind of call, what the checklist covered and who promised what.
 function coachSummary(call) {
  const coach = call.coach || {}, items = coach.items || [], followups = coach.followups || [], talk = T.talk(call);
  if (!items.length && !followups.length && talk?.share == null && !coach.purpose && !coach.about && !coach.prep) return null;
  const done = items.filter(i => i.done).length, counted = items.filter(i => !i.skipped).length;
  const box = el('section', { className: 'coach' }, el('h3', {}, 'Call Coach', items.length ? el('span', { className: 'badge', textContent: coach.type }) : null, items.length ? el('span', { className: 'coach-count', textContent: `${done} of ${counted} covered` }) : null));
  if (coach.prep?.goal) box.append(el('p', { className: 'coach-purpose' }, el('b', { textContent: 'Goal: ' }), coach.prep.goal));
  if ((coach.about || coach.purpose) && coach.about !== coach.prep?.goal) box.append(el('p', { className: 'coach-purpose' }, el('b', { textContent: 'About this call: ' }), coach.about || coach.purpose));
  // Talk time, like the meter during the call: your share, your longest stretch without a break, your questions.
  if (talk?.share != null) {
   const asked = T.questions(call);
   box.append(el('p', { className: 'coach-talk', textContent: [`You talked ${talk.share}% of the call`, talk.longest >= 30 ? `longest stretch ${T.clock(talk.longest * 1000)}` : '', `${asked} ${asked === 1 ? 'question' : 'questions'} asked`].filter(Boolean).join(' · ') }));
  }
  if (items.length) {
   const stages = el('div', { className: 'coach-stages' });
   for (const stage of new Set(items.map(i => i.stage))) {
    const list = el('ul');
    for (const item of items.filter(i => i.stage === stage)) list.append(el('li', { className: item.skipped ? 'skipped' : item.done ? 'done' : 'open', title: item.skipped ? 'Not needed in this call (you skipped it)' : item.done ? (item.by === 'ai' ? 'Ticked by AI' : 'Ticked by you') + (item.t != null ? ' at ' + hour(call.startedAt + item.t) : '') : item.rejected ? 'Not covered (you removed the tick AI had set)' : 'Not covered' }, el('i', { textContent: item.skipped ? '–' : item.done ? '✓' : '' }), item.text));
    stages.append(el('div', {}, el('h4', { textContent: stage }), list));
   }
   box.append(stages);
  }
  if (followups.length) {
   const list = el('ul', { className: 'coach-follow' });
   for (const f of followups) list.append(el('li', {}, el('b', { textContent: f.who }), el('span', { textContent: f.what }), el('em', { className: f.when ? '' : 'none', textContent: f.when || 'no date' })));
   box.append(el('h4', { textContent: 'Follow-ups' }), list);
  }
  return box;
 }

 async function renderDetail() {
  const call = calls.find(c => c.id === selected);
  detail.textContent = '';
  if (!call) { detail.append(calls.length ? el('p', { className: 'empty', textContent: 'Pick a call to read its transcript.' }) : el('div', {}, el('h2', { textContent: 'No calls yet' }), el('p', { className: 'empty', textContent: 'Join a Google Meet call. Its transcript shows here when the call ends.' }))); return; }
  if ((call.status === 'ready' || call.status === 'error') && !call.seen) send({ type: 'callsSeen' });
  const turns = call.turns || [];
  const download = el('button', { className: 'action primary', type: 'button', textContent: 'Download transcript (.txt)', disabled: !turns.length });
  download.addEventListener('click', () => save(new Blob([T.toText(call)], { type: 'text/plain;charset=utf-8' }), fileName(call) + '.txt'));
  const copy = el('button', { className: 'action', type: 'button', textContent: 'Copy transcript', disabled: !turns.length });
  copy.addEventListener('click', async () => { await navigator.clipboard.writeText(T.toText(call)); copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy transcript'; }, 1500); });
  const retry = call.status === 'error' ? el('button', { className: 'action', type: 'button', textContent: 'Try again' }) : null;
  retry?.addEventListener('click', async () => { retry.disabled = true; await send({ type: 'callRetry', callId: call.id }); refresh(true); });
  const remove = el('button', { className: 'action', type: 'button', textContent: 'Delete call' });
  remove.addEventListener('click', async () => {
   if (remove.dataset.confirm !== 'true') { remove.dataset.confirm = 'true'; remove.textContent = 'Delete transcript and audio for good'; return; }
   await send({ type: 'callDelete', callId: call.id }); selected = ''; history.replaceState(null, '', '#'); refresh(true);
  });
  const range = hour(call.startedAt) + (call.endedAt ? ' to ' + hour(call.endedAt) : '');
  detail.append(el('h2', { textContent: T.titleOf(call) }), el('span', { className: 'meta', textContent: [new Date(call.startedAt).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }), range, minutes(call), T.withWhom(call) && 'with ' + T.withWhom(call)].filter(Boolean).join(', ') }));

  // Where it stands, in one line (and a bar while transcribing).
  if (call.status !== 'ready') {
   const state = el('div', { className: 'state ' + call.status });
   if (call.status === 'recording') state.append(el('strong', { textContent: 'Recording now' }), el('p', { textContent: 'Every minute the text below grows. The final transcript, with each speaker told apart, is made when the call ends.' }));
   if (call.status === 'transcribing') {
    const fill = el('i'); fill.style.width = (call.live?.percent ?? 0) + '%';
    state.append(el('strong', { textContent: `Transcribing · ${call.live?.percent ?? 0}%` }), el('div', { className: 'track' }, fill), el('p', { textContent: call.live?.waiting ? 'Your internet connection dropped. SuperChrome keeps trying.' : call.live?.etaMs > 4000 ? `About ${Math.max(1, Math.round(call.live.etaMs / 10000) * 10)} seconds left.` : 'Almost done…' }));
   }
   if (call.status === 'error') state.append(el('strong', { textContent: 'Needs attention' }), el('p', { textContent: (call.error || 'Part of the call could not be transcribed.') + (turns.length ? ' Below is what was transcribed during the call.' : '') }));
   detail.append(state);
  }
  if (T.missingText(call)) detail.append(el('div', { className: 'state error' }, el('strong', { textContent: 'The others are missing from part of this call' }), el('p', { textContent: `Only you were recorded ${T.missingText(call)}. The call report at the end says what happened.` })));
  detail.append(...[el('div', { className: 'actions' }, download, copy, retry, remove), coachSummary(call), speakerChips(call)].filter(Boolean));

  // Screenshots and suggestions sit in the transcript at the moment they came.
  const shots = [...(await S.shots(call.id)), ...(call.suggestions || []).map((s, i) => ({ ...s, i, hint: true }))].sort((a, b) => a.t - b.t);
  const KIND = { ask: 'Ask', clarify: 'Clarify', mention: 'Mention', confirm: 'Confirm' };
  // Each suggestion can be rated here too, with a note on why. The ratings are what the suggestions learn from.
  const TITLES = { 'Used it': 'I asked or said this', Good: 'Right for that moment, even if I did not use it', 'Good, not here': 'A good question, but not for this call: it did not fit what the call was about', 'Not useful': 'Wrong, late, obvious or beside the point' };
  const rating = s => {
   const row = el('div', { className: 'rate' });
   const choices = [['Used it', () => s.used === true, () => ({ used: s.used === true ? null : true })], ['Good', () => s.rating === 'good', () => ({ rating: s.rating === 'good' ? null : 'good' })], ['Good, not here', () => s.rating === 'misfit', () => ({ rating: s.rating === 'misfit' ? null : 'misfit' })], ['Not useful', () => s.rating === 'bad', () => ({ rating: s.rating === 'bad' ? null : 'bad' })]];
   const buttons = choices.map(([label, on, change]) => {
    const button = el('button', { type: 'button', textContent: label, title: TITLES[label] || '' });
    button.addEventListener('click', async () => { const next = change(); Object.assign(s, next); paintRate(); await send({ type: 'callRate', callId: call.id, i: s.i, ...next }); });
    return button;
   });
   const paintRate = () => buttons.forEach((button, n) => button.setAttribute('aria-pressed', String(choices[n][1]())));
   const note = el('input', { value: s.note || '', placeholder: 'Why? (optional)', maxLength: 300 });
   note.setAttribute('aria-label', 'Note about this suggestion');
   note.addEventListener('change', () => send({ type: 'callRate', callId: call.id, i: s.i, note: note.value }));
   paintRate(); row.append(...buttons, note);
   return row;
  };
  const hint = s => el('div', { className: 'hint-line' }, el('span', { className: 'hint-kind', textContent: s.mine ? `Your question, shown at ${hour(call.startedAt + s.t)}` : `${KIND[s.kind] || 'Suggestion'}, suggested at ${hour(call.startedAt + s.t)}` }), el('strong', { textContent: s.text }), s.why ? el('small', { textContent: s.why }) : null, rating(s));
  // A screenshot is a small picture in the flow; a click opens it full size.
  const picture = shot => {
   if (shot.hint) return hint(shot);
   const url = URL.createObjectURL(shot.blob);
   return el('figure', { className: 'shot' }, at(call, shot.t), el('span', { textContent: 'Screenshot' }), el('a', { href: url, target: '_blank', title: 'Open full size' }, el('img', { src: url, alt: `Screenshot of the call at ${hour(call.startedAt + shot.t)}`, loading: 'lazy' })));
  };
  let nextShot = 0;
  const order = speakerOrder(call), count = Math.min(turns.length, shown.get(call.id) || PAGE);
  for (const [i, turn] of turns.slice(0, count).entries()) {
   while (nextShot < shots.length && shots[nextShot].t <= turn.t) detail.append(picture(shots[nextShot++]));
   const gap = i ? T.gapBefore(turns, i) : 0;
   if (gap) detail.append(el('div', { className: 'gap', textContent: T.gapLabel(gap) }));
   detail.append(el('div', { className: 'turn' }, at(call, turn.t), el('b', { className: 'c' + (order.indexOf(turn.speaker) % 6), textContent: T.nameOf(call, turn.speaker) }), el('p', { textContent: turn.text })));
  }
  if (count < turns.length) {
   // The rest of the call: more of it, or all of it.
   const left = turns.length - count, step = Math.min(left, 100);
   const more = el('button', { className: 'action', type: 'button', textContent: left > step ? `Show ${step} more` : `Show the last ${left}` });
   // Redrawing must not move the page under the reader.
   const grow = async to => { const y = scrollY; shown.set(call.id, to); await paint(true); scrollTo(0, y); };
   more.addEventListener('click', () => grow(count + step));
   const all = left > step ? el('button', { className: 'action', type: 'button', textContent: 'Show the whole call' }) : null;
   all?.addEventListener('click', () => grow(turns.length));
   detail.append(el('div', { className: 'more' }, more, all, el('span', { className: 'small', textContent: `${count} of ${turns.length} turns shown, up to ${hour(call.startedAt + turns[count - 1].t)}. Download and Copy always give the whole call.` })));
  } else while (nextShot < shots.length) detail.append(picture(shots[nextShot++]));
  if (!turns.length && call.status === 'ready') detail.append(el('p', { className: 'empty', textContent: 'No speech was found in this recording.' }));

  // Audio is kept: one recording per session of the call, to listen back or download.
  const sessions = (await S.parts(call.id)).filter(p => p.track === 'full');
  if (sessions.length && call.status !== 'recording') detail.append(audioOf(call, sessions));
  if (call.log?.length) detail.append(reportOf(call));
 }

 // How the recording went, to copy and send to whoever has to find out why something is missing.
 function reportOf(call) {
  const copy = el('button', { className: 'action', type: 'button', textContent: 'Copy report' });
  copy.addEventListener('click', async () => { await navigator.clipboard.writeText(T.report(call)); copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy report'; }, 1500); });
  return el('details', { className: 'report' }, el('summary', { textContent: 'Call report' }), el('p', { className: 'small', textContent: 'How SuperChrome recorded this call, to find out why something is missing. It has no names and nothing that was said, so you can send it to whoever helps you.' }), copy, el('pre', { textContent: T.report(call) }));
 }
 function audioOf(call, sessions) {
  const audio = el('details', {}, el('summary', { textContent: 'Audio' }));
  for (const session of sessions) {
   const play = el('button', { className: 'action', type: 'button', textContent: sessions.length > 1 ? `Load audio from ${T.clock(session.startMs)}` : 'Load audio' });
   play.addEventListener('click', async () => {
    const blob = await S.audio(call.id, 'full', session.seg);
    if (!blob) { play.textContent = 'No audio'; return; }
    const keep = el('button', { className: 'action', type: 'button', textContent: 'Download audio' });
    keep.addEventListener('click', () => save(blob, `${fileName(call)}${sessions.length > 1 ? ' ' + T.clock(session.startMs).replace(/:/g, '-') : ''}.webm`));
    play.replaceWith(el('audio', { controls: true, src: URL.createObjectURL(blob) }), keep);
   });
   audio.append(el('div', { className: 'part' }, play));
  }
  return audio;
 }

 let painted = '';
 async function paint(force) {
  const call = calls.find(c => c.id === selected);
  const signature = JSON.stringify(calls.map(c => [c.id, c.status, c.seen, c.live?.percent, c.turns?.length, c.turns?.at(-1)?.text?.length, c.names, c.final, c.shotCount, c.people, c.suggestions?.length, c.coach, c.missing])) + selected + editing;
  if (!force && signature === painted) return;
  painted = signature;
  renderList(); await renderDetail();
  void call;
 }
 async function refresh(force) {
  if (editing && !force) return; // don't redraw under the cursor while renaming
  const reply = await send({ type: 'callsList' });
  calls = reply?.calls || [];
  if (!selected && calls[0]) selected = calls[0].id;
  await paint(force);
 }
 addEventListener('hashchange', () => { const call = callInHash(); if (call && call !== selected) { selected = call; refresh(true); } });
 chrome.runtime.onMessage.addListener(message => { if (message?.type === 'meetProgress') refresh(); });
 refresh(true);
 setInterval(() => { if (calls.some(c => c.status === 'recording' || c.status === 'transcribing')) refresh(); }, 2000);
})();
