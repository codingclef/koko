#!/usr/bin/env python3
"""Gate local network only on a separate, explicitly reviewed GitHub-hosted VM."""
import argparse, hashlib, ipaddress, json, os, pathlib, re, socket, subprocess, time

def require(ok, reason): 
    if not ok: raise RuntimeError(reason)

def sh(args):
    return subprocess.run(args,check=True,timeout=6,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,text=True).stdout

def stat_ns(pid):
    return os.stat(f'/proc/{pid}/ns/net').st_ino

def listeners():
    raw=sh(['/usr/bin/ss','-H','-lntu'])
    result=[]
    for line in raw.splitlines():
        if not line.strip(): continue
        fields=line.split()
        require(len(fields)>=6 and fields[0] in ('tcp','udp'),'bad_socket_table')
        addr,sep,port=fields[4].rpartition(':')
        require(sep and addr and port.isdecimal() and 1<=int(port)<=65535,'bad_listener_address')
        result.append([fields[0],addr,int(port)])
    return sorted(result)

def docker_unpublished():
    docker=['/usr/bin/docker','--host','unix:///var/run/docker.sock']
    ids=sh(docker+['ps','--quiet','--no-trunc']).split()
    require(all(re.fullmatch(r'[0-9a-f]{64}',j) for j in ids),'unexpected_local_container')
    for j in ids:
        bindings=json.loads(sh(docker+['inspect','--format','{{json .NetworkSettings.Ports}}',j]))
        require(bindings is None or isinstance(bindings,dict),'docker_map_unknown')
        require(not any(bindings.values()) if bindings is not None else True,'docker_publication_present')

def read_small(p):
    require(p.is_file() and not p.is_symlink() and p.stat().st_size<=32768,'gate_metadata_unavailable')
    return p.read_bytes()

def write_atomic(path,obj):
    p=path.with_suffix('.tmp')
    with p.open('x') as f: json.dump(obj,f,sort_keys=True)
    p.replace(path)

def nonce_ok(s): return bool(re.fullmatch(r'[0-9a-f]{32}',s))

def host_snapshot():
    docker_unpublished()
    values=listeners()
    require(not any(e[2] in (54321,54322) for e in values),'stock_port_already_on_host')
    return {'namespace':stat_ns('self'),'pid_namespace':ns_pair('self')[0],'listeners':values}

def inner_snapshot(host_ns,pid,nonce):
    require(nonce_ok(nonce) and pid>1,'bad_protocol')
    ns=stat_ns('self')
    require(ns!=host_ns and ns==stat_ns(pid),'not_separate_netns')
    require({name for _,name in socket.if_nameindex()}=={'lo'},'unexpected_interface')
    for flags in (['-4'],['-6']):
        routes=json.loads(sh(['/usr/sbin/ip',*flags,'-j','route','show','table','all']))
        require(isinstance(routes,list) and all(route.get('dev')=='lo' and route.get('dst')!='default' for route in routes),'unexpected_route')
    values=listeners()
    require(any(e[0]=='tcp' and e[2]==54321 for e in values),'gateway_not_listening')
    return {'namespace':ns,'pid_namespace':ns_pair('self')[0],'pid':pid,'nonce':nonce,'listeners':values}

def grant(baseline,marker,nonce):
    require(nonce_ok(nonce),'bad_protocol')
    h=json.loads(read_small(baseline))
    raw=read_small(marker)
    c=json.loads(raw)
    boot=json.loads(read_small(marker.with_name('boot.json')))
    require(c['nonce']==nonce==boot['nonce'] and c['namespace']==boot['net_namespace'] and c['pid_namespace']==boot['pid_namespace'] and c['pid']==boot['local_pid'] and c['namespace']!=h['namespace'],'bad_namespace_marker')
    require(stat_ns('self')==h['namespace'],'not_host_network_namespace')
    # The child PID is local to its own PID namespace. Host attestation uses
    # live-processes on the early boot marker (cross-namespace mapping) first.
    now=host_snapshot()
    require(now==h,'new_or_changed_host_listeners')
    hports={e[2] for e in h['listeners']}
    require(all(e[2] not in hports for e in c['listeners']),'overlapping_host_port')
    return {'nonce':nonce,'marker_sha256':hashlib.sha256(raw).hexdigest(),'granted_ns':time.monotonic_ns()}

def verify_inner(baseline,marker,path,nonce):
    h=json.loads(read_small(baseline))
    raw=read_small(marker)
    c=json.loads(raw); receipt=json.loads(read_small(path))
    require(receipt['nonce']==nonce==c['nonce'] and receipt['marker_sha256']==hashlib.sha256(raw).hexdigest(),'unrelated_receipt')
    require(0<=time.monotonic_ns()-receipt['granted_ns']<=20_000_000_000,'stale_receipt')
    require(c==inner_snapshot(h['namespace'],c['pid'],nonce),'isolated_listeners_changed')


def ns_pair(pid):
    return tuple(os.stat(f'/proc/{pid}/ns/{kind}').st_ino for kind in ('pid','net'))

def status_fields(pid):
    wanted={'PPid','NSpid'}
    out={}
    with open(f'/proc/{pid}/status') as lines:
        for line in lines:
            key,sep,value=line.partition(':')
            if sep and key in wanted: out[key]=[int(x) for x in value.split()]
    require(len(out.get('PPid',[]))==1 and len(out.get('NSpid',[]))>=1,'bad_process_scope')
    return out

def announced(host_net,host_pid,pid,nonce):
    require(nonce_ok(nonce) and pid>1,'bad_protocol')
    p,n=ns_pair('self')
    require(p!=host_pid and n!=host_net and (p,n)==ns_pair(pid),'no_pid_or_network_isolation')
    require({name for _,name in socket.if_nameindex()}=={'lo'},'unexpected_interface')
    return {'pid_namespace':p,'net_namespace':n,'local_pid':pid,'nonce':nonce}

def scoped_members(pair):
    require(os.geteuid()==0,'scoped_proc_read_requires_privilege')
    owned=[]
    for entry in os.scandir('/proc'):
        if not entry.name.isdecimal(): continue
        try:
            current=ns_pair(entry.name)
            if current[0]!=pair[0] and current[1]!=pair[1]: continue
            # Read only NSpid and PPid of members of the pre-identified namespace.
            owned.append((int(entry.name),current,status_fields(entry.name)))
        except (FileNotFoundError,ProcessLookupError):
            continue
        except PermissionError:
            raise RuntimeError('proc_visibility_unknown') from None
    return owned

def is_descendant(pid,expected):
    for _ in range(32):
        if pid==expected: return True
        if pid<=1: return False
        next_pid=status_fields(pid)['PPid'][0]
        if next_pid==pid: return False
        pid=next_pid
    return False

def validate_owned(boot,supervisor):
    pair=(boot['pid_namespace'],boot['net_namespace'])
    require(supervisor>1 and all(isinstance(x,int) and x>0 for x in pair) and nonce_ok(boot['nonce']),'bad_namespace_mapping')
    host=ns_pair('self')
    require(pair[0]!=host[0] and pair[1]!=host[1],'host_namespace_forbidden')
    members=scoped_members(pair)
    candidates=[p for p,t,status in members if t==pair and status['NSpid'][-1]==1]
    require(len(candidates)==1 and is_descendant(candidates[0],supervisor),'scope_not_owned_by_supervisor')
    init=candidates[0]
    for p,t,_ in members:
        if t==pair:
            require(is_descendant(p,init),'scoped_member_not_descendant')
        else:
            # unshare itself may hold our new netns before forking into the new
            # pidns. A net-only owner must be precisely on PID1's ancestor path.
            require(t==(host[0],pair[1]) and is_descendant(init,p) and is_descendant(p,supervisor),'unexpected_namespace_resident')
    return len(members)

def assert_quiescent(boot):
    host=ns_pair('self')
    pair=(boot['pid_namespace'],boot['net_namespace'])
    require(pair[0]!=host[0] and pair[1]!=host[1] and nonce_ok(boot['nonce']),'host_namespace_forbidden')
    require(not scoped_members(pair),'scoped_process_survived')

def selftest():
    # No actual sockets, processes, Docker, network namespaces or fs writes.
    assert nonce_ok('1'*32) and not nonce_ok('1'*33)
    assert not nonce_ok('x'*32)
    # Actual parser harness substitutes local read-only command output.
    global sh
    original=sh
    try:
        sh=lambda _:'tcp LISTEN 0 100 127.0.0.1:54321 0.0.0.0:*\nudp UNCONN 0 0 [::1]:5353 [::]:*\n'
        assert listeners()==[['tcp','127.0.0.1',54321],['udp','[::1]',5353]]
        sh=lambda _:'tcp LISTEN 0 100 [::1]:* [::]:*\n'
        try: listeners()
        except RuntimeError as e: assert str(e)=='bad_listener_address'
        else: raise AssertionError('ambiguous wildcard port admitted')
        sh=lambda args: ('a'*64+'\n') if 'ps' in args else '{"5200/tcp":null}'
        docker_unpublished()
        sh=lambda args: ('a'*64+'\n') if 'ps' in args else '{"5200/tcp":[{"HostIp":"127.0.0.1","HostPort":"5300"}]}'
        try: docker_unpublished()
        except RuntimeError as e: assert str(e)=='docker_publication_present'
        else: raise AssertionError('published port admitted')
    finally:
        sh=original
    old_read,old_ns,old_host,old_inner,old_time=read_small,stat_ns,host_snapshot,inner_snapshot,time.monotonic_ns
    g=globals()
    paths={x:pathlib.Path(x) for x in ('baseline','marker','receipt')}
    host={'namespace':11,'pid_namespace':10,'listeners':[['tcp','127.0.0.1',22]]}
    child={'namespace':12,'pid_namespace':13,'pid':123,'nonce':'1'*32,'listeners':[['tcp','127.0.0.1',54321]]}
    boot={'net_namespace':12,'pid_namespace':13,'local_pid':123,'nonce':'1'*32}
    parts={paths['baseline']:json.dumps(host).encode(),paths['marker']:json.dumps(child).encode(),paths['marker'].with_name('boot.json'):json.dumps(boot).encode()}
    try:
        g['read_small']=lambda p:parts[p]
        g['stat_ns']=lambda p:11 if p=='self' else 12
        g['host_snapshot']=lambda:host
        g['inner_snapshot']=lambda *_:child
        time.monotonic_ns=lambda:2_000_000_000
        proof=grant(paths['baseline'],paths['marker'],child['nonce'])
        parts[paths['receipt']]=json.dumps(proof).encode()
        verify_inner(paths['baseline'],paths['marker'],paths['receipt'],child['nonce'])
        for bad_host in [dict(host,listeners=[['tcp','127.0.0.1',54321]]),dict(host,listeners=host['listeners']+[['tcp','0.0.0.0',9999]])]:
            g['host_snapshot']=lambda:bad_host
            try: grant(paths['baseline'],paths['marker'],child['nonce'])
            except RuntimeError as e: assert str(e)=='new_or_changed_host_listeners'
            else: raise AssertionError('new host listener admitted')
        time.monotonic_ns=lambda:23_000_000_001
        try: verify_inner(paths['baseline'],paths['marker'],paths['receipt'],child['nonce'])
        except RuntimeError as e: assert str(e)=='stale_receipt'
        else: raise AssertionError('stale receipt admitted')
        time.monotonic_ns=lambda:2_000_000_000
        parts[paths['marker']]=json.dumps(dict(child,pid=999)).encode()
        try: verify_inner(paths['baseline'],paths['marker'],paths['receipt'],child['nonce'])
        except RuntimeError as e: assert str(e)=='unrelated_receipt'
        else: raise AssertionError('changed marker admitted')
    finally:
        g['read_small']=old_read;g['stat_ns']=old_ns;g['host_snapshot']=old_host;g['inner_snapshot']=old_inner;time.monotonic_ns=old_time
    saved=(ns_pair,scoped_members,is_descendant)
    try:
        g['ns_pair']=lambda _: (10,11)
        g['is_descendant']=lambda pid,par: pid==par or (pid,par) in [(200,190),(190,180),(200,180),(201,200)]
        g['scoped_members']=lambda _: [
            (190,(10,12),{'NSpid':[190]}),
            (200,(13,12),{'NSpid':[200,1]}),
            (201,(13,12),{'NSpid':[201,2]})]
        assert validate_owned(boot,180)==3
        try: assert_quiescent(boot)
        except RuntimeError as e: assert str(e)=='scoped_process_survived'
        else: raise AssertionError('live native processes counted as stopped')
        try: validate_owned(boot,150)
        except RuntimeError as e: assert str(e)=='scope_not_owned_by_supervisor'
        else: raise AssertionError('unrelated namespace admitted')
        g['scoped_members']=lambda _: []
        assert_quiescent(boot)
    finally:
        g['ns_pair'],g['scoped_members'],g['is_descendant']=saved
    print('PASS in-memory host listeners, no Docker publications, scoped ancestry, teardown/resident reject and receipt guards')

def main():
    p=argparse.ArgumentParser()
    p.add_argument('mode',choices=['self-test','host-baseline','inner-marker','host-grant','inner-verify','host-post','boot-marker','boot-authorize','boot-verify','live-processes','no-scoped-processes'])
    p.add_argument('--baseline',type=pathlib.Path)
    p.add_argument('--marker',type=pathlib.Path)
    p.add_argument('--receipt',type=pathlib.Path)
    p.add_argument('--nonce',default='')
    p.add_argument('--pid',type=int,default=0)
    q=p.parse_args()
    if q.mode=='self-test': return selftest()
    if q.mode=='host-baseline': return write_atomic(q.baseline,host_snapshot())
    if q.mode=='boot-marker':
        h=json.loads(read_small(q.baseline))
        return write_atomic(q.marker,announced(h['namespace'],h['pid_namespace'],q.pid,q.nonce))
    if q.mode=='boot-authorize' or q.mode=='live-processes':
        raw=read_small(q.marker)
        boot=json.loads(raw)
        require(boot['nonce']==q.nonce,'unrelated_supervision_nonce')
        checked=validate_owned(boot,q.pid)
        require(checked>=2,'scoped_process_visibility_incomplete')
        if q.mode=='boot-authorize':
            print(json.dumps({'nonce':q.nonce,'marker_sha256':hashlib.sha256(raw).hexdigest()}))
        return
    if q.mode=='boot-verify':
        raw=read_small(q.marker)
        boot=json.loads(raw); h=json.loads(read_small(q.baseline))
        receipt=json.loads(read_small(q.receipt))
        require(receipt['nonce']==q.nonce==boot['nonce'] and receipt['marker_sha256']==hashlib.sha256(raw).hexdigest(),'wrong_boot_receipt')
        require(boot==announced(h['namespace'],h['pid_namespace'],boot['local_pid'],q.nonce),'boot_scope_changed')
        return
    if q.mode=='no-scoped-processes':
        boot=json.loads(read_small(q.marker))
        require(boot['nonce']==q.nonce,'unrelated_supervision_nonce')
        return assert_quiescent(boot)
    if q.mode=='inner-marker':
        h=json.loads(read_small(q.baseline))
        return write_atomic(q.marker,inner_snapshot(h['namespace'],q.pid,q.nonce))
    if q.mode=='host-grant': return write_atomic(q.receipt,grant(q.baseline,q.marker,q.nonce))
    if q.mode=='inner-verify': return verify_inner(q.baseline,q.marker,q.receipt,q.nonce)
    if q.mode=='host-post':
        require(json.loads(read_small(q.baseline))==host_snapshot(),'host_listeners_changed_after_stop')

if __name__=='__main__':
    try: main()
    except (RuntimeError,ValueError,KeyError,IndexError,TypeError,OSError,subprocess.SubprocessError):
        print('BLOCKED: network admission or publication readback unavailable')
        raise SystemExit(42) from None
