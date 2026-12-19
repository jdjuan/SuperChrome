# One-click update in the helper: finds the folder from browser prefs, verifies the checksum, keeps the
# extension key, backs up, writes manifest.json last, refuses bad packages and pulls git checkouts instead.
import io,json,hashlib,zipfile,tempfile,importlib.util,subprocess,sys
from pathlib import Path
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('host','helper/host.py');host=importlib.util.module_from_spec(spec);spec.loader.exec_module(host)
KEY=json.load(open('extension/manifest.json'))['key'];ID='lfbikaodomamodnmfheahbcbkdkaggai'
def package(version,key=KEY,extra=None):
 b=io.BytesIO()
 with zipfile.ZipFile(b,'w') as z:
  z.writestr('SuperChrome/manifest.json',json.dumps({'version':version,'key':key}))
  z.writestr('SuperChrome/popup.js','new code')
  z.writestr('SuperChrome/helper/host.py','#!/usr/bin/env python3\nprint("new helper")\n')
  for name,data in (extra or {}).items():z.writestr(name,data)
 return b.getvalue()
def run(zipdata,checksum=None,git=False,release='3.5.0',installed='3.4.0',fail_on=None,link=False,second=False):
 with tempfile.TemporaryDirectory() as tmp:
  home=Path(tmp);ext=home/'SuperChrome';ext.mkdir();(ext/'manifest.json').write_text(json.dumps({'version':installed,'key':KEY}));(ext/'popup.js').write_text('old code')
  root=home/'Library/Application Support/Google/Chrome/Default' if sys.platform=='darwin' else home/'.config/google-chrome/Default'
  root.mkdir(parents=True);(root/'Secure Preferences').write_text(json.dumps({'extensions':{'settings':{ID:{'path':str(ext),'location':4}}}}))
  sums=f"{checksum or hashlib.sha256(zipdata).hexdigest()}  SuperChrome.zip\n"
  def fetch(url,limit=0):
   if url.endswith('/releases/latest'):return json.dumps({'tag_name':'v'+release}).encode()
   if url.endswith('/v'+release+'/SuperChrome.zip'):return zipdata
   if url.endswith('/v'+release+'/SHA256SUMS.txt'):return sums.encode()
   raise AssertionError(url)
  if link:(home/'outside').mkdir();(ext/'helper').symlink_to(home/'outside')
  if second:(home/'ext2').mkdir();(home/'ext2/manifest.json').write_text(json.dumps({'version':installed,'key':KEY}));(home/'.superchrome').mkdir();(home/'.superchrome/extension-folder').write_text(str(home/'ext2'))
  writes=[];real=host.write_atomic
  def track(path,data,mode=None):
   if fail_on and path.name==fail_on:raise OSError('disk full')
   if ext.resolve() in path.parents:writes.append(path.name)
   real(path,data,mode)
  calls=[]
  if git:(ext/'.git').mkdir()
  def fake_run(args,**k):
   calls.append(args)
   out={'--show-toplevel':str(ext),'get-url':'https://github.com/jdjuan/SuperChrome.git','--abbrev-ref':'origin/main'}
   class R:returncode=0;stdout=next((v for a,v in out.items() if a in args),'');stderr=''
   if 'pull' in args:(ext/'manifest.json').write_text(json.dumps({'version':release,'key':KEY}))
   return R
  sent=[]
  with patch.object(host.Path,'home',lambda:home),patch.object(host,'fetch',fetch),patch.object(host,'send',sent.append),patch.object(host,'write_atomic',track),patch.object(host.sys,'argv',['host.py',f'chrome-extension://{ID}/']),patch.object(host.subprocess,'run',fake_run),patch.object(host,'update_helper',lambda new:None),patch.object(host,'browser_roots',lambda:[root.parent]),patch.object(host,'__file__',str(home/'elsewhere/helper/host.py')):
   try:host.update();error=None
   except Exception as e:error=str(e)
  return {'error':error,'sent':sent,'writes':writes,'calls':calls,'manifest':json.loads((ext/'manifest.json').read_text()),'popup':(ext/'popup.js').read_text(),'backups':[(b/'files/popup.js').read_text() for b in (home/'.superchrome/backups').glob('*') if (b/'complete').exists()] if (home/'.superchrome/backups').exists() else []}
r=run(package('3.5.0'))
assert r['error'] is None and r['sent'][-1]['ok'] and r['manifest']['version']=='3.5.0' and r['popup']=='new code',r
assert r['writes'][-1]=='manifest.json','manifest.json is written last'
assert r['backups']==['old code'],'backup kept'
r=run(package('3.5.0'),checksum='0'*64);assert 'checksum' in r['error'] and r['popup']=='old code' and not r['writes']
r=run(package('3.5.0',key='other'));assert 'different extension' in r['error'] and r['popup']=='old code'
r=run(package('3.6.0'));assert 'version does not match' in r['error'] and r['popup']=='old code'
r=run(package('3.5.0',extra={'../evil.txt':'x'}));assert 'Unsafe' in r['error'] and r['popup']=='old code'
r=run(package('3.5.0'),installed='3.5.0');assert r['sent'][-1]['message']=='Already up to date.' and r['sent'][-1]['installed'] is False
r=run(package('3.5.0'),git=True);assert r['error'] is None and any('pull' in c for c in r['calls']) and r['popup']=='old code','git checkouts pull instead of overwriting'
r=run(package('3.5.0',extra={'SuperChrome/zzz.js':'x'}),fail_on='zzz.js');assert 'disk full' in r['error']
assert r['popup']=='old code' and r['manifest']['version']=='3.4.0','a failed write rolls back, never new code under the old manifest'
r=run(package('3.5.0'),link=True);assert 'is a link' in r['error'] and not (Path('/nonexistent')).exists() and r['manifest']['version']=='3.4.0','never writes through links'
r=run(package('3.5.0'),second=True);assert 'more than one folder' in r['error'],'ambiguous folders are refused'
assert host.id_of_key(KEY)==ID,'extension ID from the manifest key'
with patch.object(host.sys,'argv',['host.py','chrome-extension://not-an-id/']):
 try:host.caller_id();raise SystemExit('accepted a bad caller')
 except ValueError:pass
# Helper self-update keeps its own first line.
with tempfile.TemporaryDirectory() as tmp:
 me=Path(tmp)/'host.py';me.write_text('#!/opt/homebrew/bin/python3\nold\n');new=Path(tmp)/'pkg';(new/'helper').mkdir(parents=True);(new/'helper/host.py').write_text("#!/usr/bin/env python3\nnew if request.get('action')=='update'\n")
 me.chmod(0o755)
 with patch.object(host,'__file__',str(me)):host.update_helper(new)
 assert me.read_text()=="#!/opt/homebrew/bin/python3\nnew if request.get('action')=='update'\n",me.read_text()
 (new/'helper/host.py').write_text('#!/usr/bin/env python3\nancient\n')
 with patch.object(host,'__file__',str(me)):host.update_helper(new)
 assert 'ancient' not in me.read_text(),'never downgrades to a helper without updates'
 assert me.stat().st_mode&0o777==0o755,'stays executable'
print('PASS: helper one-click update finds the folder from browser prefs, verifies SHA-256 and extension key, rejects unsafe or mismatched packages without changes, backs up, writes manifest.json last, pulls git checkouts, keeps its own shebang and mode, rolls back failed writes, refuses links and ambiguous folders, matches the ID from the manifest key.')
