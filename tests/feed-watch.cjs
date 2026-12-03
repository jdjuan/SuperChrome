const {JSDOM}=require('jsdom'),fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const read=f=>fs.readFileSync(path.join(__dirname,'../extension',f),'utf8'),tick=()=>new Promise(r=>setTimeout(r,0));
function page(url,body,attr){
 const store={},d=new JSDOM(`<html${attr?' '+attr:''}><body>${body}</body></html>`,{url,runScripts:'outside-only'}),w=d.window;let now=1000,interval;
 w.Date.now=()=>now;w.setInterval=f=>interval=f;
 // jsdom has no layout: an element has a size unless it or an ancestor is display:none.
 w.Element.prototype.getBoundingClientRect=function(){for(let e=this;e;e=e.parentElement)if(w.getComputedStyle(e).display==='none')return{width:0,height:0};return{width:500,height:300};};
 w.chrome={runtime:{getManifest:()=>({version:'9.9.9'})},storage:{local:{get:async()=>({feedHealth:store.feedHealth}),set:async v=>Object.assign(store,v)}}};
 w.eval(read('feed-watch.js'));
 return{w,store,doc:w.document,at:async ms=>{now+=ms;interval();await tick();await tick();}};
}
(async()=>{
 // Broken blocker: X Home is "hidden" but posts stay visible, so the backup rule takes over.
 let p=page('https://x.com/home','<main><div contenteditable="true">Compose</div><article id="a">Post</article><article id="b">Post</article><div role="dialog"><article id="m">Modal</article></div></main>','data-superchrome-x-focus');
 await p.at(0);assert.equal(p.doc.documentElement.dataset.superchromeFeedHealth,'checking');assert.equal(p.doc.querySelectorAll('[data-superchrome-feed-fallback]').length,0);
 await p.at(2100);assert.equal(p.doc.documentElement.dataset.superchromeFeedHealth,'fallback');
 assert.deepEqual([...p.doc.querySelectorAll('[data-superchrome-feed-fallback]')].map(e=>e.id),['a','b']);
 assert.equal(p.doc.querySelector('#a').getBoundingClientRect().width,0);assert.equal(p.doc.querySelector('#m').getBoundingClientRect().width>0,true);
 assert.equal(p.store.feedHealth.x.status,'fallback');assert.equal(p.store.feedHealth.x.version,'9.9.9');
 // New posts are hidden at once after fallback; a break (attribute removed) shows them again.
 const late=p.doc.createElement('article');p.doc.querySelector('main').append(late);await p.at(100);assert.ok(late.hasAttribute('data-superchrome-feed-fallback'));
 p.doc.documentElement.removeAttribute('data-superchrome-x-focus');await p.at(100);assert.ok(p.doc.querySelector('#a').getBoundingClientRect().width>0);assert.equal(p.doc.documentElement.dataset.superchromeFeedHealth,undefined);
 // Working blocker: posts already hidden, so the page reports ok after settling.
 p=page('https://x.com/home','<style>html[data-superchrome-x-focus] main article{display:none}</style><main><article>Post</article></main>','data-superchrome-x-focus');
 await p.at(0);await p.at(5100);assert.equal(p.doc.documentElement.dataset.superchromeFeedHealth,'ok');assert.equal(p.store.feedHealth.x.status,'ok');
 // Blocker off or not Home: nothing is touched.
 p=page('https://x.com/home','<main><article>Post</article></main>');await p.at(0);await p.at(5000);assert.equal(p.doc.querySelectorAll('[data-superchrome-feed-fallback]').length,0);assert.equal(p.store.feedHealth,undefined);
 p=page('https://www.youtube.com/feed/subscriptions','<ytd-rich-item-renderer>Video</ytd-rich-item-renderer>','data-sc-youtube-feed');await p.at(0);await p.at(5000);assert.equal(p.doc.querySelectorAll('[data-superchrome-feed-fallback]').length,0);
 p=page('https://www.youtube.com/','<ytd-rich-item-renderer>Video</ytd-rich-item-renderer>','data-sc-youtube-feed');await p.at(0);await p.at(2100);assert.equal(p.store.feedHealth.youtube.status,'fallback');
 p=page('https://www.linkedin.com/feed/','<main><div componentkey="update-card-focus-1">Post</div></main>','data-superchrome-linkedin-focus');await p.at(0);await p.at(2100);assert.equal(p.store.feedHealth.linkedin.status,'fallback');
 p=page('https://www.instagram.com/','<main><article>Post</article></main>','data-superchrome-instagram-focus');await p.at(0);await p.at(2100);assert.equal(p.store.feedHealth.instagram.status,'fallback');
 // Popup warning appears only for sites on the backup rule and clears when fixed.
 const pd=new JSDOM(read('popup.html'),{runScripts:'outside-only'});let change;pd.window.chrome={storage:{local:{get:async()=>({feedHealth:{x:{status:'fallback'},youtube:{status:'ok'}}})},onChanged:{addListener:f=>change=f}}};
 pd.window.eval(read('feed-health-popup.js'));await tick();const doc=pd.window.document;
 assert.match(doc.querySelector('#x-focus-controls .feed-health').textContent,/^X changed its page/);assert.equal(doc.querySelector('#youtube-focus-controls .feed-health'),null);
 assert.equal(doc.querySelector('#x-focus-controls .feed-health').nextElementSibling.id,'x-focus-status');
 change({feedHealth:{newValue:{x:{status:'ok'}}}},'local');assert.equal(doc.querySelector('.feed-health'),null);
 console.log('PASS: feed watch backup rule per site, grace/settle timing, dialogs and composer untouched, breaks, health reporting, popup warning.');
})().catch(e=>{console.error(e);process.exit(1)});
