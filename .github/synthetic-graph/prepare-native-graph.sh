#!/usr/bin/env bash
# Fresh stock native only for an abstract graph concurrency fixture; no app/runtime deployment.
set -Eeuo pipefail
umask 077
PATH=/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && $(id -u) != 0 && $(uname -m) == x86_64 ]]
[[ ${GITHUB_REPOSITORY:-} == codingclef/koko && ${GITHUB_EVENT_NAME:-} == push && ${GITHUB_RUN_ATTEMPT:-} == 1 ]]
[[ ${GITHUB_REF:-} == refs/heads/feature/qa-native-graph-layout-a6d27c68 ]]
[[ ${KOKO_SYNTHETIC_OPERATOR_ACK:-} == reviewed-isolated-graph-only && $# == 3 && -f $1 && -f $2 && -f $3 ]]
test -x /usr/bin/psql
# Containment tool output is private; all public runtime receipts are fixed phase strings.
probe=$(realpath "$1"); audit=$(realpath "$2"); model=$(realpath "$3")
printf '%s  %s\n' '69ed97f52e8a7d914ac3b331ba19bdc2b6da3766c28351e2195ddcea787e93cb' "$probe" '407c9a8b9bb07621e953e0a1acb3d0ec497de1e64ef6d5c6211d7785d58a6068' "$audit" '3e7d4f2ccd0a56b14a5f4ed7119ac5c9e439f9fc5066b88f1c24f32aa8fbde44' "$model" | sha256sum --check --strict --status
work=$(mktemp -d "${RUNNER_TEMP:?}/stock-native-graph.XXXXXXXX" 2>/dev/null) || { printf 'PHASE PRIVATE_WORKSPACE_UNAVAILABLE\n'; exit 42; }
exec 2>>"$work/carrier.stderr"
owner=$(id -un); nsjob=; scope_started=0; scope_verified=0; host_probe_done=0; nonce=
cleanup() {
  local rc=$?
  trap - EXIT
  if [[ -n $nsjob ]]; then
    # Only signal our direct, still-registered timeout job. Never signal a PID
    # found in procfs, a process group, Docker, or a name/pattern.
    if [[ "$(jobs -pr)" == "$nsjob" ]]; then kill -TERM "$nsjob" 2>>"$work/control.stderr" || true; fi
    wait "$nsjob" >>"$work/control.log" 2>&1 || true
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
  if [[ $scope_started == 1 && $host_probe_done == 0 ]]; then
    host_probe_done=1
    if timeout -k 2s 9s env -i PATH="$PATH" python3 "$work/audit.py" host-post --baseline "$work/baseline.json" >"$work/host-post.log" 2>&1; then
      printf 'PHASE HOST_POST_NO_PUBLICATION\n'
    else
      printf 'PHASE HOST_POST_UNVERIFIED_REQUIRE_RUNNER_DISCARD_READBACK\n'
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
mkdir -m 700 -p "$work"/{project/supabase,localhome,psql-home,stack,bin}
curl --proto '=https' --proto-redir '=https' --tlsv1.2 --fail --location --silent --show-error --max-time 55 \
   https://github.com/supabase/cli/releases/download/v3.7.0/supabase_3.7.0_linux_amd64.tar.gz -o "$work/cli.tar.gz" 2>"$work/cli-fetch.log"
printf '%s  %s\n' d2e87eaf79f96dce47c3fbfb116e0e83afdd8d4bc8c5ef83261d4eb074e6b3c1 "$work/cli.tar.gz" | sha256sum --check --strict --status
tar -xzf "$work/cli.tar.gz" -C "$work/bin" supabase
"$work/bin/supabase" --version > "$work/cli-version" 2>&1
grep -Eq '(^|[[:space:]])(v?3\.7\.0)($|[[:space:]])' "$work/cli-version"
cat >"$work/project/supabase/config.toml" <<'TOML'
project_id = "synthetic-stock-graph-lease"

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
install -m 0600 -- "$probe" "$work/native-psql.py"
install -m 0600 -- "$audit" "$work/audit.py"
install -m 0600 -- "$model" "$work/graph-model.sql"
env -i PATH="$PATH" python3 "$work/audit.py" self-test >"$work/audit-self-test.stdout" 2>"$work/audit-self-test.stderr" || { printf 'PHASE AUDIT_SELF_TEST_BLOCKED\n'; exit 42; }
printf 'PHASE AUDIT_SELF_TEST_PASS\n'
clean_env=(env -i "PATH=$PATH" "HOME=$work/localhome" "SUPABASE_HOME=$work/stack" SUPABASE_EXPERIMENTAL_STACK_ENABLED=1)
(
  cd "$work/project"
  timeout -k 5s 170s "${clean_env[@]}" "$work/bin/supabase" stack install --runtime native --output-format text > "$work/install.log" 2>&1
  test -s "$work/project/supabase/supabase.lock"
  sha256sum "$work/project/supabase/supabase.lock" | awk '{print $1}' > "$work/locked.sha"
)
printf 'PHASE PREPARE_OFFICIAL_OK\n'
# Final host listener baseline only after legitimate package prefetch. The probe
# has not connected to Storage. No namespace or DB was created by this script's
# test stages before this point (the vendor prepare only warms archives/config).
env -i PATH="$PATH" python3 "$work/audit.py" host-baseline --baseline "$work/baseline.json" >"$work/host-baseline.stdout" 2>"$work/host-baseline.stderr" || { printf 'PHASE HOST_BASELINE_BLOCKED\n'; exit 42; }
parent_ns=$(stat -Lc '%i' /proc/self/ns/net)
nonce=$(openssl rand -hex 16)
cat >"$work/isolated.sh" <<'INNER'
#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
WORK=$1 PARENT_NS=$2 NONCE=$3 SCOPE_DEADLINE_NS=$4
cd "$WORK/project"
CLI="$WORK/bin/supabase"
stop() {
  local rc=$?
  trap - EXIT
  if timeout -k 2s 14s "$CLI" stack stop > "$WORK/stop.log" 2>&1; then
    printf 'PHASE STOCK_STOP_OK\n'
  else
    printf 'PHASE STOCK_STOP_UNVERIFIED\n'; rc=42
  fi
  exit "$rc"
}
python3 "$WORK/audit.py" boot-marker --baseline "$WORK/baseline.json" --marker "$WORK/boot.json" --pid "$$" --nonce "$NONCE" >"$WORK/boot-marker.stdout" 2>"$WORK/boot-marker.stderr" || { printf 'PHASE BOOT_MARKER_BLOCKED\n'; exit 42; }
printf 'PHASE SCOPED_PID_AND_NET_NAMESPACE_WAIT_ANCESTRY\n'
boot_checked=0
for _ in $(seq 1 18); do
  if [[ -f $WORK/boot-receipt.json ]]; then
    python3 "$WORK/audit.py" boot-verify --baseline "$WORK/baseline.json" --marker "$WORK/boot.json" --receipt "$WORK/boot-receipt.json" --nonce "$NONCE" >"$WORK/boot-verify.stdout" 2>"$WORK/boot-verify.stderr" || { printf 'PHASE BOOT_RECEIPT_BLOCKED\n'; exit 42; }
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
timeout -k 2s 9s "$CLI" services > "$WORK/service-versions" 2>&1
grep -iE 'storage' "$WORK/service-versions" | grep -Eq 'v?1\.112\.4([^0-9.]|$)'
grep -iE 'postgres' "$WORK/service-versions" | grep -Eq 'v?17\.12\.0\.009([^0-9.]|$)'
printf 'PHASE STOCK_STATUS_JSON_EXPORT_BEGIN\n'
if ! timeout -k 2s 9s "$CLI" stack status --env --output-format json > "$WORK/stock.json" 2>"$WORK/status.log"; then
  printf 'PHASE STOCK_STATUS_JSON_EXPORT_BLOCKED\n'
  exit 42
fi
chmod 600 "$WORK/stock.json"
printf 'PHASE STOCK_STATUS_JSON_EXPORT_OK\n'
python3 "$WORK/audit.py" inner-marker --baseline "$WORK/baseline.json" --marker "$WORK/inner.json" --pid "$$" --nonce "$NONCE" >"$WORK/inner-marker.stdout" 2>"$WORK/inner-marker.stderr" || { printf 'PHASE STOCK_MARKER_BLOCKED\n'; exit 42; }
printf 'PHASE STOCK_READY_WAIT_HOST_PORT_ATTESTATION\n'
for _ in $(seq 1 26); do
  if [[ -f $WORK/receipt.json ]]; then
    python3 "$WORK/audit.py" inner-verify --baseline "$WORK/baseline.json" --marker "$WORK/inner.json" --receipt "$WORK/receipt.json" --nonce "$NONCE" >"$WORK/inner-verify.stdout" 2>"$WORK/inner-verify.stderr" || { printf 'PHASE STOCK_INNER_RECEIPT_BLOCKED\n'; exit 42; }
    printf 'PHASE FIXTURE_ADMITTED_LOOPBACK_ZERO_PUBLISHED_PORTS\n'
    # Same host monotonic clock spans the parent/child namespaces. Require
    # 90s driver + 3s driver kill grace + 14s stock stop + 2s kill grace +
    # 46s remaining for independent scope-zero audit, bounded host reread and bridge margin.
    if ! /usr/bin/python3 -B - "$SCOPE_DEADLINE_NS" 2>"$WORK/scope-reserve.stderr" <<'RESERVE'
import sys, time
limit = int(sys.argv[1])
now = time.monotonic_ns()
raise SystemExit(0 if 155_000_000_000 <= limit - now <= 275_000_000_000 else 42)
RESERVE
    then
      printf 'PHASE NATIVE_NOT_STARTED_SCOPE_RESERVE_UNAVAILABLE\n'
      exit 42
    fi
    printf 'PHASE NATIVE_DRIVER_AND_STOP_TIME_RESERVED\n'
    /usr/bin/timeout -k 3s 90s /usr/bin/env -i PATH=/usr/bin:/bin GITHUB_ACTIONS=true RUNNER_ENVIRONMENT=github-hosted \
      /usr/bin/python3 -B "$WORK/native-psql.py" --work "$WORK" --nonce "$NONCE" --deadline-ns "$SCOPE_DEADLINE_NS" \
      --ack reviewed-isolated-graph-only 2>"$WORK/driver.stderr"
    printf 'PHASE STOCK_NATIVE_GRAPH_DRIVER_PASS\n'
    exit 0
  fi
  sleep 1
done
printf 'PHASE FIXTURE_NOT_STARTED_HOST_RECEIPT_MISSING\n'
exit 42
INNER
chmod 700 "$work/isolated.sh"
# Parent remains on the official standard GitHub job network. All test services
# are in a separate network namespace and run non-root with no inherited environment.
# Consume only the same-host measured budget after verified native readiness.
# 275s remains bounded within this bounded standard-hosted job; count from
# before starting timeout to make the admitted reserve conservative.
scope_deadline_ns=$(/usr/bin/python3 -B -c 'import time; print(time.monotonic_ns()+275_000_000_000)')
timeout -k 8s 275s sudo -n unshare --net --pid --mount-proc --propagation private --fork --kill-child=KILL -- \
  /usr/bin/env -i PATH="$PATH" /usr/bin/bash -c '
    set -e
    ip link set lo up
    exec runuser -u "$1" -- env -i PATH="$2" HOME="$3/localhome" SUPABASE_HOME="$3/stack" \
        SUPABASE_EXPERIMENTAL_STACK_ENABLED=1 bash "$3/isolated.sh" "$3" "$4" "$5" "$6"
  ' bash "$owner" "$PATH" "$work" "$parent_ns" "$nonce" "$scope_deadline_ns" 2>"$work/namespace.stderr" &
nsjob=$!
scope_started=1
boot_admitted=0
for _ in $(seq 1 15); do
  if [[ -f $work/boot.json ]]; then
    if timeout -k 1s 7s sudo -n env -i PATH="$PATH" /usr/bin/python3 "$work/audit.py" boot-authorize --marker "$work/boot.json" --pid "$nsjob" --nonce "$nonce" >"$work/boot-receipt.tmp" 2>"$work/boot-authorize.stderr"; then
      mv -- "$work/boot-receipt.tmp" "$work/boot-receipt.json"
      boot_admitted=1
      printf 'PHASE SCOPED_PID_AND_NET_NAMESPACE_CONFIRMED\n'
    fi
    break
  fi
  if ! kill -0 "$nsjob" 2>>"$work/control.stderr"; then break; fi
  sleep 1
done
if [[ $boot_admitted != 1 ]]; then
  printf 'PHASE STOCK_NOT_ADMITTED\n'
  exit 42
fi
admitted=0
for _ in $(seq 1 145); do
  if [[ -f $work/inner.json ]]; then
    if timeout -k 1s 7s sudo -n env -i PATH="$PATH" /usr/bin/python3 "$work/audit.py" live-processes --marker "$work/boot.json" --pid "$nsjob" --nonce "$nonce" >"$work/live-scope.stdout" 2>"$work/live-scope.stderr" &&
      env -i PATH="$PATH" python3 "$work/audit.py" host-grant --baseline "$work/baseline.json" --marker "$work/inner.json" --receipt "$work/receipt.json" --nonce "$nonce" >"$work/host-grant.stdout" 2>"$work/host-grant.stderr"; then
      admitted=1
      printf 'PHASE HOST_LISTENERS_UNCHANGED_AND_NO_DOCKER_PUBLICATIONS\n'
    else
      printf 'PHASE HOST_PUBLICATION_GATE_BLOCKED\n'
    fi
    break
  fi
  if ! kill -0 "$nsjob" 2>>"$work/control.stderr"; then break; fi
  sleep 1
done
native_exit=0
wait "$nsjob" 2>>"$work/control.stderr" || native_exit=$?
nsjob=
if verify_scope_stopped; then scope_verified=1; else exit 42; fi
host_probe_done=1
if ! timeout -k 2s 9s env -i PATH="$PATH" python3 "$work/audit.py" host-post --baseline "$work/baseline.json" >"$work/host-post.log" 2>&1; then
  printf 'PHASE HOST_POST_UNVERIFIED_REQUIRE_RUNNER_DISCARD_READBACK\n'
  exit 42
fi
printf 'PHASE HOST_POST_NO_PUBLICATION\n'
[[ $admitted == 1 && $native_exit == 0 ]] || exit 42
printf 'PHASE STOCK_NATIVE_GRAPH_SCOPE_CLOSED\n'
