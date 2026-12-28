#!/opt/homebrew/bin/python3
import json,struct,sys,subprocess,os,shutil,re,io,time,hashlib,zipfile,tempfile,urllib.request,base64
from pathlib import Path
from urllib.parse import urlsplit
os.environ['PATH']=os.pathsep.join(filter(None,[os.environ.get('PATH',''),'/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin']))
def send(value):
 data=json.dumps(value).encode();sys.stdout.buffer.write(struct.pack('@I',len(data))+data);sys.stdout.buffer.flush()
def explain(text):
 if 'PYI-' in text or 'disallowed by system policy' in text or 'Failed to load Python shared library' in text:return 'macOS blocked the standalone yt-dlp app. Reinstall yt-dlp with Homebrew (brew install yt-dlp) or pip (python3 -m pip install --user yt-dlp), remove the standalone yt-dlp_macos file, then click Check again.'
 return text[-1500:]
def saved_file(line):
 try:return len(line)<1024 and Path(line).is_absolute() and Path(line).is_file()
 except (OSError,ValueError):return False
def plays_everywhere(path,ffmpeg):
 # Already an H.264/AAC MP4: converting it again would only cost time and quality.
 if path.suffix.lower()!='.mp4':return False
 probe=Path(ffmpeg).with_name('ffprobe'+Path(ffmpeg).suffix)
 try:
  result=subprocess.run([str(probe),'-v','error','-show_entries','stream=codec_type,codec_name,pix_fmt','-of','json',str(path)],capture_output=True,text=True,timeout=60)
  if result.returncode!=0:return False
  streams=json.loads(result.stdout).get('streams',[])
 except (OSError,ValueError,subprocess.SubprocessError):return False
 video=[s for s in streams if s.get('codec_type')=='video'];audio=[s for s in streams if s.get('codec_type')=='audio']
 return len(video)==1 and video[0].get('codec_name')=='h264' and video[0].get('pix_fmt') in {'yuv420p','yuvj420p'} and all(a.get('codec_name')=='aac' for a in audio)
def main():
 header=sys.stdin.buffer.read(4)
 if len(header)!=4:return
 size=struct.unpack('@I',header)[0]
 if size>8000000:raise ValueError('Message too large')
 request=json.loads(sys.stdin.buffer.read(size))
 # Only a call's transcript is long.
 if size>16384 and request.get('action') not in {'calls-save','calls-setup'}:raise ValueError('Message too large')
 if request.get('action')=='ping':
  missing=[tool for tool in ['yt-dlp','ffmpeg'] if not shutil.which(tool)]
  if missing:send({'ok':False,'error':'Missing: '+', '.join(missing)});return
  try:
   check=subprocess.run([shutil.which('yt-dlp'),'--version'],capture_output=True,text=True,timeout=60)
   if check.returncode!=0:raise ValueError(check.stdout+check.stderr)
  except Exception as e:send({'ok':False,'error':explain(str(e))});return
  send({'ok':True});return
 if request.get('action')=='update':update();return
 if request.get('action') in {'calls-setup','calls-save','calls-forget'}:calls(request);return
 if request.get('action')!='download':raise ValueError('Unknown action')
 url=request.get('url',''); parsed=urlsplit(url)
 if parsed.scheme!='https' or parsed.hostname not in {'youtube.com','www.youtube.com','m.youtube.com','youtu.be','instagram.com','www.instagram.com','x.com','www.x.com','twitter.com','www.twitter.com','mobile.twitter.com'} or parsed.username or parsed.password:raise ValueError('Unsupported URL')
 folder=Path.home()/'Downloads';folder.mkdir(parents=True,exist_ok=True)
 yt_dlp=shutil.which('yt-dlp');ffmpeg=shutil.which('ffmpeg')
 if not yt_dlp or not ffmpeg:raise ValueError('Install yt-dlp and FFmpeg first')
 selection=[]
 slide=request.get('slide')
 if slide is not None:
  if parsed.hostname not in {'instagram.com','www.instagram.com'} or type(slide) is not int or not 1<=slide<=100:raise ValueError('Invalid carousel slide')
  send({'message':'Finding selected carousel slide…'})
  metadata=subprocess.run([yt_dlp,'--ignore-config','--skip-download','--dump-single-json','--socket-timeout','30','--',url],capture_output=True,text=True,check=True)
  info=json.loads(metadata.stdout)
  entries=info.get('entries')
  if entries:
   poster=urlsplit(request.get('poster') or '').path.rsplit('/',1)[-1]
   matches=[i for i,e in enumerate(entries,1) if poster and any(urlsplit(t.get('url','')).path.rsplit('/',1)[-1]==poster for t in e.get('thumbnails',[]))]
   if len(matches)==1:index=matches[0]
   elif len(entries)==request.get('slideCount') and slide<=len(entries):index=slide
   else:raise ValueError('Could not safely identify the selected video in this mixed carousel. Open its individual post and retry.')
   selection=['--playlist-items',str(index)]
 args=[yt_dlp,*selection,'--ignore-config','--no-playlist','--no-overwrites','--newline','--progress','--socket-timeout','30','--ffmpeg-location',str(Path(ffmpeg).parent),'--print','after_move:filepath','--no-simulate','-f','bv*[vcodec^=avc1]+ba[ext=m4a]/b[vcodec^=avc1]/best','--merge-output-format','mp4','-o',str(folder/'%(title).150B [%(id)s].%(ext)s'),'--',url]
 process=subprocess.Popen(args,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True)
 tail=[];outputs=[]
 for line in process.stdout:
  line=line.strip()
  if line and saved_file(line) and Path(line) not in outputs:outputs.append(Path(line))
  if line:tail.append(line);tail=tail[-8:];send({'message':line})
 code=process.wait()
 if code==0:
  if not outputs:raise ValueError('Download output could not be verified')
  kept=[]
  for output in outputs:
   if plays_everywhere(output,ffmpeg):continue
   send({'message':'Preparing compatible MP4…'})
   converted=output.with_name(output.stem+'.compatible.mp4')
   try:
    subprocess.run([ffmpeg,'-v','error','-nostdin','-y','-i',str(output),'-map','0:v:0','-map','0:a:0?','-c:v','libx264','-crf','20','-preset','fast','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-movflags','+faststart',str(converted)],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
    target=output.with_suffix('.mp4')
    converted.replace(target)
    if output!=target:output.unlink()
   except (OSError,subprocess.SubprocessError):
    # The video itself is saved: keep it in the format the site gave.
    kept.append(output.name)
   finally:
    converted.unlink(missing_ok=True)
 send({'ok':code==0,'message':('Saved to '+str(folder)+(' in its original format; converting it did not work.' if kept else '')) if code==0 else 'Download failed. '+explain('\n'.join(tail))})
# ---- Calls for the user's AI agents ----------------------------------------------------------------
# SuperChrome's Call Coach and AI agents share private/calls inside the extension's own folder (extension/calls-agents.js):
# this writes finished calls to its inbox, as text, and nothing anywhere else.
def calls_folder():
 folders=extension_folders(caller_id())
 if not folders:raise ValueError('Could not find the SuperChrome folder. Copy the helper setup prompt in Download Video once more; it tells the helper where SuperChrome lives.')
 if len(folders)>1:raise ValueError('SuperChrome is loaded from more than one folder ('+', '.join(map(str,folders))+').')
 folder=folders[0]
 for part in ['private','calls']:
  folder=folder/part
  if folder.is_symlink():raise ValueError(f'{folder} is a link. Nothing was written.')
 return folder
def call_file(folder,name):
 # A plain file name like "2026-12-28 1000 Ana.md": never a path, a hidden file or another kind of file.
 if not isinstance(name,str) or not 4<=len(name)<=140 or not name.endswith('.md') or name!=name.strip() or name.startswith('.') or re.search(r'[\\/:*?"<>|\x00-\x1f]',name):raise ValueError('Invalid file name')
 inbox=folder/'inbox'
 if inbox.is_symlink() or (inbox/name).is_symlink():raise ValueError(f'{inbox} is a link. Nothing was written.')
 return inbox/name
def calls(request):
 folder=calls_folder();action=request['action']
 if action=='calls-setup':
  for part in ['prep','inbox']:(folder/part).mkdir(parents=True,exist_ok=True)
  write_atomic(folder/'README.md',str(request.get('readme') or '').encode())
  send({'ok':True,'folder':str(folder)});return
 target=call_file(folder,request.get('name'))
 if action=='calls-forget':target.unlink(missing_ok=True);send({'ok':True});return
 text=request.get('text')
 if not isinstance(text,str) or not text.strip():raise ValueError('Empty call')
 write_atomic(target,text.encode());send({'ok':True,'path':str(target)})
# ---- One-click SuperChrome updates ----------------------------------------------------------------
# Only the latest public GitHub release is installed, verified against its SHA256SUMS.txt. The folder
# comes from the browser's own record of where the unpacked extension that called us is loaded from.
REPO='https://github.com/jdjuan/SuperChrome/releases'
def version_tuple(v):
 if not re.fullmatch(r'\d+(\.\d+){0,3}',v or ''):raise ValueError('Invalid version '+str(v))
 return tuple(int(x) for x in v.split('.'))+(0,)*(4-len(v.split('.')))
def fetch(url,limit=20000000):
 # curl first: Python from python.org often has no SSL certificates on macOS.
 if shutil.which('curl'):
  r=subprocess.run(['curl','-fsSL','--proto','=https','--max-time','120','--max-filesize',str(limit),'-H','Accept: application/vnd.github+json','-A','SuperChrome-helper',url],capture_output=True,timeout=150)
  if r.returncode!=0:raise ValueError('Download failed: '+r.stderr.decode(errors='replace')[-300:])
  data=r.stdout
 else:
  with urllib.request.urlopen(urllib.request.Request(url,headers={'Accept':'application/vnd.github+json','User-Agent':'SuperChrome-helper'}),timeout=60) as r:data=r.read(limit+1)
 if len(data)>limit:raise ValueError('Download too large')
 return data
def caller_id():
 origin=next((a for a in sys.argv[1:] if a.startswith('chrome-extension://')),'')
 m=re.fullmatch(r'chrome-extension://([a-p]{32})/?',origin)
 if not m:raise ValueError('Unknown caller')
 return m.group(1)
def browser_roots():
 home=Path.home()
 if sys.platform=='darwin':
  base=home/'Library'/'Application Support'
  return [base/'Google'/'Chrome',base/'Google'/'Chrome Beta',base/'Google'/'Chrome Canary',base/'Chromium',base/'BraveSoftware'/'Brave-Browser',base/'Microsoft Edge',base/'Arc'/'User Data']
 if os.name=='nt':
  base=Path(os.environ.get('LOCALAPPDATA',home/'AppData'/'Local'))
  return [base/'Google'/'Chrome'/'User Data',base/'Google'/'Chrome Beta'/'User Data',base/'Chromium'/'User Data',base/'BraveSoftware'/'Brave-Browser'/'User Data',base/'Microsoft'/'Edge'/'User Data']
 base=Path(os.environ.get('CHROME_CONFIG_HOME') or os.environ.get('XDG_CONFIG_HOME') or home/'.config')
 return [base/'google-chrome',base/'google-chrome-beta',base/'chromium',base/'BraveSoftware'/'Brave-Browser',base/'microsoft-edge']
def id_of_key(key):
 # Chromium derives an extension's ID from its manifest key: SHA-256 of the key, first 32 hex digits mapped to a-p.
 try:digest=hashlib.sha256(base64.b64decode(key)).hexdigest()[:32]
 except Exception:return ''
 return ''.join(chr(ord('a')+int(c,16)) for c in digest)
def saved_path():return Path.home()/'.superchrome'/'extension-folder'
def extension_folders(ext_id):
 # Candidates: the folder saved at setup, folders next to this helper, then the browser's own records
 # (macOS may block reading those from a helper Chrome started). Each must hold the caller's manifest key.
 candidates=[]
 try:candidates.append(Path(saved_path().read_text().strip()))
 except OSError:pass
 me=Path(__file__).resolve()
 candidates+= [me.parent.parent,me.parent.parent/'extension']
 for root in browser_roots():
  try:
   for prefs in list(root.glob('*/Secure Preferences'))+list(root.glob('*/Preferences')):
    try:path=json.loads(prefs.read_text())['extensions']['settings'][ext_id].get('path','')
    except Exception:continue
    if path:candidates.append(Path(path))
  except OSError:continue
 found=[]
 for folder in candidates:
  try:
   if not folder.is_absolute() or not (folder/'manifest.json').is_file():continue
   if id_of_key(json.loads((folder/'manifest.json').read_text()).get('key',''))!=ext_id:continue
  except (OSError,ValueError):continue
  if folder.resolve() not in found:found.append(folder.resolve())
 return found
def manifest_of(folder):return json.loads((folder/'manifest.json').read_text())
def in_git(folder):return any((p/'.git').exists() for p in [folder,*folder.parents])
def git(repo,*args,timeout=60):
 r=subprocess.run(['git','-C',str(repo),*args],capture_output=True,text=True,timeout=timeout)
 if r.returncode!=0:raise ValueError('git '+args[0]+' failed: '+(r.stderr or r.stdout)[-400:])
 return r.stdout.strip()
def git_root(folder):
 if not in_git(folder):return None
 if not shutil.which('git'):raise ValueError(f'{folder} is in a git checkout but git is not installed. Nothing was changed.')
 return Path(git(folder,'rev-parse','--show-toplevel'))
def pull(folder,version):
 # A developer's git checkout: only a clean SuperChrome checkout with an upstream, fast-forward only.
 repo=git_root(folder)
 if 'jdjuan/SuperChrome' not in git(repo,'remote','get-url','origin'):raise ValueError(f'{repo} is not a SuperChrome checkout. Nothing was changed.')
 git(repo,'rev-parse','--abbrev-ref','@{upstream}')
 if git(repo,'status','--porcelain'):raise ValueError(f'{repo} has uncommitted changes. Commit them or run git pull yourself.')
 send({'message':'Pulling the latest SuperChrome with git…'})
 git(repo,'pull','--ff-only',timeout=120)
 if version_tuple(manifest_of(folder).get('version','0'))<version_tuple(version):raise ValueError(f'git pull did not bring v{version}. Check {repo}.')
def safe_extract(data,target):
 with zipfile.ZipFile(io.BytesIO(data)) as z:
  for info in z.infolist():
   name=info.filename
   if name.startswith('/') or '\\' in name or '..' in Path(name).parts or (info.external_attr>>16)&0o170000==0o120000:raise ValueError('Unsafe file in package: '+name)
  z.extractall(target)
def inside(folder,path):
 # Every component from the folder down must be a real directory or file, never a link out.
 rel=path.relative_to(folder);cur=folder
 for part in rel.parts:
  cur=cur/part
  if cur.is_symlink():raise ValueError(f'{cur} is a link. Nothing more was changed.')
 return path
def write_atomic(path,data,mode=None):
 path.parent.mkdir(parents=True,exist_ok=True)
 fd,tmp=tempfile.mkstemp(dir=path.parent,prefix='.superchrome-')
 try:
  with os.fdopen(fd,'wb') as f:f.write(data)
  if mode is not None:os.chmod(tmp,mode)
  os.replace(tmp,path)
 except BaseException:
  Path(tmp).unlink(missing_ok=True);raise
def install_into(new,folder,skip=()):
 # Back up, copy every file with manifest.json last (SuperChrome reloads once it sees it), and put
 # everything back if any write fails, so a failure never leaves new code under the old manifest.
 if folder.is_symlink():raise ValueError(f'{folder} is a link. Nothing was changed.')
 backups=Path.home()/'.superchrome'/'backups';backups.mkdir(parents=True,exist_ok=True)
 backup=Path(tempfile.mkdtemp(dir=backups,prefix=time.strftime('%Y%m%d-%H%M%S-')+manifest_of(folder).get('version','old')+'-'))
 shutil.copytree(folder,backup/'files',symlinks=True,ignore=shutil.ignore_patterns('.git'))
 files=sorted(f.relative_to(new) for f in new.rglob('*') if f.is_file() and f.name!='manifest.json' and f.relative_to(new) not in skip)
 files.append(Path('manifest.json'))
 written=[]
 try:
  for rel in files:
   target=inside(folder,folder/rel)
   written.append(rel);write_atomic(target,(new/rel).read_bytes())
 except BaseException:
  for rel in written:
   old=backup/'files'/rel
   try:
    if old.is_file():write_atomic(folder/rel,old.read_bytes())
    else:(folder/rel).unlink(missing_ok=True)
   except OSError:pass
  raise
 (backup/'complete').write_text('')
 done=sorted(b for b in backups.iterdir() if (b/'complete').exists())
 for old in done[:-3]:shutil.rmtree(old,ignore_errors=True)
def update_helper(new):
 # Keep this helper current too, so the next one-click update has the newest code.
 # Its own first line (interpreter) and permissions stay as they are.
 me=Path(__file__).resolve();bundled=new/'helper'/'host.py'
 if not bundled.is_file() or in_git(me.parent) or me.is_symlink():return
 mine=me.read_text().split('\n',1);theirs=bundled.read_text().split('\n',1)
 if len(theirs)<2 or "action')=='update'" not in theirs[1]:return # never swap in a helper that can't update
 if mine[1:]!=theirs[1:]:write_atomic(me,(mine[0]+'\n'+theirs[1]).encode(),mode=me.stat().st_mode&0o7777)
def update():
 ext_id=caller_id()
 lock_file=Path.home()/'.superchrome'/'update.lock';lock_file.parent.mkdir(parents=True,exist_ok=True)
 with open(lock_file,'w') as lock:
  try:
   import fcntl;fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  except ImportError:pass
  except OSError:raise ValueError('An update is already running.')
  run_update(ext_id)
def run_update(ext_id):
 send({'message':'Checking the latest release…'})
 release=json.loads(fetch('https://api.github.com/repos/jdjuan/SuperChrome/releases/latest'))
 version=str(release.get('tag_name','')).lstrip('v');version_tuple(version)
 if release.get('draft') or release.get('prerelease'):raise ValueError('The latest release is not final')
 folders=extension_folders(ext_id)
 if not folders:raise ValueError('Could not find the SuperChrome folder. Use Copy update prompt once; it tells the helper where SuperChrome lives, so the next update is one click.')
 if len(folders)>1:raise ValueError('SuperChrome is loaded from more than one folder ('+', '.join(map(str,folders))+'). Use Copy update prompt instead.')
 folder=folders[0]
 try:write_atomic(saved_path(),str(folder).encode())
 except OSError:pass
 if version_tuple(manifest_of(folder).get('version','0'))>=version_tuple(version):send({'ok':True,'installed':False,'version':version,'message':'Already up to date.'});return
 if git_root(folder):pull(folder,version);send({'ok':True,'version':version,'message':f'Pulled v{version}. SuperChrome restarts itself now.'});return
 work=Path(tempfile.mkdtemp(prefix='superchrome-update-'))
 try:
  send({'message':f'Downloading v{version}…'})
  base=f'{REPO}/download/v{version}/'
  data=fetch(base+'SuperChrome.zip')
  sums=fetch(base+'SHA256SUMS.txt',100000).decode()
  expected=next((l.split()[0] for l in sums.splitlines() if l.strip().endswith('SuperChrome.zip')),'')
  if not re.fullmatch(r'[0-9a-f]{64}',expected) or hashlib.sha256(data).hexdigest()!=expected:raise ValueError('The download did not match its checksum. Nothing was changed.')
  send({'message':'Checksum verified. Installing…'})
  safe_extract(data,work)
  new=work/'SuperChrome';manifest=json.loads((new/'manifest.json').read_text())
  if manifest.get('version')!=version:raise ValueError('The package version does not match the release')
  if not manifest.get('key') or manifest.get('key')!=manifest_of(folder).get('key'):raise ValueError('The package is for a different extension ID. Nothing was changed.')
  # The running helper may live inside the folder: update_helper replaces it, keeping its first line and mode.
  me=Path(__file__).resolve();skip=set()
  if folder in me.parents:skip.add(me.relative_to(folder))
  install_into(new,folder,skip)
  update_helper(new)
  if manifest_of(folder).get('version')!=version:raise ValueError('The new files did not land. Check '+str(folder))
  send({'ok':True,'version':version,'message':f'Installed v{version}. SuperChrome restarts itself now.'})
 finally:shutil.rmtree(work,ignore_errors=True)
if __name__=='__main__':
 try:main()
 except Exception as e:send({'ok':False,'message':explain(str(e)),'error':explain(str(e))})
