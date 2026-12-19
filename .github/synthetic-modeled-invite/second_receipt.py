"""Private second scope verifier; no app, account, DB or runtime mutation."""
import argparse, hashlib, json, os, re, socket, stat, subprocess, time
from pathlib import Path
SHA_AUDIT='407c9a8b9bb07621e953e0a1acb3d0ec497de1e64ef6d5c6211d7785d58a6068'
MARKER_FIELDS={'namespace','pid_namespace','pid','nonce','listeners'}
RECEIPT_FIELDS={'nonce','marker_sha256','granted_ns'}
ADDED=('tcp','127.0.0.1',3300)
def need(x):
    if not x: raise ValueError('separate loopback attestation unproven')
def sha(x): return hashlib.sha256(x).hexdigest()
def as_json(x):
    def unique(pairs):
        d={}
        for k,v in pairs:
            need(k not in d)
            d[k]=v
        return d
    return json.loads(x.decode('utf-8','strict'),object_pairs_hook=unique)
def local_private(path):
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC|os.O_NONBLOCK)
    with os.fdopen(fd,'rb') as f:
        v=os.fstat(f.fileno())
        need(stat.S_ISREG(v.st_mode) and v.st_uid==os.geteuid() and stat.S_IMODE(v.st_mode)==0o600 and 0<v.st_size<=32768)
        out=f.read(32769)
    need(0<len(out)<=32768)
    return out
def listeners(v):
    need(type(v) is list and 2<=len(v)<=128)
    out=set()
    for row in v:
        need(type(row) is list and len(row)==3 and row[0] in ('tcp','udp')
           and type(row[1]) is str and 0<len(row[1])<=64
           and type(row[2]) is int and 1<=row[2]<=65535)
        t=tuple(row)
        need(t not in out)
        out.add(t)
    return out
def check_delta(before_raw,after_raw,before_receipt_raw,after_receipt_raw,nonce):
    need(re.fullmatch(r'[0-9a-f]{32}',nonce) and sha(before_raw)!=sha(after_raw))
    before,after,first,second=map(as_json,(before_raw,after_raw,before_receipt_raw,after_receipt_raw))
    need(type(before) is dict and type(after) is dict and set(before)==set(after)==MARKER_FIELDS)
    for k in ('namespace','pid_namespace','pid'):
        need(type(before[k]) is int and before[k]>1 and type(after[k]) is int and after[k]==before[k])
    need(before['nonce']==after['nonce']==nonce)
    origin,target=(listeners(x['listeners']) for x in (before,after))
    need(not any(e[2]==3300 for e in origin) and origin<=target and target-origin=={ADDED})
    need({54321,54322} <= {r[2] for r in origin if r[0]=='tcp'})
    for marker_hash,receipt in ((sha(before_raw),first),(sha(after_raw),second)):
        need(type(receipt) is dict and set(receipt)==RECEIPT_FIELDS and receipt['nonce']==nonce
             and receipt['marker_sha256']==marker_hash and type(receipt['granted_ns']) is int)
    now=time.monotonic_ns()
    need(0<first['granted_ns']<second['granted_ns']<=now
         and now-first['granted_ns']<=600_000_000_000 and now-second['granted_ns']<=20_000_000_000)
    return after
def run(work,nonce,parent_netns):
    d=work.stat(follow_symlinks=False)
    need(stat.S_ISDIR(d.st_mode) and d.st_uid==os.geteuid() and stat.S_IMODE(d.st_mode)==0o700)
    need(parent_netns.isdecimal() and os.geteuid()!=0
         and {label for _,label in socket.if_nameindex()}=={'lo'})
    names=('stock-inner.json','inner.json','stock-receipt.json','receipt.json')
    primary=check_delta(*(local_private(work/x) for x in names),nonce)
    need(primary['namespace']==os.stat('/proc/self/ns/net').st_ino!=int(parent_netns)
         and primary['pid_namespace']==os.stat('/proc/self/ns/pid').st_ino
         and primary['namespace']==os.stat(f'/proc/{primary["pid"]}/ns/net').st_ino
         and primary['pid_namespace']==os.stat(f'/proc/{primary["pid"]}/ns/pid').st_ino)
    a=work/'audit.py'
    need(sha(local_private(a))==SHA_AUDIT)
    subprocess.run(['/usr/bin/python3','-B',str(a),'inner-verify','--baseline',str(work/'baseline.json'),
                    '--marker',str(work/'inner.json'),'--receipt',str(work/'receipt.json'),'--nonce',nonce],
                   env={'PATH':'/usr/bin:/bin'},stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,
                   stderr=subprocess.DEVNULL,timeout=7,check=True)
    print('PHASE DISTINCT_SCOPED_NEXT_ONLY_3300_ATTESTED',flush=True)
class Args(argparse.ArgumentParser):
    def error(self,_): raise ValueError('separate loopback attestation unproven')
def main():
    try:
        p=Args(prog='koko-auth-second-attestation',allow_abbrev=False)
        p.add_argument('--work',required=True,type=Path)
        p.add_argument('--nonce',required=True)
        p.add_argument('--parent-netns',required=True)
        a=p.parse_args()
        run(a.work,a.nonce,a.parent_netns)
        return 0
    except (Exception,KeyboardInterrupt):
        print('BLOCKED: separate app listener attestation unproven',flush=True)
        return 42
if __name__=='__main__': raise SystemExit(main())
