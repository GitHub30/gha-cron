# gha-cron

[English](README.md) | [日本語](README.ja.md) | **简体中文** | [한국어](README.ko.md) | [Tiếng Việt](README.vi.md)

GitHub Actions 的 `schedule` 在繁忙时可能会延迟几十分钟才开始运行，有时甚至根本不运行。
gha-cron 是一个**从 Cloudflare Workers 的 Cron Trigger 发送 `workflow_dispatch` 的 GitHub App**。
只需在工作流中写一行 `#cf-cron:` 注释，它就会准时运行。
由于它是 GitHub App，无需创建或更新个人访问令牌。

- 仪表板（GitHub Pages）：<https://github30.github.io/gha-cron/zh/>
- Worker：<https://gha-cron.6j.workers.dev>

## 使用方法

在已安装该 App 的仓库中，在工作流里写上 `#cf-cron:`。

```yaml
name: nightly
on:
  #cf-cron: 0 9 * * 1-5 timezone=Asia/Shanghai
  #cf-cron: 0 21 * * * timezone=Asia/Shanghai inputs.mode=night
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

- `#cf-cron:` 是 YAML 注释，GitHub 会忽略它，只有 gha-cron 会读取。一个文件中可以写任意多行。
- 工作流需要 `workflow_dispatch:` 触发器（没有时，仪表板会显示错误）。
- 与 GitHub 的 `schedule` 一样，只有**默认分支**上的 `.github/workflows/*.yml` / `*.yaml` 才会生效。
  文件的添加、修改和删除通过 push Webhook 检测，几秒内即可生效。
- 从 `schedule:` 迁移时，请删除 `schedule:`，以免工作流运行两次。

### 语法

```
#cf-cron: <cron 表达式> [选项…]
```

| 项目 | 说明 |
| --- | --- |
| cron 表达式 | “分 时 日 月 星期”五个字段（例如 `*/15 9-18 * * 1-5`）。也可以使用 `@hourly`、`@daily`、`@weekly`、`@monthly`、`@yearly`、`L`（每月最后一天）和 `MON#2`（第 2 个周一）。最短间隔为 1 分钟。同时指定日期和星期时，满足其一即运行（与标准 cron 相同）。 |
| `timezone=` / `tz=` | IANA 时区（例如 `Asia/Shanghai`）。默认为 `UTC`。自动处理夏令时。 |
| `ref=` | 要运行的分支或标签。默认为默认分支。 |
| `inputs.<名称>=<值>` | 传给 `workflow_dispatch` inputs 的值。可以指定多个（最多 25 个）。含空格的值请用 `"…"` 括起来。 |

```yaml
#cf-cron: */5 * * * *                                   # 每 5 分钟（UTC）
#cf-cron: 30 8 * * * tz=Asia/Shanghai                   # 每天 08:30（北京时间）
#cf-cron: 0 10 * * MON#2 timezone=Asia/Shanghai         # 每月第 2 个周一 10:00
#cf-cron: 0 0 L * * timezone=Asia/Shanghai ref=release  # 每月最后一天 0:00，在 release 分支上运行
#cf-cron: @daily inputs.target="all users" inputs.dry_run=false
```

在仪表板的 [cron 检查器](https://github30.github.io/gha-cron/zh/#checker)中，可以检查语法并预览接下来的运行时间（无需登录）。

## 仪表板（GitHub Pages）

这是 `docs/` 中的静态网站，由 `site/` 中的源码通过 `node site/build.mjs` 生成（详见日文文档 [site/README.md](site/README.md)）。
它支持英语、日语、简体中文、韩语和越南语，首次访问时会打开浏览器语言对应的页面。还支持浅色/深色模式切换和 PWA（可以安装，也可以离线查看）。

- 安装 GitHub App 并使用 GitHub 登录
- 你有权访问的仓库中的 cron 列表（下次运行、上次运行、延迟、运行历史和语法错误）
- “立即运行”：以已登录用户自己的权限发送 `workflow_dispatch`
- “重新同步”：重新读取工作流
- cron 检查器

登录时获得的用户令牌只保存在浏览器的 localStorage 中，只用于调用 GitHub API 和 Worker 的 API。

## 工作原理

```
                 push / installation / repository Webhook
 GitHub ───────────────────────────────────────────────▶ Worker  POST /webhook
   ▲                                                      │  加入同步队列
   │                                                      ▼
   │                                        通过 GraphQL 批量获取工作流
   │                                        → 解析 #cf-cron → D1 (schedules)
   │
   │   workflow_dispatch (installation token)   Cron Trigger（每分钟）
   └────────────────────────────────────────── 发送已到运行时间的 schedules

 GitHub Pages (docs/) ── 用户的 OAuth 令牌 ──▶ Worker  /api/*
```

- **同步**：当推送到默认分支的提交添加、修改或删除了 `.github/workflows/*.yml|yaml` 时，会重新扫描该仓库。
  App 的安装与卸载，仓库的添加、删除、重命名，默认分支的变更等，也会通过 Webhook 同步。
  为防止遗漏 Webhook，还会每天重新扫描一次、每 6 小时核对一次仓库列表、每小时核对一次安装列表。
- **运行**：Cron Trigger 每分钟启动一次 Worker，先在 D1 中原子地锁定到期的计划任务，再发送 `workflow_dispatch`（因此不会重复运行）。
  还会通过 `return_run_details` 记录运行日志的 URL。
- **时间精度**：Cloudflare 的 `* * * * *` 并不是在每分钟的第 0 秒整启动，而是在每个 Worker 固定的某一秒启动（例如每分钟的第 38 秒）。
  因此，如果下一分钟的第 0 秒有计划运行，Worker 会在内部等到那一刻再发送。
  如果 Worker 在等待期间停止，则会在下次启动时发送（相应地延迟）。
- 如果因 Worker 停止等原因错过了多次运行，会合并为一次运行；比计划时间晚 1 小时以上的运行会被跳过。
- 每个计划任务保留最近 20 条运行记录。

## 设置步骤

### 1. Worker（已部署）

已部署在 <https://gha-cron.6j.workers.dev>（D1 `gha-cron`，Cron Trigger `* * * * *`）。
如需在你自己的 Cloudflare 账号中重新部署，请参阅[部署到自己的环境](#部署到自己的环境)。

### 2. 创建 GitHub App

1. 在浏览器中打开 `https://gha-cron.6j.workers.dev/setup?token=<SETUP_TOKEN>`（`SETUP_TOKEN` 是 Worker 的密钥）。
2. 输入 App 名称（在整个 GitHub 中必须唯一）和组织名称（App 归属于组织时填写），选择是否公开，然后点击“GitHub で App を作成する”（在 GitHub 上创建 App）。/setup 页面为日文。
3. 在 GitHub 的确认页面点击“Create GitHub App”后会返回 Worker，App 的 ID、私钥、Webhook secret 和 Client secret 会保存到 D1。

创建的 App 的设置：

| 权限 | 用途 |
| --- | --- |
| Actions: Read and write | 发送 `workflow_dispatch` |
| Contents: Read-only | 读取工作流文件 |
| Metadata: Read-only | 必需 |

订阅的事件为 `push` 和 `repository`（与安装相关的事件总会送达）。
App 设置为在安装时同时进行 GitHub 登录（`request_oauth_on_install`）。

### 3. 发布 GitHub Pages

在仓库的 Settings → Pages → Build and deployment 中，将 Source 设为“Deploy from a branch”，将 Branch 设为包含 `docs/` 的分支（例如 `main`）和 `/docs` 文件夹，然后保存。
Worker 的 URL 写在 `site/config.mjs` 的 `apiBase` 中，构建时会嵌入到各个页面。

### 4. 安装 App

在仪表板上点击“安装 GitHub App”，选择要使用 cron 的仓库并安装。
安装后会自动登录并返回仪表板，写有 `#cf-cron:` 的工作流会显示在列表中。

## 部署到自己的环境

```bash
cd worker
npm ci
npx wrangler login
npx wrangler d1 create gha-cron
```

把输出的 `database_id` 写入 `worker/wrangler.jsonc`，并把 `vars.PAGES_URL` 改为你自己的 GitHub Pages URL。
同时把 `site/config.mjs` 中的 `url`、`apiBase`、App 的 URL 等改成你自己的，并用 `node site/build.mjs` 重新生成 `docs/`。

```bash
npm run db:init
npx wrangler deploy
openssl rand -hex 24
npx wrangler secret put SETUP_TOKEN
```

将 `openssl` 生成的值作为 `SETUP_TOKEN` 输入，然后通过 `/setup?token=…` 创建 App。

- App 的凭据默认保存在 D1 的 `config` 表中。也可以通过 Worker 的密钥（`GITHUB_APP_ID` `GITHUB_APP_SLUG` `GITHUB_APP_NAME` `GITHUB_CLIENT_ID` `GITHUB_CLIENT_SECRET` `GITHUB_PRIVATE_KEY` `GITHUB_WEBHOOK_SECRET`）传入，此时以密钥为准。
- 添加到 `ALLOWED_ORIGINS`（逗号分隔）中的源（origin）也可以调用 API。
- 在付费套餐中，提高 `SUBREQUEST_LIMIT` 可以增加每分钟能发送的数量。

## 限制与注意事项

- 在 Cloudflare 免费套餐中，每次调用最多可以发起 50 个子请求，因此每分钟最多可发送约 40 次 `workflow_dispatch`。超出的部分会在下一分钟发送。
- Cron Trigger 会准时启动，但被启动的作业仍可能在 GitHub 上等待空闲的运行器。
- 在由 `workflow_dispatch` 启动的运行中，`github.event_name` 为 `workflow_dispatch`，无法使用 `github.event.schedule`。如有需要，请用 `inputs.<名称>=` 传递值。
- 发送时使用 App 的安装令牌（installation token），因此执行者是 App 的机器人账号。

## 开发

```bash
cd worker
npm ci
npm test
npm run typecheck
npm run test:e2e
```

- `npm test`：解析器、密码学工具函数和 cron 说明文本的单元测试（vitest）
- `npm run test:e2e`：启动 `wrangler dev` 和 GitHub 模拟服务器，端到端验证 App 创建、Webhook、同步、每分钟发送、API 和 OAuth
- `npm run demo`：在 E2E 测试中途停下，让连接到模拟 GitHub 的演示用 Worker 保持运行。在仓库根目录运行 `python3 -m http.server 8000 -d docs`，然后打开 `http://localhost:8000/?api=http://127.0.0.1:8799#access_token=ghu_user`，即可试用已登录状态的仪表板（`?api=` 仅在 localhost 上打开时有效；用户名和头像无法从真实的 GitHub API 获取，因此不会显示）
- `npm run build:ui`：把 `worker/src/browser.ts`（解析器和 cron 计算）打包到 `docs/vendor/cf-cron.js`，让 Worker 和仪表板使用同一个解析器。修改解析器后请运行它

### 目录结构

```
site/                 GitHub Pages 的源码（用 node site/build.mjs 生成 docs/）
  build.mjs           输出页面、manifest、Service Worker、sitemap、llms.txt 等
  config.mjs          URL 等设置
  i18n/               翻译（en、ja、zh、ko、vi）
  src/                app.js、style.css、sw.js、svg.mjs（图标）、SKILL.md
  render-images.cjs   生成图标、OGP 图片和 PWA 截图（Playwright）
docs/                 在 GitHub Pages 上发布的文件（生成产物；只有 qiita/ 中的图片是手动管理的）
  vendor/cf-cron.js   由 worker/src/browser.ts 生成
worker/
  schema.sql          D1 的表结构
  wrangler.jsonc      Worker 的配置（Cron Trigger、D1、环境变量）
  src/
    index.ts          路由和 Cron Trigger 处理程序
    scheduler.ts      每分钟发送和定期维护
    sync.ts           工作流同步（GraphQL 批量获取、同步队列）
    webhook.ts        Webhook 处理
    parse.ts          #cf-cron 解析
    cron.ts           计算下次运行时间（croner）
    github.ts         GitHub API（App JWT、installation token、dispatch）
    auth.ts           GitHub 登录（OAuth）
    api.ts            仪表板使用的 API
    setup.ts          创建 GitHub App（manifest flow）
  test/               单元测试和 E2E 测试
```

### Worker API

| 方法和路径 | 说明 |
| --- | --- |
| `GET /health` | 健康检查 |
| `GET /api/config` | App 信息（安装 URL 等） |
| `GET /api/installations` | 登录用户可以访问的安装、仓库和计划任务（需要 `Authorization: Bearer <用户令牌>`） |
| `POST /api/repositories/:id/sync` | 重新同步仓库（需要登录） |
| `POST /api/schedules/:id/dispatch` | 立即运行（需要登录，以用户自己的权限发送） |
| `POST /webhook` | GitHub App 的 Webhook（验证签名） |
| `GET /auth/login` `GET /auth/callback` `POST /auth/logout` | GitHub 登录 |
| `GET /setup` `GET /setup/callback` | 创建 GitHub App（需要 `SETUP_TOKEN`） |
