"""Standalone toy maintenance lock proof. Standard Python plus stock psql."""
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

ROOT_PIN = 'f7e7ef43041835b4127557be289207fadb31761c88f4e142b3d79f26b4e95e1d'
AUDIT_PIN = '407c9a8b9bb07621e953e0a1acb3d0ec497de1e64ef6d5c6211d7785d58a6068'
STOCK_ORIGIN = 'http://127.0.0.1:54321'
ACK = 'reviewed-independent-toy-fence'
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

def db_env(work,password):
    return {'PATH':'/usr/bin:/bin','HOME':str(work/'localhome'),'LC_ALL':'C','PGCLIENTENCODING':'UTF8',
        'PGHOSTADDR':'127.0.0.1','PGHOST':'127.0.0.1','PGPORT':'54322','PGDATABASE':'postgres','PGUSER':'postgres',
        'PGPASSWORD':password,'PGSSLMODE':'disable','PGCONNECT_TIMEOUT':'4','PGOPTIONS':'-c statement_timeout=8500 -c lock_timeout=6000'}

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
        end=time.monotonic()+11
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

    def run_diag(self, statement, result, expected):
        need(self.proc.poll() is None)
        marker=('TOYEND'+secrets.token_hex(16)).encode('ascii')
        self.proc.stdin.write(diag_payload(statement,marker))
        self.proc.stdin.flush()
        deadline=time.monotonic()+11
        def take():
            remain=deadline-time.monotonic()
            if remain<=0:
                raise queue.Empty()
            return self.q.get(timeout=remain)
        return diag_result(marker,result,expected,take)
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

BOOTSTRAP = """SELECT to_jsonb(current_database()='postgres' AND current_user='postgres'
 AND current_setting('server_version_num')::int BETWEEN 170000 AND 179999
 AND inet_server_addr()='127.0.0.1'::inet AND inet_client_addr()='127.0.0.1'::inet
 AND current_setting('transaction_read_only')='on'
 AND to_regclass('auth.users') IS NOT NULL AND (SELECT count(*) FROM auth.users)=0);"""
FRESH = """SELECT to_jsonb(to_regnamespace('toy_fence') IS NULL AND
 NOT EXISTS (SELECT FROM pg_roles WHERE rolname='qa_toy_fence_writer'));"""
ROLE_CONTRACT = """SELECT to_jsonb(current_role='postgres' AND session_user='postgres'
 AND pg_has_role(current_role,'qa_toy_fence_writer','SET')
 AND NOT pg_has_role(current_role,'qa_toy_fence_writer','USAGE')
 AND EXISTS (SELECT FROM pg_roles WHERE rolname='qa_toy_fence_writer'
     AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb))
 AND NOT EXISTS (SELECT FROM pg_auth_members
     WHERE roleid='qa_toy_fence_writer'::regrole AND member=current_role::regrole AND inherit_option));"""
ACTOR_ROLE = "SELECT to_jsonb(current_role='qa_toy_fence_writer' AND session_user='postgres');"
STATE = "SELECT jsonb_build_array(is_open,epoch,rev) FROM toy_fence.control WHERE singleton;"
TABLES=frozenset(('cedar','maple'))
ISOLATIONS=frozenset(('READ COMMITTED','REPEATABLE READ','SERIALIZABLE'))
MEMO={2:'in-flight-commit',3:'paused-queued-write',4:'old-repeatable',
      5:'old-serializable',6:'fresh-maple',7:'fresh-restored',8:'stale-retry'}
BEFORE=[[1,'seed']]
AFTER_OLD=BEFORE+[[2,'in-flight-commit']]
AFTER_MAPLE=AFTER_OLD+[[6,'fresh-maple']]
AFTER_RESTORE=AFTER_MAPLE+[[7,'fresh-restored']]
def begin_writer(peer,epoch,isolation='READ COMMITTED'):
    need(type(epoch) is int and epoch in (1,2,3) and isolation in ISOLATIONS)
    peer.run("BEGIN ISOLATION LEVEL "+isolation+"; SET LOCAL ROLE qa_toy_fence_writer;",False)
    peer.run("SET LOCAL toy_fence.epoch='"+str(epoch)+"';",False)

def write_sql(table,key):
    need(table in TABLES and type(key) is int and key in MEMO)
    return f"INSERT INTO toy_fence.{table} VALUES ({key},'{MEMO[key]}');"

def close_sql(epoch,revision):
    need((epoch,revision) in ((1,1),(2,3)))
    return (f"WITH updated AS (UPDATE toy_fence.control SET is_open=false,rev=rev+1 "
            f"WHERE singleton AND is_open AND epoch={epoch} AND rev={revision} RETURNING rev) "
            "SELECT to_jsonb((SELECT rev FROM updated));")

def reopen_sql(epoch,revision,table):
    need((epoch,revision,table) in ((2,2,'maple'),(3,4,'cedar')))
    other=next(iter(TABLES-{table}))
    return (f"WITH updated AS (UPDATE toy_fence.control SET is_open=true,epoch={epoch},rev=rev+1 "
            f"WHERE singleton AND NOT is_open AND epoch={epoch-1} AND rev={revision} "
            f"AND to_regclass('toy_fence.{table}') IS NOT NULL AND to_regclass('toy_fence.{other}') IS NULL "
            "RETURNING rev) SELECT to_jsonb((SELECT rev FROM updated));")

def expect_error(peer,statement,code):
    need(code in ('55P03','40001','P9001','P9002'))
    try:
        peer.run("\\set ON_ERROR_STOP off\n"+statement+"\n\\set toy_sqlstate :SQLSTATE\n\\set ON_ERROR_STOP on",False)
    finally:
        peer.run('ROLLBACK;',False)
    need(peer.run("SELECT to_jsonb(:'toy_sqlstate'::text);")==code)

def pid(peer):
    value=peer.run('SELECT to_jsonb(pg_backend_pid());')
    need(type(value) is int and 1<value<2147483647)
    return value

def wait_edge(watcher,waiting_pid,blocking_pid,future):
    need(all(type(x) is int and 1<x<2147483647 for x in (waiting_pid,blocking_pid)))
    need(waiting_pid != blocking_pid)
    end=time.monotonic()+3
    while time.monotonic()<end and not future.done():
        if watcher.run(f"SELECT to_jsonb({blocking_pid}=ANY(pg_blocking_pids({waiting_pid})));") is True:
            need(not future.done())
            return
        time.sleep(.025)
    raise ValueError('native lock edge unobserved')

def inventory(peer,table):
    need(table in TABLES)
    other=next(iter(TABLES-{table}))
    found=peer.run(f"""SELECT coalesce(jsonb_agg(jsonb_build_array(c.oid::text,t.tgenabled)),'[]'::jsonb)
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_trigger t ON t.tgrelid=c.oid
WHERE n.nspname='toy_fence' AND c.relname='{table}' AND t.tgname='toy_epoch_gate'
AND to_regclass('toy_fence.{other}') IS NULL;""")
    need(type(found) is list and len(found)==1 and len(found[0])==2
         and type(found[0][0]) is str and found[0][0].isdecimal() and found[0][1]=='A')
    return found[0][0]

def read_rows(peer,table):
    need(table in TABLES)
    return peer.run(f"SELECT coalesce(jsonb_agg(jsonb_build_array(id,toy_memo) ORDER BY id),'[]'::jsonb) FROM toy_fence.{table};")


# Diagnostic labels and SQLSTATE outputs are closed enumerations. The adapter
# never presents SQL text, returned JSON, server messages, PIDs, or secret values.
DIAG_OPERATIONS = frozenset(('BEGIN','ROLE','ROLE_IDENTITY','EPOCH','SEED','INSERT','LOCK_TIMEOUT','CLOSE','ROLLBACK','STATE'))
DIAG_PEERS = frozenset(('QUEUED','RR','SERIAL','WRITER','CLOSER','WATCH'))
DIAG_CODES = frozenset(('00000','55P03','40001','42501','42P01','42704','22023','25001',
                        '25006','25P02','42601','42703','P9001','P9002'))
DIAG_SEED_SQL = """SELECT coalesce(jsonb_agg(jsonb_build_array(id,toy_memo) ORDER BY id),'[]'::jsonb)
 FROM toy_fence.cedar;"""

def diag_payload(statement, marker):
    need(type(statement) is str and 0<len(statement)<512 and statement.isascii() and
         statement.endswith(';') and statement.count(';')==1 and '\\' not in statement)
    need(type(marker) is bytes and re.fullmatch(rb'TOYEND[0-9a-f]{32}',marker) is not None)
    return (b'\\set ON_ERROR_STOP off\n'+statement.encode('ascii')+
            b'\n\\set toy_diagnostic_state :SQLSTATE\n\\set ON_ERROR_STOP on\n\\echo '+marker+b' :toy_diagnostic_state\n')

def diag_result(marker, result, expected, receive):
    need(type(result) is bool and expected in DIAG_CODES)
    expected_rows = int(result and expected=='00000')
    rows=[]
    # Always bounded; JSON contents are parsed only on exact expected
    # success, and never included in stage output or exception messages.
    for _ in range(3):
        line=receive()
        if type(line) is not bytes or not 0<len(line)<=32768 or not line.endswith(b'\n'):
            return ('PIPE_FRAME',None)
        line=line.rstrip(b'\r\n')
        if line.startswith(marker+b' '):
            c=line[len(marker)+1:]
            if not re.fullmatch(rb'[A-Z0-9]{5}',c):
                return ('PIPE_FRAME',None)
            state=c.decode('ascii')
            if state not in DIAG_CODES:
                return ('OTHER_SQLSTATE',None)
            if state!=expected:
                return ('SQLSTATE_'+state,None)
            if len(rows)!=expected_rows:
                return ('RESULT_SHAPE',None)
            if not result:
                return ('MATCH',None)
            try:
                return ('MATCH',exact_json(rows[0]))
            except (ValueError,TypeError,UnicodeError):
                return ('RESULT_JSON',None)
        rows.append(line)
    return ('PIPE_FRAME',None)

def stage(name, op, status):
    need(name in DIAG_PEERS and op in DIAG_OPERATIONS)
    need(status in ('PASS','PIPE_FRAME','PIPE_IO','OTHER_SQLSTATE','RESULT_SHAPE','RESULT_JSON','RESULT_CHECK')
         or status.removeprefix('SQLSTATE_') in DIAG_CODES and status.startswith('SQLSTATE_'))
    print(f'PHASE TOY_DIAG_{name}_{op}_{status}',flush=True)

def diag_call(peer,name,op,statement,result=False,expected='00000',value=None):
    need(name in DIAG_PEERS and op in DIAG_OPERATIONS)
    try:
        status,data=peer.run_diag(statement,result,expected)
    except (OSError,ValueError,queue.Empty):
        status,data=('PIPE_IO',None)
    if status=='MATCH':
        status='RESULT_CHECK' if result and data!=value else 'PASS'
    stage(name,op,status)
    need(status=='PASS')
    return data

def diag_begin(peer,name,isolation='READ COMMITTED'):
    need(isolation in ISOLATIONS)
    diag_call(peer,name,'BEGIN','BEGIN ISOLATION LEVEL '+isolation+';')
    diag_call(peer,name,'ROLE','SET LOCAL ROLE qa_toy_fence_writer;')
    diag_call(peer,name,'EPOCH',"SET LOCAL toy_fence.epoch='1';")

def overlap(watcher,env):
    with PipeSession(env) as writer, PipeSession(env) as closer, PipeSession(env) as queued, PipeSession(env) as rr, PipeSession(env) as serial, concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        p=[pid(peer) for peer in (watcher,writer,closer,queued,rr,serial)]
        need(len(set(p))==6)
        print('PHASE TOY_SIX_NATIVE_BACKENDS',flush=True)
        for peer,name,level in ((queued,'QUEUED','READ COMMITTED'),(rr,'RR','REPEATABLE READ'),(serial,'SERIAL','SERIALIZABLE')):
            diag_begin(peer,name,level)
            diag_call(peer,name,'SEED',DIAG_SEED_SQL,result=True,value=BEFORE)
            diag_call(peer,name,'ROLE_IDENTITY',ACTOR_ROLE,result=True,value=True)
        diag_begin(writer,'WRITER')
        diag_call(writer,'WRITER','ROLE_IDENTITY',ACTOR_ROLE,result=True,value=True)
        diag_call(writer,'WRITER','INSERT',write_sql('cedar',2))
        diag_call(watcher,'WATCH','SEED',DIAG_SEED_SQL,result=True,value=BEFORE)
        diag_call(closer,'CLOSER','BEGIN','BEGIN;')
        diag_call(closer,'CLOSER','LOCK_TIMEOUT',"SET LOCAL lock_timeout='250ms';")
        try:
            diag_call(closer,'CLOSER','CLOSE',close_sql(1,1),expected='55P03')
        finally:
            diag_call(closer,'CLOSER','ROLLBACK','ROLLBACK;')
        diag_call(watcher,'WATCH','STATE',STATE,result=True,value=[True,1,1])
        print('PHASE TOY_CLOSE_TIMEOUT_LEFT_GATE_OPEN',flush=True)
        closer.run('BEGIN;',False)
        close_result=pool.submit(closer.run,close_sql(1,1))
        try:
            wait_edge(watcher,p[2],p[1],close_result)
            need(watcher.run(STATE)==[True,1,1])
        except Exception:
            writer.run('ROLLBACK;',False)
            raise
        else:
            writer.run('COMMIT;',False)
        need(close_result.result(timeout=10)==2)
        # Closing update is now held but not committed; the already-open writer must
        # actually queue behind this distinct connection, not merely fail afterwards.
        queued_result=pool.submit(expect_error,queued,write_sql('cedar',3),'P9001')
        try:
            wait_edge(watcher,p[3],p[2],queued_result)
            need(watcher.run(STATE)==[True,1,1] and read_rows(watcher,'cedar')==AFTER_OLD)
        except Exception:
            closer.run('ROLLBACK;',False)
            raise
        else:
            closer.run('COMMIT;',False)
        queued_result.result(timeout=10)
        need(watcher.run(STATE)==[False,1,2] and read_rows(watcher,'cedar')==AFTER_OLD)
        print('PHASE TOY_BOTH_NATIVE_LOCK_DIRECTIONS_AND_DENIAL_OBSERVED',flush=True)
        expect_error(rr,write_sql('cedar',4),'40001')
        expect_error(serial,write_sql('cedar',5),'40001')
        need(read_rows(watcher,'cedar')==AFTER_OLD)
        print('PHASE TOY_OLD_RR_AND_SERIALIZABLE_REJECTED',flush=True)

def rename(peer,before,after,oid,rows):
    need(TABLES=={before,after})
    peer.run("BEGIN; SET LOCAL lock_timeout='1s';",False)
    need(peer.run(STATE)[0] is False)
    peer.run(f'ALTER TABLE toy_fence.{before} RENAME TO {after};',False)
    need(inventory(peer,after)==oid and read_rows(peer,after)==rows)
    peer.run('COMMIT;',False)

def check_write(peer,table,epoch,key,code=None):
    begin_writer(peer,epoch)
    if code is None:
        peer.run(write_sql(table,key),False)
        peer.run('COMMIT;',False)
    else:
        expect_error(peer,write_sql(table,key),code)

def cycle(peer,oid):
    rename(peer,'cedar','maple',oid,AFTER_OLD)
    check_write(peer,'maple',2,8,'P9001')
    need(peer.run(reopen_sql(2,2,'maple'))==3 and peer.run(STATE)==[True,2,3])
    check_write(peer,'maple',1,8,'P9002')
    check_write(peer,'maple',2,6)
    need(read_rows(peer,'maple')==AFTER_MAPLE)
    need(peer.run(close_sql(2,3))==4 and peer.run(STATE)==[False,2,4])
    rename(peer,'maple','cedar',oid,AFTER_MAPLE)
    need(peer.run(reopen_sql(3,4,'cedar'))==5 and peer.run(STATE)==[True,3,5])
    check_write(peer,'cedar',1,8,'P9002')
    check_write(peer,'cedar',2,8,'P9002')
    check_write(peer,'cedar',3,7)
    need(inventory(peer,'cedar')==oid and read_rows(peer,'cedar')==AFTER_RESTORE)
    print('PHASE TOY_TWO_RENAMES_SAME_OID_TRIGGER_AND_FULL_ROWS',flush=True)
    print('PHASE TOY_RESTORED_NAME_REQUIRES_FRESH_EPOCH',flush=True)

def within(remaining):
    return type(remaining) is int and 112_000_000_000 <= remaining <= 275_000_000_000

def probe(work,nonce,parent_ns,ack,deadline):
    need(os.environ.get('GITHUB_ACTIONS')=='true' and os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted')
    need(ack==ACK and re.fullmatch(r'[0-9a-f]{32}',nonce) and parent_ns.isdecimal() and os.geteuid()!=0)
    need(within(deadline-time.monotonic_ns()))
    need(re.fullmatch(r'/home/runner/work/_temp/stock-toy-fence\.[A-Za-z0-9]{8}',str(work)) is not None)
    need(os.stat('/proc/self/ns/net').st_ino!=int(parent_ns) and {name for _,name in socket.if_nameindex()}=={'lo'})
    d=work.stat(follow_symlinks=False)
    need(stat.S_ISDIR(d.st_mode) and d.st_uid==os.geteuid() and stat.S_IMODE(d.st_mode)==0o700)
    fixture=own_bytes(work/'toy-model.sql',8192)
    audit=own_bytes(work/'audit.py',32768)
    need(sha(fixture)==ROOT_PIN and sha(audit)==AUDIT_PIN)
    subprocess.run(['/usr/bin/python3','-B',str(work/'audit.py'),'inner-verify','--baseline',str(work/'baseline.json'),'--marker',str(work/'inner.json'),
        '--receipt',str(work/'receipt.json'),'--nonce',nonce],
        env={'PATH':'/usr/bin:/bin'},stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=7,check=True)
    # Extract only the ephemeral loopback DB password from fresh attested stock JSON.
    env=db_env(work,decode(own_bytes(work/'stock.json',16384)))
    with PipeSession(env) as watcher:
        watcher.run('BEGIN READ ONLY;',False)
        need(watcher.run(BOOTSTRAP) is True and watcher.run(FRESH) is True)
        watcher.run('ROLLBACK;',False)
        print('PHASE TOY_EMPTY_ISOLATED_NATIVE_PG17',flush=True)
        watcher.run(fixture.decode('utf-8','strict'),False)
        if watcher.run(ROLE_CONTRACT) is not True:
            print('PHASE TOY_ROLE_CONTRACT_REJECTED',flush=True)
            raise ValueError('toy role minimum contract')
        print('PHASE TOY_ROLE_SET_ONLY_NO_INHERIT_VERIFIED',flush=True)
        oid=inventory(watcher,'cedar')
        overlap(watcher,env)
        cycle(watcher,oid)
        watcher.run('BEGIN READ ONLY;',False)
        need(watcher.run(BOOTSTRAP) is True)
        watcher.run('ROLLBACK;',False)
    print('PHASE TOY_NATIVE_FENCE_ALL_CASES_PASS',flush=True)

class Args(argparse.ArgumentParser):
    def error(self,_):
        raise ValueError('invalid toy fixture args')

def main():
    try:
        p=Args(prog='native-toy-fence',allow_abbrev=False)
        p.add_argument('--work',required=True,type=Path)
        p.add_argument('--nonce',required=True)
        p.add_argument('--parent-netns',required=True)
        p.add_argument('--deadline-ns',required=True)
        p.add_argument('--ack',required=True)
        a=p.parse_args()
        need(re.fullmatch(r'[1-9][0-9]{8,20}',a.deadline_ns) is not None)
        probe(a.work,a.nonce,a.parent_netns,a.ack,int(a.deadline_ns))
        return 0
    except (Exception,KeyboardInterrupt):
        print('BLOCKED: isolated toy PostgreSQL proof incomplete',flush=True)
        return 42

if __name__=='__main__':
    raise SystemExit(main())
