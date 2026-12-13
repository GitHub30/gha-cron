# gha-cron

[English](README.md) | [日本語](README.ja.md) | [简体中文](README.zh.md) | **한국어** | [Tiếng Việt](README.vi.md)

GitHub Actions의 `schedule`은 혼잡할 때 수십 분씩 늦게 시작되거나, 아예 실행되지 않을 때가 있습니다.
gha-cron은 **Cloudflare Workers의 Cron Trigger에서 `workflow_dispatch`를 보내는 GitHub App**입니다.
워크플로에 `#cf-cron:` 주석을 한 줄만 쓰면 정시에 실행됩니다.
GitHub App이므로 개인 액세스 토큰을 발급하거나 갱신할 필요가 없습니다.

- 대시보드(GitHub Pages): https://github30.github.io/gha-cron/ko/
- Worker: https://gha-cron.6j.workers.dev

## 사용법

App을 설치한 저장소의 워크플로에 `#cf-cron:`을 씁니다.

```yaml
name: nightly
on:
  #cf-cron: 0 9 * * 1-5 timezone=Asia/Seoul
  #cf-cron: 0 21 * * * timezone=Asia/Seoul inputs.mode=night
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

- `#cf-cron:`은 YAML 주석이라 GitHub는 무시하고 gha-cron만 읽습니다. 한 파일에 몇 줄이든 쓸 수 있습니다.
- 워크플로에 `workflow_dispatch:` 트리거가 있어야 합니다(없으면 대시보드에 오류로 표시됩니다).
- GitHub의 `schedule`과 마찬가지로 **기본 브랜치**에 있는 `.github/workflows/*.yml` / `*.yaml`이 대상입니다.
  파일 추가·수정·삭제는 push 웹훅으로 감지해 몇 초 안에 반영됩니다.
- `schedule:`에서 옮겨 오는 경우에는 두 번 실행되지 않도록 `schedule:`을 지우세요.

### 문법

```
#cf-cron: <cron 식> [옵션…]
```

| 항목 | 설명 |
| --- | --- |
| cron 식 | "분 시 일 월 요일"의 다섯 필드(예: `*/15 9-18 * * 1-5`). `@hourly`, `@daily`, `@weekly`, `@monthly`, `@yearly`, `L`(말일), `MON#2`(둘째 월요일)도 쓸 수 있습니다. 최소 간격은 1분입니다. 일과 요일을 모두 지정하면 둘 중 하나만 맞아도 실행합니다(일반적인 cron과 같음). |
| `timezone=` / `tz=` | IANA 시간대(`Asia/Seoul` 등). 생략하면 `UTC`입니다. 서머타임도 처리합니다. |
| `ref=` | 실행할 브랜치나 태그. 생략하면 기본 브랜치입니다. |
| `inputs.<이름>=<값>` | `workflow_dispatch`의 inputs에 넘길 값. 여러 개 지정할 수 있습니다(최대 25개). 공백이 있는 값은 `"…"`로 감쌉니다. |

```yaml
#cf-cron: */5 * * * *                                # 5분마다 (UTC)
#cf-cron: 30 8 * * * tz=Asia/Seoul                   # 매일 08:30 (한국 시간)
#cf-cron: 0 10 * * MON#2 timezone=Asia/Seoul         # 매월 둘째 월요일 10:00
#cf-cron: 0 0 L * * timezone=Asia/Seoul ref=release  # 매월 말일 0:00에 release 브랜치에서 실행
#cf-cron: @daily inputs.target="all users" inputs.dry_run=false
```

대시보드의 [cron 검사기](https://github30.github.io/gha-cron/ko/#checker)에서 문법을 확인하고 다음 실행 시각을 미리 볼 수 있습니다(로그인 필요 없음).

## 대시보드(GitHub Pages)

`docs/`에 있는 정적 사이트로, `site/`의 소스에서 `node site/build.mjs`로 생성합니다(자세한 내용은 일본어로 된 [site/README.md](site/README.md) 참고).
영어, 일본어, 중국어(간체), 한국어, 베트남어를 지원하며, 처음 방문하면 브라우저 언어의 페이지를 엽니다. 라이트/다크 모드 전환과 PWA(설치 및 오프라인 표시)도 지원합니다.

- GitHub App 설치와 GitHub 로그인
- 내가 접근할 수 있는 저장소의 cron 목록(다음 실행, 마지막 실행, 지연, 실행 기록, 문법 오류)
- "지금 실행": 로그인한 사용자 본인의 권한으로 `workflow_dispatch`를 보냅니다
- "다시 동기화": 워크플로를 다시 읽습니다
- cron 검사기

로그인할 때 받은 사용자 토큰은 브라우저의 localStorage에만 저장되며, GitHub API와 Worker API를 호출할 때만 쓰입니다.

## 작동 방식

```
                 push / installation / repository 웹훅
 GitHub ───────────────────────────────────────────────▶ Worker  POST /webhook
   ▲                                                      │  동기화 큐에 추가
   │                                                      ▼
   │                                        GraphQL로 워크플로를 한꺼번에 가져옴
   │                                        → #cf-cron 해석 → D1 (schedules)
   │
   │   workflow_dispatch (installation token)   Cron Trigger (매분)
   └────────────────────────────────────────── 실행 시각이 된 schedules를 전송

 GitHub Pages (docs/) ── 사용자의 OAuth 토큰 ──▶ Worker  /api/*
```

- **동기화**: 기본 브랜치에 push해서 `.github/workflows/*.yml|yaml`이 추가·수정·삭제되면 저장소를 다시 검사합니다.
  App 설치·제거, 저장소 추가·삭제·이름 변경, 기본 브랜치 변경 등도 웹훅으로 반영합니다.
  웹훅을 놓칠 때를 대비해 하루 한 번 다시 검사하고, 6시간마다 저장소 목록을, 1시간마다 설치 목록을 대조합니다.
- **실행**: Cron Trigger가 매분 Worker를 시작하면, 실행 시각이 된 스케줄을 D1에서 원자적으로 확보한 뒤 `workflow_dispatch`를 보냅니다(두 번 보내지 않습니다).
  `return_run_details`로 실행 로그의 URL도 기록합니다.
- **시각 정확도**: Cloudflare의 `* * * * *`는 매분 정확히 0초가 아니라 Worker마다 정해진 초(예: 매분 38초)에 시작됩니다.
  그래서 다음 분의 0초에 실행할 것이 있으면 Worker 안에서 그 시각까지 기다렸다가 보냅니다.
  기다리는 동안 Worker가 멈추면 다음 시작 때(그만큼 늦게) 보냅니다.
- Worker가 멈춰 있었던 등의 이유로 실행을 여러 번 놓친 경우에는 한 번으로 합쳐서 실행하고, 예정 시각보다 1시간 넘게 지난 실행은 건너뜁니다.
- 실행 기록은 스케줄마다 최근 20건을 보관합니다.

## 설정

### 1. Worker(배포 완료)

<https://gha-cron.6j.workers.dev>에 배포되어 있습니다(D1 `gha-cron`, Cron Trigger `* * * * *`).
자신의 Cloudflare 계정에 다시 배포하려면 [직접 배포하기](#직접-배포하기)를 참고하세요.

### 2. GitHub App 만들기

1. 브라우저에서 `https://gha-cron.6j.workers.dev/setup?token=<SETUP_TOKEN>`을 엽니다(`SETUP_TOKEN`은 Worker의 시크릿).
2. App 이름(GitHub 전체에서 고유해야 함)과, 조직의 App으로 만들 경우 조직 이름을 입력하고, 공개 여부를 선택한 뒤 "GitHub で App を作成する"(GitHub에서 App 만들기) 버튼을 누릅니다. /setup 페이지는 일본어로 되어 있습니다.
3. GitHub의 확인 화면에서 "Create GitHub App"을 누르면 Worker로 돌아오고, App의 ID, 비공개 키, Webhook secret, Client secret이 D1에 저장됩니다.

만들어지는 App의 설정:

| 권한 | 용도 |
| --- | --- |
| Actions: Read and write | `workflow_dispatch` 전송 |
| Contents: Read-only | 워크플로 파일 읽기 |
| Metadata: Read-only | 필수 |

이벤트는 `push`와 `repository`입니다(설치 관련 이벤트는 항상 전달됩니다).
설치할 때 GitHub 로그인도 함께 하도록 설정되어 있습니다(`request_oauth_on_install`).

### 3. GitHub Pages 게시

저장소의 Settings → Pages → Build and deployment에서 Source를 "Deploy from a branch"로, Branch를 `docs/`가 있는 브랜치(예: `main`)와 `/docs` 폴더로 지정하고 저장합니다.
Worker의 URL은 `site/config.mjs`의 `apiBase`에 적혀 있으며, 빌드할 때 각 페이지에 들어갑니다.

### 4. App 설치

대시보드의 "GitHub App 설치"에서 cron을 쓸 저장소를 골라 설치합니다.
설치가 끝나면 자동으로 로그인되어 대시보드로 돌아오고, `#cf-cron:`을 쓴 워크플로가 목록에 표시됩니다.

## 직접 배포하기

```bash
cd worker
npm ci
npx wrangler login
npx wrangler d1 create gha-cron
```

출력된 `database_id`를 `worker/wrangler.jsonc`에 적고, `vars.PAGES_URL`을 자신의 GitHub Pages URL로 바꿉니다.
`site/config.mjs`의 `url`, `apiBase`, App URL 등도 자신의 것으로 바꾸고, `node site/build.mjs`로 `docs/`를 다시 생성하세요.

```bash
npm run db:init
npx wrangler deploy
openssl rand -hex 24
npx wrangler secret put SETUP_TOKEN
```

`openssl`로 만든 값을 `SETUP_TOKEN`으로 입력하고, `/setup?token=…`에서 App을 만듭니다.

- App 인증 정보는 기본적으로 D1의 `config` 테이블에 저장됩니다. Worker 시크릿(`GITHUB_APP_ID` `GITHUB_APP_SLUG` `GITHUB_APP_NAME` `GITHUB_CLIENT_ID` `GITHUB_CLIENT_SECRET` `GITHUB_PRIVATE_KEY` `GITHUB_WEBHOOK_SECRET`)으로 넘길 수도 있으며, 이 경우 시크릿이 우선합니다.
- `ALLOWED_ORIGINS`(쉼표로 구분)에 추가한 오리진에서도 API를 호출할 수 있습니다.
- 유료 플랜에서는 `SUBREQUEST_LIMIT`을 올리면 1분에 보낼 수 있는 건수가 늘어납니다.

## 제한 및 주의 사항

- Cloudflare 무료 플랜에서는 한 번 실행할 때 쓸 수 있는 하위 요청(subrequest)이 50건이므로, 1분에 약 40건까지 `workflow_dispatch`를 보낼 수 있습니다. 넘치는 건은 다음 분에 보냅니다.
- Cron Trigger는 정시에 시작되지만, 시작된 작업이 GitHub 쪽에서 러너가 빌 때까지 기다릴 수 있습니다.
- `workflow_dispatch`로 시작된 실행에서는 `github.event_name`이 `workflow_dispatch`이고, `github.event.schedule`은 쓸 수 없습니다. 필요하면 `inputs.<이름>=`으로 값을 넘기세요.
- 전송에는 App의 설치 토큰(installation token)을 쓰므로, 실행자는 App의 봇이 됩니다.

## 개발

```bash
cd worker
npm ci
npm test
npm run typecheck
npm run test:e2e
```

- `npm test`: 파서, 암호 처리, cron 설명문의 단위 테스트(vitest)
- `npm run test:e2e`: `wrangler dev`와 GitHub 모의 서버를 띄워 App 생성, 웹훅, 동기화, 매분 전송, API, OAuth까지 처음부터 끝까지 확인합니다
- `npm run demo`: E2E 테스트 도중에 멈추고, 모의 GitHub에 연결된 데모용 Worker를 계속 실행해 둡니다. 저장소 루트에서 `python3 -m http.server 8000 -d docs`를 실행하고 `http://localhost:8000/?api=http://127.0.0.1:8799#access_token=ghu_user`를 열면 로그인한 상태의 대시보드를 써 볼 수 있습니다(`?api=`는 localhost에서 열었을 때만 유효합니다. 사용자 이름과 아바타는 실제 GitHub API에서 가져올 수 없어 표시되지 않습니다)
- `npm run build:ui`: `worker/src/browser.ts`(파서와 cron 계산)를 `docs/vendor/cf-cron.js`로 번들합니다. Worker와 대시보드가 같은 파서를 쓰기 위한 것으로, 파서를 바꾸면 실행하세요

### 디렉터리 구조

```
site/                 GitHub Pages 소스 (node site/build.mjs로 docs/ 생성)
  build.mjs           페이지, manifest, Service Worker, sitemap, llms.txt 등을 출력
  config.mjs          URL 등의 설정
  i18n/               번역 (en, ja, zh, ko, vi)
  src/                app.js, style.css, sw.js, svg.mjs (아이콘), SKILL.md
  render-images.cjs   아이콘, OGP 이미지, PWA용 스크린샷 생성 (Playwright)
docs/                 GitHub Pages로 공개하는 파일 (생성물. qiita/ 이미지만 직접 관리)
  vendor/cf-cron.js   worker/src/browser.ts에서 생성
worker/
  schema.sql          D1 스키마
  wrangler.jsonc      Worker 설정 (Cron Trigger, D1, 환경 변수)
  src/
    index.ts          라우팅과 Cron Trigger 핸들러
    scheduler.ts      매분 전송과 정기 유지 보수
    sync.ts           워크플로 동기화 (GraphQL 일괄 조회, 동기화 큐)
    webhook.ts        웹훅 처리
    parse.ts          #cf-cron 해석
    cron.ts           다음 실행 시각 계산 (croner)
    github.ts         GitHub API (App JWT, installation token, dispatch)
    auth.ts           GitHub 로그인 (OAuth)
    api.ts            대시보드용 API
    setup.ts          GitHub App 생성 (manifest flow)
  test/               단위 테스트와 E2E
```

### Worker API

| 메서드와 경로 | 내용 |
| --- | --- |
| `GET /health` | 상태 확인 |
| `GET /api/config` | App 정보(설치 URL 등) |
| `GET /api/installations` | 로그인한 사용자가 접근할 수 있는 설치, 저장소, 스케줄(`Authorization: Bearer <사용자 토큰>` 필요) |
| `POST /api/repositories/:id/sync` | 저장소 다시 동기화(로그인 필요) |
| `POST /api/schedules/:id/dispatch` | 지금 실행(로그인 필요, 사용자 본인의 권한으로 전송) |
| `POST /webhook` | GitHub App 웹훅(서명 검증) |
| `GET /auth/login` `GET /auth/callback` `POST /auth/logout` | GitHub 로그인 |
| `GET /setup` `GET /setup/callback` | GitHub App 생성(`SETUP_TOKEN` 필요) |
