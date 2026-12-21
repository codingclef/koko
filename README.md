<h1><img src="public/logo.webp" alt="Koko logo" width="40" /> Koko · Family Hub</h1>

[한국어](README.ko.md) | [日本語](README.ja.md) | **English**

Koko puts your family calendar and checklists in one app. The source is public, but the app is available only to Google accounts that have been granted access.

## What you can do

- Share calendars with family, set up recurring events, and organize events with colored labels.
- Organize reminder lists into groups and share checklists with the family.
- Receive event reminders and a daily agenda on devices that support Web Push.
- Install Koko on your home screen from a supported browser.

## Run locally

Use Node.js 20 (`.nvmrc`) and a Supabase development project with this repository's schema. Enable Google sign-in in that project, allow the local app's callback URL, and grant access to your test account.

The event-writing routes load a VAPID key pair even if you do not enable push notifications. Install the dependencies and generate a development-only pair:

```bash
npm ci
npx --no-install web-push generate-vapid-keys --json
```

Set these values in an untracked `.env.local`:

```dotenv
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
NEXT_PUBLIC_VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
```

Use the development project's Supabase settings. Copy the command's `publicKey` and `privateKey` into the respective VAPID variables. Keep the service-role key and the VAPID private key out of Git and on the server.

```bash
npm run dev
```

Open [localhost:3000](http://localhost:3000).

| Feature | Additional configuration |
| --- | --- |
| Web Push | Allow notifications on a supported browser or an installed app to receive them. |
| Scheduled notification jobs | `CRON_SECRET` protects the job endpoints. Keep it on the server. |
| Korean public holidays from KASI | `KASI_HOLIDAY_API_KEY`; optional `KASI_HOLIDAY_API_KEY_EXPIRES_AT` (`YYYY-MM-DD`). Without the provider, Koko uses its built-in holiday rules. |

## Project links

- [Project map](docs/PROJECT_MAP.md): app structure, database, and main flows.
- [Development patterns](docs/PATTERNS.md) and [known pitfalls](docs/CHALLENGES.md).
- [Releases](https://github.com/codingclef/koko/releases).

Run `npm run lint`, `npx tsc --noEmit`, and `npm test` to check a change.
