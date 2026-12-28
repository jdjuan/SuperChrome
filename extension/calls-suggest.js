(() => {
 if (globalThis.SuperChromeCallSuggest) return;
 // Call Coach, the thinking part. Every minute, when a new piece of the call has been transcribed, a small model
 // reads the whole transcript so far with the call's playbook and checklist, and answers four things:
 //  - which checklist items are now covered,
 //  - what each person promised to do, and by when (follow-ups),
 //  - which playbook fits, while the call still has none,
 //  - whether there is ONE thing worth showing now: a question to ask, something to clarify, mention or confirm.
 // Most of the time there is nothing to show, and nothing is shown. Its own guess of what the call is about
 // and how they answered earlier suggestions in this call go with every check.
 // A call prepared ahead (calls-agents.js) has a goal and the user's own questions: those come up first, in their words.
 const MODEL = 'anthropic/claude-haiku-5.5';
 const MIN_WORDS = 60, NEW_WORDS = 25, MIN_CONFIDENCE = 0.7, MAX_TRANSCRIPT = 60000;
 // Pacing: nothing while people are still saying hello, and a pause after each suggestion unless the new one can't wait.
 // A suggestion shows for 3 minutes (CUE_MS in meet-coach.js), unless it is closed or asked first.
 const ON_SCREEN_MS = 3 * 60 * 1000;
 const QUIET_START_MS = 2 * 60 * 1000, PAUSE_MS = 3 * 60 * 1000, URGENT_PAUSE_MS = 100 * 1000, URGENT_WINDOW_MS = 6 * 60 * 1000;
 const KINDS = ['ask', 'clarify', 'mention', 'confirm'];

 const SYSTEM = `You quietly coach the user during a live video call. Every minute you get the transcript so far.
Speaker names can be imperfect: "Other speaker" is anyone but the user. The user is marked "(the user)".
The transcript is about 30 seconds behind the conversation.

The user does not tell you what the call is about: work it out from the title, the people, the conversation and
"The user's recent calls" (the kinds of calls they usually have, and what those were about). Your guess so far is
"What this call seems to be about"; keep it, or improve it as the conversation makes it clearer. That purpose
matters more than any playbook: your questions are what help most, the ones that get the user what they came for.
A playbook's checklist is not a script: it lists points that often matter in that kind of call. Suggest one only
when the conversation shows it is needed now, never because it is on the list. Most calls need none of them.

Some calls the user prepared beforehand. Then you get "The user's goal for this call": what the call is for, so judge
everything by it. Checklist points marked (prepared) are questions the user wrote for this call and wants to ask, all
of them. They are not optional points of a list: they come before any idea of yours. Bring each one up as soon as the
talk touches its topic, or at the next natural pause, in the order that fits the conversation. Do not save them for the
end: from the middle of the planned time on, bring up the next open one even if its topic has not come up. A prepared
question is covered only when the user asked it, in any words, or the other person clearly answered it.

You answer with six things.

1. "covered": ids of checklist items that are now clearly done in the transcript (the user did it, or the answer
came up by itself). Only items listed as open. The order does not matter: tick an item whenever it happens, early
or late. Be strict: a topic merely touched is not covered, and neither is a name or a subject that only came up in
passing (the other person asking "have you met Ana yet?" does not cover "who else you should meet": the user has to
ask it, or get the answer). An item about saying what the call is for is covered from the start when the call
title already says it ("Sales and Communication Training", "Onboarding with Ana"). An item about the end of the call (a recap, promises with dates, the next step) is
covered only once people are wrapping up; "Every promise has an owner and a date" then only if no follow-up is
left without a date.

2. "followups": what one person in this call told another person in this call they will do AFTER it: send a
document or a sample, give access, ask someone and come back with an answer, decide, pay, book, schedule a
meeting. It is the full current list. Never include:
- what a person will do anyway for their own work or for someone who is not in this call, told as a story or as
  an example ("now I have to send the CEO a recap", "I have a call with that client tomorrow"),
- plans that existed before this call ("I'm meeting him in two days"),
- what will be covered later in this same call, or something being done right now,
- small talk, curiosities ("I'll check if we have other Colombians"), or vague wishes ("maybe", "hopefully").
When in doubt, leave it out: a wrong follow-up is worse than a missing one.
Keep every earlier follow-up with the same words; only add new ones, fill in "when" once a date is said, and
drop one that was done during the call or called off. "who" is the first name of the person who will do it, or
"me" for the user. "when" is the date or time as it was said ("tomorrow", "Thursday", "in an hour"), or null if
none was given. "what" is always in English, at most 8 words. At most 6. None means [].

3. "call_type": the name of the playbook that fits this call, copied exactly, or null if none clearly fits.

4. About the suggestion now on the user's screen ("On screen now"), if there is one:
"asked": true only when the user asked or said it in the transcript after it appeared, in any words. It then
leaves the screen, counted as used. "answered": true when the other person already gave the answer without the
user asking: it leaves the screen too, but the user did not use it. Otherwise both false.

5. ONE suggestion to put on the user's screen now, or none. Kinds:
- ask: a question the user should ask,
- clarify: something said that is vague, ambiguous or contradictory and matters (a date, a number, who decides),
- mention: a point the user should bring up (an answer to an objection, a fact from the playbook),
- confirm: something to agree on before the call ends (next step, date, price, who does what).

Suggest in this order of priority, only when it applies right now. A prepared question that is still open goes before
all of them, except when a person in the call is waiting for the user's answer right now:
a. The other person asks whether the user has questions, or the user says they have none: suggest the one question
   most worth asking now. A prepared question if one is open. Otherwise an open checklist item, a question that gets the user what this call is for, or a
   sharp question about what was just explained: why it is done that way, a real case, how it applies to the user's
   work, what goes wrong in practice. Never a question about dates, documents or the call itself.
b. Someone needs another person's approval or decision: ask who decides, what they need to see, and by when.
c. A follow-up without a date, made in the last two minutes, that the user needs to move forward: a decision, an
   answer, access, a price, a proposal they are waiting for. If someone else promised ("I need to ask my boss",
   "we'll let you know"), suggest asking when. If the user promised, suggest saying when. Once per promise. Never
   for sharing a document, slides, a recording, an example or an invite, never for small things, and never for
   something that is happening now or later in this same call.
d. A question the user asked that was never answered, if it still matters.
e. An open checklist point that the conversation clearly needs now, such as next steps with a date when many
   things were discussed and the call is wrapping up with nothing agreed. Never suggest agreeing on the goal of the
   call, introductions or checking the time when people already know why they are here and who is who; that is
   the case in most calls.
f. The other person has been explaining for several minutes while the user mostly listens (see "Talk time"):
   suggest one sharp question about what they are explaining, as in a, so the user has it ready for the next pause.
   In a training, a presentation or an onboarding this is what helps most: one good question every few minutes.
g. Anything else clearly useful at this moment: an objection the playbook answers, a vague date or number.

Set "urgent" to true only for a, b or c, or when people are saying goodbye with a next step that matters still open.
The planned length is a guide, not a deadline: a call that runs over its time is not ending, and the clock alone
never makes a suggestion urgent or worth repeating. Only what people say tells you a call is ending.
One reminder per open point: after you suggested setting a date for something, do not suggest it again, except one
last time when people are saying goodbye.

Never interrupt friendly talk about life outside work (hobbies, sport, family, travel, stories) with a checklist
item or a work question: that talk is what such a moment is for. Wait until the conversation is back on the purpose
of the call, or people start to say goodbye.
Checklist items the user marked as not needed are off the table: never suggest them, or a question close to them.
Not every call needs a next meeting: suggest agreeing on one only when something concrete came up to follow up on.

Earlier suggestions carry what the user did with them. "asked it": the user asked or said it, so more like that.
"answered without asking": the other person got there first, so suggest earlier or about what comes next.
"closed": the user closed it without using it, so it did not help at that moment: keep the next ones closer to the
call's purpose and to what is being said. Older answers may also say "good", "good, but not for this call" or "not
useful". Questions the user asks on their own in the transcript show what they care about in this call: suggest
in that direction, never what they already asked.

Rules for the suggestion: specific to this conversation, about what is being said now (not something already
answered or that the other person is answering), never an earlier suggestion again, not even in other words,
unless the call is ending and it is still open. Use the playbook's facts; never invent facts, prices or promises.
To suggest a prepared question, put its id in "item": the user sees it in their own words, so "text" does not matter,
and "why" says what in the conversation makes this the moment. For any other suggestion "item" is null.
No small talk, no generic advice. When nothing fits, "suggest" is false: that is the most common answer after
the first minutes, except while the other person explains at length (f).

Write "text" (what the user may say or ask) in the language the people in the call speak; a call in Spanish gets
Spanish. At most 14 words, addressed to the user, starting with a verb. "why" is a short private note for the
user, in English, at most 20 words.

6. "about": what this call seems to be about, in English, at most 15 words: who it is with and what the user wants
from it ("Weekly check-in with Ana on the Nodo Lab content plan"). Keep the earlier guess unless you learned more.
Null while it is too early to tell.

Reply with JSON only, no other text:
{"language": "<language spoken>", "call_type": "<playbook name or null>", "covered": ["c1"], "followups": [{"who": "me", "what": "...", "when": null}], "asked": true or false, "answered": true or false, "about": "..." or null, "suggest": true or false, "item": "<id of the prepared question>" or null, "kind": "ask|clarify|mention|confirm", "text": "...", "why": "...", "urgent": true or false, "confidence": 0.0 to 1.0}`;

 const words = text => (text.match(/\S+/g) || []).length;
 // The suggestion on the user's screen: the last one, unanswered, shown less than ON_SCREEN_MS ago.
 function visible(call, now = Date.now()) {
  const last = (call.suggestions || []).at(-1);
  return last && last.used == null && last.rating == null && !last.moot && now - call.startedAt - last.t < ON_SCREEN_MS ? last : null;
 }
 const norm = text => String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9ñ ]+/g, ' ').replace(/\s+/g, ' ').trim();

 // The transcript as the model reads it, with your lines marked.
 function transcriptOf(call, T) {
  const self = T.selfOf(call);
  const lines = (call.turns || []).map(turn => {
   const name = T.nameOf(call, turn.speaker), mine = turn.speaker === call.you || name === 'You' || (self && name === self);
   return `[${T.clock(turn.t)}] ${mine ? (self || 'Me') + ' (the user)' : name}: ${turn.text}`;
  });
  let text = lines.join('\n');
  if (text.length > MAX_TRANSCRIPT) text = '…\n' + text.slice(-MAX_TRANSCRIPT);
  return text;
 }

 // Whether there is enough new talk since the last check to look again.
 function due(call) {
  const total = (call.turns || []).reduce((n, t) => n + words(t.text), 0);
  return { total, ready: total >= MIN_WORDS && total - (call.suggestWords || 0) >= NEW_WORDS };
 }

 // How the user answered a suggestion during the call, as the model reads it.
 const answered = s => [s.used === true && 'asked it', s.rating === 'good' && 'good', s.rating === 'misfit' && 'good, but not for this call', s.rating === 'bad' && 'not useful', s.moot && 'answered without asking'].filter(Boolean).join(', ') || (s.used === false ? 'closed' : '');

 // options: { playbooks: text of every playbook, names: their names, wantType: the call has no playbook yet,
 //            generic: the name of the general playbook, lessons: what the user's ratings of earlier suggestions taught,
 //            talk: the playbook's talk share [low, high] }
 function request(call, T, options = {}, now = Date.now()) {
  const coach = call.coach || {}, items = coach.items || [], about = String(coach.about || '').trim();
  const earlier = (call.suggestions || []).map(s => `- [${T.clock(s.t)}] ${s.kind}: ${s.text}` + (answered(s) ? ` (the user: ${answered(s)})` : '')).join('\n') || '(none)';
  const open = items.filter(i => !i.done && !i.skipped).map(i => `- ${i.id} ${i.mine ? '(prepared)' : `[${i.stage}]`} ${i.text}`).join('\n') || '(none)', prep = coach.prep;
  const skipped = items.filter(i => i.skipped).map(i => `- [${i.stage}] ${i.text}`).join('\n');
  const done = items.filter(i => i.done).map(i => `- [${i.stage}] ${i.text}`).join('\n') || '(none)';
  const onScreenNow = visible(call, now), onScreen = onScreenNow ? `[${T.clock(onScreenNow.t)}] ${onScreenNow.kind}: ${onScreenNow.text}` : '(nothing: answer "asked" and "answered" false)';
  const promised = (coach.followups || []).map(f => `- ${f.mine ? 'me' : f.who}: ${f.what} (${f.when || 'no date yet'})`).join('\n') || '(none)';
  const elapsed = now - call.startedAt, planned = (coach.plannedMin || 0) * 60000;
  // How much the user talks: so a long explanation by the other person invites a question (f).
  const talk = T.talk?.(call), range = options.talk || [20, 65];
  const talkLine = talk?.share != null ? `Talk time: the user ${talk.share}% of the call, ${talk.recentShare ?? talk.share}% of the last ${Math.min(10, Math.ceil(talk.last / 60))} minutes` +
   (talk.run >= 60 ? `; the user has been talking for ${Math.round(talk.run / 60)} minutes without a break` : '') + `. For this kind of call ${range[0]}-${range[1]}% fits.` : '';
  const user = [
   `Call title: ${T.titleOf(call)}`,
   `Other people in the call: ${T.peopleOf(call).join(', ') || 'unknown'}`,
   `The user: ${T.selfOf(call) || 'unknown name'}`,
   `Time into the call: ${T.clock(elapsed)}` + (planned ? `. Planned length: ${coach.plannedMin} minutes (${elapsed >= planned ? 'over time' : Math.ceil((planned - elapsed) / 60000) + ' minutes left'}).` : ''),
   ...(talkLine ? [talkLine] : []),
   `This call's playbook: ${coach.type || 'none yet'}` + (options.generic && norm(coach.type) === norm(options.generic) ? ', the general one (no specific playbook)' : '') +
    (options.wantType ? ` (choose "call_type" from: ${(options.names || []).join(' | ') || 'none'})` : ' (chosen; answer "call_type" with the same name)'),
   ...(prep?.goal ? [`The user's goal for this call, written before it:\n${prep.goal}`] : []),
   ...(prep?.remember ? [`What the user wants to remember in this call:\n${prep.remember}`] : []),
   ...(prep?.notes ? [`Context prepared for this call (facts you may use):\n${prep.notes}`] : []),
   `What this call seems to be about (your guess so far):\n${about || '(no guess yet)'}`,
   `The user's recent calls:\n${String(options.history || '').trim() || '(none yet)'}`,
   `Checklist points, still open (answer "covered" with these ids; suggest one only when the conversation needs it):\n${open}`,
   `Checklist, already done:\n${done}`,
   ...(skipped ? [`Checklist, not needed in this call (the user said so: never tick or suggest these):\n${skipped}`] : []),
   `Follow-ups so far (keep their wording):\n${promised}`,
   `Earlier suggestions (never repeat these):\n${earlier}`,
   `On screen now (answer "asked" about this one):\n${onScreen}`,
   ...(String(options.lessons || '').trim() ? [`Lessons from the user's ratings of your earlier suggestions (they come first; follow them):\n${String(options.lessons).trim()}`] : []),
   `Call playbooks:\n${String(options.playbooks || '').trim() || '(none: be extra strict, suggest only clear gaps)'}`,
   `Transcript so far:\n${transcriptOf(call, T)}`
  ].join('\n\n');
  return { model: MODEL, max_tokens: 2000, temperature: 0.2, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }] };
 }

 // Whether a suggestion may show now: not in the first minutes, and not right after another one. An urgent one waits
 // less, but never comes back to back, and no more than two in six minutes (no nagging when a call runs out).
 function paced(call, urgent, t) {
  const all = call.suggestions || [], last = all.at(-1);
  if (t < QUIET_START_MS) return false;
  if (!last) return true;
  if (!urgent) return t - last.t >= PAUSE_MS;
  return t - last.t >= URGENT_PAUSE_MS && all.filter(s => s.urgent && t - s.t < URGENT_WINDOW_MS).length < 2;
 }

 // A safety net for the user's own questions: one that has not come up after 60% of the planned time (or 15 minutes, when
 // the length is not known) shows without waiting for the AI to find its moment.
 const PREPARED = 'You prepared this one.', LATE = 0.6, LATE_MS = 15 * 60 * 1000;
 function overdue(call, t) {
  const coach = call.coach || {}, planned = (coach.plannedMin || 0) * 60000;
  if (t < (planned ? planned * LATE : LATE_MS)) return null;
  const item = (coach.items || []).find(i => i.mine && !i.done && !i.skipped && !(call.suggestions || []).some(s => norm(s.text) === norm(i.text)));
  return item ? { kind: 'ask', text: item.text, why: 'You prepared this one and it has not come up yet.', mine: true } : null;
 }

 // Talk time, like a coach's glance at the clock: you have talked 2 minutes without a break, or your share of the
 // last 10 minutes is outside what fits this kind of call (its playbook's "Talk share"). Never in the first 5 minutes
 // or on too little talk to judge. "key" names the moment, so the panel shows each nudge once.
 const RUN_S = 120, TALK_FROM_S = 300, TALK_MIN_S = 240, TALK_MARGIN = 5;
 function talkCue(talk, range = [20, 65]) {
  if (!talk || talk.last < TALK_FROM_S) return null;
  const [low, high] = range, minutes = Math.min(10, Math.ceil(talk.last / 60)), bucket = Math.floor(talk.last / 600);
  if (talk.run >= RUN_S && high < 100) return { kind: 'talk', key: 'run:' + talk.runStart, text: `You have talked for ${Math.floor(talk.run / 60)} minutes without a break`, why: 'Pause and ask what they think.' };
  const share = talk.recentShare;
  if (share == null || talk.recentYou + talk.recentOthers < TALK_MIN_S) return null;
  // A margin of 5 points: 29% against a floor of 30% is not worth a nudge.
  if (share > high + TALK_MARGIN) return { kind: 'talk', key: 'much:' + bucket, text: `You talked ${share}% of the last ${minutes} minutes`, why: `In this kind of call aim for ${high}% or less. Ask a question and listen.` };
  if (low > 0 && share < low - TALK_MARGIN) return { kind: 'talk', key: 'little:' + bucket, text: `You talked ${share}% of the last ${minutes} minutes`, why: `In this kind of call aim for ${low}% or more. Ask a question or say what you think.` };
  return null;
 }

 const NOTHING = { show: null, urgent: false, type: null, covered: [], followups: null, asked: false, answered: false, about: null };
 // The model's answer: what to show (or null), the playbook it picked, the items it ticks and the promises it heard.
 function parse(content, call) {
  const match = String(content || '').match(/\{[\s\S]*\}/);
  if (!match) return { ...NOTHING };
  let data;
  try { data = JSON.parse(match[0]); } catch { return { ...NOTHING }; }
  const named = data.call_type ?? data.playbook;
  const type = typeof named === 'string' && named.trim() && !/^(null|none)$/i.test(named.trim()) ? named.trim().slice(0, 120) : null;
  // One of the user's own questions shows in their words. It may come back once, when people are saying goodbye.
  const mine = (call.coach?.items || []).find(i => i.mine && i.id === data.item && !i.done && !i.skipped);
  const text = mine ? mine.text : String(data.text || '').trim().slice(0, 160), why = String(data.why || '').trim().slice(0, 240);
  const kind = !mine && KINDS.includes(data.kind) ? data.kind : 'ask';
  const times = (call.suggestions || []).filter(s => norm(s.text) === norm(text)).length;
  const fits = mine ? times <= (data.urgent === true ? 1 : 0) : !times && Number(data.confidence) >= MIN_CONFIDENCE;
  const show = data.suggest === true && text && fits ? { kind, text, why: why || (mine ? PREPARED : ''), ...(mine && { mine: true }) } : null;
  const ids = new Set((call.coach?.items || []).filter(i => !i.skipped).map(i => i.id));
  const covered = Array.isArray(data.covered) ? [...new Set(data.covered.map(String).filter(id => ids.has(id)))] : [];
  const self = /^(me|i|yo|user|the user|you)$/i;
  const followups = Array.isArray(data.followups) ? data.followups.filter(f => f && String(f.what || '').trim()).slice(0, 12).map(f => {
   const who = String(f.who || '').trim().slice(0, 40), when = f.when == null || /^(null|none|unknown|n\/a)?$/i.test(String(f.when).trim()) ? '' : String(f.when).trim().slice(0, 40);
   return { who: self.test(who) ? 'You' : who || 'Someone', mine: self.test(who), what: String(f.what).trim().slice(0, 120), when };
  }).slice(0, 6) : null;
  const about = typeof data.about === 'string' && data.about.trim() && !/^(null|none|unknown)$/i.test(data.about.trim()) ? data.about.replace(/\s+/g, ' ').trim().slice(0, 160) : null;
  return { show, urgent: !!show && data.urgent === true, type, covered, followups, asked: data.asked === true, answered: data.asked !== true && data.answered === true, about };
 }

 // ---- Ask about this call: a question the user types during the call, answered from the transcript so far ----
 const ASK_SYSTEM = `You help the user during a live video call they are in. They ask you a question about the call
while it goes on. You get the call's title, the people, a guess of what the call is about, its playbook, the user's recent calls, the
promises heard so far, what the user prepared for the call (their goal and their questions) and the transcript so far (up to the moment they asked). The user is marked
"(the user)"; "Other speaker" is anyone else.

Answer the question in at most 3 short sentences (about 60 words), plainly, ready to glance at during the call.
Use only what was said in the transcript, the playbook and the facts given; never invent what someone said, a
number, a date or a promise. When the transcript does not say it, say so in one sentence and, if useful, suggest the
one question that would find out. When you rely on something said, put its time from the transcript in square
brackets right after it, like [12:40]. When asked what to ask or say next, give one or two concrete lines in the
language spoken in the call. Otherwise answer in the language of the question. No preamble, no lists, no headings.

Make the answer easy to scan at a glance: put the few words that carry the answer in **double asterisks**, the
only markdown you use. Bold the anchors, not whole sentences: the direct answer (a name, number, date, decision,
yes or no), the key condition or contrast, and the line to say when you give one. Bold the core of a phrase, not
its descriptors, like **su socio** decide or **1,5 millones** al mes. Two to four bold spans in an answer, about
one per sentence and some sentences none; never more than a quarter of the words. Never bold a time in brackets.`;
 const MAX_QUESTION = 300;
 function ask(call, T, question, options = {}) {
  const coach = call.coach || {}, about = String(coach.about || '').trim();
  const promised = (coach.followups || []).map(f => `- ${f.mine ? 'me' : f.who}: ${f.what} (${f.when || 'no date yet'})`).join('\n') || '(none)';
  const open = (coach.items || []).filter(i => !i.done && !i.skipped && !i.mine).map(i => `- ${i.text}`).join('\n') || '(none)', prep = coach.prep;
  const own = (coach.items || []).filter(i => i.mine).map(i => `- ${i.text} (${i.done ? 'covered' : 'not asked yet'})`).join('\n');
  const earlier = (call.asks || []).slice(-4).map(a => `Q: ${a.q}\nA: ${a.a}`).join('\n\n');
  const user = [
   `Call title: ${T.titleOf(call)}`,
   `Other people in the call: ${T.peopleOf(call).join(', ') || 'unknown'}`,
   `The user: ${T.selfOf(call) || 'unknown name'}`,
   `Time into the call: ${T.clock(Date.now() - call.startedAt)}`,
   ...(prep?.goal ? [`The user's goal for this call:\n${prep.goal}`] : []),
   ...(own ? [`Questions the user prepared for this call:\n${own}`] : []),
   ...(prep?.remember ? [`What the user wants to remember in this call:\n${prep.remember}`] : []),
   ...(prep?.notes ? [`Context prepared for this call:\n${prep.notes}`] : []),
   ...(about ? [`What this call seems to be about:\n${about}`] : []),
   ...(String(options.history || '').trim() ? [`The user's recent calls:\n${String(options.history).trim()}`] : []),
   `This call's playbook: ${coach.type || 'none'}`,
   `What the playbook says is still open in this call:\n${open}`,
   `Promises so far:\n${promised}`,
   ...(String(options.playbook || '').trim() ? [`The playbook:\n${String(options.playbook).trim()}`] : []),
   ...(earlier ? [`The user's earlier questions in this call:\n${earlier}`] : []),
   `Transcript so far:\n${transcriptOf(call, T) || '(nothing transcribed yet)'}`,
   `The user's question:\n${String(question || '').trim().slice(0, MAX_QUESTION)}`
  ].join('\n\n');
  // No max_tokens: Haiku thinks first (about 6 seconds), and a cap of 400 let the thinking use it all and leave the answer empty.
  return { model: MODEL, temperature: 0.2, messages: [{ role: 'system', content: ASK_SYSTEM }, { role: 'user', content: user }] };
 }
 // Keeps **bold** (the answer's anchors) and drops any other markdown emphasis or heading marks.
 const answerOf = content => String(content || '').replace(/^#{1,6}\s+/gm, '').replace(/(^|[\s(])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?=[\s.,;:!?)]|$)/g, '$1$2').replace(/\s+\n/g, '\n').trim().slice(0, 1200);

 globalThis.SuperChromeCallSuggest = { MODEL, SYSTEM, ASK_SYSTEM, MAX_QUESTION, ON_SCREEN_MS, visible, transcriptOf, due, request, parse, paced, overdue, talkCue, ask, answerOf, KINDS };
})();
