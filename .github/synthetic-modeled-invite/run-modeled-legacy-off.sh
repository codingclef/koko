#!/usr/bin/env bash
# Modeled public prehistory #274 legacy/default-OFF native route fixture. Only reviewed isolated use.
# Node.js v20.20.2 is EOL; retained only to reproduce the historical fixture in this disposable job.
set -Eeuo pipefail
umask 077
PATH=/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && $(id -u) != 0 && $(uname -m) == x86_64 ]]
[[ ${GITHUB_REPOSITORY:-} == codingclef/koko && ${GITHUB_EVENT_NAME:-} == push && ${GITHUB_RUN_ATTEMPT:-} == 1 ]]
[[ ${GITHUB_REF:-} == refs/heads/feature/qa-koko-274-legacy-fixed-offline-447efb21 ]]
[[ ${KOKO_SYNTHETIC_OPERATOR_ACK:-} == reviewed-modeled-history-legacy-off-only && $# == 2 ]]
test -x /usr/bin/psql && test -x /usr/bin/git
payload=$(realpath "$1"); CASE="$2"
[[ $CASE == legacy ]]
[[ $payload == "$RUNNER_TEMP/"* ]]
work=$(mktemp -d "${RUNNER_TEMP:?}/modeled-koko-auth.XXXXXXXX")
APP="$work/app"
NODEBIN="$work/node/bin"
owner=$(id -un); nsjob=; scope_started=0; scope_verified=0; nonce=
cleanup() {
  local rc=$?
  trap - EXIT
  if [[ -n $nsjob ]]; then
    # Only signal our direct, still-registered timeout job. Never signal a PID
    # found in procfs, a process group, Docker, or a name/pattern.
    if [[ "$(jobs -pr)" == "$nsjob" ]]; then kill -TERM "$nsjob" 2>/dev/null || true; fi
    wait "$nsjob" >/dev/null 2>&1 || true
    nsjob=
  fi
  if [[ $scope_started == 1 && $scope_verified == 0 ]]; then
    if [[ -s $work/boot.json ]] && verify_scope_stopped; then
      scope_verified=1
    else
      printf 'PHASE SCOPED_TEARDOWN_UNVERIFIED_REQUIRE_RUNNER_DISCARD_READBACK\n'
      rc=42
    fi
  fi
  rm -rf -- "$work"
  exit "$rc"
}
verify_scope_stopped() {
  # Read only exact launched PID/net namespace membership. The audit cannot
  # kill tasks; kill-child/PID namespace handles termination.
  for _ in $(seq 1 8); do
    if timeout -k 1s 2s sudo -n env -i PATH="$PATH" /usr/bin/python3 "$work/audit.py" no-scoped-processes --marker "$work/boot.json" --nonce "$nonce" >"$work/scope-stop.log" 2>&1; then
      printf 'PHASE SCOPED_PID_AND_NET_NAMESPACE_ZERO_PROCESSES\n'
      return 0
    fi
    sleep 1
  done
  return 42
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP
printf 'PHASE PREPARE_OFFICIAL_BEGIN\n'
mkdir -m 700 -p "$work"/{project/supabase,localhome,stack,bin}
curl --proto '=https' --proto-redir '=https' --tlsv1.2 --fail --location --silent --show-error --max-time 55 \
   https://github.com/supabase/cli/releases/download/v3.7.0/supabase_3.7.0_linux_amd64.tar.gz -o "$work/cli.tar.gz"
printf '%s  %s\n' d2e87eaf79f96dce47c3fbfb116e0e83afdd8d4bc8c5ef83261d4eb074e6b3c1 "$work/cli.tar.gz" | sha256sum --check --strict --status
[[ $(stat -c %s -- "$work/cli.tar.gz") == 66414464 ]]
tar -xzf "$work/cli.tar.gz" -C "$work/bin" supabase
env -i PATH="$PATH" HOME="$work/localhome" SUPABASE_HOME="$work/stack" DO_NOT_TRACK=1 "$work/bin/supabase" --version > "$work/cli-version" 2>&1
grep -Eq '(^|[[:space:]])(v?3\.7\.0)($|[[:space:]])' "$work/cli-version"
cat >"$work/project/supabase/config.toml" <<'TOML'
project_id = "synthetic-modeled-legacy-off"

[experimental.stack]
enabled = true

[api]
enabled = true
port = 54321

[db]
port = 54322
major_version = 17

[db.seed]
enabled = false

[storage]
enabled = true
file_size_limit = "50MiB"

[local.services]
default = { version = "bundled" }
TOML
for file in stage.py sterile-prewarm.py auth_harness.py second_receipt.py audit.py historical.sql inventory.json fixed-registry.py offline-install.py private-v2-actual-cli.py stock-intake.py; do
  test -f "$payload/$file" && test ! -L "$payload/$file"
  install -m 0600 -- "$payload/$file" "$work/$file"
done
(
  cd "$work"
  sha256sum --check --strict --status <<'MODELED_PINS'
8307fb519c1d97b2cba803eccfd471772cf419884e33d7916975ac7020181101  stage.py
d812ee5dcf37674f974099a445b743addcf6526e7dd7459066bee679307a2b03  sterile-prewarm.py
5479702b5aca459d84c2a83e56b458c1cbacb201c7c8cc1a2142eb37bc8d8144  auth_harness.py
1c32fbf69b96427d37d7aa6d36d78def80e974762ef2ca160b2946d922e79a3f  second_receipt.py
407c9a8b9bb07621e953e0a1acb3d0ec497de1e64ef6d5c6211d7785d58a6068  audit.py
6ba02a1e48d1fc906c81c20ba3fa3b799bf4512981339608daeedf7059654655  historical.sql
c495c301ee9c7ae443bfef973ab2014e4a37022ea37596e3402c9bba2e7c6914  inventory.json
7abcfba264a914de406fa3043b82fecb9b65d9f47fe56d1fc30def455fbb643c  fixed-registry.py
f51baca54da7e959a81d5a6d39eaafcba09e2912f039363885be62e1084c3b09  offline-install.py
ba3edeb7d8233afe9c2c28371cbe9a773b5720a8b181eccba261604b660f40f7  private-v2-actual-cli.py
b083a229d282bbad339c4dc0406388628e40490ac42ed94b5116c1302a588d5d  stock-intake.py
MODELED_PINS
)
# Explicit immutable Node archive and sterile source. The first Node execution is
# below BOTH archive SHA-256 and exact tar member-byte readback checks.
mkdir -m 700 -p "$work/node" "$work/app" "$work/git-depot" "$work/prewarm-home" "$work/cache"
env -i PATH=/usr/bin:/bin HOME="$work/prewarm-home" /usr/bin/curl --proto '=https' --tlsv1.2 --fail --silent --show-error --max-time 50 \
  https://nodejs.org/dist/v20.20.2/node-v20.20.2-linux-x64.tar.xz -o "$work/node.tar.xz"
printf '%s  %s\n' df770b2a6f130ed8627c9782c988fda9669fa23898329a61a871e32f965e007d "$work/node.tar.xz" | /usr/bin/sha256sum --check --strict --status
archive_root=node-v20.20.2-linux-x64
node_hash=$(timeout -k 3s 45s /usr/bin/tar -xJOf "$work/node.tar.xz" "$archive_root/bin/node" | /usr/bin/sha256sum | cut -d' ' -f1)
npm_hash=$(timeout -k 3s 45s /usr/bin/tar -xJOf "$work/node.tar.xz" "$archive_root/lib/node_modules/npm/bin/npm-cli.js" | /usr/bin/sha256sum | cut -d' ' -f1)
timeout -k 3s 65s /usr/bin/tar -xJf "$work/node.tar.xz" -C "$work/node" --strip-components=1 --no-same-owner --no-same-permissions
node="$NODEBIN/node"
npm_cli="$work/node/lib/node_modules/npm/bin/npm-cli.js"
[[ $node_hash =~ ^[a-f0-9]{64}$ && $npm_hash =~ ^[a-f0-9]{64}$ && -f $node && ! -L $node && -x $node && -f $npm_cli && ! -L $npm_cli ]]
printf '%s  %s\n%s  %s\n' "$node_hash" "$node" "$npm_hash" "$npm_cli" | /usr/bin/sha256sum --check --strict --status
printf '{"node":"%s","npm_cli":"%s"}\n' "$node_hash" "$npm_hash" > "$work/verified-node-files.json"
node_version=$(env -i PATH=/usr/bin:/bin HOME="$work/prewarm-home" "$node" --version)
[[ $node_version == v20.20.2 ]]
printf 'PHASE VERIFIED_OFFICIAL_NODE_ARCHIVE_AND_EXACT_BINARY_BEFORE_EXEC\n'
# Only a clean public Git depot populated here, then the pinned tree archive;
# no caller-supplied checkout, git worktree config, node_modules, dotenv or profile.
clean_git=(env -i PATH=/usr/bin:/bin HOME="$work/prewarm-home" GIT_CONFIG_NOSYSTEM=1
   GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0 /usr/bin/git --git-dir="$work/git-depot"
   -c credential.helper= -c core.hooksPath=/dev/null -c http.followRedirects=false)
"${clean_git[@]}" init --bare -q
app_commit=447efb2159b586c11ba9a932de5da64802229bee
app_tree=867df89d5c29db188e4e241baaa5198e46a9fe8d
timeout -k 3s 35s "${clean_git[@]}" fetch --quiet --depth=1 --no-tags --no-recurse-submodules https://github.com/codingclef/koko.git "$app_commit"
[[ $("${clean_git[@]}" rev-parse FETCH_HEAD) == "$app_commit" && $("${clean_git[@]}" rev-parse "$app_commit^{tree}") == "$app_tree" ]]
"${clean_git[@]}" ls-tree -rz "$app_tree" > "$work/app-tree.z"
"${clean_git[@]}" archive --format=tar "$app_commit" > "$work/app.tar"
/usr/bin/python3 -B "$work/sterile-prewarm.py" --app "$APP" --inventory "$work/app-tree.z" --archive "$work/app.tar" --phase extract
/usr/bin/python3 -B "$work/sterile-prewarm.py" --app "$APP" --inventory "$work/app-tree.z" --phase verify
# npm v10.8.2 requires distinct source paths for user and global configs.
# Both here are private, empty fixtures, not external profiles; keep the pinned
# lock, lifecycle prohibition and fresh isolated cache.
user_config="$work/npm-profile/user.npmrc"
global_config="$work/npm-profile/global.npmrc"
if (
  # Bash disables errexit inside an if condition: each prepare step is gated.
  mkdir -m 700 "$work/npm-profile" || exit 42
  install -m 0600 -- /dev/null "$user_config" || exit 42
  install -m 0600 -- /dev/null "$global_config" || exit 42
  for f in "$user_config" "$global_config"; do
    [[ -f $f && ! -L $f && ! -s $f && $(stat -c '%u:%a' -- "$f") == "$(id -u):600" ]] || exit 42
  done
  user_inode=$(stat -c '%d:%i' -- "$user_config") || exit 42
  global_inode=$(stat -c '%d:%i' -- "$global_config") || exit 42
  [[ $user_inode != "$global_inode" ]]
) >/dev/null 2>&1; then
  :
else
  printf 'BLOCKED: NPM_CONFIG_PRIVATE_PROFILE_SETUP_UNVERIFIED\n'
  exit 42
fi
npm_env=(env -i PATH="$NODEBIN:/usr/bin:/bin" HOME="$work/prewarm-home"
  npm_config_registry=https://registry.npmjs.org/ "npm_config_userconfig=$user_config"
  "npm_config_globalconfig=$global_config" "npm_config_cache=$work/cache"
  npm_config_audit=false npm_config_fund=false npm_config_ignore_scripts=true
  npm_config_logs_max=0 npm_config_update_notifier=false npm_config_progress=false npm_config_loglevel=error)
npm_failure_class() {
  # Raw npm output stays in a private runner tmp file and is never copied,
  # attached or printed. Emit exactly one fixed category.
  local lane="$1" rc="$2" capture="$3" reason
  reason=$(/usr/bin/python3 -B - "$rc" "$capture" 2>/dev/null <<'NPM_FAILURE'
import os,re,stat,sys
try:
    code=int(sys.argv[1])
    with os.fdopen(os.open(sys.argv[2],os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC|os.O_NONBLOCK),'rb') as f:
        st=os.fstat(f.fileno())
        if not stat.S_ISREG(st.st_mode) or st.st_uid!=os.geteuid() or stat.S_IMODE(st.st_mode)!=0o600:
            raise ValueError()
        raw=f.read(65536)
        if st.st_size>65536:
            f.seek(max(65536,st.st_size-65536))
            raw+=b'\n'+f.read(65536)
except (OSError,TypeError,ValueError):
    code=-1
    raw=b''
def category(code,raw):
    if code==124:return 'TIME_BUDGET'
    if code in (137,143):return 'PROCESS_TERMINATED'
    if code==-1:return 'NO_TRUSTED_CAPTURE'
    if re.search(br'double-loading config .* as "global", previously loaded as "user"',raw,re.I):
        return 'DUPLICATE_CONFIG_SOURCE'
    if re.search(br'(?i)\b(?:EBADENGINE|EUNSUPPORTEDPLATFORM|EBADPLATFORM)\b',raw):
        return 'ENGINE_OR_PLATFORM'
    if re.search(br'(?i)\b(?:EINTEGRITY|EINTEGRITYVERIFY|Z_DATA_ERROR|TAR_BAD_ARCHIVE)\b',raw):
        return 'PACKAGE_INTEGRITY'
    if re.search(br'(?i)\b(?:EAI_AGAIN|ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENETUNREACH)\b',raw):
        return 'REGISTRY_NETWORK'
    if re.search(br'(?i)\b(?:UNABLE_TO_VERIFY_LEAF_SIGNATURE|SELF_SIGNED_CERT_IN_CHAIN|CERT_HAS_EXPIRED|ERR_TLS_CERT_ALTNAME_INVALID)\b',raw):
        return 'REGISTRY_TLS'
    if re.search(br'(?i)\b(?:E401|E403|ENEEDAUTH)\b',raw):
        return 'REGISTRY_AUTHORIZATION'
    if re.search(br'(?i)\b(?:EDQUOT|ENOSPC|EROFS|EACCES|EPERM)\b',raw):
        return 'CACHE_STORAGE_OR_PERMISSIONS'
    if re.search(br'(?i)\b(?:ERESOLVE|ETARGET|EOVERRIDE)\b',raw):
        return 'DEPENDENCY_RESOLUTION'
    if re.search(br'(?i)package\.json and .*package-lock\.json.*(?:in sync|sync)',raw):
        return 'MANIFEST_LOCK_MISMATCH'
    return 'UNCLASSIFIED'
print(category(code,raw))
NPM_FAILURE
  ) || reason=NO_TRUSTED_CAPTURE
  case "$reason" in
    TIME_BUDGET|PROCESS_TERMINATED|NO_TRUSTED_CAPTURE|DUPLICATE_CONFIG_SOURCE|ENGINE_OR_PLATFORM|PACKAGE_INTEGRITY|REGISTRY_NETWORK|REGISTRY_TLS|REGISTRY_AUTHORIZATION|CACHE_STORAGE_OR_PERMISSIONS|DEPENDENCY_RESOLUTION|MANIFEST_LOCK_MISMATCH|UNCLASSIFIED) ;;
    *) reason=UNCLASSIFIED ;;
  esac
  case "$lane" in CONFIG|INSTALL) ;; *) lane=UNKNOWN ;; esac
  printf 'BLOCKED: NPM_%s_%s\n' "$lane" "$reason"
}
# Probe initialization with the same verified binary, cli and exact sterile
# profiles used by dependency population. --version performs no package fetch.
if (
  cd "$APP" >/dev/null 2>&1 || exit 42
  [[ "$(pwd -P 2>/dev/null)" == "$APP" ]] || exit 42
  timeout -k 2s 9s "${npm_env[@]}" "$node" "$npm_cli" --version >"$work/npm-config-check.log" 2>&1
); then
  if ! { [[ $(< "$work/npm-config-check.log") == 10.8.2 ]]; } 2>/dev/null; then
    printf 'BLOCKED: NPM_CONFIG_HISTORICAL_VERSION_MISMATCH\n'
    exit 42
  fi
  printf 'PHASE NPM_PRIVATE_DISTINCT_EMPTY_CONFIGS_VERIFIED\n'
else
  npm_rc=$?
  if [[ -f $work/npm-config-check.log ]]; then
    npm_failure_class CONFIG "$npm_rc" "$work/npm-config-check.log"
  else
    printf 'BLOCKED: NPM_CONFIG_NO_VERIFIED_WORKDIR_OR_CAPTURE\n'
  fi
  exit 42
fi
env -i PATH=/usr/bin:/bin HOME="$work/prewarm-home" timeout -k 3s 510s /usr/bin/python3 -I -B "$work/fixed-registry.py" "$work"
env -i PATH=/usr/bin:/bin HOME="$work/prewarm-home" timeout -k 3s 280s /usr/bin/python3 -I -B "$work/offline-install.py" "$work"
/usr/bin/python3 -I -B "$work/private-v2-actual-cli.py" --app "$APP" --inventory "$work/app-tree.z" --cache "$work/cache" --phase post-npm
printf 'PHASE FRESH_PINNED_APP_AND_OFFICIAL_NPM_ARTIFACTS_ONLY\n'
env -i PATH="$PATH" /usr/bin/python3 -B "$work/audit.py" self-test
clean_env=(env -i "PATH=$PATH" "HOME=$work/localhome" "SUPABASE_HOME=$work/stack" DO_NOT_TRACK=1 SUPABASE_EXPERIMENTAL_STACK_ENABLED=1)
(
  cd "$work/project"
  timeout -k 5s 170s "${clean_env[@]}" "$work/bin/supabase" stack install --runtime native --output-format text > "$work/install.log" 2>&1
  env -i PATH=/usr/bin:/bin /usr/bin/python3 -I -B "$work/stock-intake.py" "$work"
  test -s "$work/project/supabase/supabase.lock"
  sha256sum "$work/project/supabase/supabase.lock" | awk '{print $1}' > "$work/locked.sha"
)
printf 'PHASE PREPARE_OFFICIAL_OK\n'
# The official prefetch only warmed native archives. Baseline before creating the scoped runtime.
env -i PATH="$PATH" python3 "$work/audit.py" host-baseline --baseline "$work/baseline.json"
parent_ns=$(stat -Lc '%i' /proc/self/ns/net)
nonce=$(openssl rand -hex 16)
cat >"$work/isolated.sh" <<'INNER'
#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
WORK=$1 PARENT_NS=$2 NONCE=$3 APP=$4 CASE=$5 SCOPE_DEADLINE_NS=$6
PYP=/usr/bin/python3
export GITHUB_ACTIONS=true RUNNER_ENVIRONMENT=github-hosted
export TMPDIR="$WORK/private-tmp" KOKO_QA_PRIVATE_TMP="$WORK/private-tmp"
mkdir -m 700 -p "$TMPDIR"
export TZ=Asia/Tokyo NEXT_TELEMETRY_DISABLED=1 PIP_NO_INDEX=1
next_pid=
cd "$WORK/project"
CLI="$WORK/bin/supabase"
stop() {
  local rc=$?
  trap - EXIT
  if [[ -n $next_pid && "$(jobs -pr)" == "$next_pid" ]]; then
    kill -TERM "$next_pid" 2>/dev/null || true
    for _ in $(seq 1 6); do
      if ! kill -0 "$next_pid" 2>/dev/null; then break; fi
      sleep 1
    done
    if kill -0 "$next_pid" 2>/dev/null; then
      # Do not wait indefinitely or signal any other job. Namespace cleanup
      # remains the isolation fallback, and this case cannot pass.
      printf 'PHASE NEXT_CHILD_STOP_UNVERIFIED\n'
      rc=42
    else
      wait "$next_pid" >/dev/null 2>&1 || true
    fi
  fi
  rm -f -- "$WORK/stock.json" "$WORK/auth-fixture.json" "$WORK/vapid.json"
  cd "$WORK/project"
  if timeout -k 2s 14s "$CLI" stack stop > "$WORK/stop.log" 2>&1; then
    printf 'PHASE STOCK_STOP_OK\n'
  else
    printf 'PHASE STOCK_STOP_UNVERIFIED\n'; rc=42
  fi
  exit "$rc"
}
python3 "$WORK/audit.py" boot-marker --baseline "$WORK/baseline.json" --marker "$WORK/boot.json" --pid "$$" --nonce "$NONCE"
printf 'PHASE SCOPED_PID_AND_NET_NAMESPACE_WAIT_ANCESTRY\n'
boot_checked=0
for _ in $(seq 1 18); do
  if [[ -f $WORK/boot-receipt.json ]]; then
    python3 "$WORK/audit.py" boot-verify --baseline "$WORK/baseline.json" --marker "$WORK/boot.json" --receipt "$WORK/boot-receipt.json" --nonce "$NONCE"
    boot_checked=1
    break
  fi
  sleep 1
done
[[ $boot_checked == 1 ]] || { printf 'PHASE STOCK_NOT_STARTED_SCOPE_RECEIPT_MISSING\n'; exit 42; }
trap stop EXIT
printf 'PHASE STOCK_NATIVE_BEGIN\n'
timeout -k 5s 115s "$CLI" stack start --frozen --runtime native --eager --output-format text > "$WORK/start.log" 2>&1
[[ "$(sha256sum "$WORK/project/supabase/supabase.lock" | awk '{print $1}')" == "$(cat "$WORK/locked.sha")" ]]
timeout -k 2s 9s "$CLI" stack status --env --output-format json > "$WORK/stock.json" 2>"$WORK/status.log"
chmod 600 "$WORK/stock.json"
python3 "$WORK/audit.py" inner-marker --baseline "$WORK/baseline.json" --marker "$WORK/stock-inner.json" --pid "$$" --nonce "$NONCE"
printf 'PHASE STOCK_READY_WAIT_HOST_PORT_ATTESTATION\n'
for _ in $(seq 1 26); do
  if [[ -f $WORK/stock-receipt.json ]]; then
    python3 "$WORK/audit.py" inner-verify --baseline "$WORK/baseline.json" --marker "$WORK/stock-inner.json" --receipt "$WORK/stock-receipt.json" --nonce "$NONCE"
    printf 'PHASE FIXTURE_ADMITTED_LOOPBACK_ZERO_PUBLISHED_PORTS\n'
    flags=(--work "$WORK" --app "$APP" --nonce "$NONCE" --parent-netns "$PARENT_NS" --ack reviewed-modeled-history-legacy-off-only --case "$CASE")
    timeout -k 5s 310s "$PYP" -B "$WORK/stage.py" "${flags[@]}" --phase replay-build
    "$PYP" -B "$WORK/stage.py" "${flags[@]}" --phase serve >"$WORK/next-start.log" 2>&1 &
    next_pid=$!
    ready=0
    for _ in $(seq 1 32); do
      if /usr/bin/curl --noproxy '*' --silent --fail --max-time 2 http://127.0.0.1:3300/calendar > /dev/null; then ready=1; break; fi
      kill -0 "$next_pid" 2>/dev/null || break
      sleep 1
    done
    [[ $ready == 1 ]] || exit 42
    "$PYP" -B "$WORK/audit.py" inner-marker --baseline "$WORK/baseline.json" --marker "$WORK/inner.json" --pid "$$" --nonce "$NONCE"
    printf 'PHASE MODELED_NEXT_WAIT_SECOND_HOST_ATTESTATION\n'
    for _ in $(seq 1 25); do
      if [[ -f $WORK/receipt.json ]]; then
        # 55s seed + 3s kill, up to 18s refresh controls, 90s test + 4s kill,
        # 14s stop + 2s kill plus bounded cleanup/clock margin.
        "$PYP" -B - "$SCOPE_DEADLINE_NS" <<'RESERVE'
import sys,time
raise SystemExit(0 if 200_000_000_000 <= int(sys.argv[1])-time.monotonic_ns() <= 271_000_000_000 else 42)
RESERVE
        timeout -k 3s 55s "$PYP" -B "$WORK/stage.py" "${flags[@]}" --phase seed
        : >"$WORK/case-ready"
        for _ in $(seq 1 14); do
          if [[ -f $WORK/refresh-receipt.json ]]; then
            mv -- "$WORK/refresh-receipt.json" "$WORK/receipt.json"
            "$PYP" -B "$WORK/second_receipt.py" --work "$WORK" --nonce "$NONCE" --parent-netns "$PARENT_NS"
            timeout -k 4s 90s "$PYP" -B "$WORK/auth_harness.py" --work "$WORK" --nonce "$NONCE" \
              --parent-netns "$PARENT_NS" --ack reviewed-koko-274-auth-stage-only --case "$CASE"
            printf 'PHASE MODELED_LEGACY_OR_DEFAULT_OFF_PATH_PASS\n'
            exit 0
          fi
          sleep 1
        done
        printf 'PHASE MODELED_TEST_NOT_STARTED_FRESH_APP_RECEIPT_MISSING\n'
        exit 42
      fi
      sleep 1
    done
    printf 'PHASE MODELED_SEED_NOT_STARTED_SECOND_HOST_RECEIPT_MISSING\n'
    exit 42
  fi
  sleep 1
done
printf 'PHASE FIXTURE_NOT_STARTED_HOST_RECEIPT_MISSING\n'
exit 42
INNER
chmod 700 "$work/isolated.sh"
# Parent remains on the official standard GitHub job network. All test services
# are in a separate network namespace and run non-root with no inherited environment.
# A second wall-clock supervisor covers namespace start, test AND independent zero-PID and zero-port checks.
# No claim of a successful result if the supervisor times out or final admission is late.
declare -f verify_scope_stopped > "$work/native-host.sh"
cat >> "$work/native-host.sh" <<'HOST_ONLY'
set -Eeuo pipefail
umask 077
work=$1; owner=$2; parent_ns=$3; nonce=$4; NODEBIN=$5; APP=$6; CASE=$7; RUNNER_TEMP=$8; scope_deadline_ns=$9
nsjob=
host_exit() {
  local rc=$?
  trap - EXIT
  if [[ -n $nsjob && "$(jobs -pr)" == "$nsjob" ]]; then kill -TERM "$nsjob" 2>/dev/null || true; wait "$nsjob" 2>/dev/null || true; fi
  exit "$rc"
}
trap host_exit EXIT
trap 'exit 143' TERM
timeout -k 2s 268s sudo -n unshare --net --pid --mount-proc --propagation private --fork --kill-child=KILL -- \
  /usr/bin/env -i PATH="$PATH" /usr/bin/bash -c '
    set -e
    ip link set lo up
    exec runuser -u "$1" -- env -i PATH="$6:$2" HOME="$3/localhome" SUPABASE_HOME="$3/stack" \
        DO_NOT_TRACK=1 SUPABASE_EXPERIMENTAL_STACK_ENABLED=1 RUNNER_TEMP="${10}" bash "$3/isolated.sh" "$3" "$4" "$5" "$7" "$8" "$9"
  ' bash "$owner" "$PATH" "$work" "$parent_ns" "$nonce" "$NODEBIN" "$APP" "$CASE" "$scope_deadline_ns" "$RUNNER_TEMP" &
nsjob=$!
scope_started=1
boot_admitted=0
for _ in $(seq 1 15); do
  if [[ -f $work/boot.json ]]; then
    if timeout -k 1s 7s sudo -n env -i PATH="$PATH" /usr/bin/python3 "$work/audit.py" boot-authorize --marker "$work/boot.json" --pid "$nsjob" --nonce "$nonce" >"$work/boot-receipt.tmp"; then
      mv -- "$work/boot-receipt.tmp" "$work/boot-receipt.json"
      boot_admitted=1
      printf 'PHASE SCOPED_PID_AND_NET_NAMESPACE_CONFIRMED\n'
    fi
    break
  fi
  if ! kill -0 "$nsjob" 2>/dev/null; then break; fi
  sleep 1
done
if [[ $boot_admitted != 1 ]]; then
  printf 'PHASE STOCK_NOT_ADMITTED\n'
  exit 42
fi
admitted=0
for _ in $(seq 1 145); do
  if [[ -f $work/stock-inner.json ]]; then
    if timeout -k 1s 7s sudo -n env -i PATH="$PATH" /usr/bin/python3 "$work/audit.py" live-processes --marker "$work/boot.json" --pid "$nsjob" --nonce "$nonce" &&
      env -i PATH="$PATH" python3 "$work/audit.py" host-grant --baseline "$work/baseline.json" --marker "$work/stock-inner.json" --receipt "$work/stock-receipt.json" --nonce "$nonce"; then
      admitted=1
      printf 'PHASE HOST_LISTENERS_UNCHANGED_AND_NO_DOCKER_PUBLICATIONS\n'
    else
      printf 'PHASE HOST_PUBLICATION_GATE_BLOCKED\n'
    fi
    break
  fi
  if ! kill -0 "$nsjob" 2>/dev/null; then break; fi
  sleep 1
done
app_admitted=0
if [[ $admitted == 1 ]]; then
  for _ in $(seq 1 355); do
    if [[ -f $work/inner.json ]]; then
      if timeout -k 1s 7s sudo -n env -i PATH="$PATH" /usr/bin/python3 "$work/audit.py" live-processes --marker "$work/boot.json" --pid "$nsjob" --nonce "$nonce" &&
        env -i PATH="$PATH" python3 "$work/audit.py" host-grant --baseline "$work/baseline.json" --marker "$work/inner.json" --receipt "$work/receipt.json" --nonce "$nonce"; then
        app_admitted=1
        printf 'PHASE SECOND_HOST_LISTENERS_UNCHANGED_NO_DOCKER_PUBLICATIONS\n'
      else
        printf 'PHASE SECOND_HOST_SCOPE_GATE_BLOCKED\n'
      fi
      break
    fi
    if ! kill -0 "$nsjob" 2>/dev/null; then break; fi
    sleep 1
  done
fi
case_admitted=0
if [[ $app_admitted == 1 ]]; then
  for _ in $(seq 1 60); do
    if [[ -f $work/case-ready ]]; then
      if timeout -k 1s 7s sudo -n env -i PATH="$PATH" /usr/bin/python3 "$work/audit.py" live-processes --marker "$work/boot.json" --pid "$nsjob" --nonce "$nonce" &&
         env -i PATH="$PATH" python3 "$work/audit.py" host-grant --baseline "$work/baseline.json" --marker "$work/inner.json" --receipt "$work/refresh-receipt.json" --nonce "$nonce"; then
        case_admitted=1
      fi
      break
    fi
    if ! kill -0 "$nsjob" 2>/dev/null; then break; fi
    sleep 1
  done
fi
native_exit=0
wait "$nsjob" || native_exit=$?
nsjob=
if verify_scope_stopped; then scope_verified=1; else exit 42; fi
env -i PATH="$PATH" python3 "$work/audit.py" host-post --baseline "$work/baseline.json"
printf 'PHASE HOST_POST_NO_PUBLICATION\n'
[[ $admitted == 1 && $app_admitted == 1 && $case_admitted == 1 && $native_exit == 0 ]] || exit 42
printf 'PHASE MODELED_ROUTE_CHECK_SCOPE_CLOSED\n'
HOST_ONLY
tick=$(/usr/bin/python3 -I -B -c 'import time; print(time.monotonic_ns())')
scope_deadline_ns=$((tick + 270000000000))
scope_started=1
timeout -k 2s 296s env -i PATH="$PATH" /bin/bash "$work/native-host.sh" "$work" "$owner" "$parent_ns" "$nonce" "$NODEBIN" "$APP" "$CASE" "$RUNNER_TEMP" "$scope_deadline_ns"
# Only the supervised coordinator returns success after verifying no processes and no host publications.
now=$(/usr/bin/python3 -I -B -c 'import time; print(time.monotonic_ns())')
[[ $((now - tick)) -le 300000000000 ]] || exit 42
scope_verified=1
printf 'PHASE LEGACY_AUTH_FIRST_READ_AND_TEARDOWN_WITHIN_300S\n'
