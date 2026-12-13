// 日本語。キーは en.mjs と同じ。
export default {
  code: "ja",
  htmlLang: "ja",
  intl: "ja-JP",
  ogLocale: "ja_JP",
  name: "日本語",
  flag: "jp",
  tz: "Asia/Tokyo",
  langNames: { en: "英語", ja: "日本語", zh: "中国語（簡体字）", ko: "韓国語", vi: "ベトナム語" },
  langMenu: { label: "言語" },
  skip: "本文へスキップ",
  copy: "コピー",
  copied: "コピーしました",
  copyFailed: "コピーできませんでした",

  meta: {
    title: "gha-cron: GitHub Actions の cron を時間どおりに実行",
    description:
      "GitHub Actions の schedule: は実行が何十分も遅れることがあります。gha-cron は予定時刻の0秒に workflow_dispatch を送信。タイムゾーン指定と1分間隔にも対応。",
    ogImageAlt: "gha-cron: GitHub Actions の cron を時間どおりに。ワークフローファイルに書いた #cf-cron の行。",
    appDescription:
      "GitHub Actions のワークフローに書いた #cf-cron コメントを読み取り、予定時刻の0秒ちょうどに workflow_dispatch を送る GitHub App と Cloudflare Worker。",
  },
  nav: { label: "メイン", checker: "チェッカー", how: "しくみ", guide: "使い方", faq: "FAQ" },
  theme: { system: "テーマ: システム設定", light: "テーマ: ライト", dark: "テーマ: ダーク" },
  signIn: { long: "GitHub でログイン", short: "ログイン" },

  hero: {
    eyebrow: "GitHub App · Cloudflare Workers",
    title: "GitHub Actions の cron を*時間どおり*に",
    lead:
      "GitHub の `schedule:` トリガーは、実行の開始が何十分も遅れることがよくあります。gha-cron はワークフローに書いた `#cf-cron:` コメントを読み取り、予定時刻の0秒ちょうどに Cloudflare Worker から `workflow_dispatch` を送ります。",
    install: "GitHub App をインストール",
    try: "cron チェッカーを試す",
    signIn: "インストール済みの方は [GitHub でログイン]({login}) すると、設定済みのスケジュールを確認できます。",
    codeLabel: "#cf-cron の行があるワークフローの例",
    raceSlow: "中央値25分56秒の遅れ",
    raceFast: "0秒ちょうどに送信",
    raceSource:
      "`schedule:` の遅れは2026年8月の[10日間の計測]({bakeOff})より。どちらの方法でも、ジョブがランナーの空きを待つことはあります。",
  },

  features: {
    kicker: "gha-cron を使う理由",
    title: "当てにできるスケジュール",
    items: [
      {
        icon: "clock",
        title: "分単位で正確",
        text: "Worker は毎分起動し、0秒になるのを待ってから `workflow_dispatch` を送ります。毎分の実行もできます（`schedule:` は最短5分間隔）。",
      },
      {
        icon: "globe",
        title: "好きなタイムゾーンで",
        text: "`timezone=Asia/Tokyo` のように IANA タイムゾーンを指定できます。夏時間にも対応。省略時は UTC です。",
      },
      {
        icon: "shield",
        title: "トークン管理は不要",
        text: "GitHub App なので、有効期限の短いトークンと3つの権限（Actions: write、Contents: read、Metadata: read）だけで動きます。個人アクセストークンやシークレットは不要です。",
      },
      {
        icon: "pulse",
        title: "履歴と遅延を確認",
        text: "ログインすると、スケジュールごとに次回の実行、前回の結果、送信の遅れ、直近20回の履歴を実行ログへのリンク付きで確認できます。",
      },
    ],
  },

  dash: { title: "あなたのスケジュール", showAll: "cron の無いリポジトリも表示", reload: "再読み込み", addRepos: "リポジトリを追加" },

  checker: {
    kicker: "ログイン不要",
    title: "cron チェッカー",
    lead: "`#cf-cron:` の行を確認し、次回以降の実行時刻をプレビューします。処理はすべてブラウザ内で行い、何も送信しません。",
    example: "0 9 * * 1-5 timezone=Asia/Tokyo",
    button: "チェック",
    hint: "cron 式に続けて、必要なら `timezone=`、`ref=`、`inputs.名前=値` を書きます。時刻はスケジュールのタイムゾーンで表示します。",
    runs: "次の8回",
    noscript: "次回以降の実行時刻を表示するには JavaScript を有効にしてください。",
    snippet: "ワークフローに書く行",
  },

  how: {
    kicker: "しくみ",
    title: "3ステップで設定",
    lead: "ワークフローは普通の GitHub Actions のまま。gha-cron は時計の役目だけを担います。",
    steps: [
      {
        title: "GitHub App をインストール",
        text: "対象のリポジトリを選びます。gha-cron はワークフローファイルを読んでワークフローを起動します。App にコードへの書き込み権限はありません。",
      },
      {
        title: "`#cf-cron:` の行を追加",
        text: "`on:` の下、`workflow_dispatch:` の隣に書きます。YAML のコメントなので GitHub には無視され、gha-cron だけが読みます。",
      },
      {
        title: "デフォルトブランチに push",
        text: "push の Webhook で、数秒以内にファイルが読み込まれます。以後は Worker が予定どおりに `workflow_dispatch` を送ります。",
      },
    ],
    underTitle: "内部のしくみ",
    under: [
      "Cron Trigger（`* * * * *`）で動く Cloudflare Worker が、実行時刻を迎えたスケジュールを D1 データベース上で確保してから送信するので、同じ回を二重に送ることはありません。",
      "Cloudflare は Worker を毎分決まった秒に起動します。次の分に実行予定があれば、Worker は0秒まで待ってから送信します。",
      "障害などで実行を逃した場合は1回にまとめて実行し、予定時刻を1時間以上過ぎた分はスキップします。",
      "push、インストール、リポジトリ名の変更、デフォルトブランチの変更などは Webhook で反映し、取りこぼしは1日1回の再スキャンで拾います。",
      "Cloudflare の無料プランでは、1分あたり約40件まで送信できます。超えた分は次の分に送ります。",
    ],
  },

  guide: {
    kicker: "使い方",
    title: "#cf-cron の書き方",
    lead: "1行が1つのスケジュールです。1つのワークフローファイルに何行でも書けます。",
    exampleTitle: "例",
    notes: [
      "ワークフローには `workflow_dispatch:` トリガーが必要です。無い場合は管理画面にエラーが表示されます。",
      "`schedule:` と同じく、**デフォルトブランチ**にあるワークフローファイル（`.github/workflows/*.yml` と `*.yaml`）が対象です。",
      "`schedule:` から移行する場合は、二重に実行されないよう `schedule:` を削除してください。",
      "この方法で起動したランでは `github.event_name` が `workflow_dispatch` になり、`github.event.schedule` は空です。値を渡すには `inputs.名前=` を使います。",
    ],
    syntaxTitle: "書式",
    syntax: "#cf-cron: <cron 式> [timezone=地域/都市] [ref=ブランチ] [inputs.名前=値 …]",
    table: [
      {
        k: "cron 式",
        v: "「分 時 日 月 曜日」の5フィールド（例: `*/15 9-18 * * 1-5`）。`@hourly`、`@daily`、`@weekly`、`@monthly`、`@yearly`、`L`（月末）、`MON#2`（第2月曜）も使えます。日と曜日の両方を指定した場合は、どちらかに一致すれば実行します（通常の cron と同じ）。",
      },
      { k: "`timezone=` または `tz=`", v: "`Asia/Tokyo` などの IANA タイムゾーン。省略時は `UTC`。夏時間にも対応します。" },
      { k: "`ref=`", v: "実行するブランチまたはタグ。省略時はデフォルトブランチ。" },
      {
        k: "`inputs.名前=値`",
        v: "`workflow_dispatch` の inputs に渡す値（最大25個）。空白を含む値は `inputs.msg=\"hello world\"` のように引用符で囲みます。各 input はワークフロー側で宣言してください。宣言が無いと GitHub が実行を拒否します。",
      },
    ],
    examplesTitle: "その他の例",
    examplesHead: ["行", "意味"],
  },

  compare: {
    kicker: "比較",
    title: "gha-cron と GitHub の schedule トリガー",
    lead: "どちらも同じワークフローを GitHub のランナーで動かします。違うのは、誰が時刻を管理するかです。",
    head: ["項目", "GitHub の `schedule:`", "gha-cron"],
    rows: [
      ["開始時刻", "遅れがちです。2026年8月の10日間の計測では、中央値25分56秒、最大10時間以上の遅れ。", false, "予定時刻の0秒に `workflow_dispatch` を送信。各回の遅れは管理画面で確認できます。", true],
      ["混雑する時間帯", "毎時0分など負荷の高い時間帯に遅れやすく、キューに入ったジョブが破棄されることもあります。", false, "GitHub のスケジューラーの負荷に関係なく、予定の秒に Worker が送信します。", true],
      ["最短間隔", "5分", false, "1分", true],
      ["タイムゾーン", "`timezone:`（2026年3月から）", true, "`timezone=` で任意の IANA タイムゾーン", true],
      ["活動の無い公開リポジトリ", "60日間アクティビティが無いと、スケジュール実行のワークフローが無効化されます。", false, "影響なし: ワークフローに `schedule:` トリガーがありません。", true],
      ["実行履歴", "Actions タブにランが並ぶだけで、遅れは表示されません", false, "次回の実行、遅れ、直近20回を管理画面で確認できます", true],
    ],
    sources:
      "出典: [GitHub Docs: schedule]({ghDocsSchedule})、[GitHub Changelog（2026年3月）]({ghChangelogTz})、[Joseph Lorenzo Hall「A Small Bake-Off for Unreliable GitHub Scheduling」]({bakeOff})。",
  },

  faq: {
    kicker: "FAQ",
    title: "よくある質問",
    items: [
      {
        q: "GitHub Actions の schedule が遅れるのはなぜですか？",
        a: [
          "GitHub はスケジュール実行をキューに入れ、処理できるときに開始します。ドキュメントには、負荷の高い時間帯（特に毎時0分）は遅れることがあり、キューに入ったジョブが破棄される場合もあると書かれています。",
          "2026年8月の10日間の計測では、`schedule:` の開始は中央値で25分56秒遅れ、最も遅いものは10時間以上遅れました（[計測結果]({bakeOff})）。",
        ],
      },
      {
        q: "gha-cron はどうやって時間どおりに起動するのですか？",
        a: [
          "Cloudflare Worker が毎分動いています。実行時刻を迎えたスケジュールがあると0秒まで待ち、GitHub の `workflow_dispatch` API でそのワークフローを起動します。そのため、スケジュール実行用のキューで待たされることはありません。",
          "ほかのジョブと同じく、ランナーの空きを待つことはあります。",
        ],
      },
      {
        q: "ワークフローはどう変更すればよいですか？",
        a: [
          "`on:` の下に `#cf-cron:` の行を追加し、ワークフローに `workflow_dispatch:` トリガーがあることを確認して、デフォルトブランチに push します。例: `#cf-cron: 0 9 * * 1-5 timezone=Asia/Tokyo`",
          "`schedule:` もある場合は削除してください。残すと二重に実行されます。",
        ],
      },
      {
        q: "毎分実行できますか？",
        a: [
          "できます: `#cf-cron: * * * * *`。GitHub の `schedule:` は最短5分間隔です。",
          "Actions の利用時間に注意してください。プライベートリポジトリでは各ジョブが最低1分として課金されるため、毎分実行すると1日に1,440分以上を使います。",
        ],
      },
      {
        q: "タイムゾーンと夏時間はどう扱われますか？",
        a: [
          "`timezone=`（または `tz=`）に `timezone=Asia/Tokyo` のような IANA 名を書くと、そのタイムゾーンの時刻で実行します。夏時間の切り替えにも従います。省略時は UTC です。",
        ],
      },
      {
        q: "GitHub App はどんな権限を求めますか？",
        a: [
          "Actions: write（ワークフローの起動）、Contents: read（ワークフローファイルの読み取り）、Metadata: read の3つです。ワークフローの変更に気づくため、push と repository のイベントを受け取ります。",
          "App から見えるリポジトリは自分で選べます。コード、Issue、リポジトリの設定への書き込み権限はありません。なお Actions: write はワークフロー実行のキャンセル・再実行・削除やワークフローの有効化・無効化もできる権限で、Contents: read は選んだリポジトリのすべてのファイルを読める権限ですが、gha-cron が行うのはワークフローファイルの読み取りと `workflow_dispatch` の送信だけです。",
        ],
      },
      {
        q: "ログインのトークンはどこに保存されますか？",
        a: [
          "ブラウザの localStorage だけです。トークンは URL のフラグメント（ブラウザがサーバーに送らない部分）で受け取り、管理画面から GitHub API と gha-cron の Worker を呼ぶときにだけ使います。ログアウトすると GitHub 上で無効化されます。",
          "スケジュール実行には使いません。Worker は GitHub App の短期間だけ有効なインストールトークンを使います。",
        ],
      },
      {
        q: "ランの実行者には誰が表示されますか？",
        a: ["スケジュール実行は GitHub App が起動するので、実行者は App のボットアカウント `actions-cron[bot]` です。管理画面の「今すぐ実行」で起動したランは、あなた自身のアカウントになります。"],
      },
      {
        q: "実行を逃した場合はどうなりますか？",
        a: ["障害などで Worker が動けなかった場合、逃した回は1回にまとめて実行します。予定時刻を1時間以上過ぎた分はスキップし、履歴に「スキップ」と表示します。"],
      },
      {
        q: "inputs を渡したり、別のブランチで実行したりできますか？",
        a: [
          "できます。`inputs.名前=値` で `workflow_dispatch` の inputs を渡せ（最大25個。空白を含む値は引用符で囲みます）、`ref=` でブランチやタグを指定できます。各 input はワークフローの `workflow_dispatch:` の下で宣言してください。",
        ],
      },
      {
        q: "プライベートリポジトリでも使えますか？",
        a: ["使えます。GitHub App をインストールすれば、同じように動きます。"],
      },
      {
        q: "自分で運用することはできますか？",
        a: [
          "できます。[ソースコード]({repo})を GitHub で公開しています（Cloudflare Worker と D1 データベース、このサイト）。Worker をデプロイし、`/setup` ページで自分の GitHub App を作成して、サイトの接続先を自分の Worker に変えてください。",
        ],
      },
    ],
  },

  cta: {
    title: "スケジュールを時間どおりに",
    text: "GitHub App をインストールし、コメントを1行書いて push するだけです。",
    install: "GitHub App をインストール",
    source: "ソースコードを見る",
  },

  footer: {
    tagline: "GitHub Actions のワークフローを、Cloudflare Worker から予定どおりの時刻に実行します。",
    project: "プロジェクト",
    source: "ソースコード",
    app: "GitHub App",
    llms: "llms.txt（AI ツール向け）",
    article: "解説記事（Qiita）",
    installApp: "このサイトをアプリとしてインストール",
    languages: "言語",
    updated: "更新日: {date}",
    trademark: "GitHub、GitHub Actions は GitHub, Inc. の商標です。Cloudflare は Cloudflare, Inc. の商標です。gha-cron はいずれの企業とも関係ありません。",
  },

  app: {
    valid: "OK",
    error: "エラー",
    yourTime: "ローカル時刻: {time}",
    signOut: "ログアウト",
    signedOut: "ログアウトしました。",
    account: "{login} でログイン中。GitHub のプロフィールを開く",
    signedIn: "ログイン中",
    installed: "GitHub App をインストールしました。ワークフローを読み込んでいます…",
    loginFailed: "ログインできませんでした。",
    loginCancelled: "ログインはキャンセルされました。",
    loginIgnored: "このブラウザで始めたログインではないため、使いませんでした。",
    revokeFailed: "このブラウザではログアウトしましたが、GitHub 側でログインを無効にできませんでした。GitHub の設定から取り消せます:",
    revokeLink: "認可済みの GitHub Apps",
    expired: "ログインの有効期限が切れました。",
    signInAgain: "もう一度ログイン",
    cannotConnect: "gha-cron の Worker（{url}）に接続できません。",
    loading: "読み込み中…",
    noInstall: "まだどのアカウントにも GitHub App がインストールされていません。",
    install: "GitHub App をインストール",
    allRepos: "すべてのリポジトリ",
    selectedRepos: "選択したリポジトリ",
    repoCount: { other: "{n} 件" },
    suspended: "一時停止中",
    installSettings: "インストール設定",
    hiddenRepos: { other: "cron の無いリポジトリ {n} 件を非表示にしています。" },
    partial: "リポジトリが多いため、一部のみ表示しています。",
    noCronYet: "#cf-cron が書かれたワークフローはまだありません。下の「使い方」を参考に追加して push してください。",
    noCronRepo: "#cf-cron が書かれたワークフローはありません。",
    readingWorkflows: "ワークフローを読み込み中…",
    private: "プライベート",
    archived: "アーカイブ済み",
    branchTitle: "実行するブランチ（デフォルトブランチ）",
    syncError: "同期エラー",
    syncPending: "同期待ち",
    synced: "同期 {time}",
    resync: "再同期",
    resyncTitle: "ワークフローファイルを今すぐ読み直します",
    syncing: "同期中…",
    resynced: "{repo} を再同期しました。",
    resyncFailed: "再同期できませんでした: {error}",
    unknownError: "不明なエラー",
    colWorkflow: "ワークフロー",
    colSchedule: "スケジュール",
    colNext: "次回",
    colLast: "前回",
    colActions: "操作",
    runNow: "今すぐ実行",
    runNowTitle: "あなたの権限で今すぐ workflow_dispatch を送ります",
    noWrite: "このリポジトリへの書き込み権限がありません。",
    fixFirst: "エラーを直すと実行できます。",
    confirmRun: "{repo} の {file} を今すぐ実行しますか？",
    started: "実行しました。",
    openLog: "実行ログを開く",
    runFailed: "実行できませんでした: {error}",
    noUpcoming: "予定なし",
    laterRuns: "その後の予定",
    history: "履歴（{n}）",
    manual: "手動",
    late: "遅延 {d}",
    log: "ログ",
    runLog: "実行ログ",
    notRunYet: "まだ実行されていません",
    noScheduledRunYet: "定期実行はまだです",
    ok: "成功",
    skipped: "スキップ",
    failed: "失敗",
    activeSchedules: "有効な cron",
    errorSchedules: "エラーのある cron",
    nextUp: "次: {name}",
    avgDelay: { other: "平均遅延（直近{n}回）" },
    server: {
      signInRequired: "ログインしてください",
      sessionExpired: "ログインの有効期限が切れました。もう一度ログインしてください",
      appNotConfigured: "GitHub App がまだ設定されていません (/setup)",
      noRepoAccess: "このリポジトリにアクセスできません",
      repoNotFound: "リポジトリが見つかりません (アプリがインストールされているか確認してください)",
      scheduleNotFound: "スケジュールが見つかりません",
      scheduleHasError: "このスケジュールにはエラーがあります: {error}",
      defaultBranchUnknown: "デフォルトブランチが不明です。再同期してください",
      repoAccessFailed: "リポジトリにアクセスできません: {error}",
      skipSuspended: "インストールが一時停止中のためスキップしました",
      skipArchived: "リポジトリがアーカイブされているためスキップしました",
      skipLate: "実行予定時刻を1時間以上過ぎていたためスキップしました",
      busy: "処理が多すぎるため途中で止めました。少し待ってから再読み込みしてください",
    },
  },
};
