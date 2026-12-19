import argparse, base64, hashlib, hmac, http.client, ipaddress, json, os, re, socket, ssl, stat, time
from pathlib import Path
from urllib.parse import urlsplit

HOST='registry.npmjs.org'
LOCK='29eb13a5df37c3563394328490e99e1928fbf0e9'
LOCK_SHA256='860bdf4768fbbe95e4dec76846efd9056f5f951af346e5d844f1c83b8b06df75'
MIB=1024*1024
CAPTURES=frozenset(('ARGS','EXACT_LOCK','LOCKED_PACKAGE_PIN','PUBLIC_DNS','NONPUBLIC_ADDRESS',
 'PUBLIC_CONNECT','TLS_VALIDATION','RESPONSE_FRAMING','REDIRECT_REFUSED','HTTP_STATUS',
 'NONIDENTITY_OR_STREAMED_ENCODING','CONTENT_LENGTH_MISSING_OR_AMBIGUOUS','RESPONSE_BODY_BUDGET',
 'DEADLINE','INCOMPLETE_BODY','SHA512_MISMATCH','UNCLASSIFIED'))
class Blocked(ValueError):
 def __init__(self,code):
  self.code=code if code in CAPTURES else 'UNCLASSIFIED'
  super().__init__(self.code)
def require(v,tag):
 if not v:raise Blocked(tag)
def uniq(pairs):
 out={}
 for k,v in pairs:
  require(k not in out,'EXACT_LOCK');out[k]=v
 return out
def invalid(_):raise Blocked('EXACT_LOCK')
def load_lock(path):
 try:
  fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC|os.O_NONBLOCK)
  with os.fdopen(fd,'rb') as f:
   before=os.fstat(f.fileno())
   require(stat.S_ISREG(before.st_mode) and before.st_uid==os.geteuid() and 0<before.st_size<=16*MIB,'EXACT_LOCK')
   d=f.read(16*MIB+1)
   after=os.fstat(f.fileno())
   require(len(d)==before.st_size==after.st_size and before.st_ino==after.st_ino and before.st_ctime_ns==after.st_ctime_ns,'EXACT_LOCK')
  require(hashlib.sha1(('blob '+str(len(d))+'\0').encode()+d).hexdigest()==LOCK and hashlib.sha256(d).hexdigest()==LOCK_SHA256,'EXACT_LOCK')
  o=json.loads(d,object_pairs_hook=uniq,parse_constant=invalid)
  require(type(o) is dict and o.get('lockfileVersion')==3 and type(o.get('packages')) is dict,'EXACT_LOCK')
  return o['packages']
 except (OSError,UnicodeError,ValueError,TypeError,RecursionError):raise Blocked('EXACT_LOCK') from None
TOTAL=145864314
UNREACHABLE={'node_modules/'+p for p in ('@emnapi/core','@emnapi/runtime','@emnapi/wasi-threads','@img/sharp-wasm32','@napi-rs/wasm-runtime','@tybys/wasm-util')}
def selected(table):
 rows={}
 for k,v in table.items():
  if not k or not v.get('resolved') or v.get('inBundle') or k in UNREACHABLE:continue
  if any(v.get(f) and x not in v[f] for f,x in [('os','linux'),('cpu','x64'),('libc','glibc')]):continue
  n=v.get('name') or k.split('node_modules/')[-1];ver=v['version'];u=v['resolved'];sri=v['integrity']
  require(not v.get('link') and re.fullmatch(r'(?:@[A-Za-z0-9._-]+/)?[A-Za-z0-9._-]+',n) and re.fullmatch(r'[A-Za-z0-9.+-]+',ver),'LOCKED_PACKAGE_PIN')
  path='/'+n+'/-/'+n.split('/')[-1]+'-'+ver+'.tgz'
  require(u=='https://'+HOST+path and re.fullmatch(r'sha512-[A-Za-z0-9+/]{86}==',sri),'LOCKED_PACKAGE_PIN')
  digest=base64.b64decode(sri[7:],validate=True);require(len(digest)==64,'LOCKED_PACKAGE_PIN')
  rows[k]=(path,digest)
 require(len(rows)==738 and len(set(rows.values()))==len(set(d for _,d in rows.values()))==678,'LOCKED_PACKAGE_PIN')
 return rows
class DirectPinnedTLS(http.client.HTTPSConnection):
 def __init__(self,deadline):
  ctx=ssl.create_default_context(cafile='/etc/ssl/certs/ca-certificates.crt')
  require(ctx.verify_mode==ssl.CERT_REQUIRED and ctx.check_hostname,'TLS_VALIDATION')
  ctx.minimum_version=ssl.TLSVersion.TLSv1_2
  ctx.set_alpn_protocols(['http/1.1'])
  self.budget_deadline=deadline
  super().__init__(HOST,port=443,context=ctx,timeout=10)
 def connect(self):
  require(time.monotonic()<self.budget_deadline,'DEADLINE')
  require(self.host==HOST and self.port==443 and self._tunnel_host is None,'NONPUBLIC_ADDRESS')
  try:rows=socket.getaddrinfo(HOST,443,socket.AF_INET,socket.SOCK_STREAM,socket.IPPROTO_TCP)
  except socket.gaierror:raise Blocked('PUBLIC_DNS') from None
  require(rows and len(rows)<=64,'PUBLIC_DNS')
  addresses=[]
  for af,typ,proto,_,dest in rows:
   require(af==socket.AF_INET and typ==socket.SOCK_STREAM and proto==socket.IPPROTO_TCP and dest[1]==443,'NONPUBLIC_ADDRESS')
   ip=ipaddress.ip_address(dest[0])
   require(ip.version==4 and ip.is_global and not (ip.is_multicast or ip.is_reserved),'NONPUBLIC_ADDRESS')
   addresses.append(ip)
  # One connection, not an address/retry fallback. TLS SNI and certificate
  # verification use the fixed official hostname, never a redirect target.
  chosen=str(sorted(set(addresses))[0])
  raw=socket.socket(socket.AF_INET,socket.SOCK_STREAM,socket.IPPROTO_TCP)
  try:
   remaining=self.budget_deadline-time.monotonic()
   require(remaining>0,'DEADLINE')
   raw.settimeout(min(10,remaining))
   raw.connect((chosen,443))
   require(raw.getpeername()==(chosen,443),'NONPUBLIC_ADDRESS')
   self.sock=self._context.wrap_socket(raw,server_hostname=HOST)
  except (ssl.SSLError,ssl.CertificateError):
   raw.close();raise Blocked('TLS_VALIDATION') from None
  except (OSError,Blocked) as e:
   raw.close()
   if isinstance(e,Blocked):raise
   raise Blocked('PUBLIC_CONNECT') from None
def transfer(path,digest,cap,left,deadline,sink,make=DirectPinnedTLS):
 require(left>0 and time.monotonic()<deadline,'DEADLINE' if left>0 else 'RESPONSE_BODY_BUDGET')
 conn=make(deadline)
 try:
  conn.request('GET',path,headers={'Host':HOST,'Accept-Encoding':'identity','Connection':'close',
                                  'User-Agent':'ko-ko-public-locked-archive-diagnostic/1'})
  with conn.getresponse() as resp:
   require(not 300<=resp.status<=399,'REDIRECT_REFUSED')
   require(resp.status==200,'HTTP_STATUS')
   encoded=resp.headers.get_all('Content-Encoding',[])
   transfers=resp.headers.get_all('Transfer-Encoding',[])
   require(not transfers and (not encoded or encoded==['identity']),'NONIDENTITY_OR_STREAMED_ENCODING')
   lengths=resp.headers.get_all('Content-Length',[])
   require(len(lengths)==1 and re.fullmatch(r'[1-9][0-9]{0,8}',lengths[0]) is not None,'CONTENT_LENGTH_MISSING_OR_AMBIGUOUS')
   expected=int(lengths[0])
   require(expected<=min(cap,left),'RESPONSE_BODY_BUDGET')
   seen=0;h=hashlib.sha512()
   while seen<expected:
    require(time.monotonic()<deadline,'DEADLINE')
    b=resp.read(min(65536,expected-seen))
    require(b and seen+len(b)<=expected,'INCOMPLETE_BODY')
    seen+=len(b);h.update(b);sink.write(b)
   require(seen==expected and hmac.compare_digest(h.digest(),digest),'SHA512_MISMATCH')
   return seen
 except (http.client.IncompleteRead,EOFError):raise Blocked('INCOMPLETE_BODY') from None
 except (http.client.HTTPException,ValueError) as e:
  if isinstance(e,Blocked):raise
  raise Blocked('RESPONSE_FRAMING') from None
 except (socket.timeout,TimeoutError):raise Blocked('DEADLINE') from None
 except (ssl.SSLError,ssl.CertificateError):raise Blocked('TLS_VALIDATION') from None
 except OSError:raise Blocked('PUBLIC_CONNECT') from None
 finally:conn.close()
def main():
 try:
  work=Path(sys.argv[1]).resolve(strict=True);app=work/'app'
  table=load_lock(app/'package-lock.json');rows=selected(table);out=work/'npm-tars'
  out.mkdir(mode=0o700);deadline=time.monotonic()+500
  jobs=sorted(set(rows.values()));total=0;measure=[]
  for path,h in jobs:
   with (out/(h.hex()+'.tgz')).open('xb') as f:
    length=transfer(path,h,55*MIB,TOTAL-total,deadline,f)
   total+=length;measure.append([h.hex(),length])
  require(total==TOTAL,'RESPONSE_BODY_BUDGET')
  with (work/'npm-exact-lengths.json').open('x',encoding='ascii') as f:json.dump(sorted(measure),f,separators=(',',':'))
  print('PHASE NPM_678_LOCKED_SHA512_145864314_ACTUAL_BYTES',flush=True)
 except (Exception,KeyboardInterrupt) as e:
  print('BLOCKED: REGISTRY_ARCHIVE_'+(e.code if isinstance(e,Blocked) else 'UNCLASSIFIED'),flush=True)
  return 42
 return 0
if __name__=='__main__':
 import sys
 raise SystemExit(main())
