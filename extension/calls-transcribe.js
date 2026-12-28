(() => {
 if (globalThis.SuperChromeCallText) return;
 // Turns diarized transcription results into one readable transcript with named speakers.

 // Transcription models invent these on silence or noise. They are never real speech in a call.
 const JUNK = /amara\.org|subt[ií]tulos (realizados|por|hechos)|gracias por ver|thanks for watching|thank you for watching|suscr[ií]bete|subscribe to (my|the) channel/i;
 const norm = text => text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9ñ ]+/g, ' ').replace(/\s+/g, ' ').trim();

 // ElevenLabs (through Vercel AI Gateway) returns every word with its time and speaker.
 // Words become lines: a new line when the speaker changes, after a long pause, or at a sentence end.
 // prefix keeps speaker ids from different recordings apart (each recording numbers its speakers from 0).
 function linesFrom(result, offsetMs, prefix = '') {
  const words = result?.providerMetadata?.elevenlabs?.words;
  const items = Array.isArray(words) && words.length
   ? words.map(w => ({ text: String(w.text || ''), start: w.start ?? 0, end: w.end ?? w.start ?? 0, spacing: w.type === 'spacing', speaker: w.speaker_id || 'speaker_0' }))
   : (result?.segments || []).map(s => ({ text: String(s.text || ''), start: s.startSecond ?? s.start ?? 0, end: s.endSecond ?? s.end ?? 0, spacing: !String(s.text || '').trim(), speaker: 'speaker_0' }));
  const lines = [];
  let current = null;
  const close = () => { if (current && current.text.trim() && !JUNK.test(current.text)) lines.push({ ...current, text: current.text.trim() }); current = null; };
  for (const w of items) {
   if (w.spacing) { if (current) current.text += ' '; continue; }
   const pause = current ? w.start - current.endSec : 0;
   if (current && (w.speaker !== current.rawSpeaker || pause > 1.5 || (/[.?!…]$/.test(current.text.trim()) && pause > 0.6) || current.text.length > 400)) close();
   if (!current) current = { rawSpeaker: w.speaker, speaker: prefix + w.speaker, t: Math.round(offsetMs + w.start * 1000), text: '', endSec: w.end };
   current.text += (current.text && !current.text.endsWith(' ') ? ' ' : '') + w.text.trim();
   current.endSec = w.end;
   current.end = Math.round(offsetMs + w.end * 1000);
  }
  close();
  return lines.map(({ rawSpeaker, endSec, ...line }) => ({ ...line, end: line.end ?? line.t }));
 }

 // Drop runs where the same sentence repeats three or more times in a row (a model loop), keeping the first.
 function dropLoops(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
   const key = norm(lines[i].text);
   let run = 1;
   while (i + run < lines.length && lines[i + run].speaker === lines[i].speaker && norm(lines[i + run].text) === key) run++;
   out.push(lines[i]);
   if (run >= 3 && key.split(' ').length >= 2) i += run - 1;
  }
  return out;
 }

 // Back-to-back lines from the same speaker join into one turn.
 function merge(lines) {
  const turns = [];
  for (const line of dropLoops([...lines].sort((a, b) => a.t - b.t))) {
   const last = turns.at(-1);
   if (last && last.speaker === line.speaker && line.t - last.end < 12000) { last.text += ' ' + line.text; last.end = Math.max(last.end, line.end); }
   else turns.push({ ...line });
  }
  return turns;
 }

 // Which speaker is you: the one who talks while your microphone is active.
 // micSeconds holds the call seconds (from the start of the call) where your microphone heard speech.
 const secondsOf = line => { const out = []; for (let sec = Math.floor(line.t / 1000); sec <= Math.floor(line.end / 1000); sec++) out.push(sec); return out; };
 function findYou(lines, micSeconds) {
  const mic = new Set(micSeconds || []), stats = new Map();
  for (const line of lines) {
   const s = stats.get(line.speaker) || { total: 0, onMic: 0 };
   for (const sec of secondsOf(line)) { s.total++; if (mic.has(sec)) s.onMic++; }
   stats.set(line.speaker, s);
  }
  let you = null, best = 0.5;
  for (const [id, s] of stats) { const ratio = s.onMic / Math.max(1, s.total); if (s.total >= 5 && ratio > best) { best = ratio; you = id; } }
  return you;
 }

 // Real names: speech holds, per participant name, the call seconds where Meet showed them talking.
 // Each speaker gets the name that talked most during their lines, if it covers enough of them. A name is
 // used once per recording (ids "s0:speaker_1", "p3:speaker_0"… are numbered per recording).
 // The rest: "You" for your microphone's speaker, then "Speaker 1", "Speaker 2"… (or fallback) in order of appearance.
 function nameSpeakers(lines, micSeconds, speech, fallback) {
  const you = findYou(lines, micSeconds), talk = Object.entries(speech || {}).map(([name, secs]) => [name, new Set(secs)]);
  const stats = new Map();
  for (const line of lines) {
   const s = stats.get(line.speaker) || { total: 0, first: line.t, hits: new Map() };
   for (const sec of secondsOf(line)) { s.total++; for (const [name, secs] of talk) if (secs.has(sec)) s.hits.set(name, (s.hits.get(name) || 0) + 1); }
   stats.set(line.speaker, s);
  }
  const candidates = [];
  for (const [id, s] of stats) for (const [name, hits] of s.hits) if (hits >= 3 && hits / s.total >= 0.3) candidates.push({ id, name, score: hits / s.total, hits });
  candidates.sort((a, b) => b.score - a.score || b.hits - a.hits);
  const names = {}, used = new Set(), group = id => id.split(':')[0];
  for (const c of candidates) if (!names[c.id] && !used.has(group(c.id) + '|' + c.name)) { names[c.id] = c.name; used.add(group(c.id) + '|' + c.name); }
  let n = 0;
  for (const [id] of [...stats].sort((a, b) => a[1].first - b[1].first)) if (!names[id]) names[id] = id === you ? 'You' : fallback || `Speaker ${++n}`;
  return names;
 }

 // ---- call names: who was in the call ----------------------------------------------------------
 const NOT_A_NAME = /^(you|other speaker|speaker( \d+)?|devices)$/i; // "devices" was an icon read as a name in older calls
 // You: the name you were given before, the name your speaker matched, or the tile that talked with your microphone.
 function selfOf(call) {
  if (call.selfName) return call.selfName;
  const mine = call.you && (call.names?.[call.you] || call.defaultNames?.[call.you]);
  if (mine && !NOT_A_NAME.test(mine)) return mine;
  const mic = new Set(call.micSeconds || []);
  let best = '', score = 0;
  for (const [name, secs] of Object.entries(call.speech || {})) {
   const hits = secs.filter(s => mic.has(s)).length;
   if (hits >= 3 && hits / secs.length >= 0.5 && hits > score) { best = name; score = hits; }
  }
  return best;
 }
 // Everyone else, in the order Meet showed them, from the tiles, who talked and the names you gave speakers.
 function peopleOf(call) {
  const self = selfOf(call).toLowerCase(), seen = new Set(), out = [];
  for (const raw of [...(call.people || []), ...Object.keys(call.speech || {}), ...Object.values(call.defaultNames || {}), ...Object.values(call.names || {})]) {
   const name = String(raw || '').trim();
   if (!name || NOT_A_NAME.test(name) || name.toLowerCase() === self || seen.has(name.toLowerCase())) continue;
   seen.add(name.toLowerCase()); out.push(name);
  }
  return out;
 }
 // "Patricia", "Patricia & Ana", "Patricia, Ana & Luis", "Patricia, Ana & 3 more". First names, unless two share one.
 function peopleText(call) {
  const people = peopleOf(call), firsts = people.map(n => n.split(/\s+/)[0]);
  const short = people.map((n, i) => firsts.filter(f => f === firsts[i]).length > 1 ? n : firsts[i]);
  if (short.length <= 1) return short[0] || '';
  if (short.length <= 3) return short.slice(0, -1).join(', ') + ' & ' + short.at(-1);
  return short.slice(0, 2).join(', ') + ` & ${short.length - 2} more`;
 }
 // Meet's tab title is often just "Meet" or the meeting code: then the call is named after the people in it.
 const GENERIC = /^(meet|google meet|google meet call|[a-z]{3,4}-[a-z]{4}-[a-z]{3,4})?$/i;
 const titleOf = call => {
  const title = String(call.title || '').trim();
  if (!GENERIC.test(title) && title !== call.code) return title;
  const people = peopleText(call);
  return people ? 'Call with ' + people : 'Google Meet call';
 };
 // For a call with its own title, who was in it goes next to the date instead.
 const withWhom = call => titleOf(call).startsWith('Call with ') ? '' : peopleText(call);

 const clock = ms => {
  const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : String(m).padStart(2, '0')) + ':' + String(sec).padStart(2, '0');
 };
 // A long silence usually means the call was interrupted (browser closed, reconnect) and then resumed.
 const GAP_MS = 2 * 60 * 1000;
 const gapBefore = (turns, i) => { const gap = turns[i].t - Math.max(...turns.slice(0, i).map(t => t.end)); return gap >= GAP_MS ? gap : 0; };
 const gapLabel = ms => `No speech for ${Math.round(ms / 60000)} min`;
 const nameOf = (call, speaker) => call.names?.[speaker] || call.defaultNames?.[speaker] || 'Speaker';

 // How you answered a suggestion: used, good, good but not for this call, not useful, dismissed, or nothing yet.
 const answerOf = s => [s.used === true && 'used', s.rating === 'good' && 'good', s.rating === 'misfit' && 'good, not here', s.rating === 'bad' && 'not useful', s.moot && 'answered without asking'].filter(Boolean).join(', ') || (s.used === false ? 'dismissed' : '');
 // Your own questions, when the call was prepared: how many you asked of how many. null without a prep.
 function yours(call) {
  const mine = (call.coach?.items || []).filter(i => i.mine && !i.skipped);
  return mine.length ? { asked: mine.filter(i => i.done).length, total: mine.length } : null;
 }
 // What Call Coach kept: the kind of call, what the checklist covered, who promised what, and the suggestions shown.
 function coachText(call) {
  const coach = call.coach || {}, all = (coach.items || []).filter(i => !i.mine), own = (coach.items || []).filter(i => i.mine), items = all.filter(i => !i.skipped), missed = items.filter(i => !i.done).map(i => i.text), skipped = all.filter(i => i.skipped).map(i => i.text), lines = [];
  const spoke = talk(call);
  if (spoke?.share != null) lines.push(`Talk time: you ${spoke.share}% of the call, longest stretch ${clock(spoke.longest * 1000)}, ${questions(call)} questions asked.`);
  if (coach.prep?.goal) lines.push('Goal, prepared before the call: ' + coach.prep.goal);
  if (own.length) lines.push('Questions prepared for this call:', ...own.map(i => `- ${i.text} (${i.done ? 'covered' + (i.t != null ? ' at ' + clock(i.t) : '') : 'not covered'})`));
  if (coach.about || coach.purpose) lines.push('About this call: ' + (coach.about || coach.purpose));
  if (all.length) lines.push('Kind of call: ' + coach.type, `Checklist: ${items.length - missed.length} of ${items.length} covered.` + (missed.length ? ' Not covered: ' + missed.join('; ') + '.' : '') + (skipped.length ? ' Not needed in this call: ' + skipped.join('; ') + '.' : ''));
  if (coach.followups?.length) lines.push('Follow-ups:', ...coach.followups.map(f => `- ${f.who}: ${f.what} (${f.when || 'no date'})`));
  if (call.suggestions?.length) lines.push('Suggestions shown:', ...call.suggestions.map(s => `- [${clock(s.t)}] ${s.text}${answerOf(s) ? ` (${answerOf(s)})` : ''}${s.note ? ': ' + s.note : ''}`));
  const asked = (call.asks || []).filter(a => a.a);
  if (asked.length) lines.push('Asked about the call:', ...asked.map(a => `- [${clock(a.t)}] ${a.q}: ${String(a.a).replace(/\*\*/g, '')}`));
  return lines.join('\n');
 }


 // Who talked how much: the seconds your microphone heard you or Meet showed your tile talking, against the
 // seconds Meet showed anyone else talking. Measured up to the last second heard. "recent" is the last windowS
 // seconds. A stretch is you talking without a break: pauses up to 4 s keep it going, and so does a short
 // "mm-hmm" from someone else; 3 s of someone else talking ends it. null until anyone has talked.
 const ICON_NAME = /^(devices|computer|smartphone|videocam|mic|keep|[a-z0-9]+(_[a-z0-9]+)+)$/;
 function talk(call, windowS = 600) {
  const self = call.selfName || '', you = new Set((call.micSeconds || []).filter(Number.isInteger)), others = new Set();
  for (const [name, secs] of Object.entries(call.speech || {})) {
   if (ICON_NAME.test(name) || NOT_A_NAME.test(name)) continue;
   for (const s of secs || []) if (Number.isInteger(s)) (self && name === self ? you : others).add(s);
  }
  let last = -1;
  for (const s of you) if (s > last) last = s;
  for (const s of others) if (s > last) last = s;
  if (last < 0) return null;
  const from = last - windowS, inWindow = set => { let n = 0; for (const s of set) if (s > from) n++; return n; };
  let start = null, lastYou = -1e9, theirs = 0, longest = 0;
  for (let s = 0; s <= last; s++) {
   const mine = you.has(s), them = others.has(s);
   if (mine && !them) { if (start == null || s - lastYou > 4) start = s; lastYou = s; theirs = 0; longest = Math.max(longest, lastYou - start + 1); }
   else if (them && !mine && ++theirs >= 3) start = null;
  }
  // No share while nobody else was seen talking for a minute (a call alone, or one Meet showed no tiles for).
  const share = (a, b) => (others.size >= 60 && a + b >= 30 ? Math.round((100 * a) / (a + b)) : null);
  const recentYou = inWindow(you), recentOthers = inWindow(others);
  return {
   last, you: you.size, others: others.size, share: share(you.size, others.size),
   recentYou, recentOthers, recentShare: share(recentYou, recentOthers),
   run: start != null && last - lastYou <= 4 ? lastYou - start + 1 : 0, runStart: start, longest, quiet: lastYou < 0 ? last + 1 : last - lastYou
  };
 }
 // How many questions you asked, from your lines in the transcript.
 function questions(call) {
  const self = selfOf(call);
  return (call.turns || []).filter(turn => turn.speaker === call.you || (self && nameOf(call, turn.speaker) === self)).reduce((n, turn) => n + (String(turn.text).match(/\?/g) || []).length, 0);
 }

 // When the others talked and nothing of it reached the recording (meet-recorder.js notices during the call): [from, to] in
 // the call. "from 00:45 to 12:30 and from 20:00 to 21:10", or "for the whole call".
 const missingOf = call => (call.missing || []).map(([from, to]) => [from, to ?? Math.max(from, (call.endedAt || Date.now()) - call.startedAt)]).filter(([from, to]) => to - from >= 1000);
 function missingText(call) {
  const gaps = missingOf(call), length = (call.endedAt || Date.now()) - call.startedAt;
  if (!gaps.length) return '';
  if (gaps.reduce((sum, [from, to]) => sum + to - from, 0) > length * 0.9) return 'for the whole call';
  const parts = gaps.map(([from, to]) => `from ${clock(from)} to ${clock(to)}`);
  return parts.length > 4 ? parts.slice(0, 3).join(', ') + ` and ${parts.length - 3} more times` : parts.length > 1 ? parts.slice(0, -1).join(', ') + ' and ' + parts.at(-1) : parts[0];
 }
 // The call report: how the recording went, for whoever has to find out why something is missing. It leaves out the title,
 // the names and every word of the call, so it can be sent to anyone.
 function report(call) {
  const zoom = /^\d+$/.test(String(call.code || '')), voices = new Set((call.turns || []).map(t => t.speaker)).size;
  const others = Object.entries(call.speech || {}).filter(([name]) => name !== call.selfName && !ICON_NAME.test(name) && !NOT_A_NAME.test(name)).reduce((all, [, secs]) => { for (const s of secs) all.add(s); return all; }, new Set()).size;
  return ['SuperChrome call report', '(how the call was recorded; no names, nothing that was said)', '',
   `${zoom ? 'Zoom' : 'Google Meet'} call, ${localTime(call.startedAt).replace('T', ' ')}` + (call.endedAt ? `, ${clock(call.endedAt - call.startedAt)} long` : ', still going on'),
   `Status: ${call.status}${call.error ? ' (' + call.error + ')' : ''}. Voices in the transcript: ${voices}. Joined again: ${call.resumes || 0} times.`,
   `Not recorded: ${missingText(call) ? 'the others, ' + missingText(call) : 'nothing noticed'}.`,
   `Seconds with sound: you ${new Set(call.micSeconds || []).size}, the others ${others} by what the call showed.`, '',
   ...(call.log || []).map(([t, text]) => `${clock(t)} ${text}`)].join('\n') + '\n';
 }

 function toText(call) {
  const turns = call.turns || [];
  const head = [titleOf(call), withWhom(call) && 'With ' + withWhom(call), new Date(call.startedAt).toLocaleString(), call.endedAt ? 'Length: ' + clock(call.endedAt - call.startedAt) : '', missingText(call) && `Not recorded: what the others said, ${missingText(call)}`].filter(Boolean).join('\n');
  const body = turns.map((t, i) => {
   const gap = i ? gapBefore(turns, i) : 0;
   return (gap ? `(${gapLabel(gap)})\n\n` : '') + `[${clock(t.t)}] ${nameOf(call, t.speaker)}: ${t.text}`;
  });
  const coach = coachText(call);
  return head + (coach ? '\n\n' + coach : '') + '\n\n' + body.join('\n\n') + '\n';
 }

 // A finished call as the file your AI agents get (calls-agents.js): what it was, then the transcript as you download it.
 const two = n => String(n).padStart(2, '0');
 function localTime(ms) {
  const d = new Date(ms), off = -d.getTimezoneOffset(), sign = off < 0 ? '-' : '+';
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}${sign}${two(Math.floor(Math.abs(off) / 60))}:${two(Math.abs(off) % 60)}`;
 }
 const handName = call => `${localTime(call.startedAt).slice(0, 16).replace('T', ' ').replace(':', '')} ${titleOf(call)}`.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120).trim() + '.md';
 function toFile(call) {
  const self = selfOf(call), code = String(call.code || ''), zoom = /^\d+$/.test(code);
  const head = ['---', 'title: ' + titleOf(call), 'start: ' + localTime(call.startedAt), call.endedAt ? 'end: ' + localTime(call.endedAt) : '',
   code ? 'meeting: ' + (zoom ? 'Zoom ' + code : 'https://meet.google.com/' + code) : '',
   'user: ' + (self || 'You'), 'people: ' + (peopleOf(call).join(', ') || 'unknown'), 'prepared: ' + (call.coach?.prep ? 'yes' : 'no'), missingText(call) && 'missing: what the others said, ' + missingText(call), 'call: ' + call.id, '---'].filter(Boolean);
  return head.join('\n') + '\n\n' + toText(call);
 }

 globalThis.SuperChromeCallText = { missingOf, missingText, report, yours, handName, toFile, localTime, talk, questions, linesFrom, dropLoops, merge, findYou, selfOf, peopleOf, peopleText, titleOf, withWhom, nameSpeakers, toText, coachText, answerOf, clock, gapBefore, gapLabel, nameOf };
})();
