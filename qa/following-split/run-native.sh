#!/usr/bin/env bash
# CI Ubuntu only. Args: reviewed candidate tree and browser controller.
set -euo pipefail
umask 077
[[ $# == 2 && "${GITHUB_ACTIONS:-}" == true && "${RUNNER_OS:-}" == Linux ]]
APP="$(realpath "$1")"; CONTROLLER="$(realpath "$2")"
test -f "$CONTROLLER"; test -S /var/run/docker.sock
test -x /usr/bin/google-chrome || test -x /usr/bin/chromium
test "$(git -C "$APP" rev-parse HEAD)" = a6d27c682810a666cc97b8c82639458e5d9c3875
test "${KOKO_QA_RUNNER_ENV:-}" = github-hosted
test "${GITHUB_REPOSITORY:-}" = codingclef/koko
test "${GITHUB_REF:-}" = refs/heads/feature/qa-following-split-a6d27c68-v5
test "${GITHUB_EVENT_NAME:-}" = push && test "${GITHUB_RUN_ATTEMPT:-}" = 1
test "$CONTROLLER" != "$APP" && [[ "$CONTROLLER" != "$APP/"* ]]
python3 - "$APP" "$CONTROLLER" <<'PY'
from pathlib import Path
import hashlib, os, subprocess, sys, json
app=Path(sys.argv[1]).resolve(); controller=Path(sys.argv[2]).resolve()
manifest = json.loads('''{"src/__tests__/api/events/recurring.test.ts":"b26ba5a753c4584cc4cf081fbcd6f88f06d6c1e4e62bc501a7d5bbd65f01c1ea","src/__tests__/components/CalendarTab.test.tsx":"56981ad7e3cb94eb06c2206058fb32d6c083c8bbe8bd406ba075ac07f8bec4e7","src/__tests__/lib/lunar-recurrence-sql.test.ts":"28375e4d689df21e6d891975a212cbe8e406ce78e078eff088297ffaf6bffbb9","src/app/api/events/[id]/route.ts":"e3925ddfc3bfdf9656f526fd7688856d3d4577bd31559629920891f55c32d49c","src/components/calendar/EventFormModal.tsx":"5756957db7241aefbbc1c822d1ffea4c197c64577efd09449fa5770c9b536560","src/components/tabs/CalendarTab.tsx":"eca2ccb358d078242de38e90d621676ff323eb83ee2631880fd83fd8a42f3771","src/lib/calendar.ts":"d976adc9fe7659be4faefdc0ae3249bc5049b158a0a49cea82c509746139814c","src/lib/following-edit.ts":"356489ed0519650f5880b1b8b4f48fcdeda8f8eb958fc37f2bd252fd9370a68d","src/types/database.ts":"bd48c78dcb744702e1e71dd4dd8068822c87027a072f5511cc847ec7b99de874","supabase/migrations/20261218000000_preserve_following_event_edits.sql":"19f491c3081b7e053f259d585b226e11a9f827503d5bdf6a53a3edaa050d111b","supabase/tests/following_event_edits.sql":"e65c4001987fb3e399faf078d977fdea466adcf29d49e607cab0fba760e83275","supabase/tests/runner/reminder-group-access.mjs":"4d36196f4d44149b5d5b9e604b0eb6c76a55f8961bdc096ddbbba0f60bb54ad8"}''')
assert hashlib.sha256(controller.read_bytes()).hexdigest()=='b47ba3efcc6f384a66f81b60c6e632315a06ef8a61a47def94ee4fb7a6bfad36'
for name, sha in manifest.items():
    p=app/name
    assert p.is_file() and not p.is_symlink() and p.resolve().is_relative_to(app)
    assert hashlib.sha256(p.read_bytes()).hexdigest()==sha
def paths(args):
    b=subprocess.check_output(['git','-C',str(app),*args])
    return {os.fsdecode(s) for s in b.split(b'\0') if s}
actual = paths(['diff','--name-only','-z','HEAD']) | paths(['ls-files','--others','--exclude-standard','-z'])
expected = set(manifest)
if actual != expected:
    extra = actual - expected
    dependency_count = sum(p.startswith('supabase/tests/runner/node_modules/') for p in extra)
    raise AssertionError(f'Candidate path guard: expected={len(expected)}, matched={len(actual & expected)}, missing={len(expected-actual)}, nested_fixture_dependencies={dependency_count}, other_unexpected={len(extra)-dependency_count}')
for root, dirs, files in os.walk(app,followlinks=False):
    dirs[:]=[d for d in dirs if d not in {'.git','node_modules'}]
    assert not any(n=='.env' or n.startswith('.env.') for n in (*files,*dirs))
assert not (app/'.next').exists(), 'Expected clean build tree'
for n in ('SUPABASE_ACCESS_TOKEN','SUPABASE_DB_PASSWORD','SUPABASE_PROJECT_ID',
          'NEXT_PUBLIC_SUPABASE_URL','NEXT_PUBLIC_SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY',
          'CRON_SECRET','NEXT_PUBLIC_VAPID_PUBLIC_KEY','VAPID_PRIVATE_KEY','VERCEL_TOKEN','NODE_OPTIONS'):
    assert not os.getenv(n), 'Externally supplied app configuration is not allowed'
PY
unset SUPABASE_ACCESS_TOKEN SUPABASE_DB_PASSWORD SUPABASE_PROJECT_ID SUPABASE_SERVICES_HOSTNAME DOCKER_CONTEXT NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY SUPABASE_SERVICE_ROLE_KEY CRON_SECRET
export SUPABASE_EXPERIMENTAL_STACK_ENABLED=0 SUPABASE_DB_SEED_ENABLED=false DOCKER_HOST=unix:///var/run/docker.sock NEXT_TELEMETRY_DISABLED=1 TZ=Asia/Tokyo
ROOT="$(mktemp -d "$RUNNER_TEMP/koko-following.XXXXXX")"
cd "$ROOT"
export SUPABASE_WORKDIR="$ROOT" PROJECT="koko_116_qa_$(python3 -c 'import secrets; print(secrets.token_hex(5))')"
export KOKO_QA_DB_CONTAINER="supabase_db_$PROJECT" KOKO_QA_DB_MARKER=koko-following-a6d27c68 KOKO_QA_SYNTHETIC_ONLY=1
running=0; next_pid=; network_created=0
NET="$PROJECT-private"
cleanup() {
  if [[ -n "$next_pid" ]]; then kill "$next_pid" 2>/dev/null || true; fi
  if [[ "$running" == 1 ]]; then (cd "$ROOT" && ./bin/supabase stop --no-backup >/dev/null 2>&1) || true; fi
  if [[ "$network_created" == 1 ]]; then docker network rm "$NET" >/dev/null 2>&1 || true; fi
  rm -f "$ROOT/keys.env" "$ROOT/status.env"
}
trap cleanup EXIT
test -z "$(docker ps -a --filter "name=^/$KOKO_QA_DB_CONTAINER$" --format '{{.ID}}')"
curl -fsSL --retry 3 -o cli.tgz https://github.com/supabase/cli/releases/download/v3.7.0/supabase_3.7.0_linux_amd64.tar.gz
echo 'd2e87eaf79f96dce47c3fbfb116e0e83afdd8d4bc8c5ef83261d4eb074e6b3c1  cli.tgz' | sha256sum -c -
mkdir bin
tar -xzf cli.tgz -C bin supabase
./bin/supabase init >init.log 2>&1 || { echo 'FAIL local init'; exit 1; }
python3 - <<'PY'
from pathlib import Path
import json,os,re,tomllib
files=[p for n in ('config.jsonc','config.json','config.toml') if (p:=Path('supabase',n)).is_file()]
assert len(files)==1
p=files[0]; raw=p.read_text(encoding='utf-8-sig'); project=os.environ['PROJECT']
if p.suffix=='.toml':
    raw,n=re.subn(r'(?m)^[ \t]*project_id[ \t]*=.*$', 'project_id = '+json.dumps(project), raw,count=1); assert n==1
    raw,n=re.subn(r'(?m)^[ \t]*major_version[ \t]*=.*$', 'major_version = 17', raw,count=1); assert n==1
    marker=re.search(r'(?m)^\[db\.seed\][ \t]*(?:#.*)?$',raw)
    if marker:
        tail=raw[marker.end():]; following=re.search(r'(?m)^\[',tail)
        stop=following.start() if following else len(tail)
        block,n=re.subn(r'(?m)^[ \t]*enabled[ \t]*=.*$', 'enabled = false',tail[:stop],count=1)
        if not n: block='\nenabled = false'+block
        raw=raw[:marker.end()]+block+tail[stop:]
    else: raw+='\n[db.seed]\nenabled = false\n'
    cfg=tomllib.loads(raw)
else:
    strings=r'"(?:[^"\\]|\\.)*"'; comments=r'//[^\r\n]*|/\*[\s\S]*?\*/'
    raw=re.sub(strings+'|'+comments,lambda m: m[0] if m[0].startswith('"') else ' ',raw)
    raw=re.sub('('+strings+r')|,(\s*)(?=[}\]])',lambda m:m[1] or m[2],raw)
    cfg=json.loads(raw); cfg['project_id']=project
    cfg.setdefault('db',{})['major_version']=17
    cfg['db'].setdefault('seed',{})['enabled']=False
    raw=json.dumps(cfg,indent=2)+'\n'
assert cfg['project_id']==project and cfg['db']['major_version']==17 and cfg['db']['seed']['enabled'] is False
assert not cfg.get('remotes') and int(cfg.get('api',{}).get('port',54321))==54321
p.write_text(raw,encoding='utf-8')
PY
test ! -s supabase/seed.sql && test ! -e supabase/.temp/project-ref
test ! -d supabase/migrations || test -z "$(ls -A supabase/migrations)"
docker network create --driver bridge --internal --opt com.docker.network.bridge.host_binding_ipv4=127.0.0.1 "$NET" >/dev/null
network_created=1
running=1
./bin/supabase start --network-id "$NET" >bootstrap.log 2>&1 || { echo 'FAIL local bootstrap start'; exit 1; }
export NET
python3 - <<'PY'
import json, os, re, subprocess
net=os.environ['NET']; project=os.environ['PROJECT']
def get(*args):
    return subprocess.check_output(['docker',*args],text=True)
[n]=json.loads(get('network','inspect',net))
assert n['Driver']=='bridge' and n['Internal'] is True and n['Options']['com.docker.network.bridge.host_binding_ipv4']=='127.0.0.1'
ids=list(n['Containers'])
assert ids
fixtures=json.loads(get('inspect',*ids))
project_ids=set(get('ps','-aq','--filter','name=_'+project+'$').split())
assert project_ids and all(any(full.startswith(short) for full in ids) for short in project_ids)
assert all(any(full.startswith(short) for short in project_ids) for full in ids)
assert any(c['Name']=='/supabase_db_'+project for c in fixtures)
assert any(c['Name']=='/supabase_kong_'+project for c in fixtures)
ports=set()
for c in fixtures:
    assert c['Name'].endswith('_'+project)
    assert set(c['NetworkSettings']['Networks'])=={net}
    for bindings in c['NetworkSettings']['Ports'].values():
        for b in bindings or []:
            assert b['HostIp'] in {'127.0.0.1','::1'}
            ports.add(b['HostPort'])
assert '54321' in ports
listeners=subprocess.check_output(['ss','-H','-ltn'],text=True).splitlines()
for line in listeners:
    addr=line.split()[3]
    host,sep,port=addr.rpartition(':')
    if sep and port in ports:
        assert host in {'127.0.0.1','[::1]','::1'}
print('PASS disposable Docker private bridge and loopback port bindings')
PY
docker inspect "$KOKO_QA_DB_CONTAINER" >/dev/null
./bin/supabase status -o env >status.env 2>/dev/null || { echo 'FAIL local status'; exit 1; }
python3 - <<'PY' >keys.env
from pathlib import Path
import shlex,re
from urllib.parse import urlsplit
env={}
for line in Path('status.env').read_text().splitlines():
    k,sep,v=line.partition('=')
    if sep and k in {'API_URL','ANON_KEY','SERVICE_ROLE_KEY'}:
        parsed=shlex.split(v); assert len(parsed)==1; env[k]=parsed[0]
a=urlsplit(env['API_URL'])
assert a.scheme=='http' and a.hostname in ('127.0.0.1','localhost') and a.port==54321
assert not (a.username or a.password or a.query or a.fragment) and a.path in ('','/')
assert all(re.fullmatch(r'[A-Za-z0-9._-]+',env[k]) for k in ('ANON_KEY','SERVICE_ROLE_KEY'))
for k,v in {'NEXT_PUBLIC_SUPABASE_URL':'http://127.0.0.1:54321',
            'NEXT_PUBLIC_SUPABASE_ANON_KEY':env['ANON_KEY'],
            'SUPABASE_SERVICE_ROLE_KEY':env['SERVICE_ROLE_KEY'],
            'KOKO_QA_ANON_KEY':env['ANON_KEY'],'KOKO_QA_SERVICE_KEY':env['SERVICE_ROLE_KEY']}.items():
    print(f'export {k}={shlex.quote(v)}')
PY
source "$ROOT/keys.env"
psql_local() { docker exec -i "$KOKO_QA_DB_CONTAINER" psql -XqAt -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"; }
test "$(psql_local -c "SELECT to_regclass('public.events') IS NULL AND inet_server_addr() IS NULL AND current_setting('server_version_num')::int BETWEEN 170000 AND 179999")" = t
psql_local <<'SQL'
CREATE SCHEMA IF NOT EXISTS supabase_migrations;
CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations(version text PRIMARY KEY,name text);
CREATE SCHEMA koko_qa_control;
CREATE TABLE koko_qa_control.singleton(marker text PRIMARY KEY);
INSERT INTO koko_qa_control.singleton VALUES('koko-following-a6d27c68');
REVOKE ALL ON SCHEMA koko_qa_control FROM PUBLIC,anon,authenticated,service_role;
SQL
echo 'native: replay version-pinned migrations'
shopt -s nullglob
migrations=("$APP"/supabase/migrations/*.sql)
test "${#migrations[@]}" -eq 62
for path in "${migrations[@]}"; do
  file="$(basename "$path")"
  [[ "$file" =~ ^([0-9]{14})_([a-z0-9_]+)\.sql$ ]]
  version="${BASH_REMATCH[1]}"; name="${BASH_REMATCH[2]}"
  if [[ "$file" == 20260404000000_add_calendar_members.sql ]]; then
    psql_local <<'SQL'
CREATE TABLE public.calendars (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  created_by uuid REFERENCES auth.users(id),
  name text NOT NULL, color text NOT NULL, sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.calendars ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events ADD COLUMN calendar_id uuid REFERENCES public.calendars(id) ON DELETE SET NULL;
SQL
  fi
  if [[ "$file" == 20261218000000_preserve_following_event_edits.sql ]]; then
    echo "19f491c3081b7e053f259d585b226e11a9f827503d5bdf6a53a3edaa050d111b  $path" | sha256sum --check --strict >/dev/null
  fi
  {
    printf "BEGIN;\nSET LOCAL statement_timeout='120s';\nSET LOCAL lock_timeout='2s';\n"
    case "$file" in
      # Housekeeping statements excluded intentionally: no cron or HTTP runs in fixture.
      20260504000000_reduce_reminder_cron_frequency.sql|20260504001000_cleanup_cron_run_details.sql) printf 'SELECT 1;\n' ;;
      20260404000001_push_subscriptions.sql) sed '/^create extension if not exists pg_net with schema extensions;$/d' "$path" ;;
      *) cat "$path" ;;
    esac
    printf "\nINSERT INTO supabase_migrations.schema_migrations(version,name) VALUES('%s','%s');\nCOMMIT;\n" "$version" "$name"
  } | psql_local >replay.log 2>&1 || { printf 'FAIL local replay %s\n' "$file"; exit 1; }
done
test "$(psql_local -c 'SELECT count(*) FROM supabase_migrations.schema_migrations')" = 62
test "$(psql_local -c 'SELECT count(*) FROM public.push_subscriptions')" = 0
psql_local -c "NOTIFY pgrst, 'reload schema';" >/dev/null
echo 'native: public SQL fixture'
{ printf "SET koko.test_fixture = 'ephemeral-pglite';\n"; cat "$APP/supabase/tests/following_event_edits.sql"; } |
  psql_local >native-fixture.log 2>&1 || { echo 'FAIL native public SQL fixture'; exit 1; }
echo 'app: start isolated Next'
cd "$APP"
test -x node_modules/.bin/next
keys="$(node -e 'const k=require("web-push").generateVAPIDKeys();process.stdout.write(k.publicKey+" "+k.privateKey+"\n")')"
read -r NEXT_PUBLIC_VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY <<< "$keys"
export NEXT_PUBLIC_VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY
unset keys
cat >"$ROOT/loopback-only.cjs" <<'JS'
'use strict'
const net = require('node:net')
const loopback = new Set(['127.0.0.1','localhost','::1','[::1]','::ffff:127.0.0.1'])
const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  const a = Array.isArray(args[0]) ? args[0][0] : args[0]
  const host = typeof a === 'object' && a !== null && !a.path ? (a.host || 'localhost')
    : typeof a === 'number' ? (typeof args[1] === 'string' ? args[1] : 'localhost') : ''
  if (!loopback.has(host)) throw new Error('Fixture blocked non-loopback socket')
  return connect.apply(this,args)
}
if (typeof globalThis.fetch === 'function') {
  const fetch = globalThis.fetch
  globalThis.fetch = function (input,...init) {
    const u = new URL(typeof input === 'object' && input !== null && 'url' in input ? input.url : input)
    if (!['http:','https:'].includes(u.protocol) || !loopback.has(u.hostname)) throw new Error('Fixture blocked non-loopback fetch')
    return fetch.call(this,input,...init)
  }
}
JS
export NODE_OPTIONS="--require=$ROOT/loopback-only.cjs"
npm run build -- --webpack >"$ROOT/next-build.log" 2>&1 || { echo 'FAIL fixture Next build'; exit 1; }
node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3210 >"$ROOT/next-start.log" 2>&1 &
next_pid=$!
ready=0
for _ in {1..60}; do
  if curl --noproxy '*' --silent --fail --max-time 2 http://127.0.0.1:3210/calendar >/dev/null; then ready=1; break; fi
  kill -0 "$next_pid" 2>/dev/null || break
  sleep 1
done
test "$ready" = 1 || { echo 'FAIL fixture Next startup'; exit 1; }
python3 -u "$CONTROLLER"
