// Background update alerts: NEW badge and one notification per version, daily cache, switch off clears it.
const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const src=fs.readFileSync('extension/update-alert-background.js','utf8');
const rel=v=>({tag_name:'v'+v,assets:[{name:'SuperChrome.zip',browser_download_url:`https://github.com/jdjuan/SuperChrome/releases/download/v${v}/SuperChrome.zip`}]});
const tick=async()=>{for(let i=0;i<20;i++)await new Promise(r=>setImmediate(r));};
function load(store,release,opt={}){
 const st={fetches:0,badge:'',title:'',notes:[],cleared:0,popups:0,listeners:{}};const on=n=>({addListener:f=>st.listeners[n]=f});
 const ctx={Date,AbortSignal:{timeout:()=>undefined},Promise,
  fetch:async u=>{if(u==='manifest.json')return{json:async()=>({version:opt.disk||'3.3.0'})};st.fetches++;if(opt.during)await opt.during();return{ok:true,json:async()=>release}},
  chrome:{runtime:{getManifest:()=>({version:'3.3.0'}),getURL:p=>p,onStartup:on('startup')},
   storage:{local:{get:async k=>typeof k==='string'?{[k]:store[k]}:{...k,...store},set:async s=>Object.assign(store,s)},onChanged:on('changed')},
   action:{setBadgeText:async o=>st.badge=o.text,setBadgeBackgroundColor:async()=>{},setTitle:async o=>st.title=o.title,openPopup:async()=>st.popups++},
   notifications:{create:async(id,o)=>{if(opt.blocked)throw Error('blocked');st.notes.push(o.title);},clear:()=>st.cleared++,onClicked:on('click')},
   windows:{WINDOW_ID_NONE:-1,onFocusChanged:on('focus')},tabs:{onActivated:on('tab'),create:()=>{}}}};
 ctx.globalThis=ctx;vm.runInNewContext(src,ctx);st.ctx=ctx;return st;
}
(async()=>{
 let store={},t=load(store,rel('3.4.0'));await tick();
 assert.equal(t.fetches,1);assert.equal(t.badge,'NEW');assert.match(t.title,/3\.4\.0/);assert.deepEqual(t.notes,['SuperChrome v3.4.0 is ready']);
 t=load(store,rel('3.4.0'));await tick();
 assert.equal(t.fetches,0,'daily cache');assert.equal(t.badge,'NEW');assert.equal(t.notes.length,0,'one notification per version');
 t.listeners.click('superchrome-update');await tick();assert.equal(t.popups,1);assert.equal(store.superChromeOpenUpdateBox,true);
 store.updateAlerts=false;await t.ctx.SuperChromeUpdateAlerts.evaluate();assert.equal(t.badge,'');assert.ok(t.cleared>0);
 t=load({},rel('3.3.0'));await tick();assert.equal(t.badge,'');assert.equal(t.notes.length,0,'no alert when up to date');
 t=load({},{...rel('3.9.0'),prerelease:true});await tick();assert.equal(t.badge,'');
 t=load({},{tag_name:'v3.9.0',assets:[{name:'SuperChrome.zip',browser_download_url:'https://evil.test/x.zip'}]});await tick();assert.equal(t.badge,'');
 t=load({},rel('3.4.0'),{disk:'3.4.0'});await tick();assert.equal(t.badge,'','files already on disk count as installed');assert.equal(t.notes.length,0);
 store={};t=load(store,rel('3.4.0'),{during:async()=>{store.updateAlerts=false;}});await tick();assert.equal(t.badge,'','switched off while GitHub answered');assert.equal(t.notes.length,0);
 store={};t=load(store,rel('3.4.0'),{blocked:true});await tick();assert.equal(t.badge,'NEW');assert.equal(store.superChromeUpdateNotified,undefined,'a blocked notification is tried again later');
 store={};t=load(store,rel('3.4.0'));await tick();const n=t.fetches;t.listeners.changed({updateAlerts:{newValue:true}},'local');await tick();assert.equal(t.fetches,n,'setting changes never ask GitHub again');
 assert.ok(t.listeners.focus&&t.listeners.tab&&t.listeners.startup);
 console.log('PASS: update alerts show NEW and notify once per version, reuse the daily cache, open the popup from the notification, stop when switched off, ignore untrusted or older releases or ones already on disk, respect the switch mid-check, retry blocked notifications, no extra GitHub requests on setting changes.');
})().catch(e=>{console.error(e);process.exit(1)});
