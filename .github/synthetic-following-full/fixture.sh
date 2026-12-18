#!/usr/bin/env bash
# Sourced only inside exact stock wrapper after verified receipts; no standalone execution.
if [[ ${BASH_SOURCE[0]} == "$0" ]]; then exit 42; fi
psql_local() {
  if [[ $# == 2 && $1 == -c ]]; then printf '%s\n' "$2" | "$PYP" "$WORK/native_contract.py" --psql-only
  elif [[ $# == 0 ]]; then "$PYP" "$WORK/native_contract.py" --psql-only
  else return 42
  fi
}
replay_fixture() {
  psql_local <<'SQL'
CREATE SCHEMA IF NOT EXISTS supabase_migrations;
CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations(version text PRIMARY KEY,name text);
CREATE SCHEMA koko_qa_control;
CREATE TABLE koko_qa_control.singleton(marker text PRIMARY KEY);
INSERT INTO koko_qa_control.singleton VALUES('koko-following-native-a6d27c68');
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
  if [[ -n "$(psql_local -c "SELECT to_regclass('cron.job')")" ]]; then
    test "$(psql_local -c 'SELECT count(*) FROM cron.job')" = 0
  fi
  printf 'PHASE PG17_REPLAY_62_LEDGER_AND_SQL_FIXTURE_PASS\n'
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
