// Instagram in another language (Spanish): the download button and auto-unmute find Instagram's icons by shape,
// not by their English labels. Reruns the English suites with the Spanish markup Instagram actually serves.
const fs=require('fs');
const run=(file,swaps)=>{let src=fs.readFileSync(file,'utf8');for(const [a,b] of swaps){if(!src.includes(a))throw Error(file+': missing '+a);src=src.split(a).join(b);}new Function('require',src)(require);};
const SHARE_ES='<svg aria-label="Compartir"><path d="M13.973 20.046 21.77 6.928"></path><line x1="7.488" x2="15.515" y1="12.208" y2="7.641"></line></svg>';
run('tests/instagram-images.cjs',[['<svg aria-label="Share"></svg>',SHARE_ES]]);
const MUTE='<svg aria-label="El audio está silenciado"><path d="M1.5 13.3c-.8 0-1.5.7"></path></svg>',PLAY='<svg aria-label="El audio se está reproduciendo."><path d="M16.636 7.028a1.5"></path></svg>';
run('tests/instagram-audio.cjs',[
 [`b.innerHTML='<svg aria-label="Audio is muted"></svg>'`,`b.innerHTML='${MUTE}'`],
 [`const now=icon().getAttribute('aria-label')==='Audio is muted';icon().setAttribute('aria-label',now?'Audio is playing':'Audio is muted');`,`const now=!!icon().querySelector('path[d^="M1.5"]');b.innerHTML=now?'${PLAY}':'${MUTE}';`],
 [`'Audio is playing')`,`'El audio se está reproduciendo.')`]]);
// A post opened as its own page has no <article>: the button still goes after the page's Share icon.
run('tests/instagram-images.cjs',[['<main><article>','<main><div>'],["querySelector('article')","querySelector('main>div')"],['</section></article></main>','</section></div></main>'],['<svg aria-label="Share"></svg>',SHARE_ES],['{width:24,height:24,top:0,left:0,right:24,bottom:24}','{width:24,height:24,top:600,left:0,right:24,bottom:624}']]);
