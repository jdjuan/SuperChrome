const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const code = fs.readFileSync(path.join(__dirname, '../extension/call-site.js'), 'utf8');
const load = (url, html) => { const dom = new JSDOM(html, { url, runScripts: 'outside-only' }); dom.window.eval(code); return dom.window; };

// Zoom web client: meeting code, in-call, mute, people and title.
let w = load('https://app.zoom.us/wc/84512345678/join?fromPWA=1', `<title>Zoom</title>
 <div class="meeting-info-container__topic">Weekly sync</div>
 <div class="video-avatar__avatar video-avatar__avatar--active"><div class="video-avatar__avatar-footer">Ana Pérez</div></div>
 <div class="video-avatar__avatar"><div class="video-avatar__avatar-footer">Juan Herrera (Host, me)</div></div>
 <button class="join-audio-container__btn" aria-label="unmute my microphone"></button>
 <button class="footer__leave-btn" aria-label="Leave">Leave</button>`);
let site = w.SuperChromeCallSite;
assert.equal(site.id, 'zoom');
assert.equal(site.code(), '84512345678');
assert.ok(site.inCall());
assert.ok(site.micMuted());
assert.ok(site.othersPresent());
assert.equal(site.title(), 'Weekly sync');
const state = { people: new Set(), selfName: '', sawSilent: false };
assert.deepEqual([...site.talking(state)], ['Ana Pérez']);
assert.deepEqual([...state.people].sort(), ['Ana Pérez', 'Juan Herrera']);
const mic = w.document.querySelector('.join-audio-container__btn');
for (const [label, muted] of [['mute my microphone', false], ['unmute my microphone', true], ['Join Audio', true], ['Silenciar', false], ['Desactivar mi micrófono', false], ['Activar mi micrófono', true], ['Reactivar audio', true], ['Stummschalten', true]]) {
 mic.setAttribute('aria-label', label);
 assert.equal(site.micMuted(), muted, label);
}
mic.remove();
assert.ok(site.micMuted(), 'no microphone button counts as muted');

// Before joining, other URL shapes, no leave button.
w = load('https://us02web.zoom.us/wc/join/91234567890', '<title>Zoom Meeting</title>');
site = w.SuperChromeCallSite;
assert.equal(site.code(), '91234567890');
assert.ok(!site.inCall());
assert.equal(site.title(), 'Zoom call 91234567890');

// Meet keeps its own rules.
w = load('https://meet.google.com/abc-defg-hij', '<title>Meet - Design review</title><button aria-label="Leave call"></button>');
site = w.SuperChromeCallSite;
assert.equal(site.id, 'meet');
assert.equal(site.code(), 'abc-defg-hij');
assert.ok(site.inCall());
assert.equal(site.title(), 'Design review');

const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../extension/manifest.json'), 'utf8'));
const scripts = manifest.content_scripts.find(c => c.js.includes('meet-recorder.js'));
assert.ok(scripts.matches.includes('https://*.zoom.us/wc/*'));
const at = name => scripts.js.indexOf(name);
assert.ok(at('call-site.js') > -1 && at('call-site.js') < at('meet-coach.js') && at('call-site.js') < at('meet-coach-open.js') && at('call-site.js') < at('meet-recorder.js'));
assert.ok(!scripts.all_frames, 'one recorder per tab: top frame only');
assert.ok(manifest.content_scripts.some(c => c.js.includes('meet-audio-tap.js') && c.matches.includes('https://*.zoom.us/wc/*') && c.run_at === 'document_start'));
console.log('PASS: call sites: Zoom web client code, in-call, mute, speakers, people and title; Meet unchanged; manifest loads call-site.js first on Meet and Zoom.');
