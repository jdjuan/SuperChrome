(() => {
 if (globalThis.SuperChromeCallAgents) return;
 // Your AI agents and Call Coach work together through one private folder next to the extension, private/calls (never in
 // a release; only the prep of a call goes, with its transcript, to the AI that Call Coach uses):
 //  - prep/<meeting code>.md   what an agent prepared for a call: its goal, your questions, one thing to remember.
 //    SuperChrome shows it where you join the call (meet-prep.js) and brings the questions up while you talk.
 //  - inbox/<date title>.md    the transcript of a finished call, written by the local helper, for an agent to file.
 //  - webhook.txt              the address to call when one lands there, so the agent files it and tells you your tasks
 //    right away (a T3 Code task, n8n, Zapier...). Without it the call waits for the agent's daily round.
 // The meeting code is in the calendar event and in the call's address, so a prep always finds its call.
 // meetAgents: true or false once you used the switch. Until then it is on when the folder is there: an AI that sets the
 // folder up turns this on by itself.
 const HELPER = 'io.jdjuan.local_video', FOLDER = 'private/calls/', CODE = /^[a-z0-9-]{6,40}$/i;
 const EARLY_MS = 36 * 60 * 60 * 1000, LATE_MS = 6 * 60 * 60 * 1000;
 const MAX_QUESTIONS = 6;
 const HOOK = /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)[:/])\S+$/i;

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

 // A transcript landed in the inbox. Only that goes out: which call it was, not even its title, stays in the folder.
 const hook = async () => ((await file('webhook.txt')) || '').trim();
 async function tell(waits = [0, 2000, 8000]) {
  const url = await hook();
  if (!url) return { ok: true, told: false };
  if (!HOOK.test(url)) return { ok: false, error: 'webhook.txt needs one https address and nothing else.' };
  let error = '';
  for (const ms of waits) {
   if (ms) await new Promise(resolve => setTimeout(resolve, ms));
   try {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"event":"call.ready"}', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(15000) });
    if (response.ok) return { ok: true, told: true };
    error = `The address in webhook.txt answered with an error (${response.status}).`;
    if (response.status < 500 && response.status !== 429) break; // it is wrong or was removed: asking again changes nothing
   } catch { error = 'The address in webhook.txt did not answer.'; }
  }
  return { ok: false, error };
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
If it has a line \`missing:\` at the top, part of what the others said was never recorded. Tell the user, and do not take the
transcript for the whole conversation.

## Right when a call is ready: webhook.txt

Optional: one line, the address to call when a transcript lands in inbox, so you can file it and tell the user their tasks
while the call is fresh. It can be a T3 Code scheduled task that starts with a webhook, n8n, Zapier or your own.
SuperChrome sends it a POST with \`{"event":"call.ready"}\` and nothing about the call: read inbox. More than one call can be
waiting there, or none. The address works like a password, so never show it. Without this file, file the calls in your
daily round.
`;
 }
 // What you give your own AI to start: it reads the README above and sets itself up.
 const prompt = folder => `I use SuperChrome, a Chrome extension that records my Google Meet and Zoom calls and coaches me while I talk. It works with my AI agents through one folder on this computer:

${folder || 'the folder private/calls inside the folder SuperChrome is loaded from (the one with its manifest.json)'}

Read README.md there first: it has the format of every file.

Then do this for me, as scheduled tasks if you can create them:
1. Every day at 17:00, prepare tomorrow's calls: read my calendar, skip what needs no preparation, and write one file in prep for each of the others, from what you know about those people and what is pending with them. Then tell me, for each call, what I need to know before it, the goal and the questions, so I can change them.
2. As soon as a call ends, file it: take it from inbox, decide which project it belongs to, save the transcript or your notes there the way that project does it, and delete the file from inbox. Ask me where a kind of call belongs the first time you see it. Then show me the tasks that came out of it, numbered, and add to my task list only the ones I choose. To start on time, create a task that a webhook starts and write its address in webhook.txt. If you can't, do this at 17:00 too.

Also prepare a single call whenever I ask, like "prepare my call with Ana".`;

 globalThis.SuperChromeCallAgents = { on, turnOn, turnOff, folder, parse, isFor, prepFor, helper, why, hook, tell, readme, prompt, CODE, MAX_QUESTIONS };
})();
