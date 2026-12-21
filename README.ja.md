<h1><img src="public/logo.webp" alt="Kokoのロゴ" width="40" /> Koko · ファミリーハブ</h1>

[한국어](README.ko.md) | **日本語** | [English](README.md)

Kokoは、家族の予定とチェックリストをひとまとめにできるアプリです。ソースコードは公開していますが、アプリを使えるのは、アクセスが許可されたGoogleアカウントだけです。

## できること

- 家族でカレンダーを共有し、繰り返しの予定を登録したり、色付きのラベルで予定を整理したりできます。
- リマインダーのリストをグループに分け、家族でチェックリストを共有できます。
- Web Pushに対応した端末で、予定の通知や1日の予定のまとめを受け取れます。
- 対応ブラウザーから、ホーム画面にKokoを追加できます。

## ローカルで起動する

Node.js 20（`.nvmrc`）と、このリポジトリのスキーマを適用した開発用Supabaseプロジェクトが必要です。Googleログインを設定し、ローカルアプリのコールバックURLとテスト用アカウントのアクセスを許可してください。

プッシュ通知をオンにしなくても、予定を書き込むときにはVAPIDの鍵のペアが必要です。依存パッケージをインストールし、開発用の鍵のペアを作成します。

```bash
npm ci
npx --no-install web-push generate-vapid-keys --json
```

Gitに含めない `.env.local` に、次の値を設定します。

```dotenv
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
NEXT_PUBLIC_VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
```

開発用のSupabaseプロジェクトの値を使います。コマンドが出力した `publicKey` と `privateKey` を、それぞれのVAPID変数に設定します。サービスロールキーとVAPIDの秘密鍵はGitに含めず、サーバー側だけで使います。

```bash
npm run dev
```

[localhost:3000](http://localhost:3000) を開きます。

| 機能 | 追加設定 |
| --- | --- |
| Web Push | 通知を受け取るには、対応ブラウザーまたはインストール済みのアプリで通知を許可します。 |
| 定期実行する通知 | `CRON_SECRET` で定期実行用のエンドポイントを保護します。サーバー側だけで使います。 |
| 韓国の祝日データ | `KASI_HOLIDAY_API_KEY`。有効期限を知らせる `KASI_HOLIDAY_API_KEY_EXPIRES_AT`（`YYYY-MM-DD`）は任意です。データを取得できない場合はアプリ内蔵の祝日ルールを使います。 |

## プロジェクト資料

- [プロジェクトマップ](docs/PROJECT_MAP.md)：アプリの構成、データベース、主な処理の流れ。
- [開発パターン](docs/PATTERNS.md)と[注意点](docs/CHALLENGES.md)。
- [リリース](https://github.com/codingclef/koko/releases)。

変更時は `npm run lint`、`npx tsc --noEmit`、`npm test` で確認できます。
