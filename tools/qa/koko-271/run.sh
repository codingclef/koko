#!/usr/bin/env bash
# SINGLE standard public CI job. No deployment, artifacts, secrets, prod DB or private rollback.
set -Eeuo pipefail
umask 077
test "${GITHUB_REPOSITORY:-}" = codingclef/koko
test "${GITHUB_EVENT_NAME:-}" = push
test "${GITHUB_REF:-}" = refs/heads/feature/qa-koko-271-stock-rehearsal-20261218
QA="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
unset SUPABASE_ACCESS_TOKEN SUPABASE_DB_PASSWORD VERCEL_TOKEN VERCEL_OIDC_TOKEN GITHUB_TOKEN GH_TOKEN
unset HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy DOCKER_CONTEXT
export DOCKER_HOST=unix:///var/run/docker.sock SUPABASE_EXPERIMENTAL_STACK_ENABLED=0 SUPABASE_DB_SEED_ENABLED=false
unset SUPABASE_PROJECT_ID SUPABASE_SERVICES_HOSTNAME SUPABASE_WORKDIR VERCEL_PROJECT_ID VERCEL_ORG_ID
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0 NO_PROXY=127.0.0.1,localhost NEXT_TELEMETRY_DISABLED=1
BASE=a6d27c682810a666cc97b8c82639458e5d9c3875
DRAFT=c3b43a482e52d878eb5ae0ea2cb8a8e5afe8e2b3
PREIMAGE=ddb63f34cd11ab8d0a6de4568516e1a4c7a3f137
URL=https://github.com/codingclef/koko.git
W="$(mktemp -d "${RUNNER_TEMP:-/tmp}/koko-271-public.XXXXXXXX")"
mkdir "$W/bare" "$W/before" "$W/after" "$W/project" "$W/inputs" "$W/mini" "$W/bin"
export npm_config_userconfig=/dev/null npm_config_cache="$W/npm-cache"
export npm_config_registry=https://registry.npmjs.org
pg_started=0
pids=()
cleanup(){
  local rc=$?
  trap - EXIT
  if [[ "${#pids[@]}" -gt 0 ]]; then kill "${pids[@]}" 2>/dev/null || true; fi
  if [[ "$pg_started" = 1 ]]; then
    (cd "$W/project"; timeout 24 "$W/bin/supabase" stop --no-backup) > "$W/shutdown.log" 2>&1 || true
  fi
  # Runner filesystem and synthetic Auth config are discarded; no archived logs.
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
stage(){ printf '%s %s\n' "$(date -u +%FT%TZ)" "$1"; }
gi(){ git -c credential.helper= -c core.hooksPath=/dev/null -c protocol.file.allow=never -c protocol.ext.allow=never -c http.followRedirects=false -C "$W/bare" "$@"; }
stage PIN_PUBLIC_SOURCE
gi init --bare -q
gi remote add origin "$URL"
test "$(gi remote get-url --all origin)" = "$URL"
for r in "$BASE" "$DRAFT" "$PREIMAGE"; do
  timeout 45 git -c credential.helper= -c core.hooksPath=/dev/null -c protocol.file.allow=never -c protocol.ext.allow=never -c http.followRedirects=false -C "$W/bare" -c fetch.fsckObjects=true fetch --no-tags --depth=1 --no-write-fetch-head origin "$r:refs/pin/$r"
  test "$(gi rev-parse --verify "refs/pin/$r^{commit}")" = "$r"
done
gi fsck --strict --no-dangling --no-reflogs
# The independently verified before/after image differs only in these #271 app/test blobs.
paths=(docs/PROJECT_MAP.md src/lib/reminder-lists.ts src/types/database.ts src/__tests__/lib/reminder-lists.test.ts)
for p in "${paths[@]}"; do
  test "$(gi rev-parse "$BASE:$p")" = "$(gi rev-parse "$PREIMAGE:$p")"
done
test "$(gi rev-parse "$BASE:package-lock.json")" = 75a3b5d30487b1581ddf3780d9c067745157d407
gi archive --format=tar --output "$W/base.tar" "$BASE"
test "$(gi get-tar-commit-id < "$W/base.tar")" = "$BASE"
tar --no-same-owner --no-same-permissions -xf "$W/base.tar" -C "$W/before"
tar --no-same-owner --no-same-permissions -xf "$W/base.tar" -C "$W/after"
test "$(git hash-object "$W/before/src/lib/reminder-lists.ts")" = 36a8459030a44cb52ae7303c4251f5efe184ae7a
for p in "${paths[@]}"; do
  gi show "$DRAFT:$p" > "$W/after/$p"
  test "$(git hash-object "$W/after/$p")" = "$(gi rev-parse "$DRAFT:$p")"
done
test "$(git hash-object "$W/after/src/lib/reminder-lists.ts")" = f8b1ca8f513f074c742531fd4471b1918e96f853
# Already-public provisional local fixture, never a new production migration or material in a public artifact.
gi show "$DRAFT:supabase/migrations/20261217120000_rename_shopping_storage_to_reminders_local_fixture.sql" > "$W/inputs/forward.sql"
printf '%s  %s\n' 34759b1a732051dbcdb8ca25f8bace6eea63d289454aedf53006d19595315751 "$W/inputs/forward.sql" | sha256sum --strict -c -
cp -R "$W/before/supabase/migrations" "$W/inputs/migrations"
node --input-type=module - "$W/inputs" "$BASE" <<'JS'
import {readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path'; import {createHash} from 'node:crypto';import assert from 'node:assert/strict';
const [root,commit]=process.argv.slice(2),m=join(root,'migrations');
const names=readdirSync(m).filter(x=>x.endsWith('.sql')).sort();
assert.equal(names.length,61);
const files=Object.fromEntries(names.map(f=>[f,createHash('sha256').update(readFileSync(join(m,f))).digest('hex')]));
writeFileSync(join(root,'legacy-manifest.json'),JSON.stringify({commit,files}),{mode:0o600,flag:'wx'});
JS
stage PIN_PUBLIC_DEPENDENCIES
node --input-type=module - "$W/before/package-lock.json" <<'JS'
import fs from 'node:fs'; import assert from 'node:assert/strict';
const lock=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
for(const [p,e] of Object.entries(lock.packages)){
  if(!p||!e.resolved)continue;
  const u=new URL(e.resolved);
  assert(u.origin==='https://registry.npmjs.org'&&!u.username&&!u.password&&typeof e.integrity==='string', 'package outside official locked input: '+p);
}
JS
# Keep local install output private. Only known, low-cardinality status/error
# codes are printed for public workflow diagnostics.
public_dependency_phase(){
  local phase="$1" log="$2" rc
  shift 2
  stage "${phase}_START"
  if "$@" > "$log" 2>&1; then
    stage "${phase}_PASS"
  else
    rc=$?
    stage "${phase}_FAIL exit=$rc"
    awk '$1=="npm"&&$2=="error"&&$3=="code"&&$4~/^E[A-Z0-9_]+$/&&!seen[$4]++{print "npm_error_code=" $4;if(++total==4)exit}' "$log"
    return "$rc"
  fi
}
# Same exact lock for old/new builds. One install, two hardlinked file views in job-only scratch.
(cd "$W/before"; public_dependency_phase APP_NPM_CI "$W/npm-app.log" timeout 145 npm ci --registry https://registry.npmjs.org --ignore-scripts --no-audit --no-fund)
public_dependency_phase APP_DEP_HARDLINK "$W/hardlink.log" cp -al "$W/before/node_modules" "$W/after/node_modules"
stage APP_NEXT_CHECK
test "$(node -p "require(process.argv[1]).version" "$W/before/node_modules/next/package.json")" = 16.5.2
printf '%s\n' '{"name":"koko-public-fixture","version":"1.0.0","private":true,"dependencies":{"@supabase/supabase-js":"2.120.0","pg":"8.23.1","playwright":"1.57.0"}}' > "$W/mini/package.json"
(cd "$W/mini"; public_dependency_phase TEST_NPM_INSTALL "$W/npm-test.log" timeout 90 npm install --registry https://registry.npmjs.org --ignore-scripts --no-audit --no-fund)
# ubuntu-latest 26.04 ships Chrome, but Playwright 1.57.0 cannot install its
# packaged Chromium on that image. Select only a runner-image system binary.
stage SYSTEM_CHROMIUM_DISCOVERY
KOKO_REHEARSAL_BROWSER_BIN=
for entry in /usr/bin/google-chrome /usr/bin/google-chrome-stable /usr/bin/chromium; do
  candidate="$(realpath -e -- "$entry" 2>/dev/null)" || continue
  case "$candidate" in
    /opt/google/chrome/google-chrome|/opt/google/chrome/chrome|/usr/bin/chromium|/usr/lib/chromium/chromium) ;;
    *) continue ;;
  esac
  if [ -x "$candidate" ] && timeout 5 "$candidate" --version > "$W/browser-version.log" 2>&1 &&
     grep -Eq '^(Google Chrome|Chromium) [0-9]+(\.[0-9]+){2,3}([[:space:]]|$)' "$W/browser-version.log"; then
    KOKO_REHEARSAL_BROWSER_BIN="$candidate"; break
  fi
done
if [ -z "$KOKO_REHEARSAL_BROWSER_BIN" ]; then stage SYSTEM_CHROMIUM_DISCOVERY_FAIL; exit 1; fi
browser_version="$(grep -m 1 -Eo '^(Google Chrome|Chromium) [0-9]+(\.[0-9]+){2,3}' "$W/browser-version.log")"
stage "SYSTEM_CHROMIUM_SELECTED $browser_version"
export KOKO_REHEARSAL_BROWSER_BIN PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
# Verify that the exact Playwright API can drive the system browser before
# creating any SQL or file fixture. Block all page network access in this smoke.
public_dependency_phase SYSTEM_CHROMIUM_SMOKE "$W/system-chromium.log" timeout 20 node --input-type=commonjs - "$W/mini" <<'JS'
const assert = require('node:assert/strict');
const { chromium } = require(process.argv[2] + '/node_modules/playwright');
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.KOKO_REHEARSAL_BROWSER_BIN, headless: true,
    args: ['--disable-background-networking','--disable-sync','--no-first-run','--disable-features=MediaRouter'],
  });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.route('**/*', route => route.abort());
    await context.routeWebSocket('**/*', ws => ws.close());
    const page = await context.newPage();
    await page.setContent('<button>synthetic</button><output>untouched</output><script>document.querySelector("button").onclick=()=>document.querySelector("output").textContent="clicked";<\/script>');
    await page.getByRole('button', { name: 'synthetic' }).click();
    assert.equal(await page.locator('output').textContent(), 'clicked');
  } finally { await browser.close(); }
})().catch(error => { console.error(error.constructor.name); process.exitCode = 1; });
JS
stage BOOT_STOCK_SUPABASE_AND_REALTIME
docker info >/dev/null
test -S /var/run/docker.sock
# Do not reuse any private project, linked workspace or already-running service.
test -z "$(docker ps -q)"
curl -fsSL --retry 1 --max-time 45 -o "$W/cli.tgz" https://github.com/supabase/cli/releases/download/v3.7.0/supabase_3.7.0_linux_amd64.tar.gz
printf '%s  %s\n' d2e87eaf79f96dce47c3fbfb116e0e83afdd8d4bc8c5ef83261d4eb074e6b3c1 "$W/cli.tgz" | sha256sum --strict --quiet -c -
tar -xzf "$W/cli.tgz" -C "$W/bin" supabase
(
  cd "$W/project"
  export SUPABASE_WORKDIR="$W/project" SUPABASE_EXPERIMENTAL_STACK_ENABLED=0 SUPABASE_DB_SEED_ENABLED=false
  "$W/bin/supabase" init > "$W/supa-init.log" 2>&1
  # Same local JSONC/TOML hardening shape as the proven public probe; explicitly
  # disable local seeding and enable only the stock local Realtime service.
  python3 - <<'PY'
from pathlib import Path
import json, re, tomllib
files = [p for p in (Path('supabase') / n for n in ('config.jsonc','config.json','config.toml')) if p.is_file()]
assert len(files) == 1, 'Expected exactly one clean local Supabase config'
p = files[0]
text = p.read_text(encoding='utf-8-sig')
if p.suffix != '.toml':
    strings = r'"(?:[^"\\]|\\.)*"'
    comments = r'//[^\r\n]*|/\*[\s\S]*?\*/'
    raw = re.sub(strings + '|' + comments, lambda m: m[0] if m[0].startswith('"') else ' ', text)
    raw = re.sub('(' + strings + r')|,(\s*)(?=[}\]])', lambda m: m[1] or m[2], raw)
    cfg = json.loads(raw)
    cfg.setdefault('db',{}).setdefault('seed',{})['enabled'] = False
    cfg.setdefault('realtime',{})['enabled'] = True
    updated = json.dumps(cfg, indent=2) + '\n'
    reread = json.loads(updated)
else:
    def enable(raw, section, state):
        header = re.search(r'(?m)^[ \t]*\['+re.escape(section)+r'\][ \t]*(?:#.*)?$', raw)
        if not header: return raw.rstrip() + '\n\n['+section+']\nenabled = '+state+'\n'
        tail = raw[header.end():]
        end = re.search(r'(?m)^[ \t]*\[', tail)
        point = end.start() if end else len(tail)
        block, rest = tail[:point], tail[point:]
        block, n = re.subn(r'(?m)^[ \t]*enabled[ \t]*=.*$', 'enabled = '+state, block, count=1)
        return raw[:header.end()] + (block if n else '\nenabled = '+state+'\n'+block) + rest
    updated = enable(enable(text, 'db.seed', 'false'), 'realtime','true')
    reread = tomllib.loads(updated)
assert not reread.get('remotes'), 'Remote project configuration refused'
assert reread['db']['seed']['enabled'] is False and reread['realtime']['enabled'] is True
p.write_text(updated, encoding='utf-8')
PY
  timeout 310 "$W/bin/supabase" start -x studio,imgproxy,edge-runtime,logflare,vector,supavisor,postgres-meta,mailpit > "$W/stock-start.log" 2>&1
  "$W/bin/supabase" status -o env > "$W/local-stack.env" 2>/dev/null
)
pg_started=1
test "$(docker ps --format '{{.Names}}' | grep -c '^supabase_realtime_')" -eq 1
test "$(docker ps --format '{{.Names}}' | grep -c '^supabase_db_')" -eq 1
pg="$(docker ps --format '{{.Names}}' | grep '^supabase_db_')"
psqlq(){ docker exec -i "$pg" psql -Xq -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"; }
test "$(psqlq -At -c "select current_setting('wal_level')='logical' and to_regclass('public.families') is null and (select count(*)=0 from auth.users)")" = t
psqlq -c 'create extension if not exists pg_cron;' >/dev/null
stage SEED_SYNTHETIC_AUTH_AND_REHEARSAL_SCOPE
export KOKO_PUBLIC_CI_FIXTURE=1
timeout 105 node "$QA/public-fixture.mjs" "$W" "$W/inputs"
private_cfg="$W/fixture-only-config.json"
# Protect fixture services behind loopback, never pass this key to browser/global env.
# Build only needs createClient() to receive a nonempty inert key during route collection.
# Next start separately receives the matching freshly born localhost admin key.
set +x
local_service_key="$(node --input-type=commonjs - "$W/local-stack.env" <<'JS'
const {readFileSync}=require('node:fs'), assert=require('node:assert/strict');
const f=readFileSync(process.argv[2],'utf8');
const fields=Object.fromEntries(f.split('\n').map(x=>x.match(/^([A-Z][A-Z0-9_]+)="([^"\r\n]*)"$/)).filter(Boolean).map(m=>[m[1],m[2]]));
const api=new URL(fields.API_URL), db=new URL(fields.DB_URL);
assert.equal(api.origin,'http://127.0.0.1:54321'); assert.equal(api.pathname,'/');
assert.equal(db.protocol,'postgresql:'); assert.equal(db.hostname,'127.0.0.1'); assert.equal(db.port,'54322'); assert.equal(db.pathname,'/postgres');
assert(!api.username&&!api.password&&!api.search&&!api.hash&&!db.search&&!db.hash);
const key=fields.SERVICE_ROLE_KEY, chunks=key?.split('.');
assert.equal(chunks?.length,3);
assert.equal(JSON.parse(Buffer.from(chunks[1],'base64url').toString('utf8')).role,'service_role');
process.stdout.write(key);
JS
)"
test -n "$local_service_key"
export NEXT_PUBLIC_SUPABASE_URL='http://127.0.0.1:54321'
export NEXT_PUBLIC_SUPABASE_ANON_KEY
NEXT_PUBLIC_SUPABASE_ANON_KEY="$(node -p "require(process.argv[1]).anonKey" "$private_cfg")"
export NEXT_PUBLIC_REMINDER_ITEM_UNDO=false
# Both loopback apps need one valid disposable pair at build and start. Never
# read provider/application VAPID values or reveal generated values in logs.
unset NEXT_PUBLIC_VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY
stage GENERATE_BUILD_FIXTURE_PUSH_KEYS
local_push_keys="$(cd "$W/before"; node --input-type=commonjs - <<'JS'
const assert = require('node:assert/strict');
const pair = require('web-push').generateVAPIDKeys();
const decode = value => {
  assert(typeof value === 'string' && /^[A-Za-z0-9_-]+$/.test(value), 'invalid disposable key encoding');
  const bytes = Buffer.from(value, 'base64url');
  assert(bytes.toString('base64url') === value, 'noncanonical disposable key encoding');
  return bytes;
};
const pub = decode(pair.publicKey), priv = decode(pair.privateKey);
assert(pub.length === 65 && pub[0] === 4 && priv.length === 32, 'invalid disposable P-256 key shape');
process.stdout.write(pair.publicKey + ' ' + pair.privateKey);
JS
)"
IFS=' ' read -r local_push_public local_push_private <<< "$local_push_keys"
unset local_push_keys
test -n "$local_push_public" && test -n "$local_push_private"
printf '{"commit":"%s","feature":"before"}\n' "$BASE" > "$W/before/public/_rehearsal_build.json"
printf '{"base":"%s","draft":"%s","feature":"after"}\n' "$BASE" "$DRAFT" > "$W/after/public/_rehearsal_build.json"
for side in before after; do
  if [[ "$side" == before ]]; then port=3101; else port=3102; fi
  stage "BUILD_$side"
  if (cd "$W/$side"; \
    NEXT_PUBLIC_VAPID_PUBLIC_KEY="$local_push_public" VAPID_PRIVATE_KEY="$local_push_private" \
    SUPABASE_SERVICE_ROLE_KEY='koko-ci-inert-no-network-build-key' \
    timeout 130 node node_modules/next/dist/bin/next build > "$W/build-$side.log" 2>&1); then
    stage "BUILD_${side}_PASS"
  else
    rc=$?
    category=UNKNOWN_BUILD_FAILURE
    if [ "$rc" = 124 ]; then category=TIMEOUT
    elif grep -Fq 'No key set vapidDetails.' "$W/build-$side.log"; then category=MISSING_SYNTHETIC_PUSH_CONFIG
    elif grep -Fq 'supabaseKey is required' "$W/build-$side.log"; then category=MISSING_SYNTHETIC_SERVER_CONFIG
    elif grep -Fq 'Failed to collect page data' "$W/build-$side.log"; then category=PAGE_DATA_COLLECTION
    elif grep -Fq 'Turbopack build failed' "$W/build-$side.log"; then category=BUNDLER_COMPILATION
    fi
    stage "BUILD_${side}_FAIL exit=$rc class=$category"
    exit "$rc"
  fi
  (cd "$W/$side"; \
   export SUPABASE_SERVICE_ROLE_KEY="$local_service_key" \
     NEXT_PUBLIC_VAPID_PUBLIC_KEY="$local_push_public" VAPID_PRIVATE_KEY="$local_push_private"; \
   exec node node_modules/next/dist/bin/next start -H 127.0.0.1 -p "$port" > "$W/serve-$side.log" 2>&1) &
  pids+=("$!")
  for _ in {1..20}; do if curl -fs --max-time 1 "http://127.0.0.1:$port/_rehearsal_build.json" >/dev/null; then break; fi; sleep .4; done
  if curl -fs --max-time 2 "http://127.0.0.1:$port/_rehearsal_build.json" >/dev/null; then
    stage "SERVE_${side}_READY"
  else
    stage "SERVE_${side}_FAIL class=LOOPBACK_NOT_READY"
    exit 1
  fi
done
unset local_service_key local_push_public local_push_private
stage BROWSER_REALTIME_AND_FIXTURE_ROLLBACK
timeout 180 node "$QA/public-app-cutover.mjs" "$private_cfg"
stage PASSED_SYNTHETIC_ONLY_NOT_OPERATIONAL_RELEASE
