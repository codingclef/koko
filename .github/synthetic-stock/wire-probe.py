#!/usr/bin/env python3
"""Stock Supabase localhost metadata-only probe. JSON is data, never sourced or evaluated."""
import argparse, base64, binascii, http.client, json, os, pathlib, re, secrets, socket, stat
from urllib import error, request

ORIGIN='http://127.0.0.1:54321'
JPEG = base64.b64decode('/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAgACADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCCAW0UAAAAAB//2Q==', validate=True)
PATH_PATTERN=re.compile(r'^[a-z0-9/-]+(?:\.jpg)?$')
JWT_PATTERN=re.compile(r'^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){2}$')
ACK='synthetic stock only'
STATUS_FIELDS=frozenset(('API_URL','REST_URL','FUNCTIONS_URL','DB_URL','STUDIO_URL','MCP_URL','MAILPIT_URL',
  'PUBLISHABLE_KEY','SECRET_KEY','ANON_KEY','SERVICE_ROLE_KEY','STORAGE_S3_URL',
  'S3_PROTOCOL_ACCESS_KEY_ID','S3_PROTOCOL_ACCESS_KEY_SECRET','S3_PROTOCOL_REGION'))

HTTP_OPERATIONS=frozenset(('BUCKET_CREATE','BUCKET_INITIAL','INFO_NEVER_WRITTEN','OBJECT_UPLOAD',
  'OBJECT_INFO','OBJECT_REMOVE','INFO_AFTER_REMOVE','INFO_WRONG_BUCKET','BUCKET_FINAL','BUCKET_REMOVE'))
CHECKPOINT_REASONS={
  'ARGUMENTS':{'INVALID'},
  'NAMESPACE':{'MISSING_AUTHORIZED_LOCAL_CONTEXT','NOT_SEPARATE','NOT_LOOPBACK_ONLY'},
  'STATUS_FILE':{'MISSING','FILENAME_NOT_REVIEWED','NOT_PRIVATE_OWNED_FILE','SIZE','UNAVAILABLE'},
  'STATUS_JSON':{'SIZE','DUPLICATE_JSON_MEMBER','NON_FINITE_JSON','INVALID_JSON','EXPECTED_TOP_LEVEL_MAP',
    'UNKNOWN_FIELD','EXPECTED_STRING_VALUES','UNVERIFIED_TARGET','NOT_EXACT_LOOPBACK_ORIGIN',
    'MISSING_OR_INVALID_LOCAL_JWT_SHAPE','INVALID_LOCAL_JWT_PAYLOAD','UNEXPECTED_LOCAL_JWT_ROLE'},
  'HTTP_PREPARE':{'UNEXPECTED_FIXTURE_PATH'},
  'HTTP_RESPONSE':{'DUPLICATE_JSON_MEMBER','NON_FINITE_JSON','INVALID_JSON'},
  'WIRE_METADATA_SCHEMA':{'AMBIGUOUS_OBJECT_OR_BUCKET_RESULT','BUCKET_VERSIONING_OR_IDENTITY_UNPROVEN'},
}
for operation in HTTP_OPERATIONS:
    CHECKPOINT_REASONS['HTTP_'+operation]={'TRANSPORT_UNAVAILABLE','INVALID_HTTP_PROTOCOL','INVALID_HTTP_STATUS',
      'RESPONSE_TOO_LARGE','NON_SUCCESS_STATUS'}

class Blocked(RuntimeError):
    def __init__(self,stage,reason): self.stage=stage; self.reason=reason

def require(ok,stage,reason):
    if not ok: raise Blocked(stage,reason)

class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs): return None

CLIENT=request.build_opener(request.ProxyHandler({}),NoRedirect())

def strict_json(raw,stage):
    def pairs(rows):
        out={}
        for k,v in rows:
            require(k not in out,stage,'DUPLICATE_JSON_MEMBER')
            out[k]=v
        return out
    def constant(_): raise Blocked(stage,'NON_FINITE_JSON')
    try:
        return json.loads(raw.decode('utf-8',errors='strict'),object_pairs_hook=pairs,parse_constant=constant)
    except (ValueError,UnicodeDecodeError,RecursionError):
        raise Blocked(stage,'INVALID_JSON') from None

def status_map(raw):
    stage='STATUS_JSON'
    require(0<len(raw)<=16384,stage,'SIZE')
    data=strict_json(raw,stage)
    require(isinstance(data,dict),stage,'EXPECTED_TOP_LEVEL_MAP')
    require(not (data.keys()-(STATUS_FIELDS|{'target'})),stage,'UNKNOWN_FIELD')
    require(all(isinstance(v,str) for k,v in data.items() if k!='target'),stage,'EXPECTED_STRING_VALUES')
    if 'target' in data:
        t=data['target']
        require(isinstance(t,dict) and set(t)=={'kind','host','port'} and t['kind']=='local'
          and t['host']=='127.0.0.1' and type(t['port']) is int and t['port'] in (54321,54322),stage,'UNVERIFIED_TARGET')
    # The sole URL used by the probe is the hard-coded ORIGIN, corroborated
    # by API_URL and the optional target. Other documented string values
    # are discarded; they are never interpreted as connection targets.
    require(data.get('API_URL') in (ORIGIN,ORIGIN+'/'),stage,'NOT_EXACT_LOOPBACK_ORIGIN')
    key=data.get('SERVICE_ROLE_KEY')
    require(isinstance(key,str) and len(key)<=4096 and JWT_PATTERN.fullmatch(key),stage,'MISSING_OR_INVALID_LOCAL_JWT_SHAPE')
    try:
        payload=key.split('.')[1]
        v=strict_json(base64.urlsafe_b64decode(payload+'='*((-len(payload))%4)),stage)
    except (ValueError,binascii.Error):
        raise Blocked(stage,'INVALID_LOCAL_JWT_PAYLOAD') from None
    require(isinstance(v,dict) and v.get('role')=='service_role',stage,'UNEXPECTED_LOCAL_JWT_ROLE')
    return key

def read_status(p):
    stage='STATUS_FILE'
    require(p.name=='stock.json',stage,'FILENAME_NOT_REVIEWED')
    try:
        fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC)
        with os.fdopen(fd,'rb') as f:
            meta=os.fstat(f.fileno())
            require(stat.S_ISREG(meta.st_mode) and stat.S_IMODE(meta.st_mode)==0o600 and meta.st_uid==os.geteuid(),
             stage,'NOT_PRIVATE_OWNED_FILE')
            require(0<meta.st_size<=16384,stage,'SIZE')
            raw=f.read(16385)
    except OSError:
        raise Blocked(stage,'UNAVAILABLE') from None
    return status_map(raw)

def raw_symbols(http,body):
    if not isinstance(body,dict) or http not in (400,404) or body.get('statusCode')!='404': return 'unknown'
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

def public_report(record):
    # All properties are from caller-created fixed stage enums, status integers,
    # semantic symbols or booleans. Never render a request/response or exception.
    print(json.dumps(record,sort_keys=True),flush=True)

def report_block(checkpoint=None,reason=None):
    # Do not interpolate an exception, argument, request, or response.
    if not (type(checkpoint) is str and checkpoint in CHECKPOINT_REASONS
        and type(reason) is str and reason in CHECKPOINT_REASONS[checkpoint]):
        checkpoint,reason='LOCAL_PREREQUISITE','UNAVAILABLE'
    try:
        public_report({'stage':'BLOCKED','checkpoint':checkpoint,'reason':reason})
    except (Exception,KeyboardInterrupt):
        # A broken output stream must not result in a diagnostic traceback.
        pass
    return 42

def suite(send,nonce,emit=public_report):
    bucket='synthetic-only-'+nonce
    wrong='synthetic-other-'+nonce
    path='objects/probe.jpg'
    missing='objects/not-present.jpg'
    def op(stage,method,target,payload=None,allow_error=False):
        # Only our explicit run stages get logged, no target path.
        require(stage in HTTP_OPERATIONS,'HTTP_PREPARE','UNEXPECTED_FIXTURE_PATH')
        emit({'stage':'HTTP_START','operation':stage})
        try:
            status,body=send(method,target,payload)
            require(type(status) is int and 100<=status<=599,'HTTP_'+stage,'INVALID_HTTP_STATUS')
        except Blocked: raise
        except http.client.HTTPException:
            raise Blocked('HTTP_'+stage,'INVALID_HTTP_PROTOCOL') from None
        except (OSError,ValueError):
            raise Blocked('HTTP_'+stage,'TRANSPORT_UNAVAILABLE') from None
        emit({'stage':'HTTP_RESPONSE','operation':stage,'status':status})
        if isinstance(body,bytes):
            require(len(body)<=32768,'HTTP_'+stage,'RESPONSE_TOO_LARGE')
            if body or status not in (204,205):
                body=strict_json(body,'HTTP_RESPONSE')
            else:
                body=None
        if not allow_error: require(200<=status<300,'HTTP_'+stage,'NON_SUCCESS_STATUS')
        return status,body
    op('BUCKET_CREATE','POST','bucket',{'id':bucket,'name':bucket,'public':False,
      'file_size_limit':81920,'allowed_mime_types':['image/jpeg']})
    before=op('BUCKET_INITIAL','GET','bucket/'+bucket)[1]
    pre=op('INFO_NEVER_WRITTEN','GET','object/info/'+bucket+'/'+missing,allow_error=True)
    op('OBJECT_UPLOAD','POST','object/'+bucket+'/'+path,JPEG)
    op('OBJECT_INFO','GET','object/info/'+bucket+'/'+path)
    op('OBJECT_REMOVE','DELETE','object/'+bucket,{'prefixes':[path]})
    post=op('INFO_AFTER_REMOVE','GET','object/info/'+bucket+'/'+path,allow_error=True)
    absent=op('INFO_WRONG_BUCKET','GET','object/info/'+wrong+'/'+missing,allow_error=True)
    after=op('BUCKET_FINAL','GET','bucket/'+bucket)[1]
    op('BUCKET_REMOVE','DELETE','bucket/'+bucket)
    stable=bucket_state(before,bucket)
    verdict={'stage':'WIRE_METADATA_SCHEMA','expected_semantics':[
        raw_symbols(*pre),raw_symbols(*post),raw_symbols(*absent)],
      'stable_explicit_private_never_versioned':stable is not None and stable==bucket_state(after,bucket),
      'scope':'metadata visibility only, no managed backend cleanup proof'}
    emit(verdict)
    require(verdict['expected_semantics']==['object-metadata-absent','object-metadata-absent','bucket-missing'],
       'WIRE_METADATA_SCHEMA','AMBIGUOUS_OBJECT_OR_BUCKET_RESULT')
    require(verdict['stable_explicit_private_never_versioned'],
       'WIRE_METADATA_SCHEMA','BUCKET_VERSIONING_OR_IDENTITY_UNPROVEN')

def wire(p,ack,parent_ns,emit=public_report):
    require(ack==ACK and re.fullmatch(r'[0-9]+',parent_ns),'NAMESPACE','MISSING_AUTHORIZED_LOCAL_CONTEXT')
    require(os.stat('/proc/self/ns/net').st_ino!=int(parent_ns),'NAMESPACE','NOT_SEPARATE')
    require({name for _,name in socket.if_nameindex()}=={'lo'},'NAMESPACE','NOT_LOOPBACK_ONLY')
    emit({'stage':'PREFLIGHT_NAMESPACE_OK'})
    key=read_status(p)
    emit({'stage':'PREFLIGHT_JSON_LOCAL_TARGET_OK'})
    def send(method,target,payload=None):
        require(PATH_PATTERN.fullmatch(target),'HTTP_PREPARE','UNEXPECTED_FIXTURE_PATH')
        headers={'Cache-Control':'no-store','apikey':key,'Authorization':'Bearer '+key}
        if isinstance(payload,bytes):
            headers.update({'Content-Type':'image/jpeg','x-upsert':'false'})
        elif payload is not None:
            headers['Content-Type']='application/json'
            payload=json.dumps(payload).encode()
        ask=request.Request(ORIGIN+'/storage/v1/'+target,method=method,headers=headers,data=payload)
        def bounded_body(response):
            raw=response.read(32769)
            remaining=getattr(response,'length',None)
            if len(raw)<=32768 and type(remaining) is int and remaining>0:
                # CPython can return a short body rather than raise on a
                # size-limited nonchunked read. Do not interpret partial data.
                raise http.client.IncompleteRead(b'',remaining) from None
            return raw
        try:
            with CLIENT.open(ask,timeout=6) as res: status,raw=res.status,bounded_body(res)
        except error.HTTPError as response:
            with response:
                status,raw=response.code,bounded_body(response.fp)
        return status,raw
    suite(send,secrets.token_hex(8),emit=emit)

def selftest():
    p=base64.urlsafe_b64encode(b'{"role":"service_role"}').decode().rstrip('=')
    token='YQ.'+p+'.Yw' # generator fixture only, never printed
    fixture={'API_URL':ORIGIN,'SERVICE_ROLE_KEY':token,
      'target':{'kind':'local','host':'127.0.0.1','port':54321}}
    assert status_map(json.dumps(fixture).encode())==token
    for data in [b'[]',b'{}',b'{"API_URL":"x","API_URL":"y"}',b'{"x":NaN}',b'\xff',b' '*16385,
      json.dumps(dict(fixture,API_URL='https://synthetic.invalid')).encode(),
      json.dumps(dict(fixture,target={'kind':'linked','environment':'production'})).encode(),
      json.dumps(dict(fixture,REST_URL=1)).encode(),
      json.dumps(dict(fixture,SERVICE_ROLE_KEY='a.b.c')).encode()]:
        try: status_map(data)
        except Blocked: pass
        else: raise AssertionError('uncertified status map accepted')
    class Synth:
        def __init__(self,known=True): self.fixture=None; self.present=False; self.known=known
        def __call__(self,method,target,payload=None):
            if target=='bucket': self.fixture=payload['id'];return 200,{}
            if target.startswith('bucket/'):
                if method=='DELETE': return 200,{}
                facts={'id':self.fixture,'name':self.fixture,'public':False,'file_size_limit':81920,
                    'allowed_mime_types':['image/jpeg'],'created_at':'2026-12-18T02:03:04Z','updated_at':'2026-12-18T02:03:04Z'}
                if self.known:facts['versioning_status']='DISABLED'
                return 200,facts
            if method=='POST': self.present=True;assert payload[:2]==b'\xff\xd8';return 200,{}
            if method=='DELETE': self.present=False;return 200,[{}]
            if self.fixture not in target:return 400,{'statusCode':'404','code':'NoSuchBucket'}
            if self.present:return 200,{}
            return 400,{'statusCode':'404','code':'NoSuchKey'}
    phases=[];suite(Synth(),'test123',emit=phases.append)
    assert phases[-1]['stage']=='WIRE_METADATA_SCHEMA'
    assert len([row for row in phases if row['stage']=='HTTP_RESPONSE'])==10
    for send,stage in [(Synth(False),'WIRE_METADATA_SCHEMA'),(lambda *_: (403,{}),'HTTP_BUCKET_CREATE')]:
        try: suite(send,'test123',emit=lambda _:None)
        except Blocked as e: assert e.stage==stage
        else: raise AssertionError('scope should block')
    assert raw_symbols(404,{'statusCode':'404'})=='unknown'
    assert raw_symbols(403,{'statusCode':'404','code':'NoSuchKey'})=='unknown'
    print('PASS in-memory JSON parser, credential shape, loopback and staged HTTP/metadata controls')

class PrivateArguments(argparse.ArgumentParser):
    def error(self,_message):
        raise Blocked('ARGUMENTS','INVALID') from None

def main(argv=None):
    try:
        p=PrivateArguments(prog='stock-wire',allow_abbrev=False)
        flag=p.add_mutually_exclusive_group(required=True)
        flag.add_argument('--self-test',action='store_true')
        flag.add_argument('--wire',action='store_true')
        p.add_argument('--status-file',type=pathlib.Path)
        p.add_argument('--parent-netns',default='')
        p.add_argument('--ack',default='')
        q=p.parse_args(argv)
        if q.self_test:
            selftest()
        else:
            require(q.status_file,'STATUS_FILE','MISSING')
            wire(q.status_file,q.ack,q.parent_netns)
        return 0
    except Blocked as exc:
        return report_block(exc.stage,exc.reason)
    except (Exception,KeyboardInterrupt):
        return report_block()

if __name__=='__main__':
    raise SystemExit(main())
