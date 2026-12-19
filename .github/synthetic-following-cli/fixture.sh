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
CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations(version text PRIMARY KEY,name text,statements text[]);
CREATE SCHEMA koko_qa_control;
CREATE TABLE koko_qa_control.singleton(marker text PRIMARY KEY);
INSERT INTO koko_qa_control.singleton VALUES('koko-following-cli-a6d27c68');
REVOKE ALL ON SCHEMA koko_qa_control FROM PUBLIC,anon,authenticated,service_role;
SQL
  echo 'native: replay version-pinned migrations'
  shopt -s nullglob
  migrations=("$APP"/supabase/migrations/*.sql)
  test "${#migrations[@]}" -eq 61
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
    [[ "$file" != 20261218000000_preserve_following_event_edits.sql ]]
    {
      printf "BEGIN;\nSET LOCAL statement_timeout='120s';\nSET LOCAL lock_timeout='2s';\n"
      case "$file" in
        # Housekeeping statements excluded intentionally: no cron or HTTP runs in fixture.
        20260504000000_reduce_reminder_cron_frequency.sql|20260504001000_cleanup_cron_run_details.sql) printf 'SELECT 1;\n' ;;
        20260404000001_push_subscriptions.sql) sed '/^create extension if not exists pg_net with schema extensions;$/d' "$path" ;;
        *) cat "$path" ;;
      esac
      case "$version" in
        20261214000000|20261215000000) printf '\nCOMMIT;\n' ;;
        *) printf "\nINSERT INTO supabase_migrations.schema_migrations(version,name) VALUES('%s','%s');\nCOMMIT;\n" "$version" "$name" ;;
      esac
    } | psql_local >replay.log 2>&1 || { printf 'FAIL local replay %s\n' "$file"; exit 1; }
  done
  printf 'PHASE PG17_PUBLIC_HISTORICAL_REPLAY_FINISHED\n'
  local ledger subscriptions cron_state jobs
  if ! ledger="$(psql_local -c 'SELECT count(*) FROM supabase_migrations.schema_migrations' 2>"$WORK/fixture-readback.log")"; then
    printf 'BLOCKED_PHASE PG17_LEDGER_READ_ERROR\n'; return 42
  fi
  [[ "$ledger" == 59 ]] || { printf 'BLOCKED_PHASE PG17_LEDGER_NOT_EXACT_59\n'; return 42; }
  printf 'PHASE PG17_SYNTHETIC_LEDGER_59_OK\n'
  if ! subscriptions="$(psql_local -c 'SELECT count(*) FROM public.push_subscriptions' 2>"$WORK/fixture-readback.log")"; then
    printf 'BLOCKED_PHASE PG17_PUSH_SUBSCRIPTIONS_READ_ERROR\n'; return 42
  fi
  [[ "$subscriptions" == 0 ]] || { printf 'BLOCKED_PHASE PG17_PUSH_SUBSCRIPTIONS_NOT_ZERO\n'; return 42; }
  printf 'PHASE PG17_PUSH_SUBSCRIPTIONS_ZERO\n'
  if ! cron_state="$(psql_local -c "SELECT CASE WHEN to_regclass('cron.job') IS NOT NULL THEN 'present' WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname='pg_cron') THEN 'inconsistent' ELSE 'absent' END" 2>"$WORK/fixture-readback.log")"; then
    printf 'BLOCKED_PHASE PG17_CRON_CATALOG_READ_ERROR\n'; return 42
  fi
  case "$cron_state" in
    absent) printf 'PHASE PG17_CRON_CATALOG_NOT_INSTALLED\n' ;;
    present)
      if ! jobs="$(psql_local -c 'SELECT count(*) FROM cron.job' 2>"$WORK/fixture-readback.log")"; then
        printf 'BLOCKED_PHASE PG17_CRON_JOB_COUNT_READ_ERROR\n'; return 42
      fi
      [[ "$jobs" == 0 ]] || { printf 'BLOCKED_PHASE PG17_CRON_JOBS_NOT_ZERO\n'; return 42; }
      printf 'PHASE PG17_CRON_JOB_COUNT_ZERO\n' ;;
    *) printf 'BLOCKED_PHASE PG17_CRON_CATALOG_INCONSISTENT\n'; return 42 ;;
  esac
  printf 'PHASE PG17_HISTORICAL_EFFECTS_61_LEDGER_59_OK\n'
}
