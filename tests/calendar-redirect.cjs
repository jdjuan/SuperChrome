const vm=require('node:vm'),fs=require('fs'),assert=require('node:assert/strict');
(async()=>{
let listener,filter;const updates=[],removed=[],timers=[];let store={},frameUrl='chrome://newtab/';
const ctx={URL,setTimeout:f=>timers.push(f),chrome:{webNavigation:{onBeforeNavigate:{addListener:(f,o)=>{listener=f;filter=o;}},getFrame:async()=>({url:frameUrl})},storage:{local:{get:async d=>({...d,...store}),set:async d=>Object.assign(store,d)}},tabs:{update:async(id,d)=>updates.push([id,d.url]),remove:async id=>removed.push(id)}}};
ctx.globalThis=ctx;vm.runInNewContext(fs.readFileSync('extension/calendar-redirect-background.js','utf8'),ctx);
const {isCalendarHome}=ctx.calendarRedirect;
for(const u of ['https://calendar.google.com/','https://calendar.google.com/calendar','https://calendar.google.com/calendar/u/0/r','https://calendar.google.com/calendar/u/1/r/week/2026/12/7','https://calendar.google.com/calendar/r?pli=1'])assert.equal(isCalendarHome(u),true,u);
for(const u of ['https://calendar.google.com/calendar/event?eid=abc','https://calendar.google.com/calendar/u/0/r/eventedit/abc','https://calendar.google.com/calendar/render?action=TEMPLATE','https://calendar.google.com/calendar/u/0/r/settings','https://evil.test/calendar','http://calendar.google.com/'])assert.equal(isCalendarHome(u),false,u);
assert.equal(JSON.stringify(filter.url),'[{"hostEquals":"calendar.google.com"}]');
const nav=(url,frameId=0)=>listener({tabId:5,frameId,url});
await nav('https://calendar.google.com/');assert.equal(updates.length,0,'off while Labs is hidden');
store.labsEnabled=true;await nav('https://calendar.google.com/calendar/event?eid=x');await nav('https://calendar.google.com/',1);assert.equal(updates.length,0,'event links and subframes stay');
await nav('https://calendar.google.com/');assert.equal(updates[0].join(),'5,cron://');assert.equal(timers.length,0,'first time keeps the tab for Chrome\'s question');
await nav('https://calendar.google.com/calendar/u/0/r');timers.forEach(f=>f());assert.deepEqual(removed,[5],'empty tab closes');
frameUrl='https://example.com/';await nav('https://calendar.google.com/');assert.equal(timers.length,1,'tab with a page stays open');
store.calendarToNotion=false;await nav('https://calendar.google.com/');assert.equal(updates.length,3,'toggle off');
console.log('PASS: Notion Calendar redirect is Labs-only, home views only, keeps event links and non-empty tabs.');
})().catch(e=>{console.error(e);process.exit(1)});
