"""Private sterile source/lock verifier for a future isolated QA launcher."""
import argparse, hashlib, json, os, re, stat, tarfile
from pathlib import Path
from urllib.parse import urlsplit
LOCK='29eb13a5df37c3563394328490e99e1928fbf0e9'
COMMIT='447efb2159b586c11ba9a932de5da64802229bee'
TREE='867df89d5c29db188e4e241baaa5198e46a9fe8d'
DIET={'node_modules'}
DANGEROUS={'.git','.gitmodules','.gitattributes','.npmrc','.npmignore.local','.yarnrc','.yarnrc.yml',
 '.profile','.bashrc','.bash_profile','.bash_login','.zshenv','.zshrc','.netrc','.pypirc','.direnv','.envrc'}
BUNDLED_PARENT='node_modules/@tailwindcss/oxide-wasm32-wasi'
REQUIRED={'node_modules/next','node_modules/react','node_modules/web-push','node_modules/@supabase/supabase-js',
 'node_modules/@next/swc-linux-x64-gnu','node_modules/@unrs/resolver-binding-linux-x64-gnu'}
def need(v):
 if not v: raise ValueError('sterile stage guard')
def gitsha(raw):
 return hashlib.sha1(('blob '+str(len(raw))+'\0').encode()+raw).hexdigest()
def clean_parts(value):
 need(isinstance(value,str) and 0<len(value)<512 and not value.startswith('/') and '\\' not in value)
 parts=value.split('/')
 need(all(re.fullmatch(r'[A-Za-z0-9_.@\[\]()+ -]{1,128}',p) and p not in ('.','..') for p in parts))
 return parts
def allowed_app_path(value):
 parts=clean_parts(value)
 need(not any(x in DANGEROUS or x=='.env' or x.startswith('.env.') for x in parts))
 need(parts[0] not in ('.next','node_modules'))
 return parts
def inventory(raw):
 d={}
 for record in raw.split(b'\0'):
  if not record: continue
  left,path=record.split(b'\t',1)
  mode,kind,object_id=left.decode('ascii').split()
  name=path.decode('utf-8','strict')
  allowed_app_path(name)
  need(mode=='100644' and kind=='blob' and re.fullmatch(r'[a-f0-9]{40}',object_id) and name not in d)
  d[name]=object_id
 need(d.get('package-lock.json')==LOCK)
 return d
def file_digest(p):
 need(stat.S_ISREG(p.stat(follow_symlinks=False).st_mode))
 return gitsha(p.read_bytes())
def extract(app,archive,files):
 need(app.is_dir() and not app.is_symlink() and not any(app.iterdir()))
 dirs={'/'.join(k.split('/')[:i]) for k in files for i in range(1,len(k.split('/')))}
 with tarfile.open(archive,'r:') as tf:
  seen=set()
  seen_d=set()
  for v in tf:
   name=v.name.rstrip('/')
   allowed_app_path(name)
   p=app/name
   if v.isdir():
    need(name in dirs and name not in seen_d)
    seen_d.add(name)
    p.mkdir(parents=True,exist_ok=True)
    continue
   need(v.isfile() and name in files and name not in seen and 0<=v.size<=33554432)
   f=tf.extractfile(v)
   need(f is not None)
   with f: raw=f.read(v.size+1)
   need(len(raw)==v.size and gitsha(raw)==files[name])
   p.parent.mkdir(parents=True,exist_ok=True)
   fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,0o600)
   with os.fdopen(fd,'wb') as out: out.write(raw)
   seen.add(name)
 need(seen==files.keys() and seen_d<=dirs)
def app_clean(app,files,postnpm=False):
 actual=set()
 expected_dirs={'/'.join(k.split('/')[:i]) for k in files for i in range(1,len(k.split('/')))}
 seen_dirs=set()
 for parent,dirs,names in os.walk(app,followlinks=False):
  d=Path(parent)
  need(d==app or (not d.is_symlink() and d.resolve()==d))
  if d==app and 'node_modules' in dirs and postnpm:
   need(not (d/'node_modules').is_symlink())
   dirs.remove('node_modules')
  for sub in dirs:
   n=str((d/sub).relative_to(app))
   allowed_app_path(n)
   need(n in expected_dirs and (d/sub).resolve()==d/sub and not (d/sub).is_symlink())
   seen_dirs.add(n)
  for name in names:
   p=d/name
   n=str(p.relative_to(app))
   allowed_app_path(n)
   need(n in files and file_digest(p)==files[n])
   actual.add(n)
 need(actual==files.keys() and seen_dirs==expected_dirs)
def unique(pairs):
 out={}
 for k,v in pairs:
  need(k not in out)
  out[k]=v
 return out
def read_json(p):
 need(stat.S_ISREG(p.stat(follow_symlinks=False).st_mode) and p.stat().st_size<=10485760)
 return json.loads(p.read_bytes(),object_pairs_hook=unique)
def lock_policy(values):
 need(type(values) is dict and values.get('lockfileVersion') in (2,3) and type(values.get('packages')) is dict)
 p=values['packages']
 for k,v in p.items():
  if not k:continue
  clean_parts(k)
  need(k.startswith('node_modules/') and type(v) is dict and not v.get('link') and type(v.get('version')) is str)
  if v.get('inBundle') is True:
   need(k.startswith(BUNDLED_PARENT+'/node_modules/') and v.get('optional') is True
     and p[BUNDLED_PARENT].get('integrity') and p[BUNDLED_PARENT].get('resolved')
     and not v.get('resolved') and not v.get('integrity'))
  else:
   o=urlsplit(v.get('resolved',''))
   need(o.scheme=='https' and o.netloc=='registry.npmjs.org' and o.path.endswith('.tgz')
     and not (o.query or o.fragment) and re.fullmatch(r'sha512-[A-Za-z0-9+/]{86}==',v.get('integrity','')) is not None)
 return p
VERIFIED_RESOLVE_FIXTURES = {
 'node_modules/resolve': ('1.22.11','sha512-RfqAvLnMl313r7c9oclB1HhUEAezcpLjz95wFH4LVuhk9JF/r22qmVP9AMmOU4vMX7Q8pN8jwNg/CSpdFnMjTQ=='),
 'node_modules/eslint-plugin-react/node_modules/resolve': ('2.0.0-next.6','sha512-3JmVl5hMGtJ3kMmB3zi3DL25KfkCEyy3Tw7Gmw7z5w8M9WlwoPFnIvwChzu1+cF3iaK3sp18hhPz8ANeimdJfA=='),
}
NESTED_UTIL='test/shadowed_core/node_modules/util'
NESTED_FOO='test/resolver/symlinked/_/node_modules/foo.js'
from contextlib import contextmanager
import base64
PINNED_LOCK_SHA256='860bdf4768fbbe95e4dec76846efd9056f5f951af346e5d844f1c83b8b06df75'
def snap(s):
 return (s.st_dev,s.st_ino,s.st_uid,s.st_mode,s.st_nlink,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
def is_dir(s):
 return stat.S_ISDIR(s.st_mode) and s.st_uid==os.geteuid() and not (s.st_mode&0o022)
@contextmanager
def pinned_dirs(base,parts):
 need(base.resolve()==base and all(p not in ('','.','..') and '/' not in p for p in parts))
 flags=os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW|os.O_CLOEXEC
 ds=[];metrics=[]
 try:
  ds.append(os.open(base,flags))
  metrics.append(snap(os.fstat(ds[0])))
  need(is_dir(os.fstat(ds[0])))
  for part in parts:
   ds.append(os.open(part,flags,dir_fd=ds[-1]))
   si=os.fstat(ds[-1]);need(is_dir(si));metrics.append(snap(si))
  yield ds[-1]
  need(snap(base.stat(follow_symlinks=False))==metrics[0])
  for i,fd in enumerate(ds):
   need(snap(os.fstat(fd))==metrics[i])
   if i:need(snap(os.stat(parts[i-1],dir_fd=ds[i-1],follow_symlinks=False))==metrics[i])
 finally:
  for fd in reversed(ds):os.close(fd)
def sealed_read(dirfd,name,cap):
 flags=os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC
 fd=os.open(name,flags,dir_fd=dirfd)
 with os.fdopen(fd,'rb') as fp:
  a=os.fstat(fd)
  need(stat.S_ISREG(a.st_mode) and a.st_uid==os.geteuid() and a.st_nlink==1 and not (a.st_mode & 0o333) and 0<=a.st_size<=cap)
  data=fp.read(cap+1)
  need(len(data)==a.st_size and snap(a)==snap(os.fstat(fd))==snap(os.stat(name,dir_fd=dirfd,follow_symlinks=False)))
  return data
def verify_tree_inventory(files):
 graph={}
 def obj(body):return hashlib.sha1(b'tree '+str(len(body)).encode()+b'\0'+body).digest()
 for p,v in files.items():
  d=graph;parts=allowed_app_path(p)
  for n in parts[:-1]:d=d.setdefault(n,{})
  need(parts[-1] not in d);d[parts[-1]]=bytes.fromhex(v)
 def go(d):
  xs=[]
  for n,v in d.items():
   k=n.encode();t=isinstance(v,dict)
   xs.append((k+(b'/' if t else b''),(b'40000' if t else b'100644')+b' '+k+b'\0'+(go(v) if t else v)))
  return obj(b''.join(v for k,v in sorted(xs)))
 need(len(files)==322 and go(graph).hex()==TREE)
def pinned_expected(app):
 with pinned_dirs(app,[]) as d:raw=sealed_read(d,'package-lock.json',10485760)
 need(hashlib.sha256(raw).hexdigest()==PINNED_LOCK_SHA256 and gitsha(raw)==LOCK)
 return lock_policy(json.loads(raw,object_pairs_hook=unique))
def archive_fixture(app,expected,cache,found,pp,isdir):
 rel=pp.relative_to(app).as_posix()
 for owner,v in VERIFIED_RESOLVE_FIXTURES.items():
  want=NESTED_UTIL if isdir else NESTED_FOO
  if rel!=owner+'/'+want:continue
  need((owner,want) not in found and (expected[owner]['version'],expected[owner]['integrity'])==v)
  relfile=(rel+'/index.js') if isdir else rel
  split=relfile.split('/')
  with pinned_dirs(app,split[:-1]) as fd:
   if isdir:need(set(os.listdir(fd))=={'index.js'})
   need(sealed_read(fd,split[-1],0)==b'')
  hx=base64.b64decode(v[1][7:],validate=True).hex()
  with pinned_dirs(cache,['_cacache','content-v2','sha512',hx[:2],hx[2:4]]) as d:
   data=sealed_read(d,hx[4:],4*1024*1024);need(hashlib.sha512(data).hexdigest()==hx)
  import io
  with tarfile.open(fileobj=io.BytesIO(data),mode='r:gz') as tf:
   target='package/'+want
   ms=[m for m in tf.getmembers() if m.name==target or m.name.startswith(target+'/')]
   ds=[m for m in ms if m.isdir()]
   fs=[m for m in ms if not m.isdir()]
   need(len(ds)<=int(isdir) and all(m.name.rstrip('/')==target for m in ds))
   need(len(fs)==1 and fs[0].isreg() and fs[0].size==0 and not(fs[0].mode&0o111))
   need(fs[0].name=='package/'+relfile[len(owner)+1:] and tf.extractfile(fs[0]).read(1)==b'')
  found.add((owner,want));return True
 return False
def npm_artifacts(app,cache):
 expected=pinned_expected(app)
 found=set()
 node=app/'node_modules'
 need(stat.S_ISDIR(node.stat(follow_symlinks=False).st_mode))
 state=read_json(node/'.package-lock.json')
 got=lock_policy(state)
 need(set(got)-{''}<=set(expected) and REQUIRED<=set(got))
 physical_dirs=set()
 for k,v in got.items():
  if not k:continue
  o=expected[k]
  need(all(v.get(x)==o.get(x) for x in ('resolved','integrity','version','inBundle')))
  package=app/k
  need(package.resolve()==package and package.is_dir())
  need(read_json(package/'package.json').get('version')==o['version'])
  physical_dirs.add(package)
 # Only modules declared by npm's fresh verified installed lock are accepted as package roots.
 # Package contents are provenance-bound by npm ci and the registry integrity in the exact app lock.
 for parent,dirs,files in os.walk(node,followlinks=False):
  d=Path(parent)
  if d.name=='node_modules':
   for sub in dirs:
    pp=d/sub
    need(not pp.is_symlink())
    if sub=='.bin': continue
    if sub.startswith('@'):
     need(not any(v.is_symlink() or v not in physical_dirs for v in pp.iterdir()))
    else: need(pp in physical_dirs or archive_fixture(app,expected,cache,found,pp,True))
   for name in files: need((name=='.package-lock.json' and d==node) or archive_fixture(app,expected,cache,found,d/name,False))
  for f in (*dirs,*files):
   pp=d/f
   if pp.is_symlink(): need(pp.resolve().is_relative_to(node) and pp.resolve().exists())
 need(found=={(o,n) for o in VERIFIED_RESOLVE_FIXTURES for n in (NESTED_UTIL,NESTED_FOO)})
def parser():
 p=argparse.ArgumentParser(prog='sterile-prewarm',allow_abbrev=False)
 p.add_argument('--app',type=Path,required=True)
 p.add_argument('--inventory',type=Path,required=True)
 p.add_argument('--archive',type=Path)
 p.add_argument('--cache',type=Path)
 p.add_argument('--phase',choices=('extract','verify','post-npm'),required=True)
 args=p.parse_args()
 app=args.app
 need(app.is_absolute() and app.resolve()==app)
 files=inventory(args.inventory.read_bytes());verify_tree_inventory(files)
 need((args.cache is not None)==(args.phase=='post-npm'))
 if args.cache is not None:
  need(args.cache==app.parent/'cache' and args.cache.resolve()==args.cache)
 if args.phase=='extract':
  need(args.archive is not None)
  extract(app,args.archive,files)
 else: need(args.archive is None)
 app_clean(app,files,postnpm=args.phase=='post-npm')
 lock=lock_policy(read_json(app/'package-lock.json'))
 if args.phase=='post-npm':npm_artifacts(app,args.cache)
 print('PHASE PRIVATE_V2_EXACT_TRACKED_LOCK_ARCHIVE_FIXTURES_PASS',flush=True)
if __name__=='__main__':
 try: parser()
 except (Exception,KeyboardInterrupt):
  raise SystemExit('BLOCKED: sterile source or npm lock artifact guard failed') from None

