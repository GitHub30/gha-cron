# gha-cron

[English](README.md) | [日本語](README.ja.md) | [简体中文](README.zh.md) | [한국어](README.ko.md) | **Tiếng Việt**

Trigger `schedule` của GitHub Actions có thể bắt đầu trễ hàng chục phút khi GitHub tải cao, và đôi khi hoàn toàn không chạy.
gha-cron là một **GitHub App gửi `workflow_dispatch` từ Cron Trigger của Cloudflare Workers**.
Chỉ cần viết một dòng chú thích `#cf-cron:` trong workflow là workflow sẽ chạy đúng giờ.
Vì đây là GitHub App nên bạn không phải tạo hay gia hạn personal access token.

- Bảng điều khiển (GitHub Pages): https://github30.github.io/gha-cron/vi/
- Worker: https://gha-cron.6j.workers.dev

## Cách dùng

Trong repository đã cài App, hãy viết `#cf-cron:` vào workflow.

```yaml
name: nightly
on:
  #cf-cron: 0 9 * * 1-5 timezone=Asia/Ho_Chi_Minh
  #cf-cron: 0 21 * * * timezone=Asia/Ho_Chi_Minh inputs.mode=night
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

- `#cf-cron:` là chú thích YAML nên GitHub bỏ qua, chỉ gha-cron đọc. Một tệp có thể có bao nhiêu dòng như vậy cũng được.
- Workflow cần trigger `workflow_dispatch:` (nếu thiếu, bảng điều khiển sẽ báo lỗi).
- Giống `schedule` của GitHub, chỉ các tệp `.github/workflows/*.yml` / `*.yaml` trên **nhánh mặc định** được tính.
  Việc thêm, sửa và xóa tệp được phát hiện qua webhook push và có hiệu lực trong vài giây.
- Nếu chuyển từ `schedule:` sang, hãy xóa `schedule:` để workflow không chạy hai lần.

### Cú pháp

```
#cf-cron: <biểu thức cron> [tùy chọn…]
```

| Mục | Mô tả |
| --- | --- |
| Biểu thức cron | Năm trường: phút, giờ, ngày trong tháng, tháng, thứ trong tuần (ví dụ `*/15 9-18 * * 1-5`). Cũng dùng được `@hourly`, `@daily`, `@weekly`, `@monthly`, `@yearly`, `L` (ngày cuối tháng) và `MON#2` (Thứ Hai lần thứ hai trong tháng). Khoảng cách ngắn nhất là 1 phút. Nếu đặt cả ngày trong tháng lẫn thứ trong tuần, chỉ cần khớp một trong hai là chạy (như cron chuẩn). |
| `timezone=` / `tz=` | Múi giờ IANA (như `Asia/Ho_Chi_Minh`). Mặc định: `UTC`. Giờ mùa hè được xử lý. |
| `ref=` | Nhánh hoặc tag để chạy. Mặc định: nhánh mặc định. |
| `inputs.<tên>=<giá trị>` | Giá trị truyền cho các input của `workflow_dispatch`. Có thể ghi nhiều (tối đa 25). Giá trị có khoảng trắng thì đặt trong `"…"`. |

```yaml
#cf-cron: */5 * * * *                                      # mỗi 5 phút (UTC)
#cf-cron: 30 8 * * * tz=Asia/Ho_Chi_Minh                   # 08:30 mỗi ngày (giờ Việt Nam)
#cf-cron: 0 10 * * MON#2 timezone=Asia/Ho_Chi_Minh         # 10:00 Thứ Hai lần thứ hai trong tháng
#cf-cron: 0 0 L * * timezone=Asia/Ho_Chi_Minh ref=release  # 0:00 ngày cuối tháng, chạy trên nhánh release
#cf-cron: @daily inputs.target="all users" inputs.dry_run=false
```

[Trình kiểm tra cron](https://github30.github.io/gha-cron/vi/#checker) trên bảng điều khiển giúp kiểm tra cú pháp và xem trước các lần chạy tiếp theo (không cần đăng nhập).

## Bảng điều khiển (GitHub Pages)

Đây là trang tĩnh trong `docs/`, được tạo từ mã nguồn trong `site/` bằng `node site/build.mjs` (xem [site/README.md](site/README.md), viết bằng tiếng Nhật).
Trang có tiếng Anh, tiếng Nhật, tiếng Trung (giản thể), tiếng Hàn và tiếng Việt, và lần đầu truy cập sẽ mở trang theo ngôn ngữ của trình duyệt. Trang cũng hỗ trợ chế độ sáng/tối và PWA (cài đặt được, xem được khi ngoại tuyến).

- Cài GitHub App và đăng nhập bằng GitHub
- Danh sách cron trong mọi repository bạn truy cập được (lần chạy tiếp theo, lần chạy trước, độ trễ, lịch sử chạy và lỗi cú pháp)
- "Chạy ngay": gửi `workflow_dispatch` bằng quyền của chính người dùng đang đăng nhập
- "Đồng bộ lại": đọc lại các workflow
- Trình kiểm tra cron

Token người dùng nhận được khi đăng nhập chỉ được lưu trong localStorage của trình duyệt, và chỉ dùng để gọi API GitHub và API của Worker.

## Cách hoạt động

```
                 push / installation / repository webhook
 GitHub ───────────────────────────────────────────────▶ Worker  POST /webhook
   ▲                                                      │  đưa vào hàng đợi đồng bộ
   │                                                      ▼
   │                                        lấy các workflow hàng loạt bằng GraphQL
   │                                        → phân tích #cf-cron → D1 (schedules)
   │
   │   workflow_dispatch (installation token)   Cron Trigger (mỗi phút)
   └────────────────────────────────────────── gửi các schedules đã đến giờ

 GitHub Pages (docs/) ── OAuth token của người dùng ──▶ Worker  /api/*
```

- **Đồng bộ**: khi một lần push lên nhánh mặc định thêm, sửa hoặc xóa `.github/workflows/*.yml|yaml`, repository sẽ được quét lại.
  Việc cài và gỡ App, thêm, xóa và đổi tên repository, đổi nhánh mặc định, v.v. cũng được cập nhật qua webhook.
  Phòng khi webhook bị sót, Worker còn quét lại mỗi ngày một lần, đối chiếu danh sách repository mỗi 6 giờ và đối chiếu danh sách cài đặt mỗi giờ.
- **Gửi**: Cron Trigger khởi động Worker mỗi phút. Worker giữ chỗ các lịch đến hạn trong D1 một cách nguyên tử rồi mới gửi `workflow_dispatch` (nên không bao giờ gửi hai lần).
  Nhờ `return_run_details`, Worker cũng ghi lại URL log của từng lần chạy.
- **Độ chính xác thời gian**: `* * * * *` của Cloudflare không khởi động đúng giây 0 của mỗi phút, mà vào một giây cố định của từng Worker (ví dụ giây 38 của mỗi phút).
  Vì vậy, khi có lần chạy đến hạn vào giây 0 của phút tiếp theo, Worker chờ đến đúng thời điểm đó rồi mới gửi.
  Nếu Worker bị dừng trong lúc chờ, lần chạy sẽ được gửi ở lần khởi động tiếp theo (trễ tương ứng).
- Nếu lỡ nhiều lần chạy, ví dụ vì Worker bị dừng, các lần đó được gộp thành một lần; lần chạy đã quá giờ hẹn hơn 1 giờ sẽ bị bỏ qua.
- Lịch sử chạy giữ 20 lần gần nhất của mỗi lịch.

## Thiết lập

### 1. Worker (đã triển khai)

Worker đã được triển khai tại https://gha-cron.6j.workers.dev (D1 `gha-cron`, Cron Trigger `* * * * *`).
Để triển khai lại trên tài khoản Cloudflare của riêng bạn, xem [Tự triển khai bản riêng](#tự-triển-khai-bản-riêng).

### 2. Tạo GitHub App

1. Mở `https://gha-cron.6j.workers.dev/setup?token=<SETUP_TOKEN>` trong trình duyệt (`SETUP_TOKEN` là secret của Worker).
2. Nhập tên App (phải là duy nhất trên toàn GitHub) và tên tổ chức nếu App thuộc về một tổ chức, chọn có công khai App hay không, rồi bấm "GitHub で App を作成する" ("Tạo App trên GitHub"). Trang /setup bằng tiếng Nhật.
3. Trên trang xác nhận của GitHub, bấm "Create GitHub App". GitHub đưa bạn trở lại Worker, và ID, private key, webhook secret, client secret của App được lưu vào D1.

App được tạo với các thiết lập sau:

| Quyền | Mục đích |
| --- | --- |
| Actions: Read and write | Gửi `workflow_dispatch` |
| Contents: Read-only | Đọc tệp workflow |
| Metadata: Read-only | Bắt buộc |

Sự kiện: `push` và `repository` (các sự kiện liên quan đến cài đặt luôn được gửi đến).
App được thiết lập để người dùng đăng nhập GitHub ngay khi cài đặt (`request_oauth_on_install`).

### 3. Xuất bản GitHub Pages

Trong Settings → Pages → Build and deployment của repository, đặt Source là "Deploy from a branch", chọn Branch là nhánh chứa `docs/` (ví dụ `main`) và thư mục `/docs`, rồi lưu.
URL của Worker được ghi trong `apiBase` của `site/config.mjs` và được nhúng vào từng trang khi build.

### 4. Cài App

Trên bảng điều khiển, bấm "Cài GitHub App" và cài vào các repository muốn dùng cron.
Sau khi cài, bạn được đăng nhập tự động và quay lại bảng điều khiển, nơi các workflow có dòng `#cf-cron:` hiện trong danh sách.

## Tự triển khai bản riêng

```bash
cd worker
npm ci
npx wrangler login
npx wrangler d1 create gha-cron
```

Ghi `database_id` được in ra vào `worker/wrangler.jsonc`, và đặt `vars.PAGES_URL` thành URL GitHub Pages của bạn.
Đổi cả `url`, `apiBase`, các URL của App, v.v. trong `site/config.mjs` thành giá trị của bạn, rồi tạo lại `docs/` bằng `node site/build.mjs`.

```bash
npm run db:init
npx wrangler deploy
openssl rand -hex 24
npx wrangler secret put SETUP_TOKEN
```

Nhập giá trị do `openssl` tạo làm `SETUP_TOKEN`, rồi tạo App từ `/setup?token=…`.

- Theo mặc định, thông tin xác thực của App được lưu trong bảng `config` của D1. Bạn cũng có thể truyền chúng bằng secret của Worker (`GITHUB_APP_ID` `GITHUB_APP_SLUG` `GITHUB_APP_NAME` `GITHUB_CLIENT_ID` `GITHUB_CLIENT_SECRET` `GITHUB_PRIVATE_KEY` `GITHUB_WEBHOOK_SECRET`); khi đó secret được ưu tiên.
- Các origin thêm vào `ALLOWED_ORIGINS` (phân tách bằng dấu phẩy) cũng gọi được API.
- Với gói trả phí, hãy tăng `SUBREQUEST_LIMIT` để gửi được nhiều lần hơn mỗi phút.

## Giới hạn và lưu ý

- Với gói miễn phí của Cloudflare, mỗi lần Worker chạy chỉ được dùng 50 subrequest, nên mỗi phút gửi được khoảng 40 `workflow_dispatch`. Phần vượt quá sẽ được gửi ở phút sau.
- Cron Trigger khởi động đúng giờ, nhưng job được khởi chạy vẫn có thể phải chờ runner rảnh trên GitHub.
- Trong các lần chạy khởi động bằng `workflow_dispatch`, `github.event_name` là `workflow_dispatch` và không dùng được `github.event.schedule`. Nếu cần, hãy truyền giá trị bằng `inputs.<tên>=`.
- Việc gửi dùng installation token của App, nên người khởi chạy (actor) là bot của App.

## Phát triển

```bash
cd worker
npm ci
npm test
npm run typecheck
npm run test:e2e
```

- `npm test`: unit test (vitest) cho bộ phân tích cú pháp, các hàm mật mã và phần mô tả cron
- `npm run test:e2e`: khởi động `wrangler dev` và một máy chủ GitHub giả lập, rồi kiểm tra toàn bộ luồng: tạo App, webhook, đồng bộ, gửi mỗi phút, API và OAuth
- `npm run demo`: dừng giữa chừng bài test E2E và để một Worker demo (kết nối với GitHub giả lập) tiếp tục chạy. Chạy `python3 -m http.server 8000 -d docs` ở thư mục gốc của repository rồi mở `http://localhost:8000/?api=http://127.0.0.1:8799#access_token=ghu_user` để dùng thử bảng điều khiển ở trạng thái đã đăng nhập (`?api=` chỉ có hiệu lực khi mở trang trên localhost; tên người dùng và ảnh đại diện không hiển thị vì không lấy được từ API GitHub thật)
- `npm run build:ui`: đóng gói `worker/src/browser.ts` (bộ phân tích cú pháp và phần tính toán cron) thành `docs/vendor/cf-cron.js`, để Worker và bảng điều khiển dùng chung một bộ phân tích. Hãy chạy lệnh này mỗi khi sửa bộ phân tích cú pháp

### Cấu trúc thư mục

```
site/                 Mã nguồn GitHub Pages (node site/build.mjs tạo docs/)
  build.mjs           Xuất trang, manifest, Service Worker, sitemap, llms.txt, v.v.
  config.mjs          Thiết lập như các URL
  i18n/               Bản dịch (en, ja, zh, ko, vi)
  src/                app.js, style.css, sw.js, svg.mjs (biểu tượng), SKILL.md
  render-images.cjs   Tạo biểu tượng, ảnh OGP và ảnh chụp màn hình cho PWA (Playwright)
docs/                 Các tệp xuất bản trên GitHub Pages (được tạo tự động; chỉ ảnh trong qiita/ được quản lý thủ công)
  vendor/cf-cron.js   Tạo từ worker/src/browser.ts
worker/
  schema.sql          Lược đồ D1
  wrangler.jsonc      Thiết lập Worker (Cron Trigger, D1, biến môi trường)
  src/
    index.ts          Định tuyến và trình xử lý Cron Trigger
    scheduler.ts      Gửi mỗi phút và bảo trì định kỳ
    sync.ts           Đồng bộ workflow (lấy hàng loạt bằng GraphQL, hàng đợi đồng bộ)
    webhook.ts        Xử lý webhook
    parse.ts          Phân tích #cf-cron
    cron.ts           Tính lần chạy tiếp theo (croner)
    github.ts         API GitHub (App JWT, installation token, dispatch)
    auth.ts           Đăng nhập GitHub (OAuth)
    api.ts            API cho bảng điều khiển
    setup.ts          Tạo GitHub App (manifest flow)
  test/               Unit test và E2E
```

### API của Worker

| Phương thức và đường dẫn | Mô tả |
| --- | --- |
| `GET /health` | Kiểm tra tình trạng |
| `GET /api/config` | Thông tin App (URL cài đặt, v.v.) |
| `GET /api/installations` | Các bản cài đặt, repository và lịch mà người dùng đã đăng nhập truy cập được (cần `Authorization: Bearer <token người dùng>`) |
| `POST /api/repositories/:id/sync` | Đồng bộ lại repository (cần đăng nhập) |
| `POST /api/schedules/:id/dispatch` | Chạy ngay (cần đăng nhập; gửi bằng quyền của chính người dùng) |
| `POST /webhook` | Webhook của GitHub App (xác minh chữ ký) |
| `GET /auth/login` `GET /auth/callback` `POST /auth/logout` | Đăng nhập GitHub |
| `GET /setup` `GET /setup/callback` | Tạo GitHub App (cần `SETUP_TOKEN`) |
