#!/usr/bin/env python3
"""Private clean-room native PG acceptance consumer; never starts a database, host, or workflow."""
import argparse, concurrent.futures, copy, hashlib, json, os, queue, re, secrets, socket, stat
import subprocess, threading, time
from pathlib import Path
from urllib.parse import unquote, urlsplit

AUDIT_SHA='407c9a8b9bb07621e953e0a1acb3d0ec497de1e64ef6d5c6211d7785d58a6068'
MODEL_SHA='3e7d4f2ccd0a56b14a5f4ed7119ac5c9e439f9fc5066b88f1c24f32aa8fbde44'
ACK='reviewed-isolated-graph-only'
ORIGIN='http://127.0.0.1:54321'
FRESH_MIN_NS=145_000_000_000
FRESH_MAX_NS=275_000_000_000
FIELDS=frozenset(('API_URL','REST_URL','FUNCTIONS_URL','DB_URL','STUDIO_URL','MCP_URL','MAILPIT_URL',
 'PUBLISHABLE_KEY','SECRET_KEY','ANON_KEY','SERVICE_ROLE_KEY','STORAGE_S3_URL',
 'S3_PROTOCOL_ACCESS_KEY_ID','S3_PROTOCOL_ACCESS_KEY_SECRET','S3_PROTOCOL_REGION'))
TABLES=('crews','bins','bin_members','bin_views','patterns','entries','move_marks')
ORDER=('id','id','bin_id,viewer_id','viewer_id,bin_id','id','id','entry_id,revision')
DML=frozenset(('record','remove','move','end_crew'))
KEYS=frozenset(('model_entry_keep','model_pattern_keep'))
CLOSED='BLOCKED: private native retention evidence incomplete'

def need(ok):
    if not ok: raise RuntimeError(CLOSED)

def exact_json(raw):
    def unique(pairs):
        out={}
        for k,v in pairs:
            need(k not in out)
            out[k]=v
        return out
    def no_constant(_): raise RuntimeError(CLOSED)
    return json.loads(raw.decode('utf-8','strict'),object_pairs_hook=unique,parse_constant=no_constant)

def own_bytes(path,limit):
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC|os.O_NONBLOCK)
    with os.fdopen(fd,'rb') as f:
        s=os.fstat(f.fileno())
        need(stat.S_ISREG(s.st_mode) and s.st_uid==os.geteuid() and stat.S_IMODE(s.st_mode)==0o600
             and 0<s.st_size<=limit)
        raw=f.read(limit+1)
    need(0<len(raw)<=limit)
    return raw

def password(raw):
    p=exact_json(raw)
    need(type(p) is dict and not p.keys()-(FIELDS|{'target'}))
    need(all(type(v) is str and len(v)<=8192 for k,v in p.items() if k!='target'))
    if 'target' in p:
        v=p['target']
        need(type(v) is dict and set(v)=={'kind','host','port'} and v['kind']=='local' and
             v['host']=='127.0.0.1' and type(v['port']) is int and v['port'] in (54321,54322))
    need(p.get('API_URL') in (ORIGIN,ORIGIN+'/'))
    v=p.get('DB_URL')
    need(type(v) is str and not any(ord(c)<33 or ord(c)>126 for c in v))
    u=urlsplit(v)
    need(u.scheme in ('postgres','postgresql') and u.hostname in ('127.0.0.1','localhost')
         and u.port==54322 and u.username=='postgres' and u.path=='/postgres'
         and not (u.query or u.fragment) and u.password is not None)
    need(re.search(r'%(?![a-fA-F0-9]{2})',u.password) is None)
    pw=unquote(u.password,errors='strict')
    need(0<len(pw)<=256 and all(33<=ord(c)<=126 for c in pw))
    return pw

def db_env(work,pw,readonly=False):
    pgopt='-c statement_timeout=5500 -c lock_timeout=3500 -c idle_in_transaction_session_timeout=12000'
    if readonly: pgopt+=' -c default_transaction_read_only=on'
    return {'PATH':'/usr/bin:/bin','HOME':str(work/'psql-home'),'LC_ALL':'C',
      'PGHOSTADDR':'127.0.0.1','PGHOST':'127.0.0.1','PGPORT':'54322','PGDATABASE':'postgres',
      'PGUSER':'postgres','PGPASSWORD':pw,'PGSSLMODE':'disable','PGCONNECT_TIMEOUT':'3',
      'PGCLIENTENCODING':'UTF8','PGOPTIONS':pgopt}

class Session:
    def __init__(self,env):
        self.ps=subprocess.Popen(['/usr/bin/psql','-X','-n','-w','-q','-A','-t','-v','ON_ERROR_STOP=1'],
          env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        self.queue=queue.Queue(maxsize=4)
        self.worker=threading.Thread(target=self.listen,daemon=True)
        self.worker.start()
    def listen(self):
        try:
            while True:
                line=self.ps.stdout.readline(49154)
                self.queue.put(line,timeout=1)
                if not line or len(line)>49152: return
        except (queue.Full,OSError,ValueError):
            return
    def ask(self,statement,row=True):
        need(self.ps.poll() is None)
        marker=('qagraph'+secrets.token_hex(16)).encode('ascii')
        self.ps.stdin.write(statement.encode('utf-8')+b'\n\\echo '+marker+b'\n')
        self.ps.stdin.flush()
        until=time.monotonic()+7
        data=[]
        while len(data)<=1:
            span=until-time.monotonic()
            need(span>0)
            value=self.queue.get(timeout=span)
            need(0<len(value)<=49152 and value.endswith(b'\n'))
            if value.rstrip(b'\r\n')==marker:
                need(len(data)==int(row))
                return exact_json(data[0]) if row else None
            data.append(value)
        raise RuntimeError(CLOSED)
    def end(self):
        if self.ps.poll() is None:
            try:
                self.ps.stdin.write(b'\\q\n');self.ps.stdin.flush()
                self.ps.wait(timeout=1)
            except (OSError,subprocess.TimeoutExpired):
                self.ps.terminate()
                try: self.ps.wait(timeout=1)
                except subprocess.TimeoutExpired:
                    self.ps.kill()
                    self.ps.wait(timeout=1)
        self.ps.stdin.close();self.ps.stdout.close()
        self.worker.join(timeout=1)
        need(self.ps.poll() is not None and not self.worker.is_alive())
    def __enter__(self): return self
    def __exit__(self,*_): self.end()

FRESH="""SELECT to_jsonb(current_database()='postgres' AND current_user='postgres'
 AND current_setting('server_version_num')::int BETWEEN 170000 AND 179999
 AND inet_client_addr()='127.0.0.1'::inet AND inet_server_addr()='127.0.0.1'::inet
 AND current_setting('transaction_read_only')='on'
 AND to_regnamespace('qa_lease_graph') IS NULL
 AND NOT EXISTS (SELECT FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON c.relnamespace=n.oid
      WHERE n.nspname='public' AND c.relkind IN ('r','p','f'))
 AND to_regclass('auth.users') IS NOT NULL AND (SELECT count(*) FROM auth.users)=0);"""
MODEL_LAYOUT="""WITH expected(nsp_name,relation_name,relation_kind) AS (
 VALUES
 ('qa_lease_graph'::text,'bin_members'::text,'r'::text),
 ('qa_lease_graph','bin_members_pkey','i'),
 ('qa_lease_graph','bin_views','r'),
 ('qa_lease_graph','bin_views_pkey','i'),
 ('qa_lease_graph','bins','r'),
 ('qa_lease_graph','bins_pkey','i'),
 ('qa_lease_graph','crews','r'),
 ('qa_lease_graph','crews_pkey','i'),
 ('qa_lease_graph','entries','r'),
 ('qa_lease_graph','entries_pkey','i'),
 ('qa_lease_graph','move_marks','r'),
 ('qa_lease_graph','move_marks_pkey','i'),
 ('qa_lease_graph','patterns','r'),
 ('qa_lease_graph','patterns_pkey','i')
), observed(nsp_name,relation_name,relation_kind) AS (
 SELECT n.nspname::text,c.relname::text,c.relkind::text
 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON c.relnamespace=n.oid
 WHERE n.nspname='qa_lease_graph'
), mismatch AS (
 (SELECT * FROM expected EXCEPT SELECT * FROM observed)
 UNION ALL
 (SELECT * FROM observed EXCEPT SELECT * FROM expected)
)
SELECT to_jsonb(NOT EXISTS (SELECT FROM mismatch)
 AND NOT EXISTS (SELECT FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON c.relnamespace=n.oid
  WHERE n.nspname='pg_catalog' AND c.relname IN ('crews','bins','bin_members','bin_views','patterns','entries','move_marks'))
 AND to_regprocedure('qa_lease_graph.trial(text,integer,integer)') IS NOT NULL
 AND to_regprocedure('qa_lease_graph.write_move()') IS NOT NULL
 AND NOT EXISTS (SELECT FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON p.pronamespace=n.oid
  WHERE n.nspname='qa_lease_graph' AND (p.prokind<>'f' OR p.oid NOT IN
   (to_regprocedure('qa_lease_graph.trial(text,integer,integer)'),to_regprocedure('qa_lease_graph.write_move()')))));"""
SNAPSHOT=('SELECT jsonb_build_object('+','.join(
  f"'{t}',coalesce((SELECT jsonb_agg(to_jsonb(q)) FROM (SELECT * FROM qa_lease_graph.{t} ORDER BY {o}) q),'[]'::jsonb)"
  for t,o in zip(TABLES,ORDER))+');')
CONSISTENT="""SELECT to_jsonb(
 NOT EXISTS (SELECT FROM qa_lease_graph.entries e LEFT JOIN qa_lease_graph.bins b ON b.id=e.bin_id
    WHERE e.bin_id IS NOT NULL AND (b.id IS NULL OR e.crew_id<>b.crew_id))
 AND NOT EXISTS (SELECT FROM qa_lease_graph.patterns p LEFT JOIN qa_lease_graph.bins b ON b.id=p.bin_id
    WHERE p.bin_id IS NOT NULL AND (b.id IS NULL OR p.crew_id<>b.crew_id)));"""
def check(w,want):
    w.ask('BEGIN READ ONLY;',False)
    try:
        need(w.ask(SNAPSHOT)==want and w.ask(CONSISTENT) is True)
    finally:
        w.ask('ROLLBACK;',False)

def call(s,op,target,subject=0):
    need(op in DML and type(target) is int and 1<=target<=109 and type(subject) is int and 0<=subject<=300)
    return s.ask(f"SELECT qa_lease_graph.trial('{op}',{target},{subject});")

def begin(s):
    s.ask('BEGIN ISOLATION LEVEL READ COMMITTED;',False)
def finish(s,how,accept=True):
    need(how in ('COMMIT','ROLLBACK'))
    s.ask(how+';',False)
    if accept: need(s.ask("SELECT to_jsonb(current_setting('transaction_isolation'));")=='read committed')

def band(ms):
    need(type(ms) is int and 0<=ms<=7000)
    if ms<250:return 'lt250ms'
    if ms<1000:return 'lt1s'
    return 'ge1s'

def staged(w,a,b,pool,pa,pb,spec):
    first,second,publish,expected,label=spec
    need(type(pa) is int and type(pb) is int and 1<pa<2147483647 and 1<pb<2147483647 and pa!=pb)
    need(type(publish) is bool and expected in KEYS and label in ('SAVE_WINS','REMOVE_WINS_SAVE','MOVE_WINS','RETAINED_PATTERN','REMOVE_WINS_MOVE'))
    begin(a);begin(b)
    result=call(a,*first)
    need(result==['00000',1])
    launched=time.monotonic()
    f=pool.submit(call,b,*second)
    witnessed=False
    while time.monotonic()-launched<=2 and not f.done():
        if w.ask(f'SELECT to_jsonb({pa}=ANY(pg_blocking_pids({pb})));') is True:
            witnessed=True
            break
        time.sleep(.02)
    if not witnessed:
        finish(a,'ROLLBACK',False)
        f.result(timeout=6)
        finish(b,'ROLLBACK',False)
        raise RuntimeError(CLOSED)
    ms=int((time.monotonic()-launched)*1000)
    need(ms<=2400)
    # B is really waiting on A. A held its row/key lock until this decision.
    finish(a,'COMMIT' if publish else 'ROLLBACK',False)
    try:
        got=f.result(timeout=6)
    finally:
        finish(b,'ROLLBACK',False)
    need(got==['23503',expected])
    return (label,band(ms))

def removed(z,i):
    z['bins']=[x for x in z['bins'] if x['id']!=i]
    for t in ('bin_members','bin_views'):
        z[t]=[x for x in z[t] if x['bin_id']!=i]
def moved(z,i,target):
    item=next(x for x in z['entries'] if x['id']==i)
    item['bin_id']=target;item['revision']+=1
    z['move_marks'].append({'entry_id':i,'revision':item['revision'],'new_bin':target})
    z['move_marks'].sort(key=lambda x:(x['entry_id'],x['revision']))
def single(w,a,s,op,expected,commit):
    begin(a)
    got=call(a,*op)
    finish(a,'COMMIT' if commit and got==expected else 'ROLLBACK')
    need(got==expected)
    check(w,s)

def suite(w,a,b):
    pids=[c.ask('SELECT to_jsonb(pg_backend_pid());') for c in (w,a,b)]
    need(all(type(p) is int and 1<p<2147483647 for p in pids) and len(set(pids))==3)
    need(w.ask("SELECT to_jsonb(current_setting('default_transaction_read_only')='on');") is True)
    s=w.ask(SNAPSHOT)
    need(type(s) is dict and set(s)==set(TABLES) and [len(s[t]) for t in TABLES]==[3,14,14,28,5,9,0])
    check(w,s)
    z=copy.deepcopy(s);removed(z,10)
    single(w,a,z,('remove',10),['00000',1],True);s=z
    single(w,a,s,('remove',18),['23503','model_entry_keep'],False)
    single(w,a,s,('remove',15),['23503','model_pattern_keep'],False)
    begin(a)
    historical=call(a,'remove',19)
    finish(a,'ROLLBACK')
    need(historical in (['23503','model_entry_keep'],['23503','model_pattern_keep']))
    check(w,s)
    print('PHASE EMPTY_CASCADE_AND_SEPARATE_RETENTION_ORACLES_PASS',flush=True)
    scenarios=(
      (('record',11,201),('remove',11),True,'model_entry_keep','SAVE_WINS'),
      (('remove',12),('record',12,202),True,'model_entry_keep','REMOVE_WINS_SAVE'),
      (('move',13,101),('remove',13),True,'model_entry_keep','MOVE_WINS'),
      (('move',15,102),('remove',15),False,'model_pattern_keep','RETAINED_PATTERN'),
      (('remove',22),('move',22,106),True,'model_entry_keep','REMOVE_WINS_MOVE'),
    )
    # Single executor so each blocked transaction has one independent live psql peer.
    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        for spec in scenarios:
            label,bucket=staged(w,a,b,pool,pids[1],pids[2],spec)
            if label=='SAVE_WINS':
                s['entries'].append({'id':201,'crew_id':1,'bin_id':11,'revision':0,'cancelled':False,'caption':'New synthetic note'})
                s['entries'].sort(key=lambda x:x['id'])
            elif label=='REMOVE_WINS_SAVE':removed(s,12)
            elif label=='MOVE_WINS':moved(s,101,13)
            elif label=='REMOVE_WINS_MOVE':removed(s,22)
            # RETAINED_PATTERN has an intentionally rolled-back ordinary move:
            # exact prior row and marker state remains, and B got the pattern constraint.
            check(w,s)
            print('PHASE EXACT_NATIVE_LOCK_WITNESS_'+label+' '+bucket,flush=True)
    z=copy.deepcopy(s);moved(z,103,16)
    single(w,a,z,('move',16,103),['00000',1],True);s=z
    z=copy.deepcopy(s);removed(z,17)
    single(w,b,z,('remove',17),['00000',1],True);s=z
    # This toy case does not model marker lifecycle during family removal.
    # A preexisting move marker on a row owned by the removed crew is outside scope.
    retiring={x['id'] for x in s['entries'] if x['crew_id']==2}
    need(retiring and not any(x['entry_id'] in retiring for x in s['move_marks']))
    z=copy.deepcopy(s);removed(z,30);z['crews']=[x for x in z['crews'] if x['id']!=2]
    for t in ('entries','patterns'):
        z[t]=[x for x in z[t] if x['crew_id']!=2]
    single(w,a,z,('end_crew',2),['00000',1],True)
    print('PHASE EXPLICIT_MOVE_OUT_AND_FAMILY_TEARDOWN_PRESERVED_EXACT_OTHER_STATE',flush=True)

def verify(work,nonce,ack,deadline):
    need(ack==ACK and re.fullmatch('[a-f0-9]{32}',nonce) and os.geteuid()!=0)
    need(os.environ.get('GITHUB_ACTIONS')=='true' and os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted')
    need(FRESH_MIN_NS<=deadline-time.monotonic_ns()<=FRESH_MAX_NS and work.is_absolute() and work.resolve()==work)
    need({name for _,name in socket.if_nameindex()}=={'lo'})
    s=work.stat(follow_symlinks=False)
    need(stat.S_ISDIR(s.st_mode) and s.st_uid==os.geteuid() and stat.S_IMODE(s.st_mode)==0o700)
    raw=own_bytes(work/'graph-model.sql',16384)
    audit=own_bytes(work/'audit.py',32768)
    need(hashlib.sha256(raw).hexdigest()==MODEL_SHA and hashlib.sha256(audit).hexdigest()==AUDIT_SHA)
    h=exact_json(own_bytes(work/'baseline.json',32768))
    m=exact_json(own_bytes(work/'inner.json',32768))
    for k,kind in (('namespace','net'),('pid_namespace','pid')):
        one=os.stat('/proc/self/ns/'+kind).st_ino
        need(type(h[k]) is int and m[k]==one!=h[k])
    need(m['nonce']==nonce and any(type(x) is list and len(x)==3 and x[0]=='tcp' and x[2]==54322 for x in m['listeners']))
    own_bytes(work/'receipt.json',32768)
    subprocess.run(['/usr/bin/python3','-B',str(work/'audit.py'),'inner-verify','--baseline',str(work/'baseline.json'),
        '--marker',str(work/'inner.json'),'--receipt',str(work/'receipt.json'),'--nonce',nonce],
      env={'PATH':'/usr/bin:/bin'},stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=7,check=True)
    print('PHASE DRIVER_RECEIPT_RECHECKED',flush=True)
    need(deadline-time.monotonic_ns()>=137_000_000_000)
    home=work/'psql-home'
    z=home.stat(follow_symlinks=False)
    need(stat.S_ISDIR(z.st_mode) and z.st_uid==os.geteuid() and stat.S_IMODE(z.st_mode)==0o700 and not any(home.iterdir()))
    return raw.decode('utf-8','strict'),password(own_bytes(work/'stock.json',16384))

def driver(work,nonce,ack,deadline):
    model,pw=verify(work,nonce,ack,deadline)
    print('PHASE DRIVER_LOCAL_INPUTS_READY',flush=True)
    actors=db_env(work,pw);vis=db_env(work,pw,True)
    # Keep fixture lifecycle separate from read-only witness. Never clean anything
    # unless the verified empty namespace was positively proved first.
    with Session(vis) as w, Session(actors) as manage:
        need(w.ask(FRESH) is True)
        print('PHASE DRIVER_STOCK_READONLY_CATALOG_CONFIRMED',flush=True)
        manage.ask(model,False)
        try:
            need(w.ask(MODEL_LAYOUT) is True)
            print('PHASE DRIVER_EXACT_TOY_LAYOUT_VERIFIED',flush=True)
            with Session(actors) as a, Session(actors) as b:
                suite(w,a,b)
        finally:
            manage.ask('DROP SCHEMA qa_lease_graph CASCADE;',False)
            need(w.ask(FRESH) is True)
    print('PHASE TOY_SCHEMA_REMOVED_NATIVE_DRIVER_COMPLETE_REQUIRE_OUTER_TEARDOWN',flush=True)

class Parser(argparse.ArgumentParser):
    def error(self,_): raise RuntimeError(CLOSED)

def main():
    try:
        p=Parser(prog='synthetic-native-graph',allow_abbrev=False)
        p.add_argument('--work',required=True,type=Path)
        p.add_argument('--nonce',required=True)
        p.add_argument('--ack',required=True)
        p.add_argument('--deadline-ns',required=True)
        a=p.parse_args()
        need(re.fullmatch('[1-9][0-9]{9,20}',a.deadline_ns) is not None)
        driver(a.work,a.nonce,a.ack,int(a.deadline_ns))
        return 0
    except (Exception,KeyboardInterrupt):
        print(CLOSED,flush=True)
        return 42

if __name__=='__main__':
    raise SystemExit(main())
