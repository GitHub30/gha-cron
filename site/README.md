# site/ — GitHub Pages のソース

`docs/` (GitHub Pages で公開しているファイル) はここから生成します。`docs/` を直接編集しないでください (`docs/qiita/` の画像だけは例外で、記事から参照しているので消さないでください)。

```bash
node site/build.mjs                                       # docs/ のページ一式を生成
node site/render-images.cjs http://127.0.0.1:8800/gha-cron/   # アイコン・OGP 画像・スクリーンショット (必要なときだけ)
```

- Node.js 22 以降。`build.mjs` は npm パッケージを使いません。cron のパーサーは `docs/vendor/cf-cron.js` (worker の `npm run build:ui` で生成) を読み込んで使います。パーサーを変えたら先に `npm run build:ui` を実行してください
- `render-images.cjs` は Playwright (Chromium) を使います。OGP 画像の日中韓の文字は Google Fonts の Noto Sans を読み込むのでネットワークが必要です。`worker/` で `npm install` 済みなら sharp で PNG を可逆圧縮します
- スクリーンショットは公開時と同じ `/gha-cron/` の下に `docs/` を置いたサーバーから撮ります。例:

```bash
mkdir -p /tmp/pages && ln -sfn "$PWD/docs" /tmp/pages/gha-cron
python3 -m http.server 8800 -d /tmp/pages    # http://127.0.0.1:8800/gha-cron/
```

## ファイル

| ファイル | 内容 |
| --- | --- |
| `config.mjs` | 公開 URL、Worker の URL、GitHub App の URL、言語の一覧、更新日 |
| `i18n/<言語>.mjs` | 表示する文章すべて (英語 `en` が基準。ビルド時に全言語のキーがそろっているか確認します) |
| `build.mjs` | HTML (言語ごと)、manifest、Service Worker、404、sitemap.xml、llms.txt、llms-full.txt、ard.json、skill/SKILL.md を出力 |
| `src/style.css` | スタイル。色はライト/ダークの 2 列の表として `build.mjs` にあり、CSS 変数として出力します |
| `src/app.js` | 画面の動き (言語メニュー、テーマ、cron チェッカー、ログインと管理画面、PWA) |
| `src/sw.js` | Service Worker (ページはネットワーク優先、バージョン付きのファイルはキャッシュ優先) |
| `src/svg.mjs` | ロゴ、アイコン、国旗 (SVG) |
| `src/SKILL.md` | AI エージェント向けの説明 (`docs/skill/SKILL.md` になります) |

## 言語

`config.mjs` の `LANGS` の先頭 (英語) がサイトのルート (`/gha-cron/`) で、ほかは `/gha-cron/ja/` のようなディレクトリです。
ルートのページだけ、保存済みの選択 (`localStorage` の `gha-cron:lang`)、なければブラウザの言語を見て、その言語のページへ移動します。言語のページからは移動しません。

言語を追加するには、`LANGS` に追加し、`i18n/` に翻訳ファイルを作り、`src/svg.mjs` に国旗を足します。cron の説明文とエラーメッセージは `worker/src/messages.ts` にあるので、そこにも追加して `npm run build:ui` を実行します。

## 決まりごと

- CSP でインラインの style 属性とスクリプトを禁止しています (ページ内のスクリプトはハッシュで許可)。`style=` は書かず、クラスを使います
- `app.js` は `innerHTML` を使わず、文字列はすべてテキストとして DOM に入れます
- 1 画面目より下のセクションには `defer` クラスを付けます。最初は `content-visibility: auto` で描画を省き、読み込み後に `app.js` が 1 つずつ描画します (スマホでの最初の描画を軽くするため)
- 日中韓のフォントは各 OS の名前を並べています。入っているフォントの名前がないと、ブラウザが文字ごとにフォントを探すため描画が遅くなります
- 内容を変えたら `config.mjs` の `updated` を更新します (ページの更新日、sitemap の lastmod、構造化データに使います)

## 公開前の確認

- Lighthouse (モバイルとデスクトップ) を全言語のページで実行し、5 つのカテゴリーがすべて 100 であること
- 幅 320px〜1920px で横にはみ出さないこと、ライト/ダークの両方で表示が崩れないこと
- ログイン後の管理画面は worker の `npm run demo` で確認できます (ルートの README を参照)
