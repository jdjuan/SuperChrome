(() => {
 if (globalThis.SuperChromePlaybooks) return;
 // Call playbooks: one per kind of call. A playbook is plain text the user can edit:
 //   ## Playbook: Sales call
 //   Use when: a new lead asks about my service.
 //   Title hints: sales, discovery          (words in the meeting's title that pick this playbook at once)
 //   Usual length: 45                        (minutes)
 //   Talk share: 25-50                       (how much of the talking should be yours, in percent: Call Coach nudges outside it)
 //   - [Open] Introduce yourself             (checklist items; the word in brackets is the stage of the call)
 //   - [Close] Next step with a date
 //   Anything else is notes and facts the AI may use.
 // The built-in ones below work for anyone; a playbook with the same name in the user's own text replaces it,
 // and one with only its heading renames it (for example "## Playbook: 🔵 Any call": names compare without emoji).
 // A section "## Lessons" holds what the user taught Call Coach by rating its suggestions; it applies to every call.
 // "Any call" is the one without a specific playbook: it has no checklist, and the suggestions follow what the
 // conversation is about. The user never picks a playbook: the title or the AI does, quietly.
 // A checklist is not a script: it lists points that often matter in that kind of call, suggested only when the
 // conversation shows one is needed.
 const GENERIC = 'Any call';
 // The stage of the questions you or your agents prepared for one call (calls-agents.js): they come before the checklist.
 const YOURS = 'Your questions';
 const BUILTIN = `## Playbook: Any call
Use when: no other playbook matches the call: most calls, which have a goal but no fixed structure.
Talk share: 15-70

## Playbook: Sales or discovery call
Use when: someone who is not a client yet asks about what you sell.
Title hints: sales, discovery, demo, intro call
Usual length: 45
Talk share: 25-50
- [Open] Introduce yourself
- [Open] Say the plan for the call and check their time
- [Open] Ask how they found you
- [Discover] What they sell and how sales come in today
- [Discover] The problem, in their words
- [Discover] What they tried before
- [Discover] What success looks like for them
- [Discover] Who decides, who else approves and what they need to see
- [Discover] A date or deadline coming up
- [Present] Show how you would solve it
- [Present] Price for their case
- [Close] Ask what they think and what holds them back
- [Close] Every promise has an owner and a date
- [Close] Next step with a date
Never invent prices or promises.

## Playbook: Meeting a new colleague
Use when: a first conversation with someone at work: onboarding, welcome meeting, coffee chat.
Title hints: onboarding, onbording, welcome, coffee chat, meet and greet, intro with
Usual length: 30
Talk share: 30-60
- [Open] Introduce yourself in 30 seconds
- [Open] Say what you would like from this call
- [Know them] Their role and what they work on now
- [Know them] What is hard for them right now
- [Know them] Something in common outside work
- [Your place] How you can help them
- [Your place] How they like to work and be reached
- [Your place] Who else you should meet
- [Close] Ask anything you still want to know
- [Close] Every promise has an owner and a date
- [Close] Next step, if there is one
A first chat with a colleague may end without a next meeting: do not push for one.

## Playbook: Job interview
Use when: the user is interviewed for a job: recruiter, hiring manager, technical or culture interview.
Title hints: interview, entrevista
Usual length: 45
Talk share: 35-70
- [Open] Check how much time they have
- [During] The team and what success looks like in 6 months
- [During] How the role is measured
- [During] The main challenges right now
- [During] Work setup: remote, time zone
- [During] Salary range and currency
- [Close] The process and who decides
- [Close] Next step with a date
Suggest a concrete example from the user's work when a question invites one (only from what the user said earlier in the call; never invent experience).

## Playbook: Training or presentation
Use when: someone teaches, trains or presents something to the user: a training, workshop, walkthrough, demo of a tool or process.
Title hints: training, workshop, walkthrough, presentation, class, course, capacitacion, taller
Usual length: 60
Talk share: 0-40
- [Open] What you should know or be able to do after it
- [Learn] A real example of the main point
- [Learn] How it applies to your work
- [Learn] What people get wrong most often
- [Close] Where to find the slides or material
- [Close] Who to ask when questions come up later
- [Close] What you are expected to do next
The other person talks most of the time, and that is fine. The title says what the session is about: never suggest
asking what the call is for. Each time they pause or ask "any questions?", and every few minutes of explaining,
suggest one sharp question about what was just explained: why it is done that way, a real case, how it applies to
the user's work, what goes wrong in practice, what the user should do differently. Never ask when slides or
documents will be sent.
`;

 const norm = text => String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9ñ ]+/g, ' ').replace(/\s+/g, ' ').trim();

 function parse(markdown) {
  const out = [];
  let current = null;
  for (const raw of String(markdown || '').split(/\r?\n/)) {
   const head = raw.match(/^##\s*Playbook:\s*(.+?)\s*$/i);
   if (head) { current = { name: head[1].slice(0, 80), useWhen: '', hints: [], minutes: 0, talk: null, items: [], notes: [] }; out.push(current); continue; }
   if (/^##\s/.test(raw)) { current = null; continue; } // another section (Lessons) ends the playbook
   if (!current) continue;
   const line = raw.trim();
   const item = line.match(/^[-*]\s*\[([^\]]{0,24})\]\s*(.+)$/);
   if (item) { const stage = item[1].trim(); current.items.push({ stage: !stage || /^x$/i.test(stage) ? 'Checklist' : stage, text: item[2].trim().slice(0, 120) }); continue; }
   let m;
   if ((m = line.match(/^Title hints?:\s*(.*)$/i))) { current.hints = m[1].split(',').map(norm).filter(Boolean); continue; }
   if ((m = line.match(/^Usual length:\s*(\d+)/i))) { current.minutes = Math.min(600, Number(m[1])); continue; }
   if ((m = line.match(/^Talk share:\s*(\d{1,3})\s*%?\s*[-–]\s*(\d{1,3})/i))) { const lo = Math.min(100, Number(m[1])), hi = Math.min(100, Number(m[2])); if (lo <= hi) current.talk = [lo, hi]; continue; }
   if (/^Checklist:\s*$/i.test(line)) continue;
   if (!current.useWhen && (m = line.match(/^Use when:\s*(.*)$/i))) current.useWhen = m[1];
   current.notes.push(raw);
  }
  return out;
 }

 // Every playbook the user has: built-in ones, then their own. The same name later replaces the earlier one.
 function library(...texts) {
  const byName = new Map();
  for (const type of [BUILTIN, ...texts].flatMap(parse)) {
   const key = norm(type.name), before = byName.get(key), empty = !type.items.length && !type.hints.length && !type.talk && !type.notes.some(line => line.trim());
   byName.set(key, before && empty ? { ...before, name: type.name } : type);
  }
  return [...byName.values()];
 }
 // The "## Lessons" sections of the user's texts, joined.
 function lessons(...texts) {
  const out = [];
  for (const text of texts) {
   let inside = false;
   for (const raw of String(text || '').split(/\r?\n/)) {
    if (/^##\s/.test(raw)) { inside = /^##\s*Lessons\b/i.test(raw); continue; }
    if (inside) out.push(raw);
   }
  }
  return out.join('\n').trim().slice(0, 6000);
 }
 const find = (types, name) => types.find(t => norm(t.name) === norm(name)) || null;
 const generic = types => find(types, GENERIC) || types[0] || { name: GENERIC, useWhen: '', hints: [], minutes: 0, talk: null, items: [], notes: [] };
 // Your share of the talking that fits a kind of call, in percent; a playbook without "Talk share:" gets a wide one.
 const TALK = [20, 65];
 const talkRange = type => type?.talk || TALK;

 // The playbook a meeting title points to: the longest hint found in it wins; on a tie, the user's own playbook.
 function guess(types, title) {
  const text = ' ' + norm(title) + ' ';
  let best = null, length = 0;
  for (const type of types) for (const hint of type.hints) if (hint.length >= length && text.includes(' ' + hint + ' ')) { best = type; length = hint.length; }
  return best;
 }

 // The checklist of a call. Items already ticked keep their tick when the playbook changes and the item is in both.
 // An item: { id, stage, text, done, by: 'ai' | 'you', t: when, skipped: you said it is not needed in this call,
 // rejected: you removed a tick the AI had set, mine: one of your own questions, prepared for this call }. skipped and
 // rejected are what the ticking learns from afterwards.
 function checklist(type, previous = []) {
  const before = new Map(previous.map(item => [norm(item.text), item]));
  return (type?.items || []).slice(0, 40).map((item, i) => {
   const old = before.get(norm(item.text));
   return { id: 'c' + (i + 1), stage: item.stage, text: item.text, ...(item.mine && { mine: true }), done: !!old?.done, ...(old?.by && { by: old.by }), ...(old?.t != null && { t: old.t }), ...(old?.skipped && { skipped: true }), ...(old?.rejected && { rejected: true }) };
  });
 }

 // What the AI reads: each playbook's name and notes (never the checklists; the call's own goes separately).
 const forModel = types => types.map(type => `## Playbook: ${type.name}\n${type.notes.join('\n').trim()}`.trim()).join('\n\n');

 // The prompt a user gives their own AI to get playbooks written: it interviews them about their calls and answers
 // in this file's format. An AI that can edit files saves them where SuperChrome reads them; a chat AI answers
 // with one block to paste. current: the playbooks the user already has, to improve instead of starting over.
 function prompt(current = '') {
  const example = BUILTIN.split(/\n(?=## Playbook:)/).find(part => part.startsWith('## Playbook: Sales or discovery call')).trim();
  return `I use SuperChrome, a Chrome extension that records my Google Meet calls. Its Call Coach keeps track of what each kind of call should cover and suggests what to ask, one question at a time. It works from "playbooks": one per kind of call I have. Help me write mine.

1. Interview me first, a few questions at a time, in the language I answer in:
- Which kinds of calls I have (for example sales, client kickoff, check-in, job interview, 1:1 with my manager).
- For each kind: who is on the call, what I want out of it, what I must always cover, facts you may use (prices, what is included, guarantees), the objections I hear and how I answer them, what I must never promise, how long it usually takes, and which words usually appear in the meeting's title.
Stop asking when you have enough, and ask again only where an answer was unclear.

2. Then write one playbook per kind of call, in exactly this format:

## Playbook: <short name>
Use when: <who is on the call and what it is about, one or two lines>
Title hints: <words from the meeting title that identify this kind of call, separated by commas>
Usual length: <minutes, a number>
Talk share: <how much of the talking should be mine, in percent, like 25-50 for a sales call or 0-40 when I am being trained>
- [Open] <something to do at the start>
- [Discover] <something to find out>
- [Close] <how to end>
<then free text: notes and facts, objections with my answers, what never to promise>

Rules:
- Every checklist line starts with "- [Stage] ". The stage is the part of the call: Open, Discover, Present, Close, or better names for that kind of call. Keep the stages in the order they happen.
- 6 to 16 checklist lines per playbook. Each is short (under 12 words) and is something one can hear happening in the call, in my language.
- Start each playbook with: introduce yourself (if it is a first meeting), say what the call is for, check how much time they have. End each with: every promise has an owner and a date, and a next step with a date.
- Use only facts I gave you. Never invent prices, numbers or promises. Leave out what you do not know.
- No other headings, tables or formatting inside a playbook.

3. Give them to me in one of two ways:
- If you can edit files on this computer: save them all in one file named call-playbooks.md, inside a folder named "private" in SuperChrome's extension folder (the folder that has SuperChrome's manifest.json; create "private" if it is missing; ask me where the folder is if you cannot find it). SuperChrome reads that file within a minute and never uploads it.
- Otherwise: answer with all the playbooks in one code block, and I will paste them into SuperChrome, in Calls, Playbooks.

An example of a finished playbook:

${example}
${String(current).trim() ? `\nThese are the playbooks I already have. Keep what is good, improve them with what you learn from me, and give me back the complete set:\n\n${String(current).trim()}\n` : ''}`;
 }

 globalThis.SuperChromePlaybooks = { GENERIC, YOURS, BUILTIN, TALK, talkRange, parse, library, lessons, find, generic, guess, checklist, forModel, prompt, norm };
})();
