"""Historical fixture only: legitimate legacy join and disabled invitation-family UI contract."""
import argparse, base64, hashlib, json, os, re, socket, stat, subprocess
from datetime import datetime, timezone
from pathlib import Path
from urllib import error, parse, request

APP_REV = '447efb2159b586c11ba9a932de5da64802229bee'
AUDIT_SHA = '407c9a8b9bb07621e953e0a1acb3d0ec497de1e64ef6d5c6211d7785d58a6068'
ACK = 'reviewed-koko-274-auth-stage-only'
STOCK = 'http://127.0.0.1:54321'
APP = 'http://127.0.0.1:3300'
STATUS_FIELDS = frozenset(('API_URL','REST_URL','FUNCTIONS_URL','DB_URL','STUDIO_URL','MCP_URL','MAILPIT_URL',
 'PUBLISHABLE_KEY','SECRET_KEY','ANON_KEY','SERVICE_ROLE_KEY','STORAGE_S3_URL','S3_PROTOCOL_ACCESS_KEY_ID',
 'S3_PROTOCOL_ACCESS_KEY_SECRET','S3_PROTOCOL_REGION'))
CASES = ('legacy','k2-hidden-first-use')
ID = re.compile(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}')
K2 = re.compile(r'K2[0-9A-F]{24}')
LEGACY = re.compile(r'[A-Z0-9]{6,24}')
PKEY = re.compile(r'[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){2}')
STORE = 'private, no-store'

def need(cond):
    if not cond:
        raise ValueError('fixture contract not proven')

def json_object(raw):
    def pairs(rows):
        out={}
        for k,v in rows:
            need(k not in out)
            out[k]=v
        return out
    def constant(_):
        raise ValueError('fixture contract not proven')
    return json.loads(raw.decode('utf-8','strict'),object_pairs_hook=pairs,parse_constant=constant)

def read_private(p, limit):
    fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC|os.O_NONBLOCK)
    with os.fdopen(fd,'rb') as f:
        s=os.fstat(f.fileno())
        need(stat.S_ISREG(s.st_mode) and s.st_uid==os.geteuid() and stat.S_IMODE(s.st_mode)==0o600 and 0<s.st_size<=limit)
        val=f.read(limit+1)
    need(0<len(val)<=limit)
    return val

def token_shape(token):
    need(isinstance(token,str) and 0<len(token)<=8192 and PKEY.fullmatch(token))

def status_keys(r):
    need(0<len(r)<=16384)
    x=json_object(r)
    need(type(x) is dict and not (x.keys()-(STATUS_FIELDS|{'target'})))
    need(all(type(v) is str for k,v in x.items() if k!='target'))
    need(x.get('API_URL') in (STOCK,STOCK+'/'))
    if 'target' in x:
        t=x['target']
        need(type(t) is dict and set(t)=={'kind','host','port'} and t['kind']=='local' and t['host']=='127.0.0.1'
          and type(t['port']) is int and t['port'] in (54321,54322))
    anon,service=x.get('ANON_KEY'),x.get('SERVICE_ROLE_KEY')
    for tok,role in ((anon,'anon'),(service,'service_role')):
        token_shape(tok)
        seg=tok.split('.')[1]
        body=json_object(base64.urlsafe_b64decode(seg+'='*((-len(seg))%4)))
        need(type(body) is dict and body.get('role')==role)
    return anon,service

def synthetic_date(x):
    need(type(x) is str and 20<=len(x)<=48)
    t=datetime.fromisoformat(x.replace('Z','+00:00'))
    need(t.tzinfo is not None)
    return t

def fixture(raw,nonce,case):
    f=json_object(raw)
    need(type(f) is dict and set(f)=={'purpose','revision','nonce','case','mode','owner','invitee','family_id',
       'reminder_id','code'})
    need(f['purpose']=='fresh-isolated-koko-274-auth' and f['revision']==APP_REV and f['nonce']==nonce and f['case']==case)
    need(case in CASES and f['mode']=='hidden')
    for n in ('family_id','reminder_id'):
        need(type(f[n]) is str and ID.fullmatch(f[n]))
    for tag,n in (('owner','o'),('invitee','i')):
        person=f[tag]
        need(type(person) is dict and set(person)=={'email','password'} and person['email']==f'qa274-{n}-{nonce[:12]}@example.invalid')
        need(type(person['password']) is str and re.fullmatch(r'[A-Za-z0-9!_+-]{24,96}',person['password']))
    pattern = LEGACY if case=='legacy' else K2
    need(type(f['code']) is str and pattern.fullmatch(f['code']))
    return f

class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self,*_a,**_kw): return None

class Wire:
    def __init__(self,anon,service):
        self.anon,self.service=anon,service
        self.open=request.build_opener(request.ProxyHandler({}),NoRedirect())
    def call(self,lane,name,actor=None,body=None,query=None):
        # Names are an internal allowlist, not input supplied URLs.
        if lane=='auth' and name=='token':
            base,method,path,api,bearer=STOCK,'POST','/auth/v1/token',self.anon,None
            need(query=={'grant_type':'password'})
        elif lane=='auth' and name=='who':
            base,method,path,api,bearer=STOCK,'GET','/auth/v1/user',self.anon,actor['token']
        elif lane=='service-read' and name=='access':
            base,method,path,api,bearer=STOCK,'POST','/rest/v1/rpc/get_app_access',self.service,self.service
            need(body=={'p_user_id':actor['id']})
        elif lane=='user-read' and name=='reminders':
            base,method,path,api,bearer=STOCK,'GET','/rest/v1/shopping_lists',self.anon,actor['token']
        elif lane=='app':
            methods={
                'access_legacy':('POST','/api/auth/check-allowed'),
                'join':('POST','/api/family/join'),
                'me':('POST','/api/family/me'),
                'list':('GET','/api/family/invites'),
                'issue-off':('POST','/api/family/invites'),
            }
            need(name in methods)
            method,path=methods[name]
            base,api,bearer=APP,None,actor['token']
        else:
            raise ValueError('fixture contract not proven')
        need((query is None or name in ('token','reminders')) and (method!='GET' or body is None))
        h={'Accept':'application/json','Cache-Control':'no-store'}
        if api: h['apikey']=api
        if bearer: h['Authorization']='Bearer '+bearer
        if body is not None: h['Content-Type']='application/json'
        url=base+path+('?' + parse.urlencode(query) if query else '')
        ask=request.Request(url,headers=h,method=method,data=None if body is None else json.dumps(body).encode('utf-8'))
        def bounded(f):
            raw=f.read(32769)
            remain=getattr(f,'length',None)
            need(len(raw)<=32768 and (type(remain) is not int or remain==0))
            return raw
        try:
            with self.open.open(ask,timeout=6) as r:
                need(r.geturl()==url)
                status,headers,raw=r.status,r.headers,bounded(r)
        except error.HTTPError as r:
            with r:
                need(r.geturl()==url)
                status,headers,raw=r.code,r.headers,bounded(r.fp)
        need(type(status) is int and 200<=status<=599 and not (300<=status<=399))
        return status,json_object(raw) if raw else None,headers.get('Cache-Control','').lower().strip()

def user(w,actor):
    status,session,_=w.call('auth','token',body=actor,query={'grant_type':'password'})
    need(status==200 and type(session) is dict)
    token=session.get('access_token')
    token_shape(token)
    status,u,_=w.call('auth','who',actor={'token':token})
    need(status==200 and type(u) is dict and u.get('email')==actor['email'] and u.get('role')=='authenticated')
    need(type(u.get('id')) is str and ID.fullmatch(u['id']))
    need(synthetic_date(u.get('email_confirmed_at'))<=datetime.now(timezone.utc))
    return {'id':u['id'],'email':u['email'],'token':token}

def live_access(w,a):
    status,j,_=w.call('service-read','access',a,{'p_user_id':a['id']})
    need(status==200 and type(j) is dict and set(j)=={'email','app_role','family_id'} and j['email']==a['email'])
    need(j['app_role'] in (None,'admin','member'))
    need(j['family_id'] is None or (type(j['family_id']) is str and ID.fullmatch(j['family_id'])))
    return j['app_role'],j['family_id']

def me(w,actor,role,family):
    s,b,_=w.call('app','me',actor,{})
    need(s==200 and type(b) is dict and b.get('appRole')==role and b.get('familyId')==family)
    need('familyInviteMode' not in b)

def read_reminder(w,actor,f):
    query={'select':'*,shopping_items(id,name,is_checked,sort_order)','family_id':'eq.'+f['family_id'],'id':'eq.'+f['reminder_id']}
    s,b,_=w.call('user-read','reminders',actor,query=query)
    need(s==200 and type(b) is list and len(b)==1 and type(b[0]) is dict)
    need(b[0].get('id')==f['reminder_id'] and b[0].get('family_id')==f['family_id'] and type(b[0].get('shopping_items')) is list)

def same_join(w,a,code):
    return w.call('app','join',a,{'inviteCode':code})

def exact_error(result,expected_status,expected_msg,private=True):
    s,b,c=result
    need(s==expected_status and type(b) is dict and b.get('error')==expected_msg and (not private or c==STORE))

def suite(w,f):
    name=f['case']
    need(name in CASES and f['mode']=='hidden')
    owner,guest=user(w,f['owner']),user(w,f['invitee'])
    need(owner['id']!=guest['id'])
    o_role,o_family=live_access(w,owner)
    need(o_role in ('admin','member') and o_family==f['family_id'])
    me(w,owner,o_role,o_family)
    read_reminder(w,owner,f)  # Positive control: genuine protected row exists.
    pre=live_access(w,guest)
    if name=='legacy':
        need(pre==(None,None))
        s,b,_=w.call('app','access_legacy',guest,{'inviteCode':f['code']})
        need(s==200 and b=={'allowed':True,'needsOnboarding':False})
        need(live_access(w,guest)==('member',None))
        s,b,_=same_join(w,guest,f['code'])
        need(s==200 and b=={'familyId':f['family_id']})
        me(w,guest,'member',f['family_id'])
        read_reminder(w,guest,f)
        need(live_access(w,guest)==('member',f['family_id']))
        print('PHASE LEGACY_TWO_STAGE_FIRST_PROTECTED_READ',flush=True)
        return
    exact_error(w.call('app','issue-off',owner,{}),503,'Family invite unavailable')
    need(name=='k2-hidden-first-use' and pre==(None,None))
    exact_error(w.call('app','list',owner),503,'Family invite unavailable')
    exact_error(same_join(w,guest,f['code']),503,'Family invite unavailable')
    need(live_access(w,guest)==pre)
    exact_error(w.call('app','me',guest,{}),401,'Unauthorized',private=False)
    print('PHASE K2_UNADMITTED_DEFAULT_OFF_REFUSED',flush=True)
    print('DESIGN_GATE K2_UNADMITTED_FIRST_USE_UNVALIDATED',flush=True)

def probe(work,nonce,parent_ns,ack,case):
    need(ack==ACK and re.fullmatch(r'[0-9a-f]{32}',nonce) and parent_ns.isdecimal() and os.geteuid()!=0)
    need(os.environ.get('GITHUB_ACTIONS')=='true' and os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted')
    need(os.stat('/proc/self/ns/net').st_ino!=int(parent_ns) and {x for _,x in socket.if_nameindex()}=={'lo'})
    d=work.stat(follow_symlinks=False)
    need(stat.S_ISDIR(d.st_mode) and d.st_uid==os.geteuid() and stat.S_IMODE(d.st_mode)==0o700)
    audit=work/'audit.py'
    need(hashlib.sha256(read_private(audit,32768)).hexdigest()==AUDIT_SHA)
    subprocess.run(['/usr/bin/python3','-B',str(audit),'inner-verify','--baseline',str(work/'baseline.json'),
      '--marker',str(work/'inner.json'),'--receipt',str(work/'receipt.json'),'--nonce',nonce],
      env={'PATH':'/usr/bin:/bin'},stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=7,check=True)
    f=fixture(read_private(work/'auth-fixture.json',8192),nonce,case)
    k=status_keys(read_private(work/'stock.json',16384))
    suite(Wire(*k),f)

class Args(argparse.ArgumentParser):
    def error(self,_): raise ValueError('fixture contract not proven')

def main():
    try:
        p=Args(prog='koko-auth-acceptance',allow_abbrev=False)
        p.add_argument('--work',required=True,type=Path)
        p.add_argument('--nonce',required=True)
        p.add_argument('--parent-netns',required=True)
        p.add_argument('--ack',required=True)
        p.add_argument('--case',required=True,choices=CASES)
        a=p.parse_args()
        probe(a.work,a.nonce,a.parent_netns,a.ack,a.case)
        return 0
    except (Exception,KeyboardInterrupt):
        print('BLOCKED: isolated app/Auth/PostgREST contract not proven',flush=True)
        return 42

if __name__=='__main__':
    raise SystemExit(main())
