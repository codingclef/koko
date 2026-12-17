# Reminder group permission tests

From the repository root, run the same commands as the **Reminder group
database permissions** PR job:

```sh
npm ci --prefix supabase/tests/runner --ignore-scripts
npm test --prefix supabase/tests/runner
```

The runner creates a disposable in-memory PostgreSQL database (PGlite), applies
the tracked migrations, and runs `reminder_group_access.sql`. It requires no
Supabase project, connection string, or credentials. Do not run the fixture
against a linked database. All fixture users and data are synthetic and rolled
back.

The fixture checks visibility and ordinary item edits before and after group
membership changes, owner-only group management, and deletion protection for a
group with lists. It also checks that list creation and scope changes require
the proper RPC, and that a scope change respects both the original and the
destination scope. Actors are an owner, a group member, a non-member in the
same family, and a user from another family.

This verifies PostgreSQL RLS, function authorization, and constraints, not
Supabase Auth, PostgREST, or scheduled jobs. The runner supplies minimal Auth
roles and identity, a cron shim, and two historical calendar definitions absent
from the migration history. It omits the `pg_net` extension setup; outbound HTTP
and scheduling are not part of the fixture. The app's permission policies are
applied from migrations rather than copied into the test.

The existing Jest and other SQL tests are unchanged.
