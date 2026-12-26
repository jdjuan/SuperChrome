import io,json,struct,tempfile,importlib.util
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('host','helper/host.py');host=importlib.util.module_from_spec(spec);spec.loader.exec_module(host)
def exercise(slide=None,count=None,entries=None,poster='',outputs=1,streams=None,broken=False):
 with tempfile.TemporaryDirectory() as tmp:
  paths=[Path(tmp)/f'clip{i}.mp4' for i in range(outputs)]
  for path in paths:path.write_bytes(b'original')
  request={'action':'download','url':'https://www.instagram.com/p/test/'}
  if slide is not None:request.update(slide=slide,slideCount=count,poster=poster)
  data=json.dumps(request).encode();sent=[];commands=[];converted=[]
  def run(args,**kwargs):
   if '--dump-single-json' in args:return SimpleNamespace(stdout=json.dumps({'entries':entries}))
   if 'ffprobe' in args[0]:return SimpleNamespace(returncode=0 if streams else 1,stdout=json.dumps({'streams':streams}))
   converted.append(args);Path(args[-1]).write_bytes(b'compatible')
   if broken:raise host.subprocess.CalledProcessError(255,args)
   return SimpleNamespace(returncode=0)
  def popen(args,**kwargs):
   commands.append(args);return SimpleNamespace(stdout=iter(str(p)+'\n' for p in paths),wait=lambda:0)
  with patch.object(host.sys,'stdin',SimpleNamespace(buffer=io.BytesIO(struct.pack('@I',len(data))+data))),patch.object(host,'send',sent.append),patch.object(host.shutil,'which',lambda x:'/bin/'+x),patch.object(host.Path,'home',lambda:Path(tmp)),patch.object(host.subprocess,'run',run),patch.object(host.subprocess,'Popen',popen):
   try:host.main();error=None
   except ValueError as e:error=str(e)
  if broken:assert [p.name for p in Path(tmp).iterdir() if p.is_file()]==['clip0.mp4'] and paths[0].read_bytes()==b'original'
  return commands,converted,sent,error
commands,converted,sent,error=exercise(3,8,[{'id':str(i)} for i in range(8)])
assert commands[0][commands[0].index('--playlist-items')+1]=='3'
assert len(converted)==1 and sent[-1]['ok']
commands,_,_,error=exercise(3,8,[{'id':'video'}]);assert not commands and 'safely identify' in error
commands,_,_,error=exercise(3,8,[{'id':'video','thumbnails':[{'url':'https://cdn.example/poster.jpg'}]}],'https://cdn.other/poster.jpg')
assert commands[0][commands[0].index('--playlist-items')+1]=='1'
_,converted,sent,error=exercise(outputs=3);assert len(converted)==3 and sent[-1]['ok']
print('PASS: selected carousel entry, mixed-carousel safety, poster matching, conversion of every output.')
H264={'codec_type':'video','codec_name':'h264','pix_fmt':'yuv420p'};AAC={'codec_type':'audio','codec_name':'aac'}
for streams in ([H264,AAC],[H264]):
 _,converted,sent,error=exercise(streams=streams);assert not converted and sent[-1]['ok'] and not any('Preparing' in m.get('message','') for m in sent)
for streams in ([{**H264,'codec_name':'vp9'},AAC],[{**H264,'pix_fmt':'yuv420p10le'},AAC],[H264,{**AAC,'codec_name':'opus'}]):
 _,converted,sent,error=exercise(streams=streams);assert len(converted)==1 and sent[-1]['ok']
_,converted,sent,error=exercise(broken=True);assert len(converted)==1 and error is None and sent[-1]['ok'] and 'original format' in sent[-1]['message'],sent[-1]
print('PASS: a conversion that fails keeps the downloaded video and says so.')
print('PASS: H.264/AAC downloads are kept as they are; other formats are still converted.')
# A long error line (macOS-blocked PyInstaller yt-dlp) must not crash path detection and must be explained.
assert host.saved_file('[PYI-2576:ERROR] '+'x'*600) is False and host.saved_file('relative.mp4') is False
assert 'brew install yt-dlp' in host.explain("[PYI-2576:ERROR] Failed to load Python shared library ... library load disallowed by system policy")
with tempfile.TemporaryDirectory() as tmp:
 data=json.dumps({'action':'download','url':'https://www.youtube.com/watch?v=a'}).encode();sent=[]
 blocked="[PYI-2576:ERROR] Failed to load Python shared library '/var/folders/x/T/MEI1/Python' "+'y'*400+' library load disallowed by system policy'
 with patch.object(host.sys,'stdin',SimpleNamespace(buffer=io.BytesIO(struct.pack('@I',len(data))+data))),patch.object(host,'send',sent.append),patch.object(host.shutil,'which',lambda x:'/bin/'+x),patch.object(host.Path,'home',lambda:Path(tmp)),patch.object(host.subprocess,'Popen',lambda a,**k:SimpleNamespace(stdout=iter([blocked+'\n']),wait=lambda:1)):
  host.main()
 assert sent[-1]['ok'] is False and 'brew install yt-dlp' in sent[-1]['message'],sent[-1]
print('PASS: blocked standalone yt-dlp output is explained instead of crashing with File name too long.')
