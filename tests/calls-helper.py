# Calls for the user's AI agents in the helper: it writes finished calls to private/calls/inbox inside the extension's own
# folder, and nothing else, whatever it is asked.
import io,json,struct,tempfile,importlib.util,sys
from pathlib import Path
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('host','helper/host.py');host=importlib.util.module_from_spec(spec);spec.loader.exec_module(host)
KEY=json.load(open('extension/manifest.json'))['key'];ID='lfbikaodomamodnmfheahbcbkdkaggai'
def run(requests,prepare=None,origin=f'chrome-extension://{ID}/'):
 # The real entry point: a length and a message on stdin, answers on stdout.
 with tempfile.TemporaryDirectory() as tmp:
  home=Path(tmp).resolve();ext=home/'SuperChrome/extension';ext.mkdir(parents=True);(ext/'manifest.json').write_text(json.dumps({'version':'1.0.0','key':KEY}))
  (home/'.superchrome').mkdir();(home/'.superchrome/extension-folder').write_text(str(ext))
  if prepare:prepare(home,ext)
  before={p for p in home.rglob('*')};out=[]
  for request in requests:
   data=json.dumps(request).encode();sent=[]
   class In:buffer=io.BytesIO(struct.pack('@I',len(data))+data)
   with patch.object(host.Path,'home',lambda:home),patch.object(host.sys,'argv',['host.py',origin]),patch.object(host.sys,'stdin',In),patch.object(host,'send',sent.append),patch.object(host,'browser_roots',lambda:[]),patch.object(host,'__file__',str(home/'elsewhere/helper/host.py')):
    try:host.main()
    except Exception as e:sent.append({'ok':False,'error':str(e)})
   out.append(sent[-1] if sent else None)
  files={str(p.relative_to(ext)):p.read_text() for p in ext.rglob('*') if p.is_file() and p.name!='manifest.json'}
  outside=[p for p in home.rglob('*') if p not in before and ext not in p.parents]
  return out,files,outside
save=lambda name,text='Hola, ¿qué tal?':{'action':'calls-save','name':name,'text':text}
NAME='2026-12-29 0900 Ana x Studio Norte.md'
out,files,outside=run([{'action':'calls-setup','readme':'# Calls'},save(NAME),save(NAME,'Again, longer'),save('2026-12-29 1000 Ñandú & co (1-1).md')])
assert all(r['ok'] for r in out),out
assert out[0]['folder'].endswith('SuperChrome/extension/private/calls')
assert files=={'private/calls/README.md':'# Calls','private/calls/inbox/'+NAME:'Again, longer','private/calls/inbox/2026-12-29 1000 Ñandú & co (1-1).md':'Hola, ¿qué tal?'},files
assert not outside,'nothing is written outside the extension folder'
# A long call fits; anything else that long is refused.
long='palabra '*200000
out,files,_=run([save(NAME,long),{'action':'download','url':'x'*20000}]);assert out[0]['ok'] and files['private/calls/inbox/'+NAME]==long;assert 'too large' in out[1]['error']
# Forgetting a call removes that file only, and one that is already filed is fine.
out,files,_=run([save(NAME),save('2026-12-29 1100 Other.md'),{'action':'calls-forget','name':NAME},{'action':'calls-forget','name':NAME}]);assert all(r['ok'] for r in out),out;assert list(files)==['private/calls/inbox/2026-12-29 1100 Other.md']
# Never a path, a hidden file, another kind of file or an empty one.
for name in ['../evil.md','a/b.md','/tmp/evil.md','..\\evil.md','.hidden.md','call.js','call.md.js','','x'*200+'.md',' a.md','a\n.md','C:evil.md',None,7]:
 for request in [save(name),{'action':'calls-forget','name':name}]:
  out,files,outside=run([request]);assert out[0]['ok'] is False and 'Invalid file name' in out[0]['error'],(name,out);assert not files and not outside,name
for text in ['','  \n',None,{'a':1}]:out,files,_=run([save(NAME,text)]);assert out[0]['ok'] is False and not files
# Never through a link, never for another extension, never in an ambiguous folder.
def linked(part):
 def prepare(home,ext):
  (home/'secret').mkdir();target=ext/'private/calls'/part if part else ext/'private';target.parent.mkdir(parents=True,exist_ok=True);target.symlink_to(home/'secret')
 return prepare
for part in ['','inbox']:
 out,_,_=run([save(NAME)],linked(part));assert out[0]['ok'] is False and 'is a link' in out[0]['error'],(part,out)
out,files,_=run([save(NAME)],origin='chrome-extension://'+'a'*32+'/');assert out[0]['ok'] is False and not files
def two(home,ext):
 other=home/'elsewhere/extension';other.mkdir(parents=True);(other/'manifest.json').write_text(json.dumps({'version':'1.0.0','key':KEY}))
out,files,_=run([save(NAME)],two);assert out[0]['ok'] is False and 'more than one folder' in out[0]['error'] and not files
print('PASS: the helper keeps finished calls in the agents\' inbox and writes nowhere else.')
