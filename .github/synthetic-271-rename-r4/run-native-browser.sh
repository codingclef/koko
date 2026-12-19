#!/usr/bin/env bash
# KoKo #271 R4 list rename native browser fixture, stock private PID and network namespaces only.
set -Eeuo pipefail
umask 077
PATH=/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && $(id -u) != 0 && $(uname -m) == x86_64 ]]
[[ ${GITHUB_REPOSITORY:-} == codingclef/koko && ${GITHUB_EVENT_NAME:-} == push && ${GITHUB_RUN_ATTEMPT:-} == 1 ]]
[[ ${GITHUB_REF:-} == refs/heads/feature/qa-koko-271-rename-r4-name-save-a6d27c68 ]]
[[ ${KOKO_SYNTHETIC_OPERATOR_ACK:-} == reviewed-271-r4-name-save-synthetic-only && $# == 4 ]]
test -x /usr/bin/psql && (test -x /usr/bin/google-chrome || test -x /usr/bin/chromium)
payload=$(realpath "$1"); APP=$(realpath "$2"); NODEBIN=$(realpath "$3"); PYP="$4"
test -d "$APP" && test -x "$NODEBIN/node" && test -x "$PYP"
[[ $payload == "$RUNNER_TEMP/"* && $APP == "$RUNNER_TEMP/"* && $NODEBIN == "$RUNNER_TEMP/"* && $PYP == "$RUNNER_TEMP/"* ]]
work=$(mktemp -d "${RUNNER_TEMP:?}/q271.XXXXXXXX")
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
tar -xzf "$work/cli.tar.gz" -C "$work/bin" supabase
"$work/bin/supabase" --version > "$work/cli-version" 2>&1
grep -Eq '(^|[[:space:]])(v?3\.7\.0)($|[[:space:]])' "$work/cli-version"
cat >"$work/project/supabase/config.toml" <<'TOML'
project_id = "synthetic-271-r4-readonly-browser"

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
for file in native_contract.py controller.py audit.py fixture.sh historical.sql app-sources.json; do
  test -f "$payload/$file" && test ! -L "$payload/$file"
  cp -- "$payload/$file" "$work/$file"
done
env -i PATH="$PATH" python3 "$work/native_contract.py" --self-test
env -i PATH="$PATH" python3 "$work/audit.py" self-test
clean_env=(env -i "PATH=$PATH" "HOME=$work/localhome" "SUPABASE_HOME=$work/stack" DO_NOT_TRACK=1 SUPABASE_EXPERIMENTAL_STACK_ENABLED=1)
(
  cd "$work/project"
  timeout -k 5s 170s "${clean_env[@]}" "$work/bin/supabase" stack install --runtime native --output-format text > "$work/install.log" 2>&1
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
WORK=$1 PARENT_NS=$2 NONCE=$3 APP=$4 PYP=$5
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
    wait "$next_pid" >/dev/null 2>&1 || true
  fi
  rm -f -- "$WORK/stock.json" "$WORK/credentials"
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
python3 "$WORK/audit.py" inner-marker --baseline "$WORK/baseline.json" --marker "$WORK/inner.json" --pid "$$" --nonce "$NONCE"
printf 'PHASE STOCK_READY_WAIT_HOST_PORT_ATTESTATION\n'
for _ in $(seq 1 26); do
  if [[ -f $WORK/receipt.json ]]; then
    python3 "$WORK/audit.py" inner-verify --baseline "$WORK/baseline.json" --marker "$WORK/inner.json" --receipt "$WORK/receipt.json" --nonce "$NONCE"
    printf 'PHASE FIXTURE_ADMITTED_LOOPBACK_ZERO_PUBLISHED_PORTS\n'
    timeout -k 2s 30s "$PYP" "$WORK/native_contract.py" --stock-private-json "$WORK/stock.json" "$PARENT_NS" "$WORK/inner.json" "$NONCE" "$WORK/credentials"
    rm -f -- "$WORK/stock.json"
    source "$WORK/credentials"
    rm -f -- "$WORK/credentials"
    source "$WORK/fixture.sh"
    cd "$WORK"
    replay_fixture
    cd "$APP"
    prepare_next
    launch_next
    python3 "$WORK/audit.py" inner-marker --baseline "$WORK/baseline.json" --marker "$WORK/next.json" --pid "$$" --nonce "$NONCE"
    "$PYP" "$WORK/native_contract.py" --attest-next "$PARENT_NS" "$WORK/inner.json" "$WORK/next.json" "$NONCE"
    printf 'PHASE NEXT_READY_WAIT_SECOND_HOST_ATTESTATION\n'
    for _ in $(seq 1 28); do
      if [[ -f $WORK/next-receipt.json ]]; then
        python3 "$WORK/audit.py" inner-verify --baseline "$WORK/baseline.json" --marker "$WORK/next.json" --receipt "$WORK/next-receipt.json" --nonce "$NONCE"
        printf 'PHASE BROWSER_ADMITTED_EXACT_NEXT_LOOPBACK\n'
        export KOKO_QA_DB_MARKER=koko-271-rename-r4-a6d27c68 KOKO_QA_NEXT_ATTESTED=1
        if timeout -k 5s 180s "$PYP" -u "$WORK/controller.py"; then
          printf 'PHASE FULL_NATIVE_BROWSER_SCOPE_PASS\n'
        else
          status=$?
          case "$status" in
            42) printf 'PHASE CONTROLLER_REPORTED_BLOCKED\n' ;;
            124) printf 'PHASE CONTROLLER_SOFT_DEADLINE_180S\n' ;;
            137) printf 'PHASE CONTROLLER_HARD_KILL_AFTER_LIMIT\n' ;;
            *) printf 'PHASE CONTROLLER_EXIT_OTHER\n' ;;
          esac
          exit "$status"
        fi
        exit 0
      fi
      sleep 1
    done
    printf 'PHASE BROWSER_NOT_STARTED_SECOND_HOST_RECEIPT_MISSING\n'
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
timeout -k 8s 700s sudo -n unshare --net --pid --mount-proc --propagation private --fork --kill-child=KILL -- \
  /usr/bin/env -i PATH="$PATH" /usr/bin/bash -c '
    set -e
    ip link set lo up
    exec runuser -u "$1" -- env -i PATH="$6:$2" HOME="$3/localhome" SUPABASE_HOME="$3/stack" \
        DO_NOT_TRACK=1 SUPABASE_EXPERIMENTAL_STACK_ENABLED=1 bash "$3/isolated.sh" "$3" "$4" "$5" "$7" "$8"
  ' bash "$owner" "$PATH" "$work" "$parent_ns" "$nonce" "$NODEBIN" "$APP" "$PYP" &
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
  if [[ -f $work/inner.json ]]; then
    if timeout -k 1s 7s sudo -n env -i PATH="$PATH" /usr/bin/python3 "$work/audit.py" live-processes --marker "$work/boot.json" --pid "$nsjob" --nonce "$nonce" &&
      env -i PATH="$PATH" python3 "$work/audit.py" host-grant --baseline "$work/baseline.json" --marker "$work/inner.json" --receipt "$work/receipt.json" --nonce "$nonce"; then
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
browser_admitted=0
if [[ $admitted == 1 ]]; then
  for _ in $(seq 1 355); do
    if [[ -f $work/next.json ]]; then
      if timeout -k 1s 7s sudo -n env -i PATH="$PATH" /usr/bin/python3 "$work/audit.py" live-processes --marker "$work/boot.json" --pid "$nsjob" --nonce "$nonce" &&
        env -i PATH="$PATH" python3 "$work/audit.py" host-grant --baseline "$work/baseline.json" --marker "$work/next.json" --receipt "$work/next-receipt.json" --nonce "$nonce"; then
        browser_admitted=1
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
native_exit=0
wait "$nsjob" || native_exit=$?
nsjob=
if verify_scope_stopped; then scope_verified=1; else exit 42; fi
env -i PATH="$PATH" python3 "$work/audit.py" host-post --baseline "$work/baseline.json"
printf 'PHASE HOST_POST_NO_PUBLICATION\n'
[[ $admitted == 1 && $browser_admitted == 1 && $native_exit == 0 ]] || exit 42
printf 'PHASE FULL_BROWSER_CHECK_SCOPE_CLOSED\n'
