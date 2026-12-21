import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'

const migrations = new URL('../../migrations/', import.meta.url)
const fixture = new URL('../reminder_group_access.sql', import.meta.url)
const db = new PGlite({ extensions: { pgcrypto } })

const eventScopeGuard = '20261217113521_guard_event_write_scopes.sql'
const restrictCalendarDeletion = '20261219110532_restrict_nonempty_calendar_deletion.sql'
const dormantFamilyInvite = '20261219223234_install_dormant_family_invite_pilot.sql'
const reminderStorageCutover = '20261221044500_cutover_reminder_storage_naming.sql'
const dropLegacyShoppingCompat = '20261221051500_drop_legacy_shopping_compatibility.sql'

async function applyEventScopeGuard(sql) {
  const { rows: [{ statement_timeout: previous }] } = await db.query('show statement_timeout')
  const setTimeout = value => db.query("select set_config('statement_timeout', $1, false)", [value])
  const guardExists = async () => (await db.query(`
    select to_regprocedure('public.get_following_event_rule_authorized(uuid,uuid,date)') is not null as present
  `)).rows[0].present

  try {
    // The migration checks the caller's setting before doing any work.
    for (const invalid of ['0', '120001ms']) {
      await setTimeout(invalid)
      await assert.rejects(
        () => db.exec(sql),
        /Event-scope guard requires an existing statement_timeout of 1 to 120000 ms/,
      )
      assert.equal(await guardExists(), false, 'Invalid timeout must not install the guard')
    }
    // Set a bounded timeout in a separate caller statement, only for this fixture migration.
    await setTimeout('120s')
    await db.exec(sql)
    assert.equal(await guardExists(), true, 'Bounded timeout must install the guard')
  } finally {
    await setTimeout(previous)
  }
}

try {
  // Emulate only the prerequisites supplied by Supabase, not the app's policies.
  await db.exec(`
    create schema supabase_migrations;
    create table supabase_migrations.schema_migrations(version text primary key,name text);
    create role postgres superuser;
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create schema extensions;
    create extension pgcrypto with schema extensions;
    create publication supabase_realtime;
    create table auth.users (
      id uuid primary key, email text, deleted_at timestamptz, banned_until timestamptz, email_confirmed_at timestamptz
    );
    create table auth.identities (
      id uuid primary key, user_id uuid not null references auth.users(id),
      provider text not null, identity_data jsonb not null
    );
    create table auth.sessions (id uuid primary key, user_id uuid not null, not_after timestamptz);
    create schema storage;
    create table storage.buckets (
      id text primary key, created_at timestamptz not null, type text not null, public boolean not null,
      versioning_status text not null, file_size_limit bigint not null, allowed_mime_types text[] not null
    );
    create table storage.objects (bucket_id text not null);
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated;
    grant select on storage.objects to authenticated;
    create function auth.uid() returns uuid language sql stable as $$
      select (nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub')::uuid
    $$;
    grant usage on schema auth to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to service_role;

    -- Cron jobs never run and no outbound HTTP extension is loaded.
    create schema cron;
    create table cron.job (jobid bigint, jobname text);
    create table cron.job_run_details (end_time timestamptz);
    create function cron.schedule(text, text, text) returns bigint
      language sql as $$ select 1::bigint $$;
  `)

  const files = (await readdir(migrations)).filter(file => file.endsWith('.sql')).sort()
  for (const file of files) {
    if (file === '20260404000000_add_calendar_members.sql') {
      // These two historical definitions predate the tracked calendar migrations.
      await db.exec(`
        create table public.calendars (
          id uuid primary key default gen_random_uuid(),
          family_id uuid not null references public.families(id) on delete cascade,
          created_by uuid references auth.users(id),
          name text not null, color text not null, sort_order integer not null default 0,
          created_at timestamptz not null default now(), updated_at timestamptz not null default now()
        );
        alter table public.calendars enable row level security;
        alter table public.events add column calendar_id uuid
          references public.calendars(id) on delete set null;
      `)
    }

    let sql = await readFile(new URL(file, migrations), 'utf8')
    if (file === '20260404000001_push_subscriptions.sql') {
      sql = sql.replace(/^create extension if not exists pg_net with schema extensions;$/m, '')
    }
    try {
      if (file === eventScopeGuard) await applyEventScopeGuard(sql)
      else if (file === '20261218000000_preserve_following_event_edits.sql') {
        const { rows: [prior] } = await db.query('show statement_timeout')
        try {
          await db.exec("set statement_timeout='0'")
          await assert.rejects(() => db.exec(sql), /bounded statement_timeout/)
          await db.exec("set statement_timeout='120s'")
          await db.exec(sql)
        } finally {
          await db.query("select set_config('statement_timeout', $1, false)", [prior.statement_timeout])
        }
      } else if (file === restrictCalendarDeletion) {
        await db.exec(`begin;\n${sql}\ncommit;`)
      } else if (file === dormantFamilyInvite) {
        await db.exec(`begin; set local role postgres;\n${sql}\ncommit;`)
      } else if (file === reminderStorageCutover) {
        const { rows: [{ statement_timeout: previous }] } = await db.query('show statement_timeout')
        try {
          for (const invalid of ['0', '120001ms']) {
            await db.query("select set_config('statement_timeout', $1, false)", [invalid])
            await assert.rejects(
              () => db.exec(sql),
              /Reminder storage rename requires an existing statement_timeout of 1 to 120000 ms/,
            )
          }
          await db.exec("set statement_timeout = '120s'")
          await db.exec(sql)
          await db.exec("set koko.test_fixture = 'ephemeral-pglite'")
          await db.exec(await readFile(new URL('../reminder_storage_cutover.sql', import.meta.url), 'utf8'))
          // Rehearse reverse rollback SQL in an isolated rolled-back transaction while compatibility layer is active.
          const rollbackSql = await readFile(new URL('../../activation/rollback_reminder_storage_cutover.sql', import.meta.url), 'utf8')
          await db.exec(`
            begin;
            ${rollbackSql}
            do $$
            begin
              if (select relkind from pg_class where oid = 'public.shopping_lists'::regclass) <> 'r'
                 or (select relkind from pg_class where oid = 'public.shopping_items'::regclass) <> 'r'
                 or (select relkind from pg_class where oid = 'public.reminder_lists'::regclass) <> 'v'
                 or (select relkind from pg_class where oid = 'public.reminder_items'::regclass) <> 'v' then
                raise exception 'Rollback did not restore physical shopping_* tables with reminder_* views';
              end if;
              if has_table_privilege('authenticated', 'public.reminder_lists', 'INSERT')
                 or has_table_privilege('authenticated', 'public.reminder_items', 'INSERT')
                 or not has_function_privilege('authenticated', 'public.create_reminder_list_authorized(uuid,uuid,text,text,uuid)', 'EXECUTE')
                 or not has_function_privilege('authenticated', 'public.create_shopping_list_authorized(uuid,uuid,text,text,uuid)', 'EXECUTE') then
                raise exception 'Rollback privilege contract mismatch';
              end if;
            end $$;
            rollback;
          `)
        } finally {
          await db.query("select set_config('statement_timeout', $1, false)", [previous])
        }
      } else if (file === dropLegacyShoppingCompat) {
        const { rows: [{ statement_timeout: previous }] } = await db.query('show statement_timeout')
        try {
          await db.exec("set statement_timeout = '120s'")
          await db.exec(sql)
        } finally {
          await db.query("select set_config('statement_timeout', $1, false)", [previous])
        }
      } else await db.exec(sql)
      await db.query('insert into supabase_migrations.schema_migrations(version,name) values ($1,$2)', [
        file.split('_')[0], file.replace(/^\d+_/, '').replace(/\.sql$/, ''),
      ])
    } catch (error) {
      throw new Error(`Could not apply ${file}: ${error.message}`, { cause: error })
    }
  }

  await db.exec("set koko.test_fixture = 'ephemeral-pglite'")
  await db.exec(await readFile(fixture, 'utf8'))
  await db.exec(await readFile(new URL('../security_access.sql', import.meta.url), 'utf8'))
  await db.exec(await readFile(new URL('../app_access_revocation.sql', import.meta.url), 'utf8'))
  await db.exec(await readFile(new URL('../following_event_edits.sql', import.meta.url), 'utf8'))
  const { rows: [beforePhotoPolicy] } = await db.query(`
    select exists (select 1 from pg_policies where policyname='koko_photos_server_only') as installed
  `)
  assert.equal(beforePhotoPolicy.installed, false, 'Dormant installation does not create a managed Storage policy')
  await db.exec(await readFile(new URL('../../activation/private_photo_storage_policy.sql', import.meta.url), 'utf8'))
  await db.exec(await readFile(new URL('../private_photo_access.sql', import.meta.url), 'utf8'))
  const { rows: [remaining] } = await db.query(`
    select (
      (select count(*) from public.families where name like 'DB-FIXTURE-171-%') +
      (select count(*) from auth.users where email like '%@example.invalid') +
      (select count(*) from public.allowed_emails where email like '%@example.invalid')
    )::int as count
  `)
  if (remaining.count !== 0) throw new Error('Fixture rows were not rolled back')
  const { rows: [engine] } = await db.query('show server_version')
  console.log(`Reminder group database fixture passed (PostgreSQL ${engine.server_version}, ${files.length} migrations applied).`)
} finally {
  await db.close()
}
