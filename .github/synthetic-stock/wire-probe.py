#!/usr/bin/env python3
"""Stock Supabase localhost synthetic REST discriminator; never provider log or app proof."""
import argparse, base64, json, os, pathlib, re, secrets, socket, stat
from urllib import error, request

ORIGIN='http://127.0.0.1:54321'
JPEG = base64.b64decode('/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAgACADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCCAW0UAAAAAB//2Q==', validate=True)

ID=re.compile(r'^[a-z0-9/-]+(?:\.jpg)?$')
ALG=re.compile(r'^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){2}$')
PROBE_ACK='synthetic stock only'

class StopRedirect(request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs): return None
CLIENT=request.build_opener(request.ProxyHandler({}),StopRedirect())

def raw_symbols(status,body):
    if not isinstance(body,dict): return 'unknown'
    if status not in (400,404) or body.get('statusCode')!='404': return 'unknown'
    if body.get('code')=='NoSuchKey': return 'object-metadata-absent'
    if body.get('code')=='NoSuchBucket': return 'bucket-missing'
    return 'unknown'

def bucket_state(body,bucket):
    if not isinstance(body,dict) or body.get('id')!=bucket or body.get('name')!=bucket or body.get('public') is not False:
        return None
    if body.get('file_size_limit')!=81920 or body.get('allowed_mime_types')!=['image/jpeg'] or body.get('versioning_status')!='DISABLED':
        return None
    times=tuple(body.get(k) for k in ('created_at','updated_at'))
    if not all(isinstance(s,str) and len(s) in range(19,50) for s in times): return None
    return times

def suite(send,nonce):
    bucket='synthetic-only-'+nonce
    wrong='synthetic-other-'+nonce
    path='objects/probe.jpg'
    missing='objects/not-present.jpg'
    def ok(result):
        assert 200<=result[0]<300, 'stock fixture request failed'
        return result[1]
    ok(send('POST','bucket',{'id':bucket,'name':bucket,'public':False,'file_size_limit':81920,'allowed_mime_types':['image/jpeg']}))
    before=ok(send('GET','bucket/'+bucket))
    pre=send('GET','object/info/'+bucket+'/'+missing)
    ok(send('POST','object/'+bucket+'/'+path,JPEG))
    ok(send('GET','object/info/'+bucket+'/'+path))
    ok(send('DELETE','object/'+bucket,{'prefixes':[path]}))
    post=send('GET','object/info/'+bucket+'/'+path)
    bad=send('GET','object/info/'+wrong+'/'+missing)
    after=ok(send('GET','bucket/'+bucket))
    ok(send('DELETE','bucket/'+bucket))
    stable=bucket_state(before,bucket)
    return {'transport_pre':pre[0],'transport_post':post[0],'transport_wrong_bucket':bad[0],
      'pre':raw_symbols(*pre),'post':raw_symbols(*post),'wrong_bucket':raw_symbols(*bad),
      'stable_explicit_private_never_versioned':stable is not None and stable==bucket_state(after,bucket),
      'scope':'metadata visibility only; no managed backend cleanup receipt'}

def require(value):
    if not value: raise RuntimeError('stock safety prerequisite unavailable')

def parse_status(p):
    require(p.name=='stock.env' and not p.is_symlink() and stat.S_IMODE(p.stat().st_mode)==0o600 and 0<p.stat().st_size<16384)
    data={}
    for s in p.read_text().splitlines():
        m=re.fullmatch(r'([A-Z_][A-Z0-9_]*)="([^"\r\n]*)"',s)
        if m:
            require(m.group(1) not in data)
            data[m.group(1)]=m.group(2)
    require(data.get('API_URL') in (ORIGIN,ORIGIN+'/'))
    key=data.get('SERVICE_ROLE_KEY','')
    require(ALG.fullmatch(key))
    middle=key.split('.')[1]
    decoded=json.loads(base64.urlsafe_b64decode(middle+'='*((-len(middle))%4)))
    require(decoded.get('role')=='service_role')
    return key

def wire(p,ack,parent_ns):
    require(ack==PROBE_ACK and re.fullmatch(r'[0-9]+',parent_ns))
    require(os.stat('/proc/self/ns/net').st_ino!=int(parent_ns))
    require({name for _,name in socket.if_nameindex()}=={'lo'})
    key=parse_status(p)
    def send(method,target,payload=None):
        require(ID.fullmatch(target))
        headers={'Cache-Control':'no-store','apikey':key,'Authorization':'Bearer '+key}
        if isinstance(payload,bytes): headers.update({'Content-Type':'image/jpeg','x-upsert':'false'})
        elif payload is not None: headers['Content-Type']='application/json';payload=json.dumps(payload).encode()
        ask=request.Request(ORIGIN+'/storage/v1/'+target,method=method,headers=headers,data=payload)
        try:
            with CLIENT.open(ask,timeout=6) as res: status,data=res.status,res.read(32769)
        except error.HTTPError as e: status,data=e.code,e.read(32769)
        if len(data)>32768: return status,None
        try: return status,json.loads(data)
        except (UnicodeDecodeError,ValueError): return status,None
    outcome=suite(send,secrets.token_hex(8))
    print(json.dumps(outcome))
    assert [outcome[k] for k in ('pre','post','wrong_bucket')]==['object-metadata-absent','object-metadata-absent','bucket-missing']
    assert outcome['stable_explicit_private_never_versioned'], 'explicit stable versioning metadata missing: feature stays OFF'

def selftest():
    class MockStock:
        def __init__(self,known=True):
            self.fixture=None; self.uploaded=False; self.known=known
        def __call__(self,method,target,payload=None):
            if target=='bucket': self.fixture=payload['id'];return 200,{}
            if target.startswith('bucket/'):
                if method=='DELETE': return 200,{}
                d={'id':self.fixture,'name':self.fixture,'public':False,'file_size_limit':81920,'allowed_mime_types':['image/jpeg'],'created_at':'2026-01-01T02:03:04Z','updated_at':'2026-01-01T02:03:04Z'}
                if self.known:d['versioning_status']='DISABLED'
                return 200,d
            if method=='POST': self.uploaded=True;assert payload[:2]==b'\xff\xd8';return 200,{}
            if method=='DELETE': self.uploaded=False;return 200,[{'name':'objects/probe.jpg'}]
            if self.fixture not in target:return 400,{'statusCode':'404','code':'NoSuchBucket'}
            if self.uploaded:return 200,{'name':'objects/probe.jpg'}
            return 400,{'statusCode':'404','code':'NoSuchKey'}
    x=suite(MockStock(),'testing123')
    assert x['stable_explicit_private_never_versioned'] and x['wrong_bucket']=='bucket-missing'
    assert x['pre']==x['post']=='object-metadata-absent'
    assert not suite(MockStock(False),'testing123')['stable_explicit_private_never_versioned']
    assert raw_symbols(401,{'statusCode':'404','code':'NoSuchKey'})=='unknown'
    assert raw_symbols(404,{'statusCode':'404'})=='unknown'
    assert raw_symbols(404,{'code':'NoSuchKey'})=='unknown'
    print('PASS stock localhost fixture logic with injected transport; no actual service')

if __name__=='__main__':
    p=argparse.ArgumentParser();m=p.add_mutually_exclusive_group(required=True)
    m.add_argument('--self-test',action='store_true');m.add_argument('--wire',action='store_true')
    p.add_argument('--status-file',type=pathlib.Path);p.add_argument('--parent-netns',default='');p.add_argument('--ack',default='')
    q=p.parse_args()
    if q.self_test: selftest()
    else:
        try:
            require(q.status_file)
            wire(q.status_file,q.ack,q.parent_netns)
        except (AssertionError,RuntimeError,OSError,ValueError) as e:
            print('BLOCKED: stock prerequisite, namespace or evidence unavailable')
            raise SystemExit(42) from None
