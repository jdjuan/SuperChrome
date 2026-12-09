const {JSDOM}=require('jsdom'),fs=require('fs'),assert=require('node:assert/strict');
const tick=()=>new Promise(r=>setTimeout(r,35));
const source=fs.readFileSync('extension/instagram-audio.js','utf8');
// A page with Instagram players. A player is a shell with one video and, for real players, Instagram's audio button
// (the icon's label says whether it is muted). Clicking the button toggles Instagram's own state, like on the site.
function player(w,{button=true,height=600,top=0}={}) {
 const shell=w.document.createElement('div'),v=w.document.createElement('video');v.src='https://example.test/'+Math.random()+'.mp4';
 Object.defineProperty(v,'paused',{value:false,writable:true,configurable:true});
 v.getBoundingClientRect=()=>({width:400,height,top,bottom:top+height,left:0,right:400});v.muted=true;v.playCalls=0;v.play=()=>{v.playCalls++;v.paused=false;return Promise.resolve();};
 shell.append(v);
 if(button){const b=w.document.createElement('div');b.setAttribute('role','button');b.clicks=0;const icon=()=>b.querySelector('svg');
  b.innerHTML='<svg aria-label="Audio is muted"></svg>';b.onclick=()=>{b.clicks++;const now=icon().getAttribute('aria-label')==='Audio is muted';icon().setAttribute('aria-label',now?'Audio is playing':'Audio is muted');v.muted=!now;};shell.append(b);shell.button=b;}
 w.document.body.append(shell);return {v,shell,button:shell.button};
}
async function setup({enabled=true,url='https://www.instagram.com/reels/abc/',activation=true,health}={}) {
 const dom=new JSDOM('<body></body>',{url,runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;
 let change,now=1000,interval;const store={instagramAutoUnmute:enabled,...(health&&{instagramAudioHealth:health})};
 w.Date.now=()=>now;w.setInterval=f=>{interval=f;return 1;};
 // A real click of yours is trusted; jsdom's clicks never are, so the page's listeners get one by hand.
 const listeners={},add=w.document.addEventListener.bind(w.document);w.document.addEventListener=(type,f,o)=>{(listeners[type]||=[]).push(f);add(type,f,o);};
 const act={hasBeenActive:activation};Object.defineProperty(w.navigator,'userActivation',{value:act});
 w.chrome={runtime:{getManifest:()=>({version:'9.9.9'})},storage:{local:{get:async d=>typeof d==='string'?{[d]:store[d]}:{...d,...store},set:async v=>Object.assign(store,v)},onChanged:{addListener:fn=>change=fn}}};
 const first=player(w);w.eval(source);await tick();
 return {w,store,act,first,player:o=>player(w,o),health:()=>w.document.documentElement.dataset.superchromeAudioHealth,
  change:value=>change({instagramAutoUnmute:{newValue:value}},'local'),at:async ms=>{now+=ms;interval();await tick();},youClick:()=>(listeners.click||[]).forEach(f=>f({isTrusted:true}))};
}
(async()=>{
 // A playing reel gets its sound, through Instagram's own button so its setting stays in step; a moment later the
 // self-check sees it still has sound and says ok.
 let p=await setup();assert.equal(p.first.v.muted,false,'existing playing reel unmutes');assert.equal(p.first.button.clicks,1,'uses Instagram audio control');
 assert.equal(p.first.button.querySelector('svg').getAttribute('aria-label'),'Audio is playing');
 await p.at(1600);assert.equal(p.health(),'ok');assert.deepEqual(p.store.instagramAudioHealth.status,'ok');assert.equal(p.store.instagramAudioHealth.version,'9.9.9');
 // Your mute stays; a new video in the same player gets its sound, and zero volume is restored.
 p.first.button.click();p.first.v.dispatchEvent(new p.w.Event('playing'));await tick();assert.equal(p.first.v.muted,true,'manual mute persists');
 p.first.v.src='https://example.test/second.mp4';p.first.v.volume=0;await tick();assert.equal(p.first.v.muted,false);assert.equal(p.first.v.volume,1,'zero volume restored for a new video');
 const next=p.player();await tick();assert.equal(next.v.muted,false,'a reel added by Instagram unmutes');
 // Previews without Instagram's audio button (Explore, profile grids) stay silent, and so does a player covered by another.
 p=await setup({url:'https://www.instagram.com/explore/'});
 const preview=p.player({button:false,height:246});await tick();assert.equal(preview.v.muted,true,'Explore preview stays silent');
 const under=p.player();const overlay=p.w.document.createElement('div');p.w.document.body.append(overlay);
 p.w.document.elementFromPoint=(x,y)=>overlay;under.v.src='https://example.test/under.mp4';await tick();assert.equal(under.v.muted,true,'a covered player stays silent');
 p.w.document.elementFromPoint=()=>under.shell.firstChild;under.v.dispatchEvent(new p.w.Event('playing'));await tick();assert.equal(under.v.muted,false,'uncovered, it gets its sound');
 await p.at(4000);assert.notEqual(p.health(),'failing','previews on Explore are not a broken player');
 // Self-check: a big player on a reel page without any audio button SuperChrome knows means Instagram changed it.
 p=await setup();const renamed=p.player({button:false,height:700});await tick();assert.equal(renamed.v.muted,true);
 await p.at(1000);assert.notEqual(p.health(),'failing','not after one look');await p.at(2100);assert.equal(p.health(),'failing');
 assert.deepEqual([p.store.instagramAudioHealth.status,p.store.instagramAudioHealth.reason],['failing','no-button']);
 // Self-check: a player that goes silent again by itself (Instagram re-muted it) is failing too; a mute of yours is not.
 p=await setup();await p.at(500);p.w.document.body.click();p.first.v.muted=true;await p.at(1100);assert.equal(p.store.instagramAudioHealth.reason,'muted-again','a scripted click is not you');
 p=await setup();await p.at(500);p.first.button.click();p.youClick();await p.at(1100);assert.notEqual(p.health(),'failing','you muted it: not a failure');assert.equal(p.first.v.muted,true,'and it stays muted');
 // Before your first click: one try; Chrome refused (it paused the video), so it plays silently again until a click.
 p=await setup({activation:false,enabled:false});
 Object.defineProperty(p.first.v,'muted',{get(){return this._m;},set(value){this._m=value;if(!value&&!p.act.hasBeenActive&&p.refuse)this.paused=true;},configurable:true});p.first.v._m=true;p.refuse=true;
 p.change(true);assert.equal(p.first.v.muted,true,'back to silent');assert.equal(p.first.v.paused,false,'and playing');assert.equal(p.first.v.playCalls,1);
 assert.equal(p.first.button.clicks,0,'Instagram setting untouched');assert.equal(p.health(),'needs-click');
 p.first.v.dispatchEvent(new p.w.Event('playing'));await tick();assert.equal(p.first.v.playCalls,1,'no second try before the click');
 p.act.hasBeenActive=true;p.w.document.body.click();await tick();assert.equal(p.first.v.muted,false,'first click brings the sound');assert.equal(p.first.button.clicks,1);
 // Chrome allowed sound before the first click (a site you play media on often): sound at once.
 p=await setup({activation:false});assert.equal(p.first.v.muted,false,'allowed without a click');
 // Off: nothing happens; switched on, the current player gets its sound; other sites untouched; offscreen and paused players wait.
 p=await setup({enabled:false});assert.equal(p.first.v.muted,true);p.change(true);assert.equal(p.first.v.muted,false);p.change(false);assert.equal(p.health(),undefined);
 const quiet=p.player();quiet.v.dispatchEvent(new p.w.Event('playing'));await tick();assert.equal(quiet.v.muted,true,'off stays off');
 p=await setup({enabled:false});const far=p.player({top:2000});p.change(true);assert.equal(far.v.muted,true,'offscreen player stays silent');
 const paused=p.player();paused.v.paused=true;paused.v.src='https://example.test/p.mp4';await tick();assert.equal(paused.v.muted,true);paused.v.paused=false;paused.v.dispatchEvent(new p.w.Event('playing'));await tick();assert.equal(paused.v.muted,false);
 p=await setup({url:'https://example.com/'});assert.equal(p.first.v.muted,true,'other hosts untouched');
 // Popup: the switch saves; a failing self-check of this version shows a warning, an old version's does not.
 const popup=async health=>{const d=new JSDOM(fs.readFileSync('extension/popup.html','utf8'),{runScripts:'outside-only'});let saved,changed;
  d.window.chrome={runtime:{getManifest:()=>({version:'9.9.9'})},storage:{local:{get:async defaults=>({...defaults,instagramAudioHealth:health}),set:async data=>saved=data},onChanged:{addListener:f=>changed=f}}};
  d.window.eval(fs.readFileSync('extension/instagram-audio-popup.js','utf8'));await tick();return {doc:d.window.document,d,saved:()=>saved,change:c=>changed(c,'local')};};
 let pop=await popup(null);const toggle=pop.doc.querySelector('#instagram-audio-enabled');assert.equal(toggle.checked,true);assert.equal(pop.doc.querySelector('.feed-health'),null);
 toggle.checked=false;toggle.dispatchEvent(new pop.d.window.Event('change'));await tick();assert.deepEqual(pop.saved().instagramAutoUnmute,false);
 pop=await popup({status:'failing',reason:'no-button',version:'9.9.9'});const note=pop.doc.querySelector('#instagram-audio-enabled').closest('.tile').querySelector('.feed-health');
 assert.match(note.textContent,/^Instagram changed its video player/);assert.equal(note.nextElementSibling.id,'instagram-audio-status');
 pop.change({instagramAudioHealth:{newValue:{status:'ok',version:'9.9.9'}}});assert.equal(pop.doc.querySelector('.feed-health'),null,'cleared once it works');
 pop=await popup({status:'failing',version:'1.0.0'});assert.equal(pop.doc.querySelector('.feed-health'),null,'an old version report is not shown');
 console.log('PASS: Instagram auto-unmute through its own button, previews and covered players silent, first-click retry, self-check (ok, no button, re-muted), manual mute, new sources/players, visibility, paused players, live settings, popup persistence and warning.');
})().catch(e=>{console.error(e);process.exit(1)});
