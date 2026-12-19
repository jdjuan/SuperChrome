(() => {
 const API='https://api.github.com/repos/jdjuan/SuperChrome/releases/latest';
 const ROOT='https://github.com/jdjuan/SuperChrome/releases';
 const current=chrome.runtime.getManifest().version;
 const status=document.getElementById('update-status'),copy=document.getElementById('copy-update-prompt'),check=document.getElementById('check-updates'),reload=document.getElementById('reload-superchrome'),steps=document.getElementById('update-steps'),openExt=document.getElementById('open-extensions'),label=document.getElementById('update-label'),box=document.getElementById('update-box');
 let latest=null,busy=false,forced=false;
 // The header pill shows the version; it turns into "Update to vX" and opens the update dropdown when one is out.
 const pill=(state,text,title)=>{check.dataset.s=state;label.textContent=text;check.title=title||'';};
 pill('ok',`v${current}`,'Check for updates');
 const parts=v=>/^\d+(\.\d+){0,3}$/.test(v)?v.split('.').map(Number):null;
 function newer(a,b){a=parts(a);b=parts(b);if(!a||!b)return false;for(let i=0;i<4;i++){if((a[i]||0)!==(b[i]||0))return(a[i]||0)>(b[i]||0);}return false;}
 function validate(r){
  const version=String(r.tag_name||'').replace(/^v/,'');
  if(!parts(version)||r.draft||r.prerelease)throw Error('Invalid release');
  const base=`${ROOT}/download/v${version}/`;
  const asset=r.assets?.find(a=>a.name==='SuperChrome.zip');
  if(!asset||asset.browser_download_url!==base+'SuperChrome.zip')throw Error('Missing release package');
  return {version,url:asset.browser_download_url,checksum:base+'SHA256SUMS.txt'};
 }
 function render(r){
  latest=r;copy.hidden=!newer(r.version,current);
  status.textContent=copy.hidden?`v${current} · Up to date`:`v${r.version} available · Installed v${current}`;
  if(!copy.hidden){pill('new',`Update to v${r.version}`,'A new version is ready');return;}
  box.hidden=true;
  if(forced){pill('ok','Up to date',`v${current} is the latest version`);setTimeout(()=>{if(label.textContent==='Up to date')pill('ok',`v${current}`,'Check for updates');},2000);}
  else pill('ok',`v${current}`,'Up to date. Click to check again');
 }
 async function refresh(force=false){
  if(busy)return;busy=true;check.disabled=true;forced=force;
  try{
   const {superChromeUpdateCache:cache}=await chrome.storage.local.get('superChromeUpdateCache');
   if(!force&&cache&&Date.now()-cache.checkedAt>=0&&Date.now()-cache.checkedAt<86400000){if(cache.release)render(validate(cache.release));else{status.textContent=`v${current} · Check unavailable`;pill('err',`v${current}`,'Update check unavailable. Click to retry');}return;}
   status.textContent='Checking updates…';pill('checking','Checking…');
   const response=await fetch(API,{credentials:'omit',cache:'no-store',headers:{Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(8000)});
   if(!response.ok)throw Error('Check unavailable');
   const release=await response.json();render(validate(release));
   await chrome.storage.local.set({superChromeUpdateCache:{checkedAt:Date.now(),release}});
  }catch{
   status.textContent=`v${current} · Couldn’t check. Try again.`;pill('err',`v${current}`,'Couldn’t check for updates. Click to retry');
   // Cache failed attempts too, avoiding a request on every popup open.
   await chrome.storage.local.set({superChromeUpdateCache:{checkedAt:Date.now()}}).catch(()=>{});
  }finally{busy=false;check.disabled=false;}
 }
 copy.onclick=async()=>{
  if(!latest||!newer(latest.version,current))return;
  const prompt=`Update my existing SuperChrome extension from ${current} to ${latest.version} in Chrome and/or Brave. Download ${latest.url} and ${latest.checksum}. Verify the ZIP against SHA-256 before using it, and inspect the manifest and bundled sources. Find the existing installed extension folder; ask me for its location if needed. Back up the folder, then replace extension files IN PLACE using the folder containing manifest.json from the ZIP. Do not uninstall the extension, clear browser storage, overwrite unrelated files or change its manifest key. Preserve extension ID ${chrome.runtime.id} and browser preferences. The ZIP includes a helper subfolder; keep any existing helper and native-host registrations working, and only update them if needed after review. Do NOT try to reload the extension yourself (browsers block automation on chrome://extensions). Copy manifest.json LAST, after every other file. SuperChrome notices its new files and reloads itself within seconds the next time Chrome is focused or a tab changes. Then tell me exactly: "Done. Click back into Chrome and SuperChrome finishes updating by itself. Refresh any open websites. If the SuperChrome popup still shows a 'Finish updating' button, click it." After I confirm, check that the popup shows v${latest.version}, the ID is unchanged, and settings remain. Do not claim success just because files were extracted. Follow your tool approval requirements. No security setting changes, credentials or browser cookies are needed.`;
  try{await navigator.clipboard.writeText(prompt);status.textContent='Prompt copied. Now:';steps.hidden=false;}catch{status.textContent='Copy failed. Try again.';}
 };
 // An unpacked extension serves its files from disk, so a newer manifest here means the update is installed but not yet loaded.
 async function checkDisk(){
  try{
   const m=await (await fetch(chrome.runtime.getURL('manifest.json'),{cache:'no-store'})).json();
   if(m.version&&m.version!==current){document.body.classList.add('update-only');reload.hidden=false;reload.textContent=`Finish updating to v${m.version}`;copy.hidden=true;steps.hidden=true;check.hidden=true;status.textContent='';return true;}
  }catch{}
  return false;
 }
 reload.onclick=()=>chrome.runtime.reload();
 openExt.onclick=e=>{e.preventDefault();chrome.tabs.create({url:`chrome://extensions/?id=${chrome.runtime.id}`});};
 check.onclick=async()=>{if(!box.hidden){box.hidden=true;return;}if(latest&&newer(latest.version,current))box.hidden=false;await refresh(true);if(latest&&newer(latest.version,current))box.hidden=false;};
 document.addEventListener('click',e=>{if(!box.hidden&&!e.target.closest('.updates'))box.hidden=true;});
 // Open the update box by itself the first time a version is seen, or when the update notification was clicked.
 async function offer(){
  if(!latest||!newer(latest.version,current))return;
  const s=await chrome.storage.local.get({updateAlerts:true,superChromeOpenUpdateBox:false,superChromeUpdateBoxShown:''});
  if(s.updateAlerts===false)return;
  if(!s.superChromeOpenUpdateBox&&s.superChromeUpdateBoxShown===latest.version)return;
  box.hidden=false;
  await chrome.storage.local.set({superChromeOpenUpdateBox:false,superChromeUpdateBoxShown:latest.version});
 }
 checkDisk().then(async found=>{if(found)return;await refresh();await offer();}).catch(()=>{});
})();
