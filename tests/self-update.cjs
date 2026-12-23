// Background self-reload: reloads only when the manifest on disk stays at a different version.
const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const src=fs.readFileSync('extension/self-update-background.js','utf8');
async function run(diskVersions,calls=()=>[]){
 let reloads=0,i=0,ask;const retries=[];const listeners={};const on=n=>({addListener:f=>listeners[n]=f});
 const ctx={setTimeout:(f,ms)=>{if(ms===10000){retries.push(f);return 1;}f();},clearTimeout(){},Date,SuperChromeCalls:{listCalls:async()=>calls(i)},fetch:async()=>({json:async()=>{const v=diskVersions[Math.min(i++,diskVersions.length-1)];if(v===null)throw Error('partial');return{version:v};}}),
  chrome:{runtime:{id:'x',onMessage:{addListener:f=>ask=f},getManifest:()=>({version:'3.14.0'}),getURL:p=>p,reload:()=>reloads++},windows:{WINDOW_ID_NONE:-1,onFocusChanged:on('focus')},tabs:{onActivated:on('tab')},webNavigation:{onCommitted:on('nav')}}};
 ctx.globalThis=ctx;vm.runInNewContext(src,ctx);for(let k=0;k<10;k++)await new Promise(r=>setImmediate(r));
 return {get reloads(){return reloads;},listeners,retries,waits:()=>new Promise(r=>ask({type:'superChromeUpdateWaits'},{id:'x'},r))};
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
 console.log('PASS: self-reload only when new files are fully on disk; idle when versions match or manifest is mid-copy; waits for a recorded call and its transcript; wakes on focus, tab switch and navigation.');
})().catch(e=>{console.error(e);process.exit(1)});
