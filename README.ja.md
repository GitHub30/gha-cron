# gha-cron

[English](README.md) | **日本語** | [简体中文](README.zh.md) | [한국어](README.ko.md) | [Tiếng Việt](README.vi.md)

GitHub Actions の `schedule` は混雑時に数十分遅れたり、実行されないことがあります。
gha-cron は **Cloudflare Workers の Cron Trigger から `workflow_dispatch` を送る GitHub App** です。
ワークフローに `#cf-cron:` コメントを1行書くだけで、定刻に実行されます。
GitHub App なので、個人アクセストークンを発行・更新する必要はありません。

- 管理画面 (GitHub Pages): https://github30.github.io/gha-cron/ja/
- Worker: https://gha-cron.6j.workers.dev

## 使い方

App をインストールしたリポジトリで、ワークフローに `#cf-cron:` を書きます。

```yaml
name: nightly
on:
  #cf-cron: 0 9 * * 1-5 timezone=Asia/Tokyo
  #cf-cron: 0 21 * * * timezone=Asia/Tokyo inputs.mode=night
  workflow_dispatch:
    inputs:
      mode:
        default: day
jobs:
  run:
    runs-on: ubuntu-latest
    steps:
      - run: echo "mode=${{ inputs.mode }}"
```

- `#cf-cron:` は YAML のコメントなので GitHub には無視され、gha-cron だけが読みます。1ファイルに何行でも書けます。
- ワークフローに `workflow_dispatch:` トリガーが必要です (無い場合は管理画面にエラーとして表示されます)。
- GitHub の `schedule` と同じく、**デフォルトブランチ** にある `.github/workflows/*.yml` / `*.yaml` が対象です。
  ファイルの追加・更新・削除は push の Webhook で検知し、数秒で反映されます。
- `schedule:` から移行する場合は、二重実行にならないよう `schedule:` を消してください。

### 書式

```
#cf-cron: <cron 式> [オプション…]
```

| 項目 | 説明 |
| --- | --- |
| cron 式 | 「分 時 日 月 曜日」の5フィールド (例 `*/15 9-18 * * 1-5`)。`@hourly` `@daily` `@weekly` `@monthly` `@yearly`、`L` (月末)、`MON#2` (第2月曜) も使えます。最小間隔は1分。日と曜日を両方指定した場合は、どちらかに一致すれば実行します (通常の cron と同じ)。 |
| `timezone=` / `tz=` | IANA タイムゾーン (`Asia/Tokyo` など)。省略時は `UTC`。夏時間も考慮されます。 |
| `ref=` | 実行するブランチ / タグ。省略時はデフォルトブランチ。 |
| `inputs.<名前>=<値>` | `workflow_dispatch` の inputs に渡す値。複数可 (最大25個)。空白を含む値は `"…"` で囲みます。 |

```yaml
#cf-cron: */5 * * * *                                # 5分ごと (UTC)
#cf-cron: 30 8 * * * tz=Asia/Tokyo                   # 毎日 08:30 (日本時間)
#cf-cron: 0 10 * * MON#2 timezone=Asia/Tokyo         # 第2月曜 10:00
#cf-cron: 0 0 L * * timezone=Asia/Tokyo ref=release  # 月末 0:00 に release ブランチで
#cf-cron: @daily inputs.target="all users" inputs.dry_run=false
```

管理画面の「[cron チェッカー](https://github30.github.io/gha-cron/ja/#checker)」で、書式の確認と次回以降の実行時刻のプレビューができます (ログイン不要)。

## 管理画面 (GitHub Pages)

`docs/` にある静的サイトです (`site/` のソースから `node site/build.mjs` で生成します。詳しくは [site/README.md](site/README.md))。
英語・日本語・中国語 (簡体字)・韓国語・ベトナム語に対応し、初回はブラウザの言語のページを開きます。ライト/ダークモード切り替え、PWA (インストールとオフライン表示) にも対応しています。

- GitHub App のインストールと GitHub ログイン
- 自分がアクセスできるリポジトリの cron 一覧 (次回実行・前回実行・遅延・実行履歴・書式エラー)
- 「今すぐ実行」: ログイン中のユーザー自身の権限で `workflow_dispatch` を送ります
- 「再同期」: ワークフローを読み直します
- cron チェッカー

ログイン時のユーザートークンはブラウザの localStorage にだけ保存され、GitHub API と Worker の API 呼び出しにのみ使われます。

## しくみ

```
                 push / installation / repository Webhook
 GitHub ───────────────────────────────────────────────▶ Worker  POST /webhook
   ▲                                                      │  同期キューに積む
   │                                                      ▼
   │                                        GraphQL でワークフローを一括取得
   │                                        → #cf-cron を解析 → D1 (schedules)
   │
   │   workflow_dispatch (installation token)   Cron Trigger (毎分)
   └────────────────────────────────────────── 実行時刻が来た schedules を送信

 GitHub Pages (docs/) ── ユーザーの OAuth トークン ──▶ Worker  /api/*
```

- **同期**: デフォルトブランチへの push で `.github/workflows/*.yml|yaml` が追加・更新・削除されたらリポジトリを再スキャンします。
  App のインストール・アンインストール、リポジトリの追加・削除・リネーム・デフォルトブランチ変更なども Webhook で反映します。
  Webhook の取りこぼし対策として、1日1回の再スキャン、6時間ごとのリポジトリ一覧の照合、1時間ごとのインストール一覧の照合もあります。
- **実行**: Cron Trigger が毎分起動し、実行時刻が来たスケジュールを D1 上で原子的に確保してから `workflow_dispatch` を送ります (二重実行しません)。
  `return_run_details` で実行ログの URL も記録します。
- **時刻の精度**: Cloudflare の `* * * * *` は毎分0秒ちょうどではなく、Worker ごとに決まった秒 (例: 毎分38秒) に起動します。
  そこで、次の分の0秒に実行予定があるときは Worker の中でその時刻まで待ってから送ります。
  待っている間に Worker が止まった場合は、次の起動時に (その分だけ遅れて) 送ります。
- Worker が止まっていた等で複数回分を逃した場合は1回にまとめて実行し、実行時刻を1時間以上過ぎた分はスキップします。
- 実行履歴はスケジュールごとに最新20件を保持します。

## セットアップ

### 1. Worker (デプロイ済み)

https://gha-cron.6j.workers.dev にデプロイ済みです (D1 `gha-cron`、Cron Trigger `* * * * *`)。
自分の Cloudflare アカウントに作り直す場合は [自分の環境にデプロイする](#自分の環境にデプロイする) を参照してください。

### 2. GitHub App を作成

1. ブラウザで `https://gha-cron.6j.workers.dev/setup?token=<SETUP_TOKEN>` を開きます (`SETUP_TOKEN` は Worker のシークレット)。
2. App 名 (GitHub 全体で一意)、Organization の App にする場合は Organization 名、公開するかどうかを入力して「GitHub で App を作成する」を押します。
3. GitHub の確認画面で「Create GitHub App」を押すと Worker に戻り、App の ID・秘密鍵・Webhook secret・Client secret が D1 に保存されます。

作成される App の設定:

| 権限 | 用途 |
| --- | --- |
| Actions: Read and write | `workflow_dispatch` の送信 |
| Contents: Read-only | ワークフローファイルの読み取り |
| Metadata: Read-only | 必須 |

イベントは `push` と `repository` (インストール関連のイベントは常に届きます)。
インストール時に GitHub ログインも行う設定 (`request_oauth_on_install`) になっています。

### 3. GitHub Pages を公開

リポジトリの Settings → Pages → Build and deployment で、Source を「Deploy from a branch」、Branch を `docs/` を含むブランチ (例: `main`) と `/docs` フォルダにして保存します。
Worker の URL は `site/config.mjs` の `apiBase` に書かれていて、ビルド時に各ページへ埋め込まれます。

### 4. App をインストール

管理画面の「GitHub App をインストール」から、cron を使いたいリポジトリを選んでインストールします。
インストール後は自動でログインして管理画面に戻り、`#cf-cron:` を書いたワークフローが一覧に表示されます。

## 自分の環境にデプロイする

```bash
cd worker
npm ci
npx wrangler login
npx wrangler d1 create gha-cron
```

表示された `database_id` を `worker/wrangler.jsonc` に書き、`vars.PAGES_URL` を自分の GitHub Pages の URL にします。
`site/config.mjs` の `url`・`apiBase`・App の URL なども自分のものに変え、`node site/build.mjs` で `docs/` を作り直してください。

```bash
npm run db:init
npx wrangler deploy
openssl rand -hex 24
npx wrangler secret put SETUP_TOKEN
```

`openssl` で作った値を `SETUP_TOKEN` に入力し、`/setup?token=…` から App を作成します。

- App の認証情報は既定では D1 の `config` テーブルに保存されます。Worker のシークレット (`GITHUB_APP_ID` `GITHUB_APP_SLUG` `GITHUB_APP_NAME` `GITHUB_CLIENT_ID` `GITHUB_CLIENT_SECRET` `GITHUB_PRIVATE_KEY` `GITHUB_WEBHOOK_SECRET`) で渡すこともでき、その場合はシークレットが優先されます。
- `ALLOWED_ORIGINS` (カンマ区切り) に追加したオリジンからも API を呼べます。
- 有料プランでは `SUBREQUEST_LIMIT` を上げると、1分あたりに送れる件数が増えます。

## 制限と注意

- Cloudflare 無料プランでは 1 回の起動で使えるサブリクエストが50件なので、1分あたり約40件まで `workflow_dispatch` を送れます。それを超えた分は次の分に送ります。
- Cron Trigger は時刻どおりに起動しますが、起動されたジョブは GitHub 側でランナーの空きを待つことがあります。
- `workflow_dispatch` で起動されたランでは `github.event_name` が `workflow_dispatch` になり、`github.event.schedule` は使えません。必要なら `inputs.<名前>=` で値を渡してください。
- 送信には App の installation token を使うため、実行者は App のボットになります。

## 開発

```bash
cd worker
npm ci
npm test
npm run typecheck
npm run test:e2e
```

- `npm test`: パーサー・暗号処理・cron の説明文のユニットテスト (vitest)
- `npm run test:e2e`: `wrangler dev` と GitHub のモックサーバーを立てて、App の作成、Webhook、同期、毎分の送信、API、OAuth までを通しで確認します
- `npm run demo`: E2E の途中で止めて、モックの GitHub につながったデモ用の Worker を起動したままにします。リポジトリのルートで `python3 -m http.server 8000 -d docs` を起動し、`http://localhost:8000/?api=http://127.0.0.1:8799#access_token=ghu_user` を開くと、ログイン済みの管理画面を試せます (`?api=` は localhost で開いたときだけ有効です。ユーザー名とアバターは本物の GitHub API から取れないため表示されません)
- `npm run build:ui`: `worker/src/browser.ts` (パーサーと cron 計算) を `docs/vendor/cf-cron.js` にバンドルします。Worker と管理画面で同じパーサーを使うためのもので、パーサーを変えたら実行してください

### ディレクトリ構成

```
site/                 GitHub Pages のソース (node site/build.mjs で docs/ を生成)
  build.mjs           ページ・manifest・Service Worker・sitemap・llms.txt などを出力
  config.mjs          URL などの設定
  i18n/               翻訳 (en, ja, zh, ko, vi)
  src/                app.js, style.css, sw.js, svg.mjs (アイコン), SKILL.md
  render-images.cjs   アイコン・OGP 画像・PWA 用スクリーンショットの生成 (Playwright)
docs/                 GitHub Pages で公開するファイル (生成物。qiita/ の画像だけは手動で管理)
  vendor/cf-cron.js   worker/src/browser.ts から生成
worker/
  schema.sql          D1 のスキーマ
  wrangler.jsonc      Worker の設定 (Cron Trigger, D1, 環境変数)
  src/
    index.ts          ルーティングと Cron Trigger のハンドラー
    scheduler.ts      毎分の送信と定期メンテナンス
    sync.ts           ワークフローの同期 (GraphQL 一括取得, 同期キュー)
    webhook.ts        Webhook の処理
    parse.ts          #cf-cron の解析
    cron.ts           次回実行時刻の計算 (croner)
    github.ts         GitHub API (App JWT, installation token, dispatch)
    auth.ts           GitHub ログイン (OAuth)
    api.ts            管理画面用 API
    setup.ts          GitHub App の作成 (manifest flow)
  test/               ユニットテストと E2E
```

### Worker の API

| メソッドとパス | 内容 |
| --- | --- |
| `GET /health` | ヘルスチェック |
| `GET /api/config` | App の情報 (インストール URL など) |
| `GET /api/installations` | ログインユーザーがアクセスできるインストール・リポジトリ・スケジュール (要 `Authorization: Bearer <ユーザートークン>`) |
| `POST /api/repositories/:id/sync` | リポジトリの再同期 (要ログイン) |
| `POST /api/schedules/:id/dispatch` | 今すぐ実行 (要ログイン、ユーザー自身の権限で送信) |
| `POST /webhook` | GitHub App の Webhook (署名を検証) |
| `GET /auth/login` `GET /auth/callback` `POST /auth/logout` | GitHub ログイン |
| `GET /setup` `GET /setup/callback` | GitHub App の作成 (`SETUP_TOKEN` が必要) |
