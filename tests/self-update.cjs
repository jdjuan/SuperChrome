// Background self-reload: reloads only when the manifest on disk stays at a different version.
const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const src=fs.readFileSync('extension/self-update-background.js','utf8');
async function run(diskVersions,calls=()=>[],{code='3.14.0',diskCode='3.14.0',downloading=()=>false}={}){
 let reloads=0,i=0,ask;const retries=[];const listeners={};const on=n=>({addListener:f=>listeners[n]=f});
 const ctx={setTimeout:(f,ms)=>{if(ms===10000){retries.push(f);return 1;}f();},clearTimeout(){},Date,superChromeCodeVersion:code,superChromeDownloading:downloading,SuperChromeCalls:{listCalls:async()=>calls(i)},fetch:async file=>({text:async()=>`globalThis.superChromeCodeVersion = '${diskCode}';`,json:async()=>{const v=diskVersions[Math.min(i++,diskVersions.length-1)];if(v===null)throw Error('partial');return{version:v};}}),
  chrome:{runtime:{id:'x',onMessage:{addListener:f=>ask=f},getManifest:()=>({version:'3.14.0'}),getURL:p=>p,reload:()=>reloads++},windows:{WINDOW_ID_NONE:-1,onFocusChanged:on('focus')},tabs:{onActivated:on('tab')},webNavigation:{onCommitted:on('nav')}}};
 ctx.globalThis=ctx;vm.runInNewContext(src,ctx);for(let k=0;k<10;k++)await new Promise(r=>setImmediate(r));
 return {get reloads(){return reloads;},listeners,retries,waits:()=>new Promise(r=>ask({type:'superChromeUpdateWaits'},{id:'x'},r)),code:()=>{let c;ask({type:'superChromeCode'},{id:'x'},r=>c=r.code);return c;}};
}
(async()=>{
 assert.equal((await run(['3.14.0'])).reloads,0);
 assert.equal((await run(['3.15.0','3.15.0'])).reloads,1);
 assert.equal((await run(['3.15.0','3.15.1'])).reloads,0);
 assert.equal((await run([null])).reloads,0);
 const r=await run(['3.14.0']);assert.ok(r.listeners.focus&&r.listeners.tab&&r.listeners.nav);
 // During a call it waits, then restarts by itself.
 const now=Date.now(),settle=async()=>{for(let k=0;k<10;k++)await new Promise(r=>setImmediate(r));};
 let calls=[{status:'recording',startedAt:now-3600000,lastAudioAt:now-20000}];
 const c=await run(['3.15.0'],()=>calls);assert.equal(c.reloads,0,'never during a recorded call');assert.equal((await c.waits()).waiting,true);assert.equal(c.retries.length,1);
 calls=[{status:'transcribing',endedAt:now-30000}];c.retries.at(-1)();await settle();assert.equal(c.reloads,0,'nor while its transcript is made');
 calls=[{status:'ready'}];c.retries.at(-1)();await settle();assert.equal(c.reloads,1,'as soon as it is done');
 assert.equal((await run(['3.15.0'],()=>[{status:'recording',startedAt:now-3600000,lastAudioAt:now-600000},{status:'transcribing',endedAt:now-3600000}])).reloads,1,'a call left behind does not hold it');
 assert.equal((await run(['3.15.0'],i=>i?(calls.n=(calls.n||0)+1)>1?[{status:'recording',startedAt:now}]:[]:[])).reloads,0,'a call that starts while the files settle holds it');
 // Files replaced while the browser was closed: the manifest is already the new one, but this background is the old code.
 const old={code:'3.6.1',diskCode:'3.14.0'},o=await run(['3.14.0'],()=>[],old);assert.equal(o.reloads,1,'an old background restarts');assert.equal(o.code(),'3.6.1','and says which one it is');
 assert.equal((await run(['3.14.0'],()=>[],{code:'3.13.0',diskCode:'3.13.0'})).reloads,0,'never again and again when the files hold no other code');
 assert.equal((await run(['3.14.0'],()=>[],{code:'3.14.0',diskCode:'3.15.0'})).reloads,0,'files still being copied: the manifest comes last');
 assert.equal((await run(['3.14.0'],()=>[{status:'recording',startedAt:now}],old)).reloads,0,'also waits for a call');
 // A video download holds it as well.
 let busy=true;const d=await run(['3.15.0'],()=>[],{downloading:()=>busy});assert.equal(d.reloads,0);const w=await d.waits();assert.equal(w.waiting,true);assert.equal(w.what,'download');assert.equal((await c.waits()).what,'');
 busy=false;d.retries.at(-1)();await settle();assert.equal(d.reloads,1,'as soon as the download is done');
 console.log('PASS: an old background under a new manifest restarts itself once; downloads hold an update; self-reload only when new files are fully on disk; idle when versions match or manifest is mid-copy; waits for a recorded call and its transcript; wakes on focus, tab switch and navigation.');
})().catch(e=>{console.error(e);process.exit(1)});
