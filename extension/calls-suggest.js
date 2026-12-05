(() => {
 if (globalThis.SuperChromeCallSuggest) return;
 // Live suggestions during a recorded Meet call. Every 2 minutes, when a new piece of the call has been transcribed,
 // a small model reads the whole transcript so far (plus the user's call playbooks) and answers whether there is ONE
 // thing worth showing now: a question to ask, something to clarify, a point to mention or something to confirm.
 // Most of the time the answer is nothing, and nothing is shown.
 const MODEL = 'anthropic/claude-haiku-5.5';
 const MIN_WORDS = 60, NEW_WORDS = 40, MIN_CONFIDENCE = 0.75, MAX_TRANSCRIPT = 60000;
 const KINDS = ['ask', 'clarify', 'mention', 'confirm'];

 const SYSTEM = `You quietly help the user during a live video call. Every 2 minutes you get the transcript so far.
Speaker names can be imperfect: "Other speaker" is anyone but the user. The user is marked "(the user)".

Decide whether there is ONE thing worth putting on the user's screen right now:
- ask: a question the user should ask,
- clarify: something said that is vague or ambiguous and matters (a date, a number, who decides, what "soon" means),
- mention: a point the user should bring up (an answer to an objection, something they planned to cover),
- confirm: something to agree on before the call ends (next step, date, price, who does what).

Most of the time the right answer is nothing. Only suggest when it is clearly useful at this moment, specific to this
conversation, not already covered or answered in the transcript, and not one of the earlier suggestions. If a playbook
matches the call, prefer what it says must be covered and use its facts; never invent facts, prices or promises.
No small talk, no generic advice, nothing the user already said or did.

Write "text" (what the user may say or ask) in the language the people in the call speak; a call in Spanish gets Spanish.
"why" is a short private note for the user, in English. "text": at most 14 words, addressed to the user,
starting with a verb. "why": at most 20 words. Later in the call, favour next steps and confirmations.

Reply with JSON only, no other text:
{"language": "<language the people speak, e.g. Spanish>", "playbook": "<the matching playbook's name, or null>", "suggest": true or false, "kind": "ask|clarify|mention|confirm", "text": "...", "why": "...", "confidence": 0.0 to 1.0}`;

 const words = text => (text.match(/\S+/g) || []).length;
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

 function request(call, T, playbooks, now = Date.now()) {
  const earlier = (call.suggestions || []).map(s => `- [${T.clock(s.t)}] ${s.kind}: ${s.text}`).join('\n') || '(none)';
  const user = [
   `Call title: ${T.titleOf(call)}`,
   `Other people in the call: ${T.peopleOf(call).join(', ') || 'unknown'}`,
   `The user: ${T.selfOf(call) || 'unknown name'}`,
   `Time into the call: ${T.clock(now - call.startedAt)}`,
   `Earlier suggestions (never repeat these):\n${earlier}`,
   `Call playbooks:\n${playbooks.trim() || '(none: be extra strict, suggest only clear gaps)'}`,
   `Transcript so far:\n${transcriptOf(call, T)}`
  ].join('\n\n');
  return { model: MODEL, max_tokens: 1500, temperature: 0.2, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }] };
 }

 // The model's answer, or null when there is nothing worth showing.
 function parse(content, call) {
  const match = String(content || '').match(/\{[\s\S]*\}/);
  if (!match) return { show: null, playbook: null };
  let data;
  try { data = JSON.parse(match[0]); } catch { return { show: null, playbook: null }; }
  const playbook = typeof data.playbook === 'string' && data.playbook.trim() && !/^null$/i.test(data.playbook.trim()) ? data.playbook.trim().slice(0, 120) : null;
  const text = String(data.text || '').trim().slice(0, 160), why = String(data.why || '').trim().slice(0, 240);
  const kind = KINDS.includes(data.kind) ? data.kind : 'ask';
  const repeated = (call.suggestions || []).some(s => norm(s.text) === norm(text));
  const show = data.suggest === true && text && Number(data.confidence) >= MIN_CONFIDENCE && !repeated ? { kind, text, why } : null;
  return { show, playbook };
 }

 globalThis.SuperChromeCallSuggest = { MODEL, SYSTEM, transcriptOf, due, request, parse, KINDS };
})();
