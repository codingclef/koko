"""Install only already verified local public package archives. No network, uid change, or scripts."""
import os, sys, ctypes, ctypes.util, errno, socket, json, hashlib, re, stat, runpy, subprocess, tarfile
from pathlib import Path
os.umask(0o077)
sec=ctypes.CDLL(ctypes.util.find_library("seccomp"),use_errno=True)
libc=ctypes.CDLL(None,use_errno=True)
sec.seccomp_init.argtypes=[ctypes.c_uint32];sec.seccomp_init.restype=ctypes.c_void_p
sec.seccomp_syscall_resolve_name.argtypes=[ctypes.c_char_p];sec.seccomp_syscall_resolve_name.restype=ctypes.c_int
sec.seccomp_rule_add.argtypes=[ctypes.c_void_p,ctypes.c_uint32,ctypes.c_int,ctypes.c_uint];sec.seccomp_rule_add.restype=ctypes.c_int
sec.seccomp_load.argtypes=[ctypes.c_void_p];sec.seccomp_load.restype=ctypes.c_int
sec.seccomp_release.argtypes=[ctypes.c_void_p]
def isolate():
 assert libc.prctl(38,1,0,0,0)==0
 ctx=sec.seccomp_init(0x7fff0000);assert ctx
 for name in (b"socket",b"connect",b"io_uring_setup"):
  number=sec.seccomp_syscall_resolve_name(name)
  assert number>=0 and sec.seccomp_rule_add(ctx,0x00050000|errno.EPERM,number,0)==0
 assert sec.seccomp_load(ctx)==0
 sec.seccomp_release(ctx)
def need(ok):
 if not ok:raise ValueError('unverified')
def identity(st):
 return (st.st_dev,st.st_ino,st.st_uid,st.st_mode,st.st_nlink,st.st_size,st.st_mtime_ns,st.st_ctime_ns)
def seal_at(dfd,name,algorithm,expected,cap):
 need(algorithm in ('sha256','sha512') and bool(re.fullmatch('[a-zA-Z0-9._-]+',name)) and name not in ('.','..'))
 with os.fdopen(os.open(name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC,dir_fd=dfd),'rb') as f:
  b=os.fstat(f.fileno());need(stat.S_ISREG(b.st_mode) and b.st_uid==os.geteuid() and b.st_nlink==1 and 0<=b.st_size<=cap and not b.st_mode&0o133)
  need(identity(os.stat(name,dir_fd=dfd,follow_symlinks=False))==identity(b))
  raw=f.read(cap+1);need(len(raw)==b.st_size and hashlib.new(algorithm,raw).hexdigest()==expected and identity(os.fstat(f.fileno()))==identity(b))
  os.fchmod(f.fileno(),0o400);c=os.fstat(f.fileno());need(stat.S_IMODE(c.st_mode)==0o400 and (b.st_dev,b.st_ino,b.st_uid,b.st_nlink,b.st_size,b.st_mtime_ns)==(c.st_dev,c.st_ino,c.st_uid,c.st_nlink,c.st_size,c.st_mtime_ns))
  f.seek(0);need(hashlib.new(algorithm,f.read(cap+1)).hexdigest()==expected and identity(c)==identity(os.fstat(f.fileno()))==identity(os.stat(name,dir_fd=dfd,follow_symlinks=False)))
  return identity(c)
def main():
 need(os.geteuid()!=0 and not sys.flags.optimize);isolate()
 try:socket.socket(socket.AF_INET,socket.SOCK_STREAM)
 except OSError as e:need(e.errno==errno.EPERM)
 else:raise ValueError('network policy not enforced')
 w=Path(sys.argv[1]);need(w==w.resolve(strict=True));app=w/'app'
 src=runpy.run_path(str(w/'fixed-registry.py'))
 entries=src['selected'](src['load_lock'](app/'package-lock.json'))
 # The tracked-file extractor deliberately creates 0600. Seal precisely the package-lock file,
 # verify source bytes before chmod, and keep the parent descriptor open across npm for identity readback.
 lp=app/'package-lock.json'
 need(lp.resolve()==lp and app.resolve()==app)
 dfd=os.open(app,os.O_DIRECTORY|os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC)
 sealed=seal_at(dfd,'package-lock.json','sha256',src['LOCK_SHA256'],10485760)
 def assert_same_lock():
  with os.fdopen(os.open('package-lock.json',os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC,dir_fd=dfd),'rb') as fd:
   now=os.fstat(fd.fileno());need(identity(now)==sealed==identity(os.stat('package-lock.json',dir_fd=dfd,follow_symlinks=False)))
   need(hashlib.sha256(fd.read(10485761)).hexdigest()==src['LOCK_SHA256'] and identity(os.fstat(fd.fileno()))==sealed)
 assert_same_lock()
 print('PHASE EXACT_TRACKED_LOCK_SEALED_0400',flush=True)
 node=w/'node/bin/node';npm=w/'node/lib/node_modules/npm/bin/npm-cli.js'
 p=json.loads((w/'verified-node-files.json').read_text())
 need(hashlib.sha256(node.read_bytes()).hexdigest()==p['node'] and hashlib.sha256(npm.read_bytes()).hexdigest()==p['npm_cli'])
 env={'PATH':str(node.parent)+':/usr/bin:/bin','HOME':str(w/'prewarm-home'),'LC_ALL':'C','npm_config_offline':'true','npm_config_userconfig':str(w/'npm-profile/user.npmrc'),'npm_config_globalconfig':str(w/'npm-profile/global.npmrc'),'npm_config_cache':str(w/'cache'),'npm_config_ignore_scripts':'true','npm_config_fund':'false','npm_config_audit':'false','npm_config_update_notifier':'false'}
 for f in [w/'npm-profile/user.npmrc',w/'npm-profile/global.npmrc']:need(f.resolve()==f and f.read_bytes()==b'')
 def invoke(args):
  subprocess.run([str(node),str(npm)]+args,env=env,cwd=app,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=145,check=True,close_fds=True)
 fs=sorted((w/'npm-tars').glob('*.tgz'))
 digestset={d.hex() for _,d in entries.values()}
 need(len(fs)==len(digestset)==678 and {p.stem for p in fs}==digestset)
 expected=dict(json.loads((w/'npm-exact-lengths.json').read_text()))
 need(set(expected)==digestset and sum(expected.values())==145864314)
 for f in fs:need(f.resolve()==f and f.stat().st_size==expected[f.stem] and hashlib.sha512(f.read_bytes()).hexdigest()==f.stem)
 for k in range(0,len(fs),70):invoke(['cache','add','--offline','--ignore-scripts','--no-audit','--no-fund']+[str(f) for f in fs[k:k+70]])
 print('PHASE NPM10_OFFLINE_CACHE_ADD_FINISHED',flush=True)
 invoke(['ci','--offline','--ignore-scripts','--no-audit','--no-fund'])
 print('PHASE NPM10_CI_RETURNED_CHECKING_PHYSICAL_INSTALL',flush=True)
 assert_same_lock();os.close(dfd)
 state=json.loads((app/'node_modules/.package-lock.json').read_text())['packages']
 need(set(state)-{''}==set(entries))
 print('PHASE NPM10_GENUINE_HIDDEN_LOCK_WITH_738_IDENTITIES',flush=True)
 manifests={}
 for k,(path,digest) in entries.items():
  hx=digest.hex();a=w/'cache/_cacache/content-v2/sha512'/hx[:2]/hx[2:4]/hx[4:]
  if hx not in manifests:
   need(a.resolve()==a and hashlib.sha512(a.read_bytes()).hexdigest()==hx)
   with tarfile.open(a,'r:gz') as t:
    names=[z for z in t.getmembers() if z.name.rstrip('/').endswith('/package.json') and z.name.count('/')==1]
    need(len(names)==1 and names[0].isfile() and 0<names[0].size<1048576)
    manifests[hx]=t.extractfile(names[0]).read()
  pp=app/k/'package.json';need(pp.resolve()==pp and pp.read_bytes()==manifests[hx])
 # Seal only the four exact signed-package empty test files before V2 performs its own complete path/archive validation.
 v2=runpy.run_path(str(w/'private-v2-actual-cli.py'))
 protected=[]
 for owner,(ver,sri) in v2['VERIFIED_RESOLVE_FIXTURES'].items():
  import base64
  hx=base64.b64decode(sri[7:],validate=True).hex()
  need(entries[owner][1].hex()==hx and state[owner]['version']==ver)
  with v2['pinned_dirs'](w/'cache',['_cacache','content-v2','sha512',hx[:2],hx[2:4]]) as cfd:
   snap=seal_at(cfd,hx[4:],'sha512',hx,4*1024*1024);protected.append(snap[:2])
  for rel in (v2['NESTED_UTIL']+'/index.js',v2['NESTED_FOO']):
   parts=(owner+'/'+rel).split('/')
   with v2['pinned_dirs'](app,parts[:-1]) as fd:
    snap=seal_at(fd,parts[-1],'sha256',hashlib.sha256(b'').hexdigest(),0);protected.append(snap[:2])
 need(len(protected)==len(set(protected))==6)
 print('PHASE TWO_PROVEN_RESOLVE_TARS_AND_FOUR_EMPTY_FIXTURE_FILES_SEALED',flush=True)
 print('PHASE ACTUAL_OFFLINE_NPM10_NO_SOCKET_738_EXACT_MANIFESTS',flush=True)
if __name__=='__main__':
 try:main()
 except (Exception,KeyboardInterrupt):raise SystemExit('BLOCKED: ACTUAL_OFFLINE_MATERIALIZATION') from None
