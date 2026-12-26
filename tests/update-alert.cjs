// Background update alerts: NEW badge and one notification per version, daily cache, switch off clears it.
const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const src=fs.readFileSync('extension/update-alert-background.js','utf8');
const rel=v=>({tag_name:'v'+v,assets:[{name:'SuperChrome.zip',browser_download_url:`https://github.com/jdjuan/SuperChrome/releases/download/v${v}/SuperChrome.zip`}]});
const tick=async()=>{for(let i=0;i<20;i++)await new Promise(r=>setImmediate(r));};
function load(store,release,opt={}){
 const st={fetches:0,badge:'',title:'',notes:[],cleared:0,popups:0,listeners:{}};const on=n=>({addListener:f=>st.listeners[n]=f});
 const ctx={Date,AbortSignal:{timeout:()=>undefined},Promise,
  fetch:async u=>{if(u==='manifest.json')return{json:async()=>({version:opt.disk||'3.3.0'})};st.fetches++;if(opt.during)await opt.during();if(opt.offline)throw Error('offline');return{ok:true,json:async()=>release}},
  chrome:{runtime:{id:'me',getManifest:()=>({version:'3.3.0'}),getURL:p=>p,onStartup:on('startup'),onInstalled:on('installed'),onMessage:on('message'),lastError:null,connectNative:()=>{const port={sent:[],l:{},onMessage:{addListener:f=>port.l.msg=f},onDisconnect:{addListener:f=>port.l.dis=f},postMessage:m=>{port.sent.push(m);opt.native?.(port);},disconnect:()=>{}};st.port=port;return port;}},
   storage:{local:{get:async k=>typeof k==='string'?{[k]:store[k]}:{...k,...store},set:async s=>Object.assign(store,s),remove:async ks=>ks.forEach(k=>delete store[k])},onChanged:on('changed')},
   action:{setBadgeText:async o=>st.badge=o.text,setBadgeBackgroundColor:async()=>{},setTitle:async o=>st.title=o.title,openPopup:async()=>{if(opt.noWindow)throw Error('no window');st.popups++;}},
   notifications:{create:async(id,o)=>{if(opt.blocked)throw Error('blocked');st.notes.push(o.title);},clear:()=>st.cleared++,onClicked:on('click'),onButtonClicked:on('button')},
   windows:{WINDOW_ID_NONE:-1,onFocusChanged:on('focus'),onCreated:on('created')},tabs:{onActivated:on('tab'),create:()=>{}}}};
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
 // One click: the button runs the helper; success marks the update, an old helper explains and opens the prompt.
 store={};t=load(store,rel('3.4.0'),{native:p=>{p.l.msg({message:'Downloading v3.4.0…'});p.l.msg({ok:true,version:'3.4.0',message:'Installed v3.4.0.'});}});await tick();
 const before=t.popups;t.listeners.button('superchrome-update');await tick();assert.equal(JSON.stringify(t.port.sent),'[{"action":"update"}]');assert.equal(store.superChromeUpdateJob.state,'done');assert.equal(store.superChromeJustUpdated,'3.4.0');assert.equal(t.popups,before,'a successful update opens nothing');
 store={};t=load(store,rel('3.4.0'),{native:p=>p.l.msg({ok:false,error:'Unknown action'})});await tick();
 const before2=t.popups;t.listeners.button('superchrome-update');await tick();assert.equal(store.superChromeUpdateJob.state,'error');assert.match(store.superChromeUpdateJob.message,/Copy update prompt/);assert.equal(t.popups,before2+1,'a failed update shows the popup');
 store={};t=load(store,rel('3.4.0'),{native:p=>{t.ctx.chrome.runtime.lastError={message:'Specified native messaging host not found.'};p.l.dis();}});await tick();
 let replied;t.listeners.message({type:'superChromeUpdateNow'},{id:'me'},r=>replied=r);await tick();assert.equal(replied.ok,true);assert.match(store.superChromeUpdateJob.message,/isn’t set up/);
 let web;t.listeners.message({type:'superChromeUpdateNow'},{id:'me',tab:{id:1},url:'https://evil.test/'},r=>web=r);assert.equal(web,undefined,'websites cannot start an update');
 let other;t.listeners.message({type:'superChromeUpdateNow'},{id:'someone-else'},r=>other=r);assert.equal(other,undefined,'other extensions cannot start an update');
 let tab;t.listeners.message({type:'superChromeUpdateNow'},{id:'me',tab:{id:2},url:'popup.html'},r=>tab=r);assert.equal(tab.ok,true,'the popup opened in a tab can');
 store={};t=load(store,rel('3.4.0'),{native:p=>p.l.msg({ok:true,installed:false,version:'3.4.0',message:'Already up to date.'})});await tick();
 t.listeners.button('superchrome-update');await tick();assert.equal(store.superChromeUpdateJob.state,'current');assert.equal(store.superChromeJustUpdated,undefined,'nothing installed: no restart');
 store={superChromeJustUpdated:'3.3.0',superChromeUpdateJob:{state:'done'}};t=load(store,rel('3.3.0'));await tick();assert.equal(t.notes.join(),'SuperChrome is now v3.3.0');assert.equal(store.superChromeJustUpdated,undefined);
 // Chrome starting asks GitHub even when the saved answer is only minutes old (the reported bug).
 store={superChromeUpdateCache:{checkedAt:Date.now()-5*60000,release:rel('3.3.0')}};t=load(store,rel('3.4.0'));await tick();assert.equal(t.fetches,0);assert.equal(t.badge,'');
 t.listeners.startup();await tick();assert.equal(t.fetches,1,'startup asks GitHub fresh');assert.equal(t.badge,'NEW');assert.equal(t.notes.join(),'SuperChrome v3.4.0 is ready');
 store={superChromeUpdateCache:{checkedAt:Date.now()-2*3600000,release:rel('3.3.0')}};t=load(store,rel('3.4.0'));await tick();assert.equal(t.fetches,1,'a saved answer older than an hour is refreshed');
 store={superChromeUpdateCache:{checkedAt:Date.now()-5*60000,release:rel('3.3.0')}};t=load(store,rel('3.4.0'));await tick();t.listeners.created();await tick();assert.equal(t.fetches,1,'a new window asks GitHub fresh');assert.equal(t.badge,'NEW');
 t.listeners.created();await tick();assert.equal(t.fetches,1,'but not twice within a minute');
 // Offline when it asks: the update already found stays announced, and it asks again after ten minutes, not an hour.
 store={superChromeUpdateCache:{checkedAt:Date.now()-2*3600000,release:rel('3.4.0')}};t=load(store,rel('3.4.0'),{offline:true});await tick();assert.equal(t.fetches,1);assert.equal(t.badge,'NEW');
 const wait=Date.now()-store.superChromeUpdateCache.checkedAt;assert.ok(wait>49*60000&&wait<51*60000,'next try in ten minutes');
 store={};t=load(store,rel('3.4.0'),{offline:true});await tick();assert.equal(t.badge,'');
 // Blocked notifications: SuperChrome opens its own popup with the update box, once per version, retrying on focus.
 store={};t=load(store,rel('3.4.0'),{blocked:true});await tick();assert.equal(t.popups,1,'popup opens by itself');assert.equal(store.superChromeOpenUpdateBox,true);assert.equal(store.superChromeUpdatePopped,'3.4.0');
 t=load(store,rel('3.4.0'));await tick();assert.equal(t.popups,0,'only once per version');
 store={};const o={noWindow:true};t=load(store,rel('3.4.0'),o);await tick();assert.equal(store.superChromeUpdatePopped,undefined);o.noWindow=false;t.listeners.focus(1);await tick();assert.equal(t.popups,1,'tries again when a window gets focus');
 assert.ok(t.listeners.installed);
 assert.ok(t.listeners.focus&&t.listeners.tab&&t.listeners.startup);
 console.log('PASS: update alerts show NEW and notify once per version, reuse the daily cache, open the popup from the notification, stop when switched off, ignore untrusted or older releases or ones already on disk, respect the switch mid-check, retry blocked notifications, no extra GitHub requests on setting changes; Chrome starting always asks GitHub, a new window asks fresh, saved answers last an hour; Update now runs the helper, explains a missing or old helper, and confirms after the restart.');
})().catch(e=>{console.error(e);process.exit(1)});
