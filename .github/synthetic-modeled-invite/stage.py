"""Modeled historical stock native legacy/default-OFF stage; not production schema."""
import argparse, hashlib, json, os, re, secrets, socket, stat, subprocess
from pathlib import Path
from urllib import error, parse, request
import auth_harness as auth
import second_receipt as second
INVENTORY='c495c301ee9c7ae443bfef973ab2014e4a37022ea37596e3402c9bba2e7c6914'
PREHISTORY='6ba02a1e48d1fc906c81c20ba3fa3b799bf4512981339608daeedf7059654655'
APP_REV='447efb2159b586c11ba9a932de5da64802229bee'
STOCK='http://127.0.0.1:54321'
APP='http://127.0.0.1:3300'
PORT='3300'
CASES=('legacy','k2-hidden-first-use')
ACK='reviewed-modeled-history-legacy-off-only'
ID=auth.ID
RF=r'^[0-9]{14}_[a-z0-9_]+\.sql$'
SKIP=('20260504000000_reduce_reminder_cron_frequency.sql','20260504001000_cleanup_cron_run_details.sql')
NO_EXT=b'create extension if not exists pg_net with schema extensions;'

def need(x):
    if not x: raise ValueError('modeled history fixture blocked')
def private(p,limit):
    return auth.read_private(p,limit)
def sha(x):
    return hashlib.sha256(x).hexdigest()
def git_blob(x):
    return hashlib.sha1(('blob '+str(len(x))+'\0').encode()+x).hexdigest()
def sql_literal(s):
    need(type(s) is str and 0<len(s)<=120 and re.fullmatch(r'[a-zA-Z0-9@_.!-]+',s))
    return "'"+s+"'"
def sealed_write(p,obj):
    fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,0o600)
    with os.fdopen(fd,'w',encoding='utf-8') as f:
        json.dump(obj,f,sort_keys=True)
def scope(work,nonce,parent,ack):
    need(ack==ACK and os.environ.get('GITHUB_ACTIONS')=='true' and os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted')
    need(re.fullmatch(r'[0-9a-f]{32}',nonce) and parent.isdecimal() and os.geteuid()!=0)
    need(os.stat('/proc/self/ns/net').st_ino!=int(parent) and {name for _,name in socket.if_nameindex()}=={'lo'})
    s=work.stat(follow_symlinks=False)
    need(stat.S_ISDIR(s.st_mode) and s.st_uid==os.geteuid() and stat.S_IMODE(s.st_mode)==0o700)
    need(sha(private(work/'audit.py',32768))==auth.AUDIT_SHA)
def app_root(app):
    # Scoped outer reviewer supplies the pinned archived tree with no .git and prewarmed dependencies.
    need(os.path.commonpath((os.environ['RUNNER_TEMP'],str(app)))==os.environ['RUNNER_TEMP'])
    for name,oid in (('package.json','1af872f5f31b8e79c8d683cdb3b0d32cfe712e95'),
                     ('package-lock.json','29eb13a5df37c3563394328490e99e1928fbf0e9'),
                     ('next.config.ts','5ab38a6d6db203d9fb5f307b55eb385d194c86fb'),
                     ('src/app/api/family/create/route.ts','e13149c8e6a5622c513cd9be8473f0d0943bfb17'),
                     ('src/app/api/family/join/route.ts','eb806e0884852c24a1f732d062fd386429952720'),
                     ('src/app/api/auth/check-allowed/route.ts','978991c182f86f340f3e4adfead046624e24eece')):
        p=app/name
        need(p.resolve()==p and p.is_file() and git_blob(p.read_bytes())==oid)
def stock_values(work):
    raw=private(work/'stock.json',16384)
    anon,service=auth.status_keys(raw)
    url=auth.json_object(raw)['DB_URL']
    need(type(url) is str and not any(ord(x)<=32 or ord(x)>=127 for x in url))
    u=parse.urlsplit(url)
    need(u.scheme in ('postgres','postgresql') and u.hostname in ('127.0.0.1','localhost')
         and u.port==54322 and u.username=='postgres' and u.path=='/postgres' and not (u.query or u.fragment)
         and u.password is not None and re.search(r'%(?![0-9a-fA-F]{2})',u.password) is None)
    passwd=parse.unquote(u.password,errors='strict')
    need(0<len(passwd)<=256 and all(33<=ord(x)<=126 for x in passwd))
    return anon,service,passwd
def db(work,passwd,sql,t=20):
    env={'PATH':'/usr/bin:/bin','HOME':str(work/'localhome'),'LC_ALL':'C','PGHOSTADDR':'127.0.0.1',
         'PGHOST':'127.0.0.1','PGPORT':'54322','PGDATABASE':'postgres','PGUSER':'postgres',
         'PGPASSWORD':passwd,'PGSSLMODE':'disable','PGCONNECT_TIMEOUT':'4','PGCLIENTENCODING':'UTF8'}
    r=subprocess.run(['/usr/bin/psql','-X','-n','-w','-q','-A','-t','-v','ON_ERROR_STOP=1'],env=env,
        input=sql,text=True,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=t,check=True)
    need(len(r.stdout)<=16384)
    return r.stdout.strip()
def first_receipt(work,nonce):
    subprocess.run(['/usr/bin/python3','-B',str(work/'audit.py'),'inner-verify','--baseline',str(work/'baseline.json'),
        '--marker',str(work/'stock-inner.json'),'--receipt',str(work/'stock-receipt.json'),'--nonce',nonce],
        env={'PATH':'/usr/bin:/bin'},stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=8,check=True)
def stock_health(anon):
    c=request.build_opener(request.ProxyHandler({}),auth.NoRedirect())
    for path in ('/auth/v1/health','/rest/v1/'):
        url=STOCK+path
        q=request.Request(url,headers={'apikey':anon,'Authorization':'Bearer '+anon},method='GET')
        with c.open(q,timeout=5) as res:
            need(res.geturl()==url and res.status==200)
def read_manifest(work):
    raw=private(work/'inventory.json',20000)
    need(sha(raw)==INVENTORY)
    x=auth.json_object(raw)
    need(x['commit']==APP_REV and x['official_runner']=='b2e5a73f4e3d927942d83479fc94459f14591d17' and x['cron_noops']==list(SKIP))
    return x
def select_payloads(work,app,raw_read=lambda p:p.read_bytes()):
    x=read_manifest(work)
    pre=private(work/'historical.sql',4096)
    need(sha(pre)==PREHISTORY)
    expected={Path(k).name:h for k,h in x['track']}
    d=app/'supabase/migrations'
    actual=sorted(p.name for p in d.glob('*.sql'))
    need(len(actual)==61==len(expected) and set(actual)==set(expected))
    files=[]
    for name in actual:
        p=d/name
        need(re.fullmatch(RF,name) and p.resolve()==p and p.is_file())
        data=raw_read(p)
        need(0<len(data)<=262144 and git_blob(data)==expected[name])
        files.append((name,data))
    return pre,files
def transformed(name,raw):
    if name in SKIP:return b'SELECT 1;\n'
    if name=='20260404000001_push_subscriptions.sql':
        chunks=raw.splitlines(keepends=True)
        need(sum(ln.rstrip(b'\r\n')==NO_EXT for ln in chunks)==1)
        return b''.join(ln for ln in chunks if ln.rstrip(b'\r\n')!=NO_EXT)
    return raw
def request_local(origin,path,method,body,key,bearer=None):
    # Only fixed benign local fixture setup routes.
    need((origin,path,method) in {
      (STOCK,'/auth/v1/admin/users','POST'),(APP,'/api/family/create','POST'),
      (STOCK,'/rest/v1/rpc/create_shopping_list_authorized','POST')})
    h={'Content-Type':'application/json','Accept':'application/json'}
    if key: h['apikey']=key
    if bearer: h['Authorization']='Bearer '+bearer
    url=origin+path
    opener=request.build_opener(request.ProxyHandler({}),auth.NoRedirect())
    rq=request.Request(url,data=json.dumps(body).encode(),method=method,headers=h)
    with opener.open(rq,timeout=6) as res:
        need(res.geturl()==url and res.status in (200,201))
        b=res.read(32769)
        remain=getattr(res,'length',None)
        need(len(b)<=32768 and (type(remain) is not int or remain==0))
        return auth.json_object(b)
def verified_node(work):
    receipt=auth.json_object(private(work/'verified-node-files.json',2048))
    need(type(receipt) is dict and set(receipt)=={'node','npm_cli'})
    paths={'node':work/'node/bin/node','npm_cli':work/'node/lib/node_modules/npm/bin/npm-cli.js'}
    for k,p in paths.items():
        need(type(receipt[k]) is str and re.fullmatch(r'[0-9a-f]{64}',receipt[k]))
        st=p.stat(follow_symlinks=False)
        need(stat.S_ISREG(st.st_mode) and p.resolve()==p and st.st_uid==os.geteuid() and 0<st.st_size<134217728)
        with p.open('rb') as f: hashed=hashlib.file_digest(f,'sha256').hexdigest()
        need(hashed==receipt[k])
    return paths['node']
def env_next(work,app,anon,service):
    v=auth.json_object(private(work/'vapid.json',4096))
    need(type(v) is dict and set(v)=={'publicKey','privateKey'}
         and all(type(x) is str and re.fullmatch(r'[A-Za-z0-9_-]{20,256}',x) for x in v.values()))
    return {'PATH':str(work/'node/bin')+':/usr/local/bin:/usr/bin:/bin','HOME':str(work/'localhome'),
       'NEXT_PUBLIC_SUPABASE_URL':STOCK,'NEXT_PUBLIC_SUPABASE_ANON_KEY':anon,'SUPABASE_SERVICE_ROLE_KEY':service,
       'NEXT_PUBLIC_VAPID_PUBLIC_KEY':v['publicKey'],'VAPID_PRIVATE_KEY':v['privateKey'],
       'NEXT_TELEMETRY_DISABLED':'1','npm_config_offline':'true','NODE_ENV':'production','TMPDIR':str(work/'localhome')}
def ready_cookie(work,nonce):
    j=auth.json_object(private(work/'modeled-ready.json',2048))
    need(j=={'nonce':nonce,'head':APP_REV,'scope':os.stat('/proc/self/ns/net').st_ino,'count':61})
def replay_and_build(a):
    first_receipt(a.work,a.nonce)
    app_root(a.app)
    pre,files=select_payloads(a.work,a.app)
    anon,service,pw=stock_values(a.work)
    need(db(a.work,pw,"BEGIN READ ONLY; SELECT current_database()='postgres' AND inet_server_addr()='127.0.0.1'::inet AND current_setting('server_version_num')::int BETWEEN 170000 AND 179999 AND to_regclass('public.events') IS NULL AND to_regclass('public.allowed_emails') IS NULL AND to_regclass('public.calendars') IS NULL AND (SELECT count(*) FROM auth.users)=0; ROLLBACK;")=='t')
    stock_health(anon)
    approvals=[]
    for name,raw in files:
        if name=='20260404000000_add_calendar_members.sql':
            db(a.work,pw,pre.decode('utf-8','strict'))
        sql=transformed(name,raw).decode('utf-8','strict')
        db(a.work,pw,"BEGIN;\nSET LOCAL statement_timeout='120s'; SET LOCAL lock_timeout='2s';\n"+sql+"\nCOMMIT;\n",128)
        approvals.append(name)
    need(len(approvals)==61)
    need(db(a.work,pw,"BEGIN READ ONLY; SELECT to_regprocedure('public.accept_family_invite_v2(uuid,text,text)') IS NULL AND to_regprocedure('public.create_family_with_name(uuid,text)') IS NOT NULL AND (SELECT count(*) FROM public.allowed_emails)=0 AND (SELECT count(*) FROM auth.users)=0 AND (SELECT count(*) FROM public.push_subscriptions)=0; ROLLBACK;")=='t')
    if db(a.work,pw,"BEGIN READ ONLY; SELECT to_regclass('cron.job') IS NOT NULL; ROLLBACK;")=='t':
        need(db(a.work,pw,'BEGIN READ ONLY; SELECT count(*)=0 FROM cron.job; ROLLBACK;')=='t')
    db(a.work,pw,"NOTIFY pgrst, 'reload schema';")
    print('PHASE MODELED_PREHISTORY_61_INPUTS_SAFE_REPLAY',flush=True)
    node=verified_node(a.work)
    gen=subprocess.run([str(node),'-e','const w=require("web-push");process.stdout.write(JSON.stringify(w.generateVAPIDKeys()))'],
         cwd=a.app,env={'PATH':str(a.work/'node/bin')+':/usr/bin:/bin','HOME':str(a.work/'localhome')},
         stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=10,check=True)
    sealed_write(a.work/'vapid.json',auth.json_object(gen.stdout))
    r=env_next(a.work,a.app,anon,service)
    subprocess.run([str(node),'node_modules/next/dist/bin/next','build','--webpack'],cwd=a.app,env=r,stdin=subprocess.DEVNULL,
          stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=160,check=True)
    sealed_write(a.work/'modeled-ready.json',{'nonce':a.nonce,'head':APP_REV,'scope':os.stat('/proc/self/ns/net').st_ino,'count':61})
    print('PHASE MODELED_NEXT_OFFLINE_BUILD_READY',flush=True)
def serve(a):
    ready_cookie(a.work,a.nonce)
    anon,service,_=stock_values(a.work)
    os.chdir(a.app)
    node=verified_node(a.work)
    os.execve(node,[str(node),'node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',PORT],env_next(a.work,a.app,anon,service))
def seed(a):
    ready_cookie(a.work,a.nonce)
    second.run(a.work,a.nonce,a.parent_netns)
    anon,service,pw=stock_values(a.work)
    w=auth.Wire(anon,service)
    actors=[]
    for role in ('o','i'):
        account={'email':f'qa274-{role}-{a.nonce[:12]}@example.invalid','password':'Qa9!'+secrets.token_hex(18)}
        result=request_local(STOCK,'/auth/v1/admin/users','POST',{**account,'email_confirm':True},service,service)
        need(type(result) is dict and type(result.get('id')) is str and ID.fullmatch(result['id']))
        joined=auth.user(w,account)
        need(joined['id']==result['id'])
        actors.append((account,joined))
    (owner,own),(guest,inv)=actors
    need(own['id']!=inv['id'] and auth.live_access(w,own)==(None,None) and auth.live_access(w,inv)==(None,None))
    # Exact documented synthetic owner baseline, NOT provisioning invitee or modifying role grants.
    db(a.work,pw,'INSERT INTO public.allowed_emails(email,app_role) VALUES('+sql_literal(owner['email'])+",'member');")
    need(auth.live_access(w,own)==('member',None) and auth.live_access(w,inv)==(None,None))
    f=request_local(APP,'/api/family/create','POST',{'name':'Modeled historical QA family'},None,own['token'])
    family=f.get('familyId')
    need(type(family) is str and ID.fullmatch(family))
    row=request_local(STOCK,'/rest/v1/rpc/create_shopping_list_authorized','POST',{
       'p_actor_user_id':own['id'],'p_family_id':family,'p_name':'Modeled native QA reminder','p_type':'strikethrough','p_reminder_group_id':None},anon,own['token'])
    reminder=row.get('id')
    need(type(reminder) is str and ID.fullmatch(reminder))
    if a.case=='legacy':
        code=db(a.work,pw,'BEGIN READ ONLY; SELECT invite_code FROM public.families WHERE id='+sql_literal(family)+'::uuid; ROLLBACK;')
        need(auth.LEGACY.fullmatch(code))
    else:
        # A format-only value, not an issued K2 link; the default-OFF route rejects before any K2 backend work.
        code='K2'+secrets.token_hex(12).upper()
    ans={'purpose':'fresh-isolated-koko-274-auth','revision':APP_REV,'nonce':a.nonce,'case':a.case,
         'mode':'hidden','owner':owner,'invitee':guest,'family_id':family,'reminder_id':reminder,
         'code':code}
    auth.fixture(json.dumps(ans).encode(),a.nonce,a.case)
    sealed_write(a.work/'auth-fixture.json',ans)
    print('PHASE MODELED_TWO_SYNTHETIC_VERIFIED_ACTORS_AND_SHARED_READ_BASELINE',flush=True)
def main():
    try:
        p=auth.Args(prog='modeled-koko-auth',allow_abbrev=False)
        p.add_argument('--work',type=Path,required=True)
        p.add_argument('--app',type=Path,required=True)
        p.add_argument('--nonce',required=True)
        p.add_argument('--parent-netns',required=True)
        p.add_argument('--ack',required=True)
        p.add_argument('--case',choices=CASES,required=True)
        p.add_argument('--phase',choices=('replay-build','serve','seed'),required=True)
        a=p.parse_args()
        scope(a.work,a.nonce,a.parent_netns,a.ack)
        {'replay-build':replay_and_build,'serve':serve,'seed':seed}[a.phase](a)
        return 0
    except (Exception,KeyboardInterrupt):
        print('BLOCKED: modeled native fixture readiness not established',flush=True)
        return 42
if __name__=='__main__': raise SystemExit(main())
