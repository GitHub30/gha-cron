// Error messages of the #cf-cron parser, per UI language.
// The Worker always uses Japanese (stored in D1 and shown as is); the Pages UI passes the
// table for its own language to parseSpec() / parseWorkflow() from the browser bundle.

export type Locale = "ja" | "en" | "zh" | "ko" | "vi";
export const LOCALES: readonly Locale[] = ["ja", "en", "zh", "ko", "vi"];

export interface ParseMessages {
  unclosedQuote: string;
  emptyTimezone: string;
  unknownTimezone: (tz: string) => string;
  emptyRef: string;
  emptyInputName: (token: string) => string;
  unknownOption: (key: string) => string;
  noCron: string;
  unknownNickname: (nick: string) => string;
  fieldCount: (cron: string, count: number) => string;
  tooManyInputs: (max: number) => string;
  neverRuns: string;
  invalidCron: (detail: string) => string;
  noWorkflowDispatch: string;
  /** Joins several problems of one line. */
  separator: string;
}

const NICKS = "@hourly, @daily, @weekly, @monthly, @yearly";

export const MESSAGES: Record<Locale, ParseMessages> = {
  ja: {
    unclosedQuote: "閉じられていない引用符があります",
    emptyTimezone: "timezone が空です",
    unknownTimezone: (tz) => `不明なタイムゾーンです: ${tz} (例: Asia/Tokyo, UTC)`,
    emptyRef: "ref が空です",
    emptyInputName: (t) => `input の名前が空です: ${t}`,
    unknownOption: (k) => `不明なオプションです: ${k} (使えるのは timezone= / ref= / inputs.名前=)`,
    noCron: "cron 式がありません (例: #cf-cron: 0 9 * * * timezone=Asia/Tokyo)",
    unknownNickname: (n) => `不明なニックネームです: ${n} (${NICKS})`,
    fieldCount: (c, n) => `cron 式は「分 時 日 月 曜日」の5フィールドで書いてください ("${c}" は${n}フィールド)`,
    tooManyInputs: (max) => `inputs は${max}個までです`,
    neverRuns: "この cron 式は今後一度も実行されません",
    invalidCron: (d) => `cron 式が不正です: ${d}`,
    noWorkflowDispatch: "このワークフローに workflow_dispatch トリガーがありません (on: に workflow_dispatch: を追加してください)",
    separator: " / ",
  },
  en: {
    unclosedQuote: "A quotation mark is not closed",
    emptyTimezone: "timezone is empty",
    unknownTimezone: (tz) => `Unknown time zone: ${tz} (e.g. Asia/Tokyo, UTC)`,
    emptyRef: "ref is empty",
    emptyInputName: (t) => `The input name is empty: ${t}`,
    unknownOption: (k) => `Unknown option: ${k} (use timezone=, ref= or inputs.NAME=)`,
    noCron: "The cron expression is missing (e.g. #cf-cron: 0 9 * * * timezone=Asia/Tokyo)",
    unknownNickname: (n) => `Unknown nickname: ${n} (${NICKS})`,
    fieldCount: (c, n) => `A cron expression has 5 fields: minute hour day month weekday ("${c}" has ${n})`,
    tooManyInputs: (max) => `Up to ${max} inputs are allowed`,
    neverRuns: "This cron expression will never run again",
    invalidCron: (d) => `Invalid cron expression: ${d}`,
    noWorkflowDispatch: "This workflow has no workflow_dispatch trigger (add workflow_dispatch: under on:)",
    separator: " / ",
  },
  zh: {
    unclosedQuote: "引号没有闭合",
    emptyTimezone: "timezone 为空",
    unknownTimezone: (tz) => `未知的时区：${tz}（例如 Asia/Tokyo、UTC）`,
    emptyRef: "ref 为空",
    emptyInputName: (t) => `input 的名称为空：${t}`,
    unknownOption: (k) => `未知的选项：${k}（可用的选项有 timezone= / ref= / inputs.名称=）`,
    noCron: "缺少 cron 表达式（例如 #cf-cron: 0 9 * * * timezone=Asia/Tokyo）",
    unknownNickname: (n) => `未知的别名：${n}（${NICKS}）`,
    fieldCount: (c, n) => `cron 表达式需要“分 时 日 月 周”5 个字段（“${c}”有 ${n} 个）`,
    tooManyInputs: (max) => `inputs 最多 ${max} 个`,
    neverRuns: "此 cron 表达式今后不会再运行",
    invalidCron: (d) => `cron 表达式无效：${d}`,
    noWorkflowDispatch: "此工作流没有 workflow_dispatch 触发器（请在 on: 下添加 workflow_dispatch:）",
    separator: " / ",
  },
  ko: {
    unclosedQuote: "닫히지 않은 따옴표가 있습니다",
    emptyTimezone: "timezone 값이 비어 있습니다",
    unknownTimezone: (tz) => `알 수 없는 시간대입니다: ${tz} (예: Asia/Tokyo, UTC)`,
    emptyRef: "ref 값이 비어 있습니다",
    emptyInputName: (t) => `input 이름이 비어 있습니다: ${t}`,
    unknownOption: (k) => `알 수 없는 옵션입니다: ${k} (사용 가능: timezone= / ref= / inputs.이름=)`,
    noCron: "cron 식이 없습니다 (예: #cf-cron: 0 9 * * * timezone=Asia/Tokyo)",
    unknownNickname: (n) => `알 수 없는 별칭입니다: ${n} (${NICKS})`,
    fieldCount: (c, n) => `cron 식은 '분 시 일 월 요일' 5개 필드로 작성하세요 ("${c}"은(는) ${n}개 필드)`,
    tooManyInputs: (max) => `inputs는 최대 ${max}개까지입니다`,
    neverRuns: "이 cron 식은 앞으로 한 번도 실행되지 않습니다",
    invalidCron: (d) => `cron 식이 올바르지 않습니다: ${d}`,
    noWorkflowDispatch: "이 워크플로에 workflow_dispatch 트리거가 없습니다 (on: 아래에 workflow_dispatch:를 추가하세요)",
    separator: " / ",
  },
  vi: {
    unclosedQuote: "Có dấu nháy chưa được đóng",
    emptyTimezone: "timezone đang để trống",
    unknownTimezone: (tz) => `Múi giờ không xác định: ${tz} (ví dụ: Asia/Tokyo, UTC)`,
    emptyRef: "ref đang để trống",
    emptyInputName: (t) => `Tên input đang để trống: ${t}`,
    unknownOption: (k) => `Tùy chọn không xác định: ${k} (dùng timezone=, ref= hoặc inputs.NAME=)`,
    noCron: "Thiếu biểu thức cron (ví dụ: #cf-cron: 0 9 * * * timezone=Asia/Tokyo)",
    unknownNickname: (n) => `Biệt danh không xác định: ${n} (${NICKS})`,
    fieldCount: (c, n) => `Biểu thức cron gồm 5 trường: phút giờ ngày tháng thứ ("${c}" có ${n} trường)`,
    tooManyInputs: (max) => `Chỉ được tối đa ${max} inputs`,
    neverRuns: "Biểu thức cron này sẽ không bao giờ chạy nữa",
    invalidCron: (d) => `Biểu thức cron không hợp lệ: ${d}`,
    noWorkflowDispatch: "Workflow này không có trigger workflow_dispatch (hãy thêm workflow_dispatch: vào dưới on:)",
    separator: " / ",
  },
};

/** The message table for a UI language ("zh-CN" → zh); unknown languages get English. */
export function messagesFor(lang: string): ParseMessages {
  const l = String(lang || "").toLowerCase().split("-")[0] as Locale;
  return MESSAGES[l] ?? MESSAGES.en;
}
