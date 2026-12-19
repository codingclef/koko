# Only sourced by the attested stock synthetic child. Never connect to an operational database.
if [[ ${BASH_SOURCE[0]} == "$0" ]]; then exit 42; fi
cli_operator_witness() (
  set -Eeuo pipefail
  umask 077
  [[ "$(id -u)" != 0 && "${KOKO_QA_SYNTHETIC_ONLY:-}" == 1 ]]
  [[ "$(stat -Lc '%i' /proc/self/ns/net)" == "$KOKO_QA_NETNS" && "$KOKO_QA_NETNS" != "$PARENT_NS" ]]
  [[ "$(stat -Lc '%i' /proc/self/ns/pid)" == "$KOKO_QA_PIDNS" && -n "$KOKO_QA_PGPASSWORD" ]]
  [[ "$CLI" == "$WORK/bin/supabase" && -s "$WORK/receipt.json" ]]
  stage() { printf 'PHASE %s\n' "$1"; }
  fail() { stage "$1"; exit 42; }
  sha=19f491c3081b7e053f259d585b226e11a9f827503d5bdf6a53a3edaa050d111b
  new=20261218000000_preserve_following_event_edits.sql
  release="$WORK/release"
  mkdir -m 700 -p "$release/supabase/migrations"
  cat >"$release/supabase/config.toml" <<'TOML'
project_id = "synthetic-116-direct-cli-release"
[db.seed]
enabled = false
TOML
  shopt -s nullglob
  base_sql=("$APP"/supabase/migrations/*.sql)
  [[ ${#base_sql[@]} == 61 ]] || fail WRONG_PUBLIC_BASE_COUNT
  approved_versions=()
  for f in "${base_sql[@]}"; do
    [[ -f $f && ! -L $f ]] || fail WRONG_PUBLIC_BASE_OBJECT
    n="$(basename -- "$f")"
    [[ "$n" =~ ^([0-9]{14})_[a-z0-9_]+\.sql$ ]] || fail WRONG_PUBLIC_BASE_NAME
    version="${BASH_REMATCH[1]}"
    case "$version" in
      20261214000000|20261215000000) ;;
      20261218000000) fail CANDIDATE_PRESENT_IN_PUBLIC_BASE ;;
      *) cp -- "$f" "$release/supabase/migrations/$n"; approved_versions+=("$version");;
    esac
  done
  [[ ${#approved_versions[@]} == 59 ]] || fail WRONG_RELEASE_HISTORICAL_COUNT
  actual_versions="$(psql_local -c 'SELECT version FROM supabase_migrations.schema_migrations ORDER BY version')"
  [[ "$actual_versions" == "$(printf '%s\n' "${approved_versions[@]}" | LC_ALL=C sort)" ]] || fail LEDGER_LIST_MISMATCH
  cp -- "$WORK/koko-following.sql" "$release/supabase/migrations/$new"
  assert_file() {
    printf '%s  %s\n' "$sha" "$release/supabase/migrations/$new" | sha256sum --check --strict --status
  }
  assert_file || fail CANDIDATE_DIGEST_WRONG
  scoped_sql=("$release"/supabase/migrations/*.sql)
  [[ ${#scoped_sql[@]} == 60 ]] || fail WRONG_RELEASE_PENDING_INPUT_COUNT
  raw=(env -i PATH="$PATH" HOME="$WORK/localhome" SUPABASE_HOME="$WORK/stack"
    "PGPASSWORD=$KOKO_QA_PGPASSWORD" PGPASSFILE=/dev/null PGCONNECT_TIMEOUT=4)
  readonly dsn='postgresql://postgres@127.0.0.1:54322/postgres?sslmode=disable&options=-c%20statement_timeout%3D60000%20-c%20lock_timeout%3D2000'
  app_counts() {
    psql_local -c "SELECT concat_ws(',',(SELECT count(*) FROM public.events),(SELECT count(*) FROM public.recurrence_rules),(SELECT count(*) FROM public.recurrence_series),(SELECT count(*) FROM public.event_reminders));"
  }
  baseline_count="$(app_counts)"
  [[ "$baseline_count" == 0,0,0,0 ]] || fail FIXTURE_IS_NOT_EMPTY
  new_count() {
    psql_local -c "SELECT count(*) FROM pg_catalog.pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('following_slot_dates_checked','replan_following_event_slots_checked','apply_following_event_edit_authorized');"
  }
  no_new_state() {
    [[ "$(new_count)" == 0 &&
      "$(psql_local -c 'SELECT version FROM supabase_migrations.schema_migrations ORDER BY version')" == "$actual_versions" &&
      "$(app_counts)" == "$baseline_count" ]]
  }
  no_new_state || fail WRONG_FIXTURE_PREIMAGE
  [[ "$(psql_local -c "SELECT current_setting('server_version_num')::int=170012 AND (SELECT count(*) FROM koko_qa_control.singleton WHERE marker='koko-following-cli-a6d27c68')=1;")" == t ]] || fail WRONG_VERSION_OR_MARKER
  cd "$release"
  timeout -k 3s 25s "${raw[@]}" "$CLI" db push --remote="$dsn" --skip-vault --dry-run --output-format text \
    >"$WORK/cli-dry.log" 2>&1 || fail CLI_DRY_RUN_DID_NOT_FINISH
  if ! python3 - "$WORK/cli-dry.log" "$new" <<'PY'
import pathlib, re, sys
p = pathlib.Path(sys.argv[1])
if not p.is_file() or p.stat().st_size > 100000:
    raise SystemExit(42)
content = re.sub(r'\x1b\[[0-9;]*m', '', p.read_text())
files = re.findall(r'\b[0-9]{14}_[a-z0-9_]+\.sql\b', content)
if ("DRY RUN: migrations will *not* be pushed" not in content or
    "Would push these migrations:" not in content or files != [sys.argv[2]] or
    re.search(r'Would (?:create custom roles|seed|upsert)', content, re.I)):
    raise SystemExit(42)
PY
  then fail CLI_DRY_RUN_NOT_EXACTLY_ONE; fi
  no_new_state || fail CLI_DRY_RUN_CHANGED_CATALOG_OR_LEDGER
  stage CLI_DRY_RUN_EXACT_20261218000000_NO_CHANGE

  # CLI's read-only wrapper uses a separate 5s read lock timeout, so check the STARTUP reset defaults.
  timeout -k 2s 16s "${raw[@]}" "$CLI" db query --remote="$dsn" --read-only --output json \
    "SELECT (SELECT reset_val FROM pg_catalog.pg_settings WHERE name='statement_timeout')='60000' AND (SELECT reset_val FROM pg_catalog.pg_settings WHERE name='lock_timeout')='2000' AS startup_ok;" \
    >"$WORK/cli-startup.log" 2>&1 || fail CLI_STARTUP_READ_DID_NOT_FINISH
  grep -Eq '"startup_ok"[[:space:]]*:[[:space:]]*true' "$WORK/cli-startup.log" || fail CLI_STARTUP_OPTIONS_MISSING
  # A separate psql session on the identical literal endpoint observes the values after RESET ALL.
  reset_out="$(timeout -k 2s 12s "${raw[@]}" /usr/bin/psql -XwqAt -v ON_ERROR_STOP=1 "$dsn" -c "RESET ALL; SELECT (SELECT setting FROM pg_catalog.pg_settings WHERE name='statement_timeout') || '/' || (SELECT setting FROM pg_catalog.pg_settings WHERE name='lock_timeout');" 2>"$WORK/cli-reset.log")"
  [[ "$reset_out" == 60000/2000 ]] || fail CLI_STARTUP_DEFAULTS_NOT_PRESERVED_AFTER_RESET
  stage CLI_STARTUP_DEFAULTS_AND_NATIVE_RESET_VERIFIED

  # An artificial ledger failure: only this synthetic target version and only after all DDL is visible
  # in that transaction. A separate connection must observe neither the ledger entry nor the DDL.
  psql_local >"$WORK/cli-failpoint.log" 2>&1 <<'SQL'
BEGIN;
CREATE FUNCTION koko_qa_control.refuse_test_116_ledger_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.version='20261218000000' THEN
   IF (SELECT count(*) FROM pg_catalog.pg_proc WHERE pronamespace='public'::regnamespace
       AND proname IN ('following_slot_dates_checked','replan_following_event_slots_checked','apply_following_event_edit_authorized'))<>3 THEN
      RAISE EXCEPTION 'KOKO116_ATOMIC_GUARD_WRONG_STAGE';
   END IF;
   RAISE EXCEPTION 'KOKO116_LEDGER_REFUSED_AFTER_NEW_DDL';
 END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION koko_qa_control.refuse_test_116_ledger_insert() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER synthetic_116_reject_ledger_only BEFORE INSERT ON supabase_migrations.schema_migrations
FOR EACH ROW EXECUTE FUNCTION koko_qa_control.refuse_test_116_ledger_insert();
COMMIT;
SQL
  assert_file || fail CANDIDATE_DIGEST_WRONG
  if timeout -k 3s 75s "${raw[@]}" "$CLI" db push --remote="$dsn" --skip-vault --yes >"$WORK/cli-expected-failure.log" 2>&1; then
    fail CLI_INJECTED_FAILURE_UNEXPECTED_SUCCESS
  fi
  grep -Fq KOKO116_LEDGER_REFUSED_AFTER_NEW_DDL "$WORK/cli-expected-failure.log" || fail CLI_INJECTED_FAILURE_WRONG_STAGE
  no_new_state || fail CLI_LEDGER_FAILURE_LEFT_PARTIAL_DDL_OR_HISTORY
  stage CLI_LEDGER_FAILURE_ROLLED_BACK_DDL_AND_HISTORY

  psql_local >"$WORK/cli-drop-failpoint.log" 2>&1 <<'SQL'
BEGIN;
DROP TRIGGER synthetic_116_reject_ledger_only ON supabase_migrations.schema_migrations;
DROP FUNCTION koko_qa_control.refuse_test_116_ledger_insert();
COMMIT;
SQL
  no_new_state || fail WRONG_FIXTURE_BEFORE_POSITIVE
  assert_file || fail CANDIDATE_DIGEST_WRONG
  timeout -k 3s 75s "${raw[@]}" "$CLI" db push --remote="$dsn" --skip-vault --yes \
    >"$WORK/cli-positive.log" 2>&1 || fail CLI_POSITIVE_APPLY_DID_NOT_FINISH
  assert_file || fail CANDIDATE_DIGEST_WRONG
  [[ "$(psql_local -c 'SELECT version FROM supabase_migrations.schema_migrations ORDER BY version')" == "$(printf '%s\n20261218000000' "$actual_versions")" ]] || fail CLI_WRONG_COMMITTED_LEDGER_VERSION
  [[ "$(app_counts)" == "$baseline_count" ]] || fail CLI_UNEXPECTED_APPLICATION_DATA_CHANGE
  readback="$(psql_local <<'SQL'
WITH p AS (
 SELECT * FROM pg_catalog.pg_proc WHERE pronamespace='public'::regnamespace
 AND proname IN ('following_slot_dates_checked','replan_following_event_slots_checked','apply_following_event_edit_authorized')
)
SELECT (SELECT count(*) FROM p)=3 AND
 (SELECT count(*) FROM p WHERE proowner=current_user::regrole::oid)=3 AND
 (SELECT count(*) FROM p WHERE prosecdef AND proname='apply_following_event_edit_authorized')=1 AND
 NOT EXISTS (SELECT FROM p WHERE pg_catalog.has_function_privilege('anon',oid,'EXECUTE')
  OR pg_catalog.has_function_privilege('authenticated',oid,'EXECUTE')
  OR pg_catalog.has_function_privilege('service_role',oid,'EXECUTE') IS DISTINCT FROM (proname='apply_following_event_edit_authorized')
  OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE')) AND
 (SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version='20261218000000' AND
  name='preserve_following_event_edits' AND cardinality(statements)=1 AND statements[1] LIKE '%DO $install$%')=1;
SQL
)"
  [[ "$readback" == t ]] || fail CLI_POSITIVE_ACL_OR_STATEMENT_RECEIPT_MISMATCH
  stage CLI_POSITIVE_EXACT_VERSION_ATOMIC_ACL_AND_UNCHANGED_DATA
)
