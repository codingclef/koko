"""Review-only KoKo #274 native prereq consumer; stdlib plus trusted stock psql."""
import argparse
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import queue
import re
import secrets
import socket
import stat
import subprocess
import sys
import threading
import time
from urllib.parse import unquote, urlsplit

ROOT_PIN = '71c129ed61c753514e868d571cd913a4aa5bc0116aa901905b2856fed57feb2e'
AUDIT_PIN = '407c9a8b9bb07621e953e0a1acb3d0ec497de1e64ef6d5c6211d7785d58a6068'
STOCK_ORIGIN = 'http://127.0.0.1:54321'
ACK = 'reviewed-koko-274-fresh-native-only'
FIELDS = frozenset(('API_URL','REST_URL','FUNCTIONS_URL','DB_URL','STUDIO_URL','MCP_URL','MAILPIT_URL',
   'PUBLISHABLE_KEY','SECRET_KEY','ANON_KEY','SERVICE_ROLE_KEY','STORAGE_S3_URL',
   'S3_PROTOCOL_ACCESS_KEY_ID','S3_PROTOCOL_ACCESS_KEY_SECRET','S3_PROTOCOL_REGION'))

def need(ok):
    if not ok: raise ValueError('strict fixture contract')

def exact_json(raw):
    def unique(pairs):
        r={}
        for k,v in pairs:
            need(k not in r)
            r[k]=v
        return r
    def constant(_):
        raise ValueError('strict fixture contract')
    return json.loads(raw.decode('utf-8','strict'),object_pairs_hook=unique,parse_constant=constant)

def decode(raw):
    need(0<len(raw)<=16384)
    obj=exact_json(raw)
    need(type(obj) is dict and not obj.keys() - (FIELDS | {'target'}))
    need(all(type(v) is str and len(v)<=8192 for k,v in obj.items() if k!='target'))
    if 'target' in obj:
        o=obj['target']
        need(type(o) is dict and set(o)=={'kind','host','port'} and o['kind']=='local'
             and o['host']=='127.0.0.1' and type(o['port']) is int and o['port'] in (54321,54322))
    need(obj.get('API_URL') in (STOCK_ORIGIN,STOCK_ORIGIN+'/'))
    dburl=obj.get('DB_URL')
    need(isinstance(dburl,str) and not any(ord(c)<=32 or ord(c)>=127 for c in dburl))
    db=urlsplit(dburl)
    need(db.scheme in ('postgresql','postgres') and db.hostname in ('127.0.0.1','localhost')
      and db.port==54322 and db.username=='postgres' and db.path=='/postgres'
      and db.password is not None and not (db.query or db.fragment))
    need(not re.search(r'%(?![a-fA-F0-9]{2})',db.password))
    password=unquote(db.password,errors='strict')
    need(0<len(password)<=256 and all(33<=ord(c)<=126 for c in password))
    return password

def own_bytes(p, limit, strict_mode=True):
    fd=os.open(p,os.O_RDONLY|os.O_NONBLOCK|os.O_NOFOLLOW|os.O_CLOEXEC)
    with os.fdopen(fd,'rb') as f:
        a=os.fstat(f.fileno())
        need(stat.S_ISREG(a.st_mode) and a.st_uid==os.geteuid()
             and (stat.S_IMODE(a.st_mode)==0o600 if strict_mode else (a.st_mode&0o077)==0)
             and 0<a.st_size<=limit)
        data=f.read(limit+1)
    need(0<len(data)<=limit)
    return data

def sha(raw):
    return hashlib.sha256(raw).hexdigest()

def literal(x):
    if x is None: return 'NULL'
    need(isinstance(x,str) and re.fullmatch(r'[A-Za-z0-9_-]{1,96}',x))
    return "'" + x + "'"

def model_id(i):
    return '00000000-0000-4000-8000-'+('%012d'%i)

DISPATCH = """CREATE FUNCTION qa_invite_contract.qa_invoke(n text, actor uuid, payload text, extra text)
RETURNS jsonb LANGUAGE plpgsql SET search_path=qa_invite_contract,pg_catalog AS $$
DECLARE j jsonb; reported text;
BEGIN
  CASE n
    WHEN 'issue' THEN j:=issue_family_invite_v2(actor)::jsonb;
    WHEN 'revoke' THEN j:=to_jsonb(revoke_family_invite_v2(actor,payload::uuid));
    WHEN 'accept' THEN j:=to_jsonb(accept_family_invite_v2(actor,payload,extra));
    ELSE RAISE EXCEPTION 'bad fixture dispatch';
  END CASE;
  RETURN jsonb_build_object('outcome','value','result',j);
EXCEPTION WHEN raise_exception THEN
  GET STACKED DIAGNOSTICS reported=MESSAGE_TEXT;
  IF reported NOT IN ('invalid_invite','already_in_family','invite_limit') THEN RAISE; END IF;
  RETURN jsonb_build_object('outcome','denied','result',reported);
END
$$;"""
PRECHECK = """SELECT to_jsonb(current_database()='postgres' AND current_user='postgres'
 AND current_setting('server_version_num')::integer BETWEEN 170000 AND 179999
 AND inet_server_addr()='127.0.0.1'::inet AND inet_client_addr()='127.0.0.1'::inet
 AND current_setting('transaction_read_only')='on'
 AND to_regclass('public.family_members') IS NULL AND to_regclass('public.events') IS NULL
 AND to_regclass('auth.users') IS NOT NULL AND (SELECT count(*) FROM auth.users)=0);"""

def db_env(work,password):
    return {'PATH':'/usr/bin:/bin','HOME':str(work/'localhome'),'LC_ALL':'C','PGCLIENTENCODING':'UTF8',
        'PGHOSTADDR':'127.0.0.1','PGHOST':'127.0.0.1','PGPORT':'54322','PGDATABASE':'postgres','PGUSER':'postgres',
        'PGPASSWORD':password,'PGSSLMODE':'disable','PGCONNECT_TIMEOUT':'4','PGOPTIONS':'-c statement_timeout=5500 -c lock_timeout=3300'}

class PipeSession:
    """Persistent stdlib-only adapter. Server stderr is never copied."""
    def __init__(self,env):
        self.proc=subprocess.Popen(['/usr/bin/psql','-X','-n','-w','-q','-A','-t','-v','ON_ERROR_STOP=1'],
            env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        self.q=queue.Queue(maxsize=12)
        self.reader=threading.Thread(target=self.take_lines,daemon=True)
        self.reader.start()
    def take_lines(self):
        try:
            while True:
                line=self.proc.stdout.readline(32770)
                self.q.put(line,timeout=1)
                if not line or len(line)>32768: return
        except (OSError,queue.Full):
            return
    def run(self, sql, result=True):
        need(self.proc.poll() is None)
        marker=('END'+secrets.token_hex(16)).encode('ascii')
        # There are no untrusted command strings. The sealed model has no psql
        # backslash commands; other statements come from fixed SQL and typed values.
        self.proc.stdin.write(sql.encode('utf-8')+b'\n\\echo '+marker+b'\n')
        self.proc.stdin.flush()
        end=time.monotonic()+7
        rows=[]
        while len(rows)<=1:
            space=end-time.monotonic()
            need(space>0)
            ln=self.q.get(timeout=space)
            need(0<len(ln)<=32768 and ln.endswith(b'\n'))
            if ln.rstrip(b'\r\n')==marker:
                need(len(rows)==int(result))
                return exact_json(rows[0]) if result else None
            rows.append(ln)
        raise ValueError('strict fixture contract')
    def __enter__(self): return self
    def __exit__(self,*_):
        try:
            if self.proc.poll() is None:
                self.proc.stdin.write(b'\\q\n')
                self.proc.stdin.flush()
                self.proc.wait(timeout=1)
        except (OSError,subprocess.TimeoutExpired):
            self.proc.terminate()
            try: self.proc.wait(timeout=1)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait(timeout=1)
        finally:
            self.proc.stdin.close()
            self.proc.stdout.close()

def request(c,name,actor,value=None,extra=None):
    need(name in ('issue','accept','revoke') and re.fullmatch(r'[0-9a-f-]{36}',actor))
    r=c.run("SELECT qa_invite_contract.qa_invoke("+','.join(map(literal,(name,actor,value,extra)))+");")
    need(type(r) is dict and set(r)=={'outcome','result'} and r['outcome'] in ('value','denied'))
    if r['outcome']=='denied':
        need(r['result'] in ('already_in_family','invalid_invite','invite_limit'))
    return r['outcome'],r['result']

def read_members(c,*users):
    sql="SELECT coalesce(jsonb_agg(jsonb_build_array(user_id::text,family_id::text,display_name) ORDER BY user_id),'[]'::jsonb) FROM qa_invite_contract.family_members WHERE user_id IN ("+','.join(literal(x)+'::uuid' for x in users)+");"
    return c.run(sql)

def invite_receipts(c,*ids):
    sql="SELECT coalesce(jsonb_object_agg(id::text,jsonb_build_array(used_by::text,used_at IS NOT NULL,revoked_at IS NOT NULL)),'{}'::jsonb) FROM qa_invite_contract.issued WHERE id IN ("+','.join(literal(x)+'::uuid' for x in ids)+");"
    return c.run(sql)

def competing(env,watch,first_args,second_args):
    with PipeSession(env) as a, PipeSession(env) as b, concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        watch_pid=watch.run('SELECT to_jsonb(pg_backend_pid());')
        a_pid=a.run('SELECT to_jsonb(pg_backend_pid());')
        b_pid=b.run('SELECT to_jsonb(pg_backend_pid());')
        need(all(type(pid) is int and pid>1 for pid in (watch_pid,a_pid,b_pid)) and len({watch_pid,a_pid,b_pid})==3)
        a.run('BEGIN ISOLATION LEVEL READ COMMITTED;',False)
        committed=False
        try:
            ar=request(a,*first_args)
            need(ar[0]=='value')
            future=pool.submit(request,b,*second_args)
            deadline=time.monotonic()+2
            while time.monotonic()<deadline and not future.done():
                blocked=watch.run(f'SELECT to_jsonb({a_pid}=ANY(pg_blocking_pids({b_pid})));')
                if blocked: break
                time.sleep(.02)
            else: raise ValueError('unobserved material lock overlap')
            a.run('COMMIT;',False)
            committed=True
            return ar,future.result(timeout=7)
        finally:
            if not committed:
                try: a.run('ROLLBACK;',False)
                except (Exception,KeyboardInterrupt): pass

def suite(watch,env):
    base=0
    def seed():
        nonlocal base
        base+=1000
        f1,f2,a1,a2,p1,p2=map(model_id,range(base,base+6))
        watch.run('INSERT INTO qa_invite_contract.families VALUES ('+literal(f1)+'),('+literal(f2)+');',False)
        watch.run('INSERT INTO qa_invite_contract.actors VALUES '+','.join('('+literal(u)+')' for u in (a1,a2,p1,p2))+';',False)
        watch.run('INSERT INTO qa_invite_contract.family_members(family_id,user_id,display_name,role) VALUES '
             +'('+literal(f1)+','+literal(a1)+",'adminA','admin'),("+literal(f2)+','+literal(a2)+",'adminB','admin');",False)
        return f1,f2,a1,a2,p1,p2
    def issue(admin):
        ok,j=request(watch,'issue',admin)
        need(ok=='value' and type(j) is dict and set(j)=={'id','expires_at','code'}
           and re.fullmatch(r'K2[0-9A-F]{24}',j['code']) and re.fullmatch(r'[0-9a-f-]{36}',j['id']))
        return j
    f1,f2,a1,a2,p1,p2=seed(); i=issue(a1)
    a,b=competing(env,watch,('accept',p1,i['code'],'first'),('accept',p2,i['code'],'second'))
    need(a==('value',f1) and b==('denied','invalid_invite'))
    need(read_members(watch,p1,p2)==[[p1,f1,'first']] and invite_receipts(watch,i['id'])=={i['id']:[p1,True,False]})
    print('PHASE NATIVE_SHARED_INVITE_ONE_REDEMPTION',flush=True)
    f1,f2,a1,a2,p1,p2=seed(); i,j=issue(a1),issue(a2)
    a,b=competing(env,watch,('accept',p1,i['code'],'first'),('accept',p1,j['code'],'second'))
    need(a==('value',f1) and b==('denied','already_in_family'))
    need(read_members(watch,p1)==[[p1,f1,'first']] and invite_receipts(watch,i['id'],j['id'])=={i['id']:[p1,True,False],j['id']:[None,False,False]})
    print('PHASE NATIVE_SAME_PERSON_OTHER_FAMILY_UNUSED',flush=True)
    f1,f2,a1,a2,p1,p2=seed(); i=issue(a1)
    a,b=competing(env,watch,('accept',p1,i['code'],'original'),('accept',p1,i['code'],'retry'))
    need(a==b==('value',f1) and read_members(watch,p1)==[[p1,f1,'original']]
        and invite_receipts(watch,i['id'])=={i['id']:[p1,True,False]})
    print('PHASE NATIVE_MATCHING_RETRY_PRESERVES_MEMBERSHIP',flush=True)
    f1,f2,a1,a2,p1,p2=seed(); i=issue(a1)
    a,b=competing(env,watch,('revoke',a1,i['id']),('accept',p1,i['code'],'join'))
    need(a==('value',True) and b==('denied','invalid_invite') and read_members(watch,p1)==[] 
        and invite_receipts(watch,i['id'])=={i['id']:[None,False,True]})
    print('PHASE NATIVE_REVOKE_WINS_NO_MEMBERSHIP',flush=True)
    f1,f2,a1,a2,p1,p2=seed(); i=issue(a1)
    a,b=competing(env,watch,('accept',p1,i['code'],'join'),('revoke',a1,i['id']))
    need(a==('value',f1) and b==('value',False) and read_members(watch,p1)==[[p1,f1,'join']]
        and invite_receipts(watch,i['id'])=={i['id']:[p1,True,False]})
    print('PHASE NATIVE_ACCEPT_WINS_REVOKE_NOOP',flush=True)
    f1,f2,a1,a2,p1,p2=seed(); issue(a1)
    a,b=competing(env,watch,('issue',a1),('issue',a1))
    need(a[0]=='value' and type(a[1]) is dict and b==('denied','invite_limit')
         and watch.run('SELECT to_jsonb(count(*)) FROM qa_invite_contract.issued WHERE family_id='+literal(f1)+' AND used_at IS NULL AND revoked_at IS NULL;')==2)
    print('PHASE NATIVE_CAP_CONTENTION_ONE_LAST_SLOT',flush=True)

def probe(work,nonce,parent_ns,ack):
    need(os.environ.get('GITHUB_ACTIONS')=='true' and os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted')
    need(ack==ACK and re.fullmatch(r'[0-9a-f]{32}',nonce) and parent_ns.isdecimal() and os.geteuid()!=0)
    need(os.stat('/proc/self/ns/net').st_ino!=int(parent_ns)
         and {name for _,name in socket.if_nameindex()}=={'lo'})
    d=work.stat(follow_symlinks=False)
    need(stat.S_ISDIR(d.st_mode) and d.st_uid==os.geteuid() and stat.S_IMODE(d.st_mode)==0o700)
    model=own_bytes(work/'invite-model.sql',16384)
    audit=own_bytes(work/'audit.py',32768)
    need(sha(model)==ROOT_PIN and sha(audit)==AUDIT_PIN)
    # Read the exact previously-issued scoped attestation before connecting to any service.
    subprocess.run(['/usr/bin/python3','-B',str(work/'audit.py'),'inner-verify','--baseline',str(work/'baseline.json'),'--marker',str(work/'inner.json'),
        '--receipt',str(work/'receipt.json'),'--nonce',nonce],
        env={'PATH':'/usr/bin:/bin'},stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=7,check=True)
    env=db_env(work,decode(own_bytes(work/'stock.json',16384)))
    with PipeSession(env) as watch:
        watch.run('BEGIN READ ONLY;',False)
        need(watch.run(PRECHECK) is True)
        need(watch.run("SELECT to_jsonb(to_regnamespace('qa_invite_contract') IS NULL);") is True)
        watch.run('ROLLBACK;',False)
        print('PHASE NATIVE_STOCK_PG17_EMPTY_AUTH_CONFIRMED',flush=True)
        watch.run(model.decode('utf-8','strict')+'\n'+DISPATCH,False)
        suite(watch,env)
        watch.run('BEGIN READ ONLY;',False)
        need(watch.run(PRECHECK) is True)
        watch.run('ROLLBACK;',False)
    print('PHASE NATIVE_SIX_ACTUAL_SESSION_LOCK_CASES_PASSED',flush=True)

class PrivateArgs(argparse.ArgumentParser):
    def error(self,_):
        raise ValueError('invalid fixture arguments')

def main():
    try:
        p=PrivateArgs(prog='koko-invite-native',allow_abbrev=False)
        p.add_argument('--work',required=True,type=Path)
        p.add_argument('--nonce',required=True)
        p.add_argument('--parent-netns',required=True)
        p.add_argument('--ack',required=True)
        a=p.parse_args()
        probe(a.work,a.nonce,a.parent_netns,a.ack)
        return 0
    except (Exception,KeyboardInterrupt):
        print('BLOCKED: scoped native invitation acceptance not proven',flush=True)
        return 42

if __name__=='__main__':
    raise SystemExit(main())
