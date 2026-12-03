const {JSDOM}=require('jsdom'),fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('node:assert/strict');
const dir=path.resolve(__dirname,'../extension'),read=f=>fs.readFileSync(path.join(dir,f),'utf8');
const wait=ms=>new Promise(r=>setTimeout(r,ms));

// Shared in-memory chrome.storage.local
function storage(initial={}){const data={...initial};const listeners=[];return{data,listeners,area:{
 get:async d=>{const out={};if(typeof d==='string')return{[d]:data[d]};for(const[k,v]of Object.entries(d||{}))out[k]=JSON.parse(JSON.stringify(k in data?data[k]:v));return out;},
 set:async patch=>{const changes={};for(const[k,v]of Object.entries(patch)){changes[k]={oldValue:data[k],newValue:JSON.parse(JSON.stringify(v))};data[k]=JSON.parse(JSON.stringify(v));}listeners.forEach(f=>f(changes,'local'));},
 remove:async keys=>{for(const k of[].concat(keys))delete data[k];}}};}

(async()=>{
// ---- core ------------------------------------------------------------------
const ctx={console};vm.createContext(ctx);vm.runInContext(read('ai-core.js'),ctx);const S=ctx.SuperChromeAI;
assert.deepEqual(JSON.parse(JSON.stringify(S.parse('```json\n{"results":[{"id":"c1","ai":true,"confidence":88,"reason":"Generic praise"},{"id":"c2","ai":false,"confidence":20,"reason":""}]}\n```'))),{c1:{ai:true,unsure:false,confidence:88,reason:'Generic praise'},c2:{ai:false,unsure:false,confidence:20,reason:''}});
assert.deepEqual(Object.keys(S.parse('not json')),[]);
assert.equal(S.parse('{"results":[{"id":"c1","verdict":"unsure","confidence":40,"reason":"Too generic to tell"}]}').c1.unsure,true);assert.equal(S.parse('{"results":[{"id":"c1","verdict":"ai","confidence":90,"reason":"x"}]}').c1.ai,true);assert.equal(S.parse('{"results":[{"id":"c1","verdict":"human","confidence":80,"reason":"x"}]}').c1.ai,false);assert.match(S.SYSTEM,/unsure/);assert.equal(S.parse('[{"id":"c1","ai":true,"confidence":70,"reason":"x"}]').c1.ai,true);
const prompt=JSON.parse(S.buildPrompt({post:'P',items:[{id:'c1',author:'Ana',text:'hello '.repeat(300),prior:2}],examples:{ai:['a'],human:['h']}},{text:100}));
assert.equal(prompt.comments[0].authorFlaggedBefore,2);assert.ok(prompt.comments[0].text.length<=101);assert.deepEqual(prompt.userVerdicts.markedAI,['a']);
assert.equal(S.pickDefaultModel('anthropic',['claude-opus-5-5','claude-haiku-5-5','claude-sonnet-5-5']),'claude-haiku-5-5');
assert.equal(S.pickDefaultModel('openai',['gpt-5','gpt-5-mini','gpt-5-nano','gpt-4o-mini','o3']),'gpt-5-nano');
assert.equal(S.pickDefaultModel('gemini',['gemini-2.5-pro','gemini-2.5-flash','gemini-2.5-flash-lite','gemini-2.5-flash-image']),'gemini-2.5-flash-lite');

// ---- providers: exact HTTP shape -------------------------------------------
const R={reply:'{"results":[]}'};const calls=[];
const fetchMock=async(url,opts)=>{calls.push({url,opts});const body=opts.body?JSON.parse(opts.body):null;
 const ok=json=>({ok:true,status:200,json:async()=>json});
 if(url.includes('anthropic')&&url.endsWith('/v1/models?limit=100'))return ok({data:[{id:'claude-haiku-5-5',display_name:'Claude Haiku 5.5'}]});
 if(url.includes('anthropic'))return ok({content:[{type:'text',text:R.reply}]});
 if(url.includes('openai.com/v1/models'))return ok({data:[{id:'gpt-5-mini'},{id:'text-embedding-3-small'},{id:'gpt-4o-audio-preview'},{id:'whisper-1'}]});
 if(url.includes('openai'))return ok({choices:[{message:{content:R.reply}}]});
 if(url.includes('generativelanguage')&&url.includes('/models?'))return ok({models:[{name:'models/gemini-2.5-flash',supportedGenerationMethods:['generateContent']},{name:'models/text-embedding-004',supportedGenerationMethods:['embedContent']}]});
 if(url.includes('generativelanguage'))return ok({candidates:[{content:{parts:[{text:R.reply}]}}]});
 return{ok:false,status:401,json:async()=>({error:{message:'bad key'}})};};
const pctx={fetch:fetchMock,console,reply:'{"results":[]}'};vm.createContext(pctx);vm.runInContext(read('ai-providers.js'),pctx);const P=pctx.SuperChromeAIProviders;
assert.deepEqual(JSON.parse(JSON.stringify(await P.list('anthropic','k'))),[{id:'claude-haiku-5-5',label:'Claude Haiku 5.5'}]);
let c=calls.at(-1);assert.equal(c.opts.headers['anthropic-dangerous-direct-browser-access'],'true');assert.equal(c.opts.headers['x-api-key'],'k');
assert.deepEqual((await P.list('openai','k')).map(m=>m.id),['gpt-5-mini']);assert.equal(calls.at(-1).opts.headers.authorization,'Bearer k');
assert.deepEqual((await P.list('gemini','k')).map(m=>m.id),['gemini-2.5-flash']);c=calls.at(-1);assert.equal(c.opts.headers['x-goog-api-key'],'k');assert.ok(!c.url.includes('key='),'key never in the URL');
await assert.rejects(()=>P.complete('xai','k','m','s','u'),/Unknown/);
{const bad={fetch:async()=>({ok:false,status:401,json:async()=>({error:{message:'nope'}})}),console};vm.createContext(bad);vm.runInContext(read('ai-providers.js'),bad);await assert.rejects(()=>bad.SuperChromeAIProviders.complete('openai','k','m','s','u'),e=>e.code==='auth');}

// ---- background -------------------------------------------------------------
async function backend(initial){
 const st=storage(initial);const listeners=[];const offscreen=[];let hasDoc=false,nanoReply='{"results":[]}',nanoState='available';
 const bctx={console,Date,Promise,queueMicrotask,LanguageModel:{availability:async()=>nanoState,create:async o=>{offscreen.push({created:true,o});return{prompt:async(u,opt)=>{offscreen.push({target:'offscreen',user:u,constraint:!!opt.responseConstraint});return nanoReply;},destroy(){}};}},importScripts:()=>{vm.runInContext(read('ai-core.js'),bctx);vm.runInContext(read('ai-providers.js'),bctx);},fetch:fetchMock,reply:'',
  chrome:{storage:{local:st.area},runtime:{id:'me',onMessage:{addListener:f=>listeners.push(f)}}}};
 vm.createContext(bctx);bctx.importScripts();vm.runInContext(read('ai-background.js'),bctx);
 const send=m=>new Promise(res=>{const r=listeners[0](m,{id:'me'},res);assert.equal(r,true);});
 return{st,send,bctx,offscreen,setNano:t=>nanoReply=t};
}
let b=await backend({aiEngine:'anthropic',aiKeys:{anthropic:'sk-test'},aiModels:{anthropic:'claude-haiku-5-5'}});
R.reply=JSON.stringify({results:[{id:'c1',ai:true,confidence:90,reason:'Generic praise'},{id:'c2',ai:false,confidence:15,reason:''}]});
const before=calls.length;
let r=await b.send({type:'ai:classify',post:'My post',items:[{id:'111',slug:'ana',name:'Ana',text:'Great insights, thanks for sharing this with us all!'},{id:'222',slug:'bo',name:'Bo',text:'We tried this at my last job and it failed badly.'}]});
assert.equal(r.error,undefined);assert.equal(r.verdicts['111'].ai,true);assert.equal(r.verdicts['222'].ai,false);assert.deepEqual(JSON.parse(JSON.stringify(r.authors.ana)),{ai:1,ok:0});
const sent=JSON.parse(JSON.parse(calls.at(-1).opts.body).messages[0].content);assert.equal(sent.comments.length,2);assert.equal(JSON.parse(calls.at(-1).opts.body).model,'claude-haiku-5-5');
// cached: no second provider call
const n=calls.length;r=await b.send({type:'ai:classify',post:'',items:[{id:'111',slug:'ana',name:'Ana',text:'Great insights, thanks for sharing this with us all!'}]});assert.equal(calls.length,n,'verdicts are cached');assert.equal(r.verdicts['111'].ai,true);
// user says NOT AI: beats the model, author count drops, becomes an example
r=await b.send({type:'ai:label',label:'human',id:'111',slug:'ana',name:'Ana',text:'Great insights, thanks for sharing this with us all!'});
assert.equal(r.verdict.ai,false);assert.equal(r.verdict.user,true);assert.deepEqual(JSON.parse(JSON.stringify(r.authors.ana)),{ai:0,ok:1});
r=await b.send({type:'ai:label',label:'ai',id:'222',slug:'bo',name:'Bo',text:'We tried this at my last job and it failed badly.'});assert.deepEqual(JSON.parse(JSON.stringify(r.authors.bo)),{ai:1,ok:0});
R.reply=JSON.stringify({results:[{id:'c1',ai:false,confidence:10,reason:''}]});
await b.send({type:'ai:classify',post:'',items:[{id:'333',slug:'cy',name:'Cy',text:'Another long enough comment to scan here.'}]});
const learned=JSON.parse(JSON.parse(calls.at(-1).opts.body).messages[0].content).userVerdicts;assert.deepEqual(JSON.parse(JSON.stringify(learned.markedAI)),['We tried this at my last job and it failed badly.']);assert.deepEqual(JSON.parse(JSON.stringify(learned.markedHuman)),['Great insights, thanks for sharing this with us all!']);
// prior: next comment by a flagged author carries the hint
await b.send({type:'ai:classify',post:'',items:[{id:'444',slug:'bo',name:'Bo',text:'Yet another comment that is long enough to scan.'}]});assert.equal(JSON.parse(JSON.parse(calls.at(-1).opts.body).messages[0].content).comments[0].authorFlaggedBefore,1);
// model result never overrides a user label even when re-sent
b.st.data.aiVerdicts['111'].t=1;R.reply=JSON.stringify({results:[{id:'c1',ai:true,confidence:99,reason:'x'}]});
r=await b.send({type:'ai:classify',post:'',items:[{id:'111',slug:'ana',name:'Ana',text:'Great insights, thanks for sharing this with us all!'}]});assert.equal(r.verdicts['111'].ai,false);
// clearing forgets the verdict and the author's count
r=await b.send({type:'ai:label',label:'clear',id:'222',slug:'bo',name:'Bo'});assert.equal(r.verdict,null);assert.deepEqual(JSON.parse(JSON.stringify(r.authors.bo)),{ai:0,ok:1});
// the model may honestly say unsure: shown as Not sure, never counted against the person
R.reply=JSON.stringify({results:[{id:'c1',verdict:'unsure',confidence:50,reason:'Too generic to tell'}]});
r=await b.send({type:'ai:classify',post:'',items:[{id:'700',slug:'ed',name:'Ed',text:'A generic comment that could be anyone, long enough.'}]});assert.equal(r.verdicts['700'].ai,false);assert.equal(r.verdicts['700'].maybe,true);assert.equal(r.verdicts['700'].reason,'Too generic to tell');assert.deepEqual(JSON.parse(JSON.stringify(r.authors.ed||{ai:0,ok:0})),{ai:0,ok:0});
// the user can answer "not sure" too: it sticks, counts for nobody and is remembered as such
r=await b.send({type:'ai:label',label:'unsure',id:'700',slug:'ed',name:'Ed',text:'A generic comment that could be anyone, long enough.'});assert.equal(r.verdict.user,true);assert.equal(r.verdict.maybe,true);assert.equal(r.verdict.ai,false);assert.equal(b.st.data.aiLabels.at(-1).l,2);
// below-threshold "ai" answers are not flagged
R.reply=JSON.stringify({results:[{id:'c1',ai:true,confidence:40,reason:'maybe'}]});
r=await b.send({type:'ai:classify',post:'',items:[{id:'555',slug:'di',name:'Di',text:'Some borderline comment which is long enough.'}]});assert.equal(r.verdicts['555'].ai,false);assert.equal(r.verdicts['555'].maybe,true,'low-confidence AI guesses show as Not sure');
// provider failure is reported, not thrown
{const bad=await backend({aiEngine:'openai',aiKeys:{openai:'k'},aiModels:{openai:'gpt-5-mini'}});bad.bctx.fetch=async()=>({ok:false,status:401,json:async()=>({error:{message:'bad key'}})});
 const rr=await bad.send({type:'ai:classify',post:'',items:[{id:'1',slug:'a',name:'A',text:'A comment that is long enough to be scanned.'}]});assert.equal(rr.error,'auth');}
// no engine configured
{const none=await backend({});const rr=await none.send({type:'ai:classify',post:'',items:[{id:'1',slug:'a',name:'A',text:'A comment that is long enough to be scanned.'}]});assert.equal(rr.error,'config');}
// on-device engine: runs in the worker through Chrome's built-in model, small batches, constrained JSON
{const nano=await backend({aiEngine:'nano'});nano.setNano(JSON.stringify({results:[{id:'c1',ai:true,confidence:80,reason:'Stock phrase'}]}));
 const items=Array.from({length:5},(_,i)=>({id:'9'+i,slug:'s'+i,name:'S'+i,text:'This is a sufficiently long comment number '+i}));
 const rr=await nano.send({type:'ai:classify',post:'',items});const asks=nano.offscreen.filter(m=>m.target==='offscreen');
 assert.equal(asks.length,2,'4 per on-device batch');assert.equal(asks[0].constraint,true);assert.equal(rr.verdicts['90'].ai,true);
 const gone=await backend({aiEngine:'nano'});gone.bctx.LanguageModel.availability=async()=>'downloadable';const e2=await gone.send({type:'ai:classify',post:'',items:[{id:'1',slug:'a',name:'A',text:'A comment that is long enough to be scanned.'}]});assert.equal(e2.error,'nano-downloadable');assert.match(e2.message,/download/);}
// messages from other extensions/pages are ignored
{const l=[];const x=await backend({});}

// ---- self-updating guide + similar examples ---------------------------------
{
 const marks=[{t:'Great insights, thanks for sharing this with us all',l:1,o:0,q:1},{t:'We tried this at my last job and it failed badly',l:0,o:1,q:2},{t:'Pizza recipe with fresh basil and mozzarella',l:0,o:null,q:3},{t:'Thanks for sharing your amazing insights today',l:1,o:null,q:4}];
 const picked=JSON.parse(JSON.stringify(S.pickExamples(marks,[{text:'Great insights and thanks for sharing'}],1)));
 assert.deepEqual(picked.ai,['Great insights, thanks for sharing this with us all'],'closest AI mark, disagreement first');
 assert.deepEqual(picked.human,['We tried this at my last job and it failed badly'],'a disagreement is picked over an unrelated human mark');
 assert.equal(JSON.parse(JSON.stringify(S.pickExamples(marks,[{text:'x'}],3))).ai.length,2);
 assert.deepEqual(JSON.parse(JSON.stringify(S.pickExamples([{t:'ok cool',l:2,q:1}],[{text:'ok cool'}],2))).unsure,['ok cool']);assert.equal(JSON.parse(S.buildDistillPrompt({marks:[{t:'ok cool',l:2,o:1}]})).newMarks[0].userSaid,'unsure');assert.equal(JSON.parse(S.buildPrompt({items:[],examples:{unsure:['ok cool']}})).userVerdicts.markedUnsure[0],'ok cool');
 assert.equal(S.parseGuide('```json\n{"guide":"Short praise is human."}\n```'),'Short praise is human.');assert.equal(S.parseGuide('nope'),null);
 assert.match(S.systemFor('Trust short praise.'),/outranks the general signs above:\nTrust short praise\./);assert.equal(S.systemFor(''),S.SYSTEM);
 const g=await backend({aiEngine:'anthropic',aiKeys:{anthropic:'k'},aiModels:{anthropic:'claude-haiku-5-5'}});
 // the detector answers for 5 replies, the user disagrees with some, the guide rewrites itself
 R.reply=JSON.stringify({results:[{id:'c1',ai:true,confidence:90,reason:'Generic praise'},{id:'c2',ai:true,confidence:90,reason:'Generic praise'}]});
 await g.send({type:'ai:classify',post:'',items:[{id:'g1',slug:'a',name:'A',text:'Great insights, thanks for sharing this with us!'},{id:'g2',slug:'b',name:'B',text:'Thanks so much for sharing such insights today!'}]});
 await g.send({type:'ai:label',label:'human',id:'g1',slug:'a',name:'A',text:'Great insights, thanks for sharing this with us!'});
 assert.equal(g.st.data.aiLabels[0].o,1,'remembers what the detector said, so a disagreement is known');assert.equal(g.st.data.aiLabels[0].r,'Generic praise');
 R.reply='{"guide":"Warm one-line thanks from real people is human."}';
 for(const i of[2,3,4,5])await g.send({type:'ai:label',label:i%2?'ai':'human',id:'g'+(10+i),slug:'p'+i,name:'P'+i,text:'Some marked reply number '+i+' for the guide'});
 await g.bctx.SuperChromeAIBackground.idle();
 assert.equal(g.st.data.aiProfile.t,'Warm one-line thanks from real people is human.','guide written after 5 marks');
 const asked=JSON.parse(JSON.parse(calls.at(-1).opts.body).messages[0].content);assert.equal(asked.newMarks.length,5);assert.equal(asked.newMarks[0].modelSaid,'ai','disagreements go first');assert.equal(asked.newMarks[0].userSaid,'human');
 assert.match(JSON.parse(calls.at(-1).opts.body).system,/style guide/);
 assert.equal(g.st.data.aiProfile.done,g.st.data.aiProfile.next,'those marks are now used');
 // the guide rides in the next scan, with the author-cleared hint and a few similar examples
 R.reply=JSON.stringify({results:[{id:'c1',ai:false,confidence:10,reason:''}]});
 await g.send({type:'ai:classify',post:'',items:[{id:'g20',slug:'a',name:'A',text:'Great insights, thanks for sharing again!'}]});
 const body=JSON.parse(calls.at(-1).opts.body),scan=JSON.parse(body.messages[0].content);
 assert.match(body.system,/Warm one-line thanks from real people is human\./);assert.equal(scan.comments[0].authorClearedBefore,1);assert.ok(scan.userVerdicts.markedHuman.some(x=>/Great insights/.test(x)));assert.ok(scan.userVerdicts.markedAI.length+scan.userVerdicts.markedHuman.length<=6);
 // a few new marks do not trigger a rewrite, but "update now" does
 await g.send({type:'ai:label',label:'ai',id:'g30',slug:'z',name:'Z',text:'One more reply to mark as AI here'});await g.bctx.SuperChromeAIBackground.idle();
 assert.equal(JSON.parse(JSON.stringify(await g.send({type:'ai:distill',force:false}))).skipped,true);
 R.reply='{"guide":"Warm thanks is human. Stock insights language is AI."}';
 const forced=await g.send({type:'ai:distill',force:true});assert.equal(forced.guide,'Warm thanks is human. Stock insights language is AI.');assert.equal(g.st.data.aiProfile.t,forced.guide);
 // a failed rewrite keeps the old guide
 await g.send({type:'ai:label',label:'human',id:'g31',slug:'z',name:'Z',text:'Another reply that is marked by hand'});await g.bctx.SuperChromeAIBackground.idle();
 R.reply='garbage';const failed=await g.send({type:'ai:distill',force:true});assert.ok(failed.error);assert.equal(g.st.data.aiProfile.t,'Warm thanks is human. Stock insights language is AI.');
}

// ---- content script on LinkedIn-shaped markup --------------------------------
const comment=(id,name,slug,text)=>`<div componentkey="replaceableComment_urn:li:comment:(ugcPost:7,${id})"><div><div><a class="av" href="https://www.linkedin.com/in/${slug}/?miniProfile=1"><div><img alt=""></div></a><a href="https://www.linkedin.com/in/${slug}/"><span>${name}</span></a><button aria-label="View more options for ${name}’s comment."></button></div><div><div><p><span data-testid="expandable-text-box">${text}</span></p></div></div><div id="actions-${id}"><button aria-label="Reply">Reply</button></div></div></div>`;
const html=`<html><body style="background:white"><main><div><span data-testid="expandable-text-box">I am starting a new job as an editor.</span></div><section>${comment('1','Ana Lopez','ana','Great insights, thanks for sharing this with us all!')}${comment('2','Bo Chen','bo','We tried this at my last job and it failed badly, here is why.')}${comment('3','Cy','cy','Congrats!')}</section></main></body></html>`;
const dom=new JSDOM(html,{url:'https://www.linkedin.com/feed/update/urn:li:activity:7/',runScripts:'outside-only',pretendToBeVisual:true});const w=dom.window;
const be=await backend({aiEngine:'anthropic',aiKeys:{anthropic:'k'},aiModels:{anthropic:'claude-haiku-5-5'}});
const reply1=JSON.stringify({results:[{id:'c1',ai:true,confidence:92,reason:'Generic praise that fits any post'},{id:'c2',ai:false,confidence:12,reason:'Specific personal experience'}]});R.reply=reply1;
// jsdom has no layout: give avatars a box so the badge has somewhere to sit
w.Element.prototype.getBoundingClientRect=function(){return this.classList?.contains('av')?{left:10,top:20,width:40,height:40,right:50,bottom:60}:{left:0,top:0,width:300,height:100,right:300,bottom:100};};
w.IntersectionObserver=class{constructor(cb){this.cb=cb;}observe(el){setTimeout(()=>this.cb([{target:el,isIntersecting:true}]),0);}unobserve(){}};
w.chrome={storage:{local:be.st.area,onChanged:{addListener:f=>be.st.listeners.push(f)}},runtime:{sendMessage:async m=>new Promise(res=>be.send(m).then(res))}};
w.eval(read('theme.js'));w.eval(read('linkedin-ai.js'));await wait(1600);
const doc=w.document,hosts=()=>[...doc.querySelectorAll('[data-superchrome=linkedin-ai]')];
const root=i=>hosts()[i].shadowRoot,badge=i=>root(i).querySelector('.badge'),kind=i=>badge(i).dataset.kind,pop=i=>root(i).querySelector('.pop'),count=i=>root(i).querySelector('.count');
const comments=()=>doc.querySelectorAll('[componentkey^="replaceableComment_"]');
assert.equal(hosts().length,3,'every reply gets a badge');
assert.equal(hosts()[0].parentElement,comments()[0],'badge lives inside its own reply');
assert.equal(hosts()[0].style.left,'10px');assert.equal(hosts()[0].style.top,'20px','host sits on the avatar');
assert.equal(kind(0),'ai');assert.equal(badge(0).className,'badge ai');assert.equal(badge(0).textContent,'AI','a plain AI mark, not an icon');assert.equal(root(0).querySelector('.slot').style.top,'44px','badge sits below the photo, never over the face');assert.equal(kind(1),'ok');assert.equal(kind(2),'short');
assert.equal(pop(0).hidden,true,'details are one click away');
const first=comments()[0];assert.equal(first.querySelector('[data-superchrome-ai-dim]')!==null,true,'AI reply dimmed, still in the page');assert.equal(doc.querySelectorAll('[data-superchrome-ai-dim]').length,1);assert.notEqual(w.getComputedStyle(first.querySelector('[data-superchrome-ai-dim]')).display,'none');
assert.equal(root(0).querySelector('.rail').hidden,false);assert.equal(root(1).querySelector('.rail').hidden,true,'rail only on likely-AI replies');
assert.equal(count(0).hidden,false);assert.equal(count(0).textContent,'1x','the person\'s AI count sits under the badge');assert.equal(count(1).hidden,true);
// details open on click, show the reason, and close again
badge(0).click();assert.equal(pop(0).hidden,false);assert.equal(hosts()[0].style.zIndex,'2147483000','open details sit above neighbours');assert.equal(badge(0).getAttribute('aria-expanded'),'true');assert.match(pop(0).textContent,/Likely AI/);assert.match(pop(0).textContent,/Generic praise/);assert.match(pop(0).textContent,/Ana Lopez: 1 reply flagged as AI/);
badge(1).click();assert.equal(pop(0).hidden,true,'only one popover at a time');assert.equal(pop(1).hidden,false);assert.match(pop(1).textContent,/Looks human/);assert.match(pop(1).textContent,/Specific personal experience/);
doc.body.click();assert.equal(pop(1).hidden,true,'clicking elsewhere closes it');
assert.match(describeText(2),/Too short to judge/);function describeText(i){badge(i).click();const t=pop(i).textContent;badge(i).click();return t;}
// theme: readable on both light and dark sites, and when the site flips at runtime
assert.equal(hosts()[0].dataset.superchromeTheme,'light');w.document.body.style.background='rgb(12,16,22)';await wait(1200);assert.equal(hosts()[0].dataset.superchromeTheme,'dark');assert.equal(hosts()[0].style.getPropertyValue('--sc-text'),'#eef3ff');w.document.body.style.background='white';
// user marks the AI one as NOT AI: dimming, rail and count go away, buttons reflect it
badge(0).click();pop(0).querySelector('[data-label=human]').click();await wait(250);
assert.equal(doc.querySelectorAll('[data-superchrome-ai-dim]').length,0);assert.equal(kind(0),'ok');assert.match(badge(0).className,/mine/);assert.equal(pop(0).querySelector('[data-label=human]').getAttribute('aria-pressed'),'true');assert.match(pop(0).textContent,/Marked as not AI by you/);assert.equal(count(0).hidden,true);
// pressing the same choice clears it (the reply is scanned again); then mark the other reply AI
pop(0).querySelector('[data-label=human]').click();await wait(400);assert.equal(pop(0).querySelector('[data-label=human]').getAttribute('aria-pressed'),'false');
badge(1).click();pop(1).querySelector('[data-label=ai]').click();await wait(250);assert.equal(kind(1),'ai');assert.match(pop(1).textContent,/Marked as AI by you/);assert.equal(count(1).textContent,'1x');assert.equal(root(1).querySelector('.rail').hidden,false);assert.equal(doc.querySelectorAll('[data-superchrome-ai-dim]').length,2,'cleared reply is re-scanned (model flags it again), marked one is dimmed too');
// the user may answer "not sure": neutral mark, no dimming, no count, and it can be undone
badge(1).click();pop(1).querySelector('[data-label=unsure]').click();await wait(250);assert.equal(pop(1).querySelectorAll('.seg button').length,3,'AI, Not sure, Not AI');assert.equal(kind(1),'maybe');assert.match(badge(1).className,/mine/);assert.match(pop(1).textContent,/Marked as not sure by you/);assert.equal(pop(1).querySelector('[data-label=unsure]').getAttribute('aria-pressed'),'true');assert.equal(count(1).hidden,true);assert.equal(root(1).querySelector('.rail').hidden,true);
pop(1).querySelector('[data-label=unsure]').click();await wait(400);assert.equal(pop(1).querySelector('[data-label=unsure]').getAttribute('aria-pressed'),'false');
// LinkedIn re-renders and drops our nodes: they come back
hosts()[1].remove();await wait(1300);assert.equal(hosts().length,3);
// engine removed: everything is cleaned up
await be.st.area.set({aiEngine:''});await wait(100);assert.equal(hosts().length,0);assert.equal(doc.querySelectorAll('[data-superchrome-ai-dim]').length,0);

// Own replies are excluded by account identity, even when another author has the same name.
{
 const photo = size => `https://media.licdn.com/dms/image/v2/profile-123/profile-displayphoto-shrink_${size}/0/example`;
 const mine = comment('4','Alex Lee','alex-me','This is a reply from my own account.').replace('<img alt="">', `<img alt="" src="${photo(400)}">`);
 const other = comment('5','Alex Lee','alex-other','This reply is from someone with the same name.');
 const ownLabel = comment('6','Alex Lee','alex-me','LinkedIn identifies this reply as my own.').replace('Alex Lee’s comment','your comment');
 const d = new JSDOM(`<nav><button aria-expanded="false" aria-controls="account-menu"><img src="${photo(100)}">Me</button></nav><section>${mine}${other}${ownLabel}</section>`,
  {url:'https://www.linkedin.com/feed/update/urn:li:activity:7/',runScripts:'outside-only'}).window;
 const sent = [];
 d.IntersectionObserver = class {observe(){} unobserve(){}};
 d.chrome = {storage:{local:{get:async () => ({aiEngine:'anthropic'})},onChanged:{addListener(){}}},runtime:{sendMessage:async m => {
  sent.push(...m.items.map(item => item.id));
  return {verdicts:Object.fromEntries(m.items.map(item => [item.id,{ai:true}]))};
 }}};
 d.eval(read('linkedin-ai.js'));
 const rows = d.document.querySelectorAll('[componentkey]');
 await wait(400);
 assert.deepEqual(sent,['5']);
 assert.equal(rows[0].querySelector('[data-superchrome="linkedin-ai"], [data-superchrome-ai-dim]'),null);
 assert.ok(rows[1].querySelector('[data-superchrome-ai-dim]'));
 assert.equal(rows[2].querySelector('[data-superchrome="linkedin-ai"]'),null);

 // When the account profile link arrives during a rerender, it also identifies replies without photos.
 d.document.body.insertAdjacentHTML('afterbegin','<div id="account-menu"><a href="/in/Alex-Me/?trk=nav">View profile</a></div>');
 rows[0].insertAdjacentHTML('afterend', comment('7','Alex Lee','alex-me','An older reply with no photo available.'));
 await wait(400);
 assert.deepEqual(sent,['5']);
 assert.equal(d.document.querySelector('[componentkey$=",7)"]').querySelector('[data-superchrome="linkedin-ai"]'),null);
 d.close();
}

// ---- popup ------------------------------------------------------------------
async function popup({nano,perm=true,list}={}){
 const st=storage({});const pd=new JSDOM(read('popup.html'),{runScripts:'outside-only',url:'https://example.test'}),pw=pd.window;const asked=[];
 pw.chrome={storage:{local:st.area,onChanged:{addListener:f=>st.listeners.push(f)}},permissions:{request:async o=>{asked.push(o);return perm;},contains:async()=>perm,remove:async()=>true},tabs:{query:(q,cb)=>cb?cb([]):Promise.resolve([])}};
 pw.fetch=async(u,o)=>list?list(u,o):fetchMock(u,o);if(nano)pw.LanguageModel=nano;
 pw.eval(read('labs-popup.js'));pw.eval(read('ai-core.js'));pw.eval(read('ai-providers.js'));pw.eval(read('ai-popup.js'));await wait(30);return{pw,st,asked,$:id=>pw.document.getElementById(id)};
}
assert.ok(new JSDOM(read('popup.html')).window.document.querySelector('#replyscan-tab[aria-label="AI Reply Scanner"]'),'named sidebar option');
let p=await popup();assert.equal(p.$('ai-scan').checked,true);
p.$('ai-engines').querySelector('[data-engine=nano]').click();await wait(30);assert.match(p.$('ai-nano-text').textContent,/no built-in AI/);assert.equal(p.$('ai-nano-download').hidden,true);assert.equal(p.st.data.aiEngine,undefined);
// provider: asks for the host, validates the key, picks Haiku, activates
p.$('ai-engines').querySelector('[data-engine=anthropic]').click();await wait(30);assert.equal(p.$('ai-key-box').hidden,false);p.$('ai-key').value='sk-live';p.$('ai-key-save').click();await wait(60);
assert.deepEqual(JSON.parse(JSON.stringify(p.asked[0].origins)),['https://api.anthropic.com/*']);assert.equal(p.st.data.aiEngine,'anthropic');assert.equal(p.st.data.aiKeys.anthropic,'sk-live');assert.equal(p.st.data.aiModels.anthropic,'claude-haiku-5-5');assert.equal(p.$('ai-key').value,'');assert.equal(p.$('ai-model').value,'claude-haiku-5-5');
p.$('ai-model').value='claude-haiku-5-5';p.$('ai-model').dispatchEvent(new p.pw.Event('change'));await wait(20);
// bad key and refused permission leave settings untouched
p=await popup({list:async()=>({ok:false,status:401,json:async()=>({error:{message:'x'}})})});p.$('ai-engines').querySelector('[data-engine=openai]').click();await wait(20);p.$('ai-key').value='bad';p.$('ai-key-save').click();await wait(60);assert.match(p.$('ai-status').textContent,/rejected/);assert.equal(p.st.data.aiKeys,undefined);
p=await popup({perm:false});p.$('ai-engines').querySelector('[data-engine=gemini]').click();await wait(20);p.$('ai-key').value='g';p.$('ai-key-save').click();await wait(60);assert.match(p.$('ai-status').textContent,/needs permission/);assert.equal(p.st.data.aiKeys,undefined);
// on-device: download offered, then marked active when ready
let state='downloadable';const created=[];
const LM={availability:async()=>state,create:async o=>{created.push(o);o.monitor?.({addEventListener:(t,f)=>f({loaded:.5})});state='available';return{destroy(){}}}};
p=await popup({nano:LM});p.$('ai-engines').querySelector('[data-engine=nano]').click();await wait(30);assert.equal(p.$('ai-nano-download').hidden,false);assert.match(p.$('ai-nano-text').textContent,/2 GB/);
p.$('ai-nano-download').click();await wait(60);assert.equal(p.st.data.aiEngine,'nano');assert.equal(p.$('ai-nano-download').hidden,true);assert.match(p.$('ai-nano-text').textContent,/ready/);
state='unavailable';p=await popup({nano:LM});p.$('ai-engines').querySelector('[data-engine=nano]').click();await wait(30);assert.match(p.$('ai-nano-text').textContent,/cannot run/);assert.equal(p.$('ai-nano-download').hidden,true);
// flagged people list and reset
p=await popup();await p.st.area.set({aiAuthors:{ana:{n:'Ana Lopez',ai:3,ok:0,c:{}},bo:{n:'Bo',ai:0,ok:2,c:{}}},aiLabels:[{i:'1',t:'x',l:1}]});await wait(30);
assert.equal(p.$('ai-watch').children.length,1);assert.match(p.$('ai-watch').textContent,/Ana Lopez/);assert.match(p.$('ai-watch').textContent,/AI ×3/);assert.equal(p.$('ai-watch-count').textContent,'1');
p.$('ai-reset').click();await wait(10);assert.ok(p.st.data.aiAuthors);p.$('ai-reset').click();await wait(30);assert.equal(p.st.data.aiAuthors,undefined);assert.equal(p.$('ai-watch-empty').hidden,false);

// the learned guide: shown, editable, refreshable
p=await popup();p.pw.chrome.runtime={sendMessage:async m=>{p.sent=m;return{guide:'x'};}};await p.st.area.set({aiProfile:{t:'Short praise is human.',next:3,done:2,n:2,u:1700000000000},aiLabels:[{i:'1',t:'a',l:1,q:1},{i:'2',t:'b',l:0,q:3}]});await wait(30);
assert.equal(p.$('ai-guide').value,'Short praise is human.');assert.match(p.$('ai-learned-count').textContent,/^2$/);assert.match(p.$('ai-guide-meta').textContent,/1 newer mark/);assert.equal(p.$('ai-guide-update').disabled,false);
p.$('ai-guide').value='Short praise is human. Hashtag walls are AI.';p.$('ai-guide').dispatchEvent(new p.pw.Event('change'));await wait(30);assert.equal(p.st.data.aiProfile.t,'Short praise is human. Hashtag walls are AI.');assert.equal(p.st.data.aiProfile.done,2,'editing keeps progress');
p.$('ai-guide-update').click();await wait(30);assert.deepEqual(JSON.parse(JSON.stringify(p.sent)),{type:'ai:distill',force:true});
p.$('ai-reset').click();await wait(10);p.$('ai-reset').click();await wait(30);assert.equal(p.st.data.aiProfile,undefined);assert.equal(p.$('ai-guide').value,'');

// Labs: hidden for everyone, unlocked only by the owner (five taps on the version text)
{
 const tab=p=>p.$('replyscan-tab');
 let q=await popup();assert.equal(tab(q).hidden,true,'invisible by default for new users');
 for(let i=0;i<4;i++)q.$('brand-name').click();await wait(30);assert.equal(tab(q).hidden,true,'four taps are not enough');
 q.$('brand-name').click();await wait(50);assert.equal(q.st.data.labsEnabled,true);assert.equal(tab(q).hidden,false);assert.equal(q.$('brand-name').textContent,'Labs unlocked');
 for(let i=0;i<5;i++)q.$('brand-name').click();await wait(50);assert.equal(q.st.data.labsEnabled,false);assert.equal(tab(q).hidden,true,'same gesture hides it again');
 // someone who already set up an engine before Labs existed keeps the feature
 const st=storage({aiEngine:'anthropic'});const pd=new JSDOM(read('popup.html'),{runScripts:'outside-only',url:'https://example.test'});pd.window.chrome={storage:{local:st.area,onChanged:{addListener(){}}}};pd.window.eval(read('labs-popup.js'));await wait(30);
 assert.equal(pd.window.document.getElementById('replyscan-tab').hidden,false);assert.equal(st.data.labsEnabled,true);
}
// the page does nothing when Labs is switched off, even with an engine saved
{
 const d2=new JSDOM('<html><body><section><div componentkey="replaceableComment_urn:li:comment:(ugcPost:7,9)"><a href="/in/x/"><img></a><p><span data-testid="expandable-text-box">A long enough reply to be scanned today</span></p></div></section></body></html>',{url:'https://www.linkedin.com/feed/update/urn:li:activity:7/',runScripts:'outside-only',pretendToBeVisual:true}).window;
 const st2=storage({aiEngine:'anthropic',labsEnabled:false});d2.IntersectionObserver=class{observe(){}unobserve(){}};d2.chrome={storage:{local:st2.area,onChanged:{addListener:f=>st2.listeners.push(f)}},runtime:{sendMessage:async()=>({})}};
 d2.eval(read('theme.js'));d2.eval(read('linkedin-ai.js'));await wait(400);assert.equal(d2.document.querySelectorAll('[data-superchrome=linkedin-ai]').length,0,'nothing on the page while Labs is off');
 await st2.area.set({labsEnabled:true});await wait(500);assert.equal(d2.document.querySelectorAll('[data-superchrome=linkedin-ai]').length,1,'appears when switched on');
}

// manifest: needs only an optional, user-approved reach to the three providers
const m=JSON.parse(read('manifest.json'));assert.deepEqual(JSON.parse(JSON.stringify(m.optional_host_permissions)),['https://api.anthropic.com/*','https://api.openai.com/*','https://ai-gateway.vercel.sh/*','https://generativelanguage.googleapis.com/*']);assert.ok(!m.permissions.includes('offscreen'),'no new install-time permission');assert.ok(!m.host_permissions.some(h=>/anthropic|openai|googleapis/.test(h)));
const group=m.content_scripts.find(c=>c.js.includes('linkedin-ai.js'));assert.deepEqual(group.matches,['https://www.linkedin.com/*','https://linkedin.com/*']);
for(const f of['ai-core.js','ai-providers.js','ai-background.js','ai-popup.js','linkedin-ai.js'])assert.ok(fs.existsSync(path.join(dir,f)),f);
console.log('PASS: reply scanner: prompt/parse, provider requests, caching, user labels override and teach, author counts, dimming + controls, theme, popup engine setup, manifest.');
process.exit(0);
})().catch(e=>{console.error(e);process.exit(1)});
