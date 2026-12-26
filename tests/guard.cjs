// Popup protection: tabs a site opens on its own are blocked or closed; tabs you open yourself always stay.
const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const read=f=>fs.readFileSync('extension/'+f,'utf8'),tick=async()=>{for(let i=0;i<10;i++)await new Promise(r=>setImmediate(r));};
const link=(href,target='')=>({tagName:'A',href,target});
// A click as the page sees it. trusted: made by a person, not by a script.
const event=(type,path,extra={})=>({type,isTrusted:true,button:type==='auxclick'?1:0,metaKey:false,ctrlKey:false,shiftKey:false,composedPath:()=>path,stopped:false,preventDefault(){this.stopped=true;},stopImmediatePropagation(){},...extra});

// ---- guard.js, in the page's own world -------------------------------------------------------------
function page(href='https://site.test/film',{top=true}={}){
 const on={},doc={},opened=[],location=new URL(href);let now=5000;
 const w={location,addEventListener:(t,f)=>on[t]=f,open:url=>{opened.push(url);return {};}};w.window=w;w.top=top?w:{};w.self=w;
 w.document={addEventListener:(t,f)=>doc[t]=f,querySelector:()=>null};w.URL=URL;w.performance={now:()=>now};w.Array=Array;w.Reflect=Reflect;
 vm.createContext(w);vm.runInContext(read('guard.js'),w);
 return {w,opened,protect:on=>doc.__cuevana_guard_state({detail:on}),later:ms=>now+=ms,fire:e=>{on[e.type]?.(e);return e;}};
}
{
 const p=page(),ad=link('https://ads.test/win','_blank'),film=link('https://site.test/other');
 assert.equal(p.fire(event('click',[ad])).stopped,false,'nothing is touched while protection is off');assert.ok(p.w.open('https://ads.test'));
 p.protect(true);
 assert.equal(p.fire(event('click',[ad])).stopped,true,'a plain click on an outside link is blocked');
 assert.equal(p.w.open('https://ads.test'),null);assert.equal(p.w.open('https://site.test/own'),null,'a script cannot open tabs');
 for(const key of ['metaKey','ctrlKey','shiftKey']){assert.equal(p.fire(event('click',[film],{[key]:true})).stopped,false,key+'+click opens your tab');assert.equal(p.fire(event('click',[ad],{[key]:true})).stopped,false,'also on a link to another site');}
 assert.equal(p.fire(event('auxclick',[film])).stopped,false,'so does the middle button');
 assert.equal(p.fire(event('auxclick',[ad],{button:2})).stopped,true);
 assert.equal(p.fire(event('click',[ad],{metaKey:true,isTrusted:false})).stopped,true,'a Cmd+click made up by the page is not yours');
 // A site that opens its own page by script on your Cmd+click may; an ad riding on the same click may not.
 p.fire(event('click',[],{metaKey:true}));assert.ok(p.w.open('/watch?v=1'));assert.equal(p.w.open('https://ads.test'),null);assert.equal(p.w.open(),null);assert.equal(p.w.open('about:blank'),null);
 p.later(1500);assert.equal(p.w.open('/watch?v=1'),null,'only right after the click');
}

// ---- bridge.js, which knows what you opened ----------------------------------------------------------
function bridge(href='https://site.test/film'){
 const on={},sent=[];let ask,now=1000000;
 const w={location:new URL(href),addEventListener:(t,f)=>(on[t]??=[]).push(f),document:{dispatchEvent:e=>sent.push(e.detail)},CustomEvent:class{constructor(t,o){this.detail=o.detail;}},URL,Math,Date:{now:()=>now},
  chrome:{runtime:{sendMessage:async()=>({enabled:true}),onMessage:{addListener:f=>ask=f}},storage:{onChanged:{addListener(){}}}}};w.window=w;
 vm.createContext(w);vm.runInContext(read('bridge.js'),w);
 return {sent,fire:e=>on[e.type]?.forEach(f=>f(e)),later:ms=>now+=ms,yours:(url,after=20)=>{let r;ask({type:'guardOpened',url,at:now+after},{},x=>r=x);return r.yours;}};
}
(async()=>{
 let b=bridge();await tick();assert.deepEqual(b.sent,[true]);
 const film=link('https://site.test/other'),out=link('https://friend.test/');
 assert.equal(b.yours('https://ads.test/win'),false,'nobody clicked');
 b.fire(event('click',[film]));assert.equal(b.yours(film.href),false,'a plain click never asks for a tab');
 b.fire(event('click',[film],{metaKey:true}));assert.equal(b.yours(film.href),true);assert.equal(b.yours('https://ads.test/win'),false,'an ad opened by the same click still closes');assert.equal(b.yours('about:blank'),false);
 b.fire(event('click',[{tagName:'IMG'},out],{metaKey:true}));assert.equal(b.yours(out.href),true,'a link to another site is yours too');
 out.href='https://friend.test/?tracked=1';assert.equal(b.yours(out.href),true,'also when the site rewrites the link as you click');
 b.later(1500);assert.equal(b.yours(out.href),false,'only right after the click');
 b.fire(event('auxclick',[film]));assert.equal(b.yours(film.href),true,'middle button');
 b=bridge();b.fire(event('click',[film],{metaKey:true,isTrusted:false}));assert.equal(b.yours(film.href),false,'made-up clicks do not count');
 b.fire(event('click',[{tagName:'DIV'}],{metaKey:true}));assert.equal(b.yours('https://site.test/by-script'),true,'the site opening its own page for your Cmd+click');assert.equal(b.yours('https://ads.test'),false);
 // Right-click menu: whatever you pick from it, once, but not a tab that opens in the same instant.
 b=bridge();b.fire(event('contextmenu',[film],{button:2}));assert.equal(b.yours('https://ads.test/win',30),false,'an ad that opens as you right-click');
 assert.equal(b.yours('https://search.test/?q=text',900),true,'a search or link picked from the menu');assert.equal(b.yours(film.href,1200),false,'one tab per menu');
 b.fire(event('contextmenu',[film],{button:2}));b.fire(event('pointerdown',[film]));assert.equal(b.yours(film.href,900),false,'the menu closed when you clicked elsewhere');

 // ---- background.js ----------------------------------------------------------------------------------
 const calls={removed:[],asked:[],injected:[],cleared:[],set:[]},L={};let answer=()=>({yours:false}),url='https://www.youtube.com/watch?v=1',sites={'www.youtube.com':true},store={aiKeys:{gateway:'g',openai:'o'}};
 const ctx={URL,Object,Promise,importScripts:()=>{},chrome:{
  runtime:{onMessage:{addListener:f=>L.message=f},onInstalled:{addListener:f=>L.installed=f}},
  webNavigation:{getFrame:async()=>({url}),onCreatedNavigationTarget:{addListener:f=>L.target=f}},
  storage:{local:{get:async k=>typeof k==='string'?{[k]:store[k]}:{...k,sites},set:async d=>{calls.set.push(d);Object.assign(store,d);},remove:async k=>calls.cleared.push(...k)}},
  scripting:{executeScript:async o=>{calls.injected.push(o);}},
  tabs:{remove:async id=>calls.removed.push(id),sendMessage:async(id,m,o)=>{calls.asked.push([id,m,o]);return answer();},query:async()=>[{id:1,url:'https://www.youtube.com/'},{id:2,url:'https://example.com/'},{id:3,url:'https://cineb.st/movie'}]}}};
 vm.createContext(ctx);vm.runInContext(read('policy.js'),ctx);vm.runInContext(read('background.js'),ctx);
 const target={sourceTabId:5,sourceFrameId:7,tabId:9,url:'https://www.youtube.com/watch?v=2',timeStamp:123};
 await L.target(target);assert.deepEqual(calls.removed,[9],'a tab the site opened closes');
 assert.equal(JSON.stringify(calls.asked[0]),JSON.stringify([5,{type:'guardOpened',url:target.url,at:123},{frameId:7}]),'asks the frame it came from');
 answer=()=>({yours:true});await L.target({...target,tabId:10});assert.deepEqual(calls.removed,[9],'a tab you opened stays');
 answer=()=>{throw Error('Could not establish connection.');};await L.target({...target,tabId:11});assert.deepEqual(calls.removed,[9,11],'no answer: closed, as before');
 url='https://example.com/';calls.asked.length=0;await L.target({...target,tabId:12});assert.deepEqual(calls.removed,[9,11],'other sites are left alone');assert.equal(calls.asked.length,0);
 // After an update, protected pages that were already open get their link to SuperChrome back.
 await L.installed({reason:'update'});assert.deepEqual(calls.injected.map(o=>[o.target.tabId,o.target.allFrames,o.files.join()]),[[1,true,'bridge.js'],[3,true,'bridge.js']]);
 // The AI reply scanner is gone with everything it saved, except the key call transcripts use.
 assert.equal(JSON.stringify(store.aiKeys),'{"gateway":"g"}');for(const key of ['aiEngine','aiModels','aiScan','aiAuthors','aiLabels','aiVerdicts','aiProfile'])assert.ok(calls.cleared.includes(key),key);assert.ok(!calls.cleared.includes('aiKeys'));
 store.aiKeys={gateway:'g'};calls.set.length=0;await L.installed({reason:'update'});assert.equal(calls.set.length,0);
 console.log('PASS: popup protection blocks and closes what sites open on their own, keeps every tab you open with Cmd, Ctrl, Shift, the middle button or the right-click menu, ignores made-up clicks, reconnects open pages after an update, and clears what the removed AI reply scanner saved without touching the call transcripts key.');
})().catch(e=>{console.error(e);process.exit(1)});
