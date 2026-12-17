import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'

const migrations = new URL('../../migrations/', import.meta.url)
const fixture = new URL('../reminder_group_access.sql', import.meta.url)
const db = new PGlite({ extensions: { pgcrypto } })

try {
  // Emulate only the prerequisites supplied by Supabase, not the app's policies.
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create schema extensions;
    create extension pgcrypto with schema extensions;
    create publication supabase_realtime;
    create table auth.users (
      id uuid primary key, email text, deleted_at timestamptz, banned_until timestamptz
    );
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
      await db.exec(sql)
    } catch (error) {
      throw new Error(`Could not apply ${file}: ${error.message}`, { cause: error })
    }
  }

  await db.exec("set koko.test_fixture = 'ephemeral-pglite'")
  await db.exec(await readFile(fixture, 'utf8'))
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
