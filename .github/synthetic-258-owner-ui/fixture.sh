#!/usr/bin/env bash
# Scoped synthetic boot only; there is never a pre-guard delete.
if [[ ${BASH_SOURCE[0]} == "$0" ]]; then exit 42; fi
psql_local() {
  if [[ $# == 2 && $1 == -c ]]; then printf '%s\n' "$2" | "$PYP" "$WORK/native_contract.py" --psql-only
  elif [[ $# == 0 ]]; then "$PYP" "$WORK/native_contract.py" --psql-only
  else return 42; fi
}
replay_fixture() {
  psql_local <<'SQL'
BEGIN;
CREATE SCHEMA IF NOT EXISTS supabase_migrations;
CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations(version text PRIMARY KEY,name text);
CREATE SCHEMA koko_qa_control;
CREATE TABLE koko_qa_control.singleton(marker text PRIMARY KEY);
INSERT INTO koko_qa_control.singleton VALUES('koko-258-owner-ui-a6d27c68');
REVOKE ALL ON SCHEMA koko_qa_control FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
SQL
  shopt -s nullglob
  migrations=("$APP"/supabase/migrations/*.sql)
  test "${#migrations[@]}" -eq 61
  for path in "${migrations[@]}"; do
    file="$(basename "$path")"
    [[ "$file" =~ ^([0-9]{14})_([a-z0-9_]+)\.sql$ ]]
    version="${BASH_REMATCH[1]}"; name="${BASH_REMATCH[2]}"
    {
      printf "BEGIN;\nSET LOCAL statement_timeout='120s';\nSET LOCAL lock_timeout='2s';\n"
      if [[ $file == 20260404000000_add_calendar_members.sql ]]; then cat "$WORK/historical.sql"; printf '\n'; fi
      case "$file" in
        # Exact allowlist from the previously verified stock boot: no cron or HTTP jobs.
        20260504000000_reduce_reminder_cron_frequency.sql|20260504001000_cleanup_cron_run_details.sql) printf 'SELECT 1;\n' ;;
        20260404000001_push_subscriptions.sql) sed '/^create extension if not exists pg_net with schema extensions;$/d' "$path" ;;
        *) cat "$path" ;;
      esac
      printf "\nINSERT INTO supabase_migrations.schema_migrations(version,name) VALUES('%s','%s');\nCOMMIT;\n" "$version" "$name"
    } | psql_local >"$WORK/replay.log" 2>&1 || { printf 'FAIL local replay %s\n' "$file"; exit 1; }
  done
  test "$(psql_local -c 'SELECT count(*) FROM supabase_migrations.schema_migrations')" = 61
  test "$(psql_local -c 'SELECT count(*) FROM public.push_subscriptions')" = 0
  if [[ -n "$(psql_local -c "SELECT to_regclass('cron.job')")" ]]; then
    test "$(psql_local -c 'SELECT count(*) FROM cron.job')" = 0
  fi
  {
    printf "BEGIN;\nSET LOCAL statement_timeout='30s';\nSET LOCAL lock_timeout='2s';\nSET LOCAL koko.qa_258_relationship_fixture='public-ddl-memory-only';\n"
    cat "$WORK/fixture-only-forward.sql"
    printf "\nCOMMIT;\nNOTIFY pgrst, 'reload schema';\n"
  } | psql_local >"$WORK/guard.log" 2>&1 || { printf 'FAIL exact disposable protective candidate application\n'; exit 42; }
  printf 'PHASE PG17_PUBLIC_REPLAY_61_AND_SYNTHETIC_GUARD_APPLIED\n'
}
prepare_next() {
  local keys
  keys="$(node -e 'const k=require("web-push").generateVAPIDKeys();process.stdout.write(k.publicKey+" "+k.privateKey+"\n")')"
  read -r NEXT_PUBLIC_VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY <<< "$keys"
  export NEXT_PUBLIC_VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY
  unset keys
  (
    unset KOKO_QA_PGPASSWORD KOKO_QA_SERVICE_KEY KOKO_QA_ANON_KEY
    export npm_config_offline=true
    exec timeout -k 5s 155s npm run build -- --webpack
  ) >"$WORK/next-build.log" 2>&1 || { printf 'FAIL NEXT_OFFLINE_BUILD\n'; return 42; }
  printf 'PHASE NEXT_OFFLINE_BUILD_OK\n'
}
launch_next() {
  (
    unset KOKO_QA_PGPASSWORD KOKO_QA_SERVICE_KEY KOKO_QA_ANON_KEY
    exec node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3210
  ) >"$WORK/next-start.log" 2>&1 &
  next_pid=$!
  local ready=0
  for _ in {1..35}; do
    if curl --noproxy '*' --silent --fail --max-time 2 http://127.0.0.1:3210/calendar >/dev/null; then ready=1; break; fi
    kill -0 "$next_pid" 2>/dev/null || break
    sleep 1
  done
  [[ $ready == 1 ]] || { printf 'FAIL NEXT_LOOPBACK_START\n'; return 42; }
}
