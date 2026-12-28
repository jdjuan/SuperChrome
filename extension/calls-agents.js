(() => {
 if (globalThis.SuperChromeCallAgents) return;
 // Your AI agents and Call Coach work together through one private folder next to the extension, private/calls (never in
 // a release; only the prep of a call goes, with its transcript, to the AI that Call Coach uses):
 //  - prep/<meeting code>.md   what an agent prepared for a call: its goal, your questions, one thing to remember.
 //    SuperChrome shows it where you join the call (meet-prep.js) and brings the questions up while you talk.
 //  - inbox/<date title>.md    the transcript of a finished call, written by the local helper, for an agent to file.
 // The meeting code is in the calendar event and in the call's address, so a prep always finds its call.
 // meetAgents: true or false once you used the switch. Until then it is on when the folder is there: an AI that sets the
 // folder up turns this on by itself.
 const HELPER = 'io.jdjuan.local_video', FOLDER = 'private/calls/', CODE = /^[a-z0-9-]{6,40}$/i;
 const EARLY_MS = 36 * 60 * 60 * 1000, LATE_MS = 6 * 60 * 60 * 1000;
 const MAX_QUESTIONS = 6;

 async function file(path) {
  try { const response = await fetch(chrome.runtime.getURL(FOLDER + path), { cache: 'no-store' }); return response.ok ? await response.text() : null; } catch { return null; }
 }
 async function on() {
  const { meetAgents = null } = await chrome.storage.local.get({ meetAgents: null });
  return meetAgents == null ? (await file('README.md')) != null : meetAgents === true;
 }

 // A prep file:
 //   # Ana x Studio Norte
 //   When: 2026-12-29T09:00-05:00
 //   Length: 30
 //   Kind: Client check-in          (one of the playbooks: it beats the guess from the title)
 //   Talk: 30-60
 //   Goal: Agree on one direction for the photos
 //   Ask:
 //   - Which version do you like most?
 //   Remember: She likes the photos. She wants shorter texts.
 //
 //   Anything else is context for Call Coach and never shows.
 function parse(text) {
  const prep = { title: '', when: 0, minutes: 0, kind: '', talk: null, goal: '', questions: [], remember: '', notes: '' }, notes = [];
  let asking = false;
  for (const raw of String(text || '').split(/\r?\n/)) {
   const line = raw.trim();
   let m;
   if (!prep.title && (m = line.match(/^#\s+(.+)$/))) { prep.title = m[1].trim().slice(0, 120); continue; }
   if (asking) {
    if ((m = line.match(/^(?:[-*]|\d+[.)])\s+(.+)$/))) { if (prep.questions.length < MAX_QUESTIONS) prep.questions.push(m[1].trim().slice(0, 160)); continue; }
    if (!line && !prep.questions.length) continue;
    asking = false;
   }
   if ((m = line.match(/^When:\s*(.+)$/i)) && !prep.when) { prep.when = Date.parse(m[1].trim()) || 0; continue; }
   if ((m = line.match(/^Length:\s*(\d+)/i)) && !prep.minutes) { prep.minutes = Math.min(600, Number(m[1])); continue; }
   if ((m = line.match(/^Kind:\s*(.+)$/i)) && !prep.kind) { prep.kind = m[1].trim().slice(0, 80); continue; }
   if ((m = line.match(/^Talk:\s*(\d{1,3})\s*%?\s*[-–]\s*(\d{1,3})/i)) && !prep.talk) { const lo = Math.min(100, Number(m[1])), hi = Math.min(100, Number(m[2])); if (lo <= hi) prep.talk = [lo, hi]; continue; }
   if ((m = line.match(/^Goal:\s*(.+)$/i)) && !prep.goal) { prep.goal = m[1].trim().slice(0, 140); continue; }
   if (/^(Ask|Questions):\s*$/i.test(line) && !prep.questions.length) { asking = true; continue; }
   if ((m = line.match(/^Remember:\s*(.+)$/i)) && !prep.remember) { prep.remember = m[1].trim().slice(0, 200); continue; }
   notes.push(raw);
  }
  prep.notes = notes.join('\n').trim().slice(0, 6000);
  return prep.goal || prep.questions.length ? prep : null;
 }
 // Meetings that repeat keep their link: a prep from another day is not for this call.
 const isFor = (prep, now) => !prep.when || (now > prep.when - EARLY_MS && now < prep.when + LATE_MS);
 async function prepFor(code, now = Date.now()) {
  if (!CODE.test(code || '') || !(await on())) return null;
  const prep = parse(await file(`prep/${code.toLowerCase()}.md`));
  return prep && isFor(prep, now) ? prep : null;
 }

 // The local helper (helper/host.py), the one for video downloads: an extension cannot write files by itself.
 const helper = message => new Promise(resolve => {
  try { chrome.runtime.sendNativeMessage(HELPER, message, reply => { const error = chrome.runtime.lastError?.message; resolve(error ? { ok: false, error } : reply || { ok: false, error: 'The local helper did not answer.' }); }); }
  catch (error) { resolve({ ok: false, error: error.message }); }
 });
 const why = error => (/not found|forbidden|Access to the specified native messaging host/i.test(error || '') ? 'This needs SuperChrome’s local helper. Set it up once in Download Video, then turn this on.'
  : /Unknown action|too large/i.test(error || '') ? 'Your local helper is from an older version. Copy its setup prompt in Download Video once more, then turn this on.' : error || 'The local helper did not answer.');
 async function turnOn() {
  const reply = await helper({ action: 'calls-setup', readme: readme() });
  if (!reply.ok) return { ok: false, error: why(reply.error) };
  await chrome.storage.local.set({ meetAgents: true, meetAgentsFolder: reply.folder || '' });
  return { ok: true, folder: reply.folder || '' };
 }
 const turnOff = () => chrome.storage.local.set({ meetAgents: false });
 // Where the folder is on this computer. Turned on with the switch it is known; when it came on by itself, the helper
 // says it once. Without the helper it stays empty, and the texts describe the place instead.
 async function folder() {
  const { meetAgentsFolder = '' } = await chrome.storage.local.get({ meetAgentsFolder: '' });
  if (meetAgentsFolder || !(await on())) return meetAgentsFolder;
  const reply = await helper({ action: 'calls-setup', readme: readme() });
  if (reply.ok && reply.folder) await chrome.storage.local.set({ meetAgentsFolder: reply.folder });
  return (reply.ok && reply.folder) || '';
 }

 function readme() {
  return `# Calls: what your AI agents and SuperChrome leave each other

SuperChrome's Call Coach reads and writes this folder. It stays on this computer, out of every release. During a call, what you
prepared for it goes with the transcript to the AI that Call Coach uses, so leave out what must not go there.

## Before a call: prep/<meeting code>.md

One file per call, named after its link: \`abc-defg-hij.md\` for https://meet.google.com/abc-defg-hij, and the meeting number
for Zoom (\`81234567890.md\`). The link is in the calendar event. SuperChrome shows the goal, the questions and what to
remember where the user joins the call. During the call the questions come up one at a time, when they fit, and go away once
asked. The file is read again every minute during the call, so a question added meanwhile comes up too.

\`\`\`
# <title of the meeting>
When: <start, like 2026-12-29T09:00-05:00>
Length: <minutes>
Kind: <the name of one of the user's playbooks, if one fits>
Talk: <how much of the talking should be theirs, in percent, like 30-60>
Goal: <what to leave the call with, under 12 words>
Ask:
- <a question, in the language of the call, as the user would say it, under 15 words>
- <three at most, unless the user adds more>
Remember: <one thing, under 20 words>

<context for Call Coach, never shown: who is who, facts it may use, what to avoid>
\`\`\`

- Prepare only calls with something to prepare. A call without a file works as always.
- Use only facts you found. Never invent numbers, names or promises.
- A prep counts from a day and a half before its start until six hours after. Delete old ones.

## After a call: inbox/<date, time and title>.md

The transcript of each recorded call, a few minutes after it ends, with who was in it, the goal, which questions were asked
and what everyone promised. File it where it belongs, then delete it from here: what is in this folder is what is still to
file. The recording and the transcript stay in SuperChrome (Calls) until the user deletes them there.
`;
 }
 // What you give your own AI to start: it reads the README above and sets itself up.
 const prompt = folder => `I use SuperChrome, a Chrome extension that records my Google Meet and Zoom calls and coaches me while I talk. It works with my AI agents through one folder on this computer:

${folder || 'the folder private/calls inside the folder SuperChrome is loaded from (the one with its manifest.json)'}

Read README.md there first: it has the format of every file.

Then do this for me every evening, as a scheduled task if you can create one:
1. File the calls in inbox: decide which project each one belongs to, save the transcript or your notes there the way that project does it, note what I promised, and delete the file from inbox. Ask me where a kind of call belongs the first time you see it.
2. Prepare tomorrow's calls: read my calendar, skip what needs no preparation, and write one file in prep for each of the others, from what you know about those people and what is pending with them.
3. Tell me in a few lines what I promised today, and the goal and questions for each call tomorrow, so I can change them.

Also prepare a single call whenever I ask, like "prepare my call with Ana".`;

 globalThis.SuperChromeCallAgents = { on, turnOn, turnOff, folder, parse, isFor, prepFor, helper, why, readme, prompt, CODE, MAX_QUESTIONS };
})();
