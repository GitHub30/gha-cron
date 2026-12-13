import { describe as suite, expect, it } from "vitest";
import { describe, describeIn, describeJa } from "../src/describe";

suite("describeJa", () => {
  const cases: [string, string][] = [
    ["* * * * *", "毎分"],
    ["*/5 * * * *", "5分ごと"],
    ["5 * * * *", "毎時5分"],
    ["0,30 * * * *", "毎時0・30分"],
    ["0 */2 * * *", "2時間ごと (0分)"],
    ["0 9 * * *", "毎日 09:00"],
    ["30 8,12,18 * * *", "毎日 08:30・12:30・18:30"],
    ["0 9 * * 1-5", "平日 09:00"],
    ["0 9 * * MON-FRI", "平日 09:00"],
    ["0 10 * * 0,6", "土日 10:00"],
    ["0 10 * * 6,7", "土日 10:00"],
    ["0 9 * * 1,3,5", "毎週月・水・金曜 09:00"],
    ["30 2 * * 0", "毎週日曜 02:30"],
    ["0 0 1 * *", "毎月1日 00:00"],
    ["0 9 1,15 * *", "毎月1・15日 09:00"],
    ["0 0 L * *", "毎月末日 00:00"],
    ["15 10 * * MON#2", "毎月第2月曜 10:15"],
    ["0 18 * * 5L", "毎月最終金曜 18:00"],
    ["0 0 13 * 5", "毎月13日 または 毎週金曜 00:00"],
    ["0 12 * 6-8 *", "6-8月の毎日 12:00"],
    ["0 0 1 1 *", "1月の1日 00:00"],
    ["15 10 * 3 MON#2", "3月の第2月曜 10:15"],
    ["*/10 9-17 * * 1-5", "平日 9-17時台に10分ごと"],
    ["0 9-18 * * *", "毎日 9-18時の0分"],
    ["@daily", "毎日 00:00"],
    ["@hourly", "毎時0分"],
  ];
  for (const [cron, text] of cases) it(`${cron} → ${text}`, () => expect(describeJa(cron)).toBe(text));
  it("falls back to English for unusual patterns", () => {
    expect(describeJa("0 0-23/2 * * *")).toBeNull();
    expect(describe("0 0-23/2 * * *")).toMatch(/^At /);
  });
});

suite("describeIn (other languages)", () => {
  const cases: [string, Record<"en" | "zh" | "ko" | "vi", string>][] = [
    ["* * * * *", { en: "Every minute", zh: "每分钟", ko: "매분", vi: "Mỗi phút" }],
    ["*/5 * * * *", { en: "Every 5 minutes", zh: "每5分钟", ko: "5분마다", vi: "Mỗi 5 phút" }],
    ["5 * * * *", { en: "Every hour at :05", zh: "每小时第5分", ko: "매시 5분", vi: "Mỗi giờ vào phút 5" }],
    ["0,30 * * * *", { en: "Every hour at minutes 0 and 30", zh: "每小时第0、30分", ko: "매시 0, 30분", vi: "Mỗi giờ vào phút 0 và 30" }],
    ["0 */2 * * *", { en: "Every 2 hours at :00", zh: "每2小时（第0分）", ko: "2시간마다 (0분)", vi: "Mỗi 2 giờ vào phút 0" }],
    ["0 9 * * *", { en: "At 09:00, every day", zh: "每天 09:00", ko: "매일 09:00", vi: "Lúc 09:00, hằng ngày" }],
    [
      "30 8,12,18 * * *",
      { en: "At 08:30, 12:30 and 18:30, every day", zh: "每天 08:30、12:30、18:30", ko: "매일 08:30, 12:30, 18:30", vi: "Lúc 08:30, 12:30 và 18:30, hằng ngày" },
    ],
    ["0 9 * * 1-5", { en: "At 09:00, on weekdays", zh: "工作日 09:00", ko: "평일 09:00", vi: "Lúc 09:00, từ Thứ Hai đến Thứ Sáu" }],
    ["0 10 * * 0,6", { en: "At 10:00, on weekends", zh: "周末 10:00", ko: "주말 10:00", vi: "Lúc 10:00, vào Thứ Bảy và Chủ Nhật" }],
    [
      "0 9 * * 1,3,5",
      {
        en: "At 09:00, on Mondays, Wednesdays and Fridays",
        zh: "每周一、三、五 09:00",
        ko: "매주 월·수·금요일 09:00",
        vi: "Lúc 09:00, vào Thứ Hai, Thứ Tư và Thứ Sáu",
      },
    ],
    ["0 0 1 * *", { en: "At 00:00, on day 1 of the month", zh: "每月1日 00:00", ko: "매월 1일 00:00", vi: "Lúc 00:00, vào ngày 1 hằng tháng" }],
    ["0 0 L * *", { en: "At 00:00, on the last day of the month", zh: "每月最后一天 00:00", ko: "매월 말일 00:00", vi: "Lúc 00:00, vào ngày cuối cùng của tháng" }],
    [
      "15 10 * * MON#2",
      { en: "At 10:15, on the 2nd Monday of the month", zh: "每月第2个周一 10:15", ko: "매월 둘째 월요일 10:15", vi: "Lúc 10:15, vào Thứ Hai lần thứ 2 trong tháng" },
    ],
    [
      "0 18 * * 5L",
      { en: "At 18:00, on the last Friday of the month", zh: "每月最后一个周五 18:00", ko: "매월 마지막 금요일 18:00", vi: "Lúc 18:00, vào Thứ Sáu cuối cùng của tháng" },
    ],
    [
      "0 12 * 6-8 *",
      { en: "At 12:00, every day, in June, July and August", zh: "6-8月每天 12:00", ko: "6-8월 매일 12:00", vi: "Lúc 12:00, hằng ngày, trong tháng 6-8" },
    ],
    ["0 0 1 1 *", { en: "At 00:00, on day 1 of the month, in January", zh: "1月1日 00:00", ko: "1월 1일 00:00", vi: "Lúc 00:00, vào ngày 1 hằng tháng, trong tháng 1" }],
    [
      "*/10 9-17 * * 1-5",
      { en: "Every 10 minutes, 09:00–17:59, on weekdays", zh: "工作日 9-17点每10分钟", ko: "평일 9-17시 10분마다", vi: "Mỗi 10 phút, từ 09:00 đến 17:59, từ Thứ Hai đến Thứ Sáu" },
    ],
    ["0 9-18 * * *", { en: "At minute 0 past hours 9-18, every day", zh: "每天 9-18点的第0分", ko: "매일 9-18시 0분", vi: "Vào phút 0 của các giờ 9-18, hằng ngày" }],
    ["@daily", { en: "At 00:00, every day", zh: "每天 00:00", ko: "매일 00:00", vi: "Lúc 00:00, hằng ngày" }],
  ];
  for (const [cron, texts] of cases)
    for (const [lang, text] of Object.entries(texts)) it(`${lang}: ${cron} → ${text}`, () => expect(describeIn(cron, lang)).toBe(text));
  it("accepts region subtags and falls back to English for unknown languages", () => {
    expect(describeIn("0 9 * * 1-5", "zh-CN")).toBe("工作日 09:00");
    expect(describeIn("0 9 * * 1-5", "fr")).toBe("At 09:00, on weekdays");
    expect(describe("0 9 * * 1-5", "ko")).toBe("평일 09:00");
    expect(describe("0 0-23/2 * * *", "vi")).toMatch(/^At /);
  });
});
