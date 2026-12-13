import { getCron } from "./cron";
import type { Locale } from "./messages";

// Human readable description of a 5-field cron expression in the UI languages
// ("平日 09:00", "At 09:00, on weekdays", ...). The expression is first analysed into a small
// structure, then each language words it. Patterns it does not know how to say fall back to
// croner's English description.

const DOW_NAMES: Record<string, number> = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 };
const MON_NAMES: Record<string, number> = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
const NICKS = ["@yearly", "@annually", "@monthly", "@weekly", "@daily", "@midnight", "@hourly"] as const;
type Nick = (typeof NICKS)[number];

/** A list of single values and ranges as written ("0,30" or "9-17"). */
type Part = readonly [number, number | null];
type Values = { kind: "values"; values: number[]; parts: Part[] };
type Field = { kind: "any" } | { kind: "step"; step: number } | Values;

type Time =
  | { k: "everyMinute" }
  | { k: "everyNMin"; n: number }
  | { k: "hourlyAt"; m: Values }
  | { k: "everyNHours"; n: number; m: Values }
  | { k: "hoursEveryMin"; h: Values }
  | { k: "hoursEveryNMin"; h: Values; n: number }
  | { k: "times"; list: string[] }
  | { k: "grid"; h: Values; m: Values };
type Dow =
  | { k: "nth"; d: number; n: number }
  | { k: "last"; d: number }
  | { k: "weekdays" }
  | { k: "weekend" }
  | { k: "everyday" }
  | { k: "list"; days: number[] };
type Dom = { k: "L" } | { k: "LW" } | { k: "nearestW"; d: number } | { k: "step"; n: number } | { k: "values"; f: Values };
type Months = { k: "step"; n: number } | { k: "values"; f: Values };
interface Analysis {
  time: Time;
  /** True when the time is a time of day, so a day ("every day") belongs in the sentence. */
  daily: boolean;
  dom: Dom | null;
  dow: Dow | null;
  months: Months | null;
}

function toNum(tok: string, names?: Record<string, number>): number | null {
  if (/^\d+$/.test(tok)) return Number(tok);
  const u = tok.toUpperCase();
  return names && u in names ? names[u] : null;
}

function field(tok: string, names?: Record<string, number>, map: (n: number) => number = (n) => n): Field | null {
  if (tok === "*" || tok === "?") return { kind: "any" };
  const step = /^\*\/(\d+)$/.exec(tok);
  if (step) return { kind: "step", step: Number(step[1]) };
  const values: number[] = [];
  const parts: Part[] = [];
  for (const part of tok.split(",")) {
    const r = /^([A-Za-z0-9]+)-([A-Za-z0-9]+)$/.exec(part);
    if (r) {
      const a = toNum(r[1], names);
      const b = toNum(r[2], names);
      if (a === null || b === null || b < a) return null;
      for (let i = a; i <= b; i++) values.push(map(i));
      parts.push([map(a), map(b)]);
      continue;
    }
    const v = toNum(part, names);
    if (v === null) return null;
    values.push(map(v));
    parts.push([map(v), null]);
  }
  return { kind: "values", values: [...new Set(values)].sort((x, y) => x - y), parts };
}

const pad = (n: number) => String(n).padStart(2, "0");
const single = (f: Values) => f.parts.length === 1 && f.parts[0][1] === null;

function analyzeTime(mi: string, ho: string): { time: Time; daily: boolean } | null {
  const m = field(mi);
  const h = field(ho);
  if (!m || !h) return null;
  if (m.kind === "any" && h.kind === "any") return { time: { k: "everyMinute" }, daily: false };
  if (m.kind === "step" && h.kind === "any") return { time: { k: "everyNMin", n: m.step }, daily: false };
  if (m.kind === "values" && h.kind === "any") return { time: { k: "hourlyAt", m }, daily: false };
  if (m.kind === "values" && h.kind === "step") return { time: { k: "everyNHours", n: h.step, m }, daily: false };
  if (h.kind !== "values") return null;
  if (m.kind === "any") return { time: { k: "hoursEveryMin", h }, daily: true };
  if (m.kind === "step") return { time: { k: "hoursEveryNMin", h, n: m.step }, daily: true };
  if (h.values.length * m.values.length <= 6) {
    const list: string[] = [];
    for (const hh of h.values) for (const mm of m.values) list.push(`${pad(hh)}:${pad(mm)}`);
    return { time: { k: "times", list }, daily: true };
  }
  return { time: { k: "grid", h, m }, daily: true };
}

/** undefined = the expression cannot be described; null = no constraint. */
function analyzeDow(dow: string): Dow | null | undefined {
  if (dow === "*" || dow === "?") return null;
  const nth = /^([A-Za-z0-7]+)#([1-5])$/.exec(dow);
  const last = /^([A-Za-z0-7]+)L$/.exec(dow);
  if (nth || last) {
    const d = toNum((nth || last)![1], DOW_NAMES);
    if (d === null) return undefined;
    return nth ? { k: "nth", d: d % 7, n: Number(nth[2]) } : { k: "last", d: d % 7 };
  }
  const f = field(dow, DOW_NAMES, (n) => n % 7);
  if (!f || f.kind !== "values") return undefined;
  const v = f.values.join(",");
  if (v === "1,2,3,4,5") return { k: "weekdays" };
  if (v === "0,6") return { k: "weekend" };
  if (v === "0,1,2,3,4,5,6") return { k: "everyday" };
  return { k: "list", days: f.values };
}

function analyzeDom(dom: string): Dom | null | undefined {
  if (dom === "*" || dom === "?") return null;
  const up = dom.toUpperCase();
  if (up === "L") return { k: "L" };
  if (up === "LW") return { k: "LW" };
  if (/^\d+W$/.test(up)) return { k: "nearestW", d: parseInt(up, 10) };
  const f = field(dom);
  if (!f || f.kind === "any") return undefined;
  return f.kind === "step" ? { k: "step", n: f.step } : { k: "values", f };
}

function analyzeMonths(mon: string): Months | null | undefined {
  if (mon === "*" || mon === "?") return null;
  const f = field(mon, MON_NAMES);
  if (!f || f.kind === "any") return undefined;
  return f.kind === "step" ? { k: "step", n: f.step } : { k: "values", f };
}

function analyze(cron: string): Analysis | null {
  const parts = cron.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const [mi, ho, dom, mon, dow] = parts;
  if (dow.startsWith("+")) return null; // croner's AND modifier
  const t = analyzeTime(mi, ho);
  const d1 = analyzeDom(dom);
  const d2 = analyzeDow(dow);
  const mo = analyzeMonths(mon);
  if (!t || d1 === undefined || d2 === undefined || mo === undefined) return null;
  return { time: t.time, daily: t.daily, dom: d1, dow: d2, months: mo };
}

// ---------------------------------------------------------------- wording

interface Words {
  nick: Record<Nick, string>;
  time(t: Time): string;
  dow(d: Dow): string;
  dom(d: Dom): string;
  both(dom: string, dow: string): string;
  months(m: Months): string;
  everyDay: string;
  compose(time: string, day: string, months: string): string;
}

const range = (p: Part, dash = "-") => (p[1] === null ? `${p[0]}` : `${p[0]}${dash}${p[1]}`);
const joined = (f: Values, sep: string) => f.parts.map((p) => range(p)).join(sep);
/** "A", "A and B", "A, B and C". */
const andList = (items: string[], and: string) =>
  items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} ${and} ${items[items.length - 1]}`;
const partsList = (f: Values, and: string) => andList(f.parts.map((p) => range(p)), and);

/** Japanese / Chinese / Korean style: "<months><day> <time>", e.g. "6-8月の毎日 12:00". */
function cjkCompose(sep: string, monthlyPrefix: RegExp) {
  return (time: string, day: string, months: string) => {
    const prefix = months && day ? `${months}${sep}${day.replace(monthlyPrefix, "")}` : months || day;
    return prefix ? `${prefix} ${time}` : time;
  };
}

const JA_DOW = ["日", "月", "火", "水", "木", "金", "土"];
const ja: Words = {
  nick: {
    "@yearly": "毎年1月1日 00:00",
    "@annually": "毎年1月1日 00:00",
    "@monthly": "毎月1日 00:00",
    "@weekly": "毎週日曜 00:00",
    "@daily": "毎日 00:00",
    "@midnight": "毎日 00:00",
    "@hourly": "毎時0分",
  },
  time(t) {
    switch (t.k) {
      case "everyMinute":
        return "毎分";
      case "everyNMin":
        return `${t.n}分ごと`;
      case "hourlyAt":
        return `毎時${joined(t.m, "・")}分`;
      case "everyNHours":
        return `${t.n}時間ごと (${joined(t.m, "・")}分)`;
      case "hoursEveryMin":
        return `${joined(t.h, "・")}時台の毎分`;
      case "hoursEveryNMin":
        return `${joined(t.h, "・")}時台に${t.n}分ごと`;
      case "times":
        return t.list.join("・");
      case "grid":
        return `${joined(t.h, "・")}時の${joined(t.m, "・")}分`;
    }
  },
  dow(d) {
    switch (d.k) {
      case "nth":
        return `毎月第${d.n}${JA_DOW[d.d]}曜`;
      case "last":
        return `毎月最終${JA_DOW[d.d]}曜`;
      case "weekdays":
        return "平日";
      case "weekend":
        return "土日";
      case "everyday":
        return "毎日";
      case "list":
        return `毎週${d.days.map((n) => JA_DOW[n]).join("・")}曜`;
    }
  },
  dom(d) {
    switch (d.k) {
      case "L":
        return "毎月末日";
      case "LW":
        return "毎月最終平日";
      case "nearestW":
        return `毎月${d.d}日に最も近い平日`;
      case "step":
        return `${d.n}日ごと`;
      case "values":
        return `毎月${joined(d.f, "・")}日`;
    }
  },
  both: (dom, dow) => `${dom} または ${dow}`,
  months: (m) => (m.k === "step" ? `${m.n}か月ごと` : `${joined(m.f, "・")}月`),
  everyDay: "毎日",
  compose: cjkCompose("の", /^毎月/),
};

const ZH_DOW = "日一二三四五六";
const zh: Words = {
  nick: {
    "@yearly": "每年1月1日 00:00",
    "@annually": "每年1月1日 00:00",
    "@monthly": "每月1日 00:00",
    "@weekly": "每周日 00:00",
    "@daily": "每天 00:00",
    "@midnight": "每天 00:00",
    "@hourly": "每小时第0分",
  },
  time(t) {
    switch (t.k) {
      case "everyMinute":
        return "每分钟";
      case "everyNMin":
        return `每${t.n}分钟`;
      case "hourlyAt":
        return `每小时第${joined(t.m, "、")}分`;
      case "everyNHours":
        return `每${t.n}小时（第${joined(t.m, "、")}分）`;
      case "hoursEveryMin":
        return `${joined(t.h, "、")}点的每分钟`;
      case "hoursEveryNMin":
        return `${joined(t.h, "、")}点每${t.n}分钟`;
      case "times":
        return t.list.join("、");
      case "grid":
        return `${joined(t.h, "、")}点的第${joined(t.m, "、")}分`;
    }
  },
  dow(d) {
    switch (d.k) {
      case "nth":
        return `每月第${d.n}个周${ZH_DOW[d.d]}`;
      case "last":
        return `每月最后一个周${ZH_DOW[d.d]}`;
      case "weekdays":
        return "工作日";
      case "weekend":
        return "周末";
      case "everyday":
        return "每天";
      case "list":
        return `每周${d.days.map((n) => ZH_DOW[n]).join("、")}`;
    }
  },
  dom(d) {
    switch (d.k) {
      case "L":
        return "每月最后一天";
      case "LW":
        return "每月最后一个工作日";
      case "nearestW":
        return `每月离${d.d}日最近的工作日`;
      case "step":
        return `每${d.n}天`;
      case "values":
        return `每月${joined(d.f, "、")}日`;
    }
  },
  both: (dom, dow) => `${dom}或${dow}`,
  months: (m) => (m.k === "step" ? `每${m.n}个月` : `${joined(m.f, "、")}月`),
  everyDay: "每天",
  compose: cjkCompose("", /^每月/),
};

const KO_DOW = ["일", "월", "화", "수", "목", "금", "토"];
const KO_ORD = ["첫째", "둘째", "셋째", "넷째", "다섯째"];
const ko: Words = {
  nick: {
    "@yearly": "매년 1월 1일 00:00",
    "@annually": "매년 1월 1일 00:00",
    "@monthly": "매월 1일 00:00",
    "@weekly": "매주 일요일 00:00",
    "@daily": "매일 00:00",
    "@midnight": "매일 00:00",
    "@hourly": "매시 0분",
  },
  time(t) {
    switch (t.k) {
      case "everyMinute":
        return "매분";
      case "everyNMin":
        return `${t.n}분마다`;
      case "hourlyAt":
        return `매시 ${joined(t.m, ", ")}분`;
      case "everyNHours":
        return `${t.n}시간마다 (${joined(t.m, ", ")}분)`;
      case "hoursEveryMin":
        return `${joined(t.h, ", ")}시 매분`;
      case "hoursEveryNMin":
        return `${joined(t.h, ", ")}시 ${t.n}분마다`;
      case "times":
        return t.list.join(", ");
      case "grid":
        return `${joined(t.h, ", ")}시 ${joined(t.m, ", ")}분`;
    }
  },
  dow(d) {
    switch (d.k) {
      case "nth":
        return `매월 ${KO_ORD[d.n - 1]} ${KO_DOW[d.d]}요일`;
      case "last":
        return `매월 마지막 ${KO_DOW[d.d]}요일`;
      case "weekdays":
        return "평일";
      case "weekend":
        return "주말";
      case "everyday":
        return "매일";
      case "list":
        return `매주 ${d.days.map((n) => KO_DOW[n]).join("·")}요일`;
    }
  },
  dom(d) {
    switch (d.k) {
      case "L":
        return "매월 말일";
      case "LW":
        return "매월 마지막 평일";
      case "nearestW":
        return `매월 ${d.d}일에서 가장 가까운 평일`;
      case "step":
        return `${d.n}일마다`;
      case "values":
        return `매월 ${joined(d.f, ", ")}일`;
    }
  },
  both: (dom, dow) => `${dom} 또는 ${dow}`,
  months: (m) => (m.k === "step" ? `${m.n}개월마다` : `${joined(m.f, ", ")}월`),
  everyDay: "매일",
  compose: cjkCompose(" ", /^매월 /),
};

/** English / Vietnamese style: "<Time>, <days>, <months>". */
const listCompose = (time: string, day: string, months: string) => [time, day, months].filter(Boolean).join(", ");

const EN_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const EN_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const EN_ORD = ["1st", "2nd", "3rd", "4th", "5th"];
const enMinutes = (m: Values) => (single(m) ? `:${pad(m.parts[0][0])}` : `minutes ${partsList(m, "and")}`);
function enHours(h: Values): string {
  if (h.parts.length === 1) {
    const [a, b] = h.parts[0];
    return `${pad(a)}:00–${pad(b ?? a)}:59`;
  }
  return `during hours ${partsList(h, "and")}`;
}
const en: Words = {
  nick: {
    "@yearly": "At 00:00 on January 1",
    "@annually": "At 00:00 on January 1",
    "@monthly": "At 00:00 on day 1 of the month",
    "@weekly": "At 00:00 on Sundays",
    "@daily": "At 00:00, every day",
    "@midnight": "At 00:00, every day",
    "@hourly": "Every hour at :00",
  },
  time(t) {
    switch (t.k) {
      case "everyMinute":
        return "Every minute";
      case "everyNMin":
        return `Every ${t.n} minutes`;
      case "hourlyAt":
        return `Every hour at ${enMinutes(t.m)}`;
      case "everyNHours":
        return `Every ${t.n} hours at ${enMinutes(t.m)}`;
      case "hoursEveryMin":
        return `Every minute, ${enHours(t.h)}`;
      case "hoursEveryNMin":
        return `Every ${t.n} minutes, ${enHours(t.h)}`;
      case "times":
        return `At ${andList(t.list, "and")}`;
      case "grid":
        return `At minute${single(t.m) ? "" : "s"} ${partsList(t.m, "and")} past hour${single(t.h) ? "" : "s"} ${partsList(t.h, "and")}`;
    }
  },
  dow(d) {
    switch (d.k) {
      case "nth":
        return `on the ${EN_ORD[d.n - 1]} ${EN_DAYS[d.d]} of the month`;
      case "last":
        return `on the last ${EN_DAYS[d.d]} of the month`;
      case "weekdays":
        return "on weekdays";
      case "weekend":
        return "on weekends";
      case "everyday":
        return "every day";
      case "list":
        return `on ${andList(
          d.days.map((n) => `${EN_DAYS[n]}s`),
          "and",
        )}`;
    }
  },
  dom(d) {
    switch (d.k) {
      case "L":
        return "on the last day of the month";
      case "LW":
        return "on the last weekday of the month";
      case "nearestW":
        return `on the weekday nearest day ${d.d} of the month`;
      case "step":
        return `every ${d.n} days`;
      case "values":
        return `on day${single(d.f) ? "" : "s"} ${partsList(d.f, "and")} of the month`;
    }
  },
  both: (dom, dow) => `${dom} or ${dow}`,
  months: (m) =>
    m.k === "step"
      ? `every ${m.n} months`
      : `in ${andList(
          m.f.values.map((v) => EN_MONTHS[v - 1] ?? String(v)),
          "and",
        )}`,
  everyDay: "every day",
  compose: listCompose,
};

const VI_DOW = ["Chủ Nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];
function viHours(h: Values): string {
  if (h.parts.length === 1) {
    const [a, b] = h.parts[0];
    return `từ ${pad(a)}:00 đến ${pad(b ?? a)}:59`;
  }
  return `trong các giờ ${partsList(h, "và")}`;
}
const vi: Words = {
  nick: {
    "@yearly": "Lúc 00:00 ngày 1 tháng 1 hằng năm",
    "@annually": "Lúc 00:00 ngày 1 tháng 1 hằng năm",
    "@monthly": "Lúc 00:00, vào ngày 1 hằng tháng",
    "@weekly": "Lúc 00:00, vào Chủ Nhật",
    "@daily": "Lúc 00:00, hằng ngày",
    "@midnight": "Lúc 00:00, hằng ngày",
    "@hourly": "Mỗi giờ vào phút 0",
  },
  time(t) {
    switch (t.k) {
      case "everyMinute":
        return "Mỗi phút";
      case "everyNMin":
        return `Mỗi ${t.n} phút`;
      case "hourlyAt":
        return `Mỗi giờ vào phút ${partsList(t.m, "và")}`;
      case "everyNHours":
        return `Mỗi ${t.n} giờ vào phút ${partsList(t.m, "và")}`;
      case "hoursEveryMin":
        return `Mỗi phút, ${viHours(t.h)}`;
      case "hoursEveryNMin":
        return `Mỗi ${t.n} phút, ${viHours(t.h)}`;
      case "times":
        return `Lúc ${andList(t.list, "và")}`;
      case "grid":
        return `Vào phút ${partsList(t.m, "và")} của các giờ ${partsList(t.h, "và")}`;
    }
  },
  dow(d) {
    switch (d.k) {
      case "nth":
        return `vào ${VI_DOW[d.d]} lần thứ ${d.n} trong tháng`;
      case "last":
        return `vào ${VI_DOW[d.d]} cuối cùng của tháng`;
      case "weekdays":
        return "từ Thứ Hai đến Thứ Sáu";
      case "weekend":
        return "vào Thứ Bảy và Chủ Nhật";
      case "everyday":
        return "hằng ngày";
      case "list":
        return `vào ${andList(
          d.days.map((n) => VI_DOW[n]),
          "và",
        )}`;
    }
  },
  dom(d) {
    switch (d.k) {
      case "L":
        return "vào ngày cuối cùng của tháng";
      case "LW":
        return "vào ngày làm việc cuối cùng của tháng";
      case "nearestW":
        return `vào ngày làm việc gần ngày ${d.d} nhất`;
      case "step":
        return `mỗi ${d.n} ngày`;
      case "values":
        return `vào ngày ${partsList(d.f, "và")} hằng tháng`;
    }
  },
  both: (dom, dow) => `${dom} hoặc ${dow}`,
  months: (m) => (m.k === "step" ? `mỗi ${m.n} tháng` : `trong tháng ${partsList(m.f, "và")}`),
  everyDay: "hằng ngày",
  compose: listCompose,
};

const WORDS: Record<Locale, Words> = { ja, en, zh, ko, vi };

function toLocale(lang: string): Locale {
  const l = String(lang || "").toLowerCase().split("-")[0];
  return (l in WORDS ? l : "en") as Locale;
}

/** Description in `lang` ("ja", "en", "zh-CN", ...), or null for patterns it cannot word. */
export function describeIn(cron: string, lang: string): string | null {
  const w = WORDS[toLocale(lang)];
  const c = cron.trim();
  const nick = c.toLowerCase();
  if ((NICKS as readonly string[]).includes(nick)) return w.nick[nick as Nick];
  const a = analyze(c);
  if (!a) return null;
  const time = w.time(a.time);
  const dom = a.dom ? w.dom(a.dom) : "";
  const dow = a.dow ? w.dow(a.dow) : "";
  const days = dom && dow ? w.both(dom, dow) : dom || dow;
  const months = a.months ? w.months(a.months) : "";
  const day = days || (a.daily || months ? w.everyDay : "");
  return w.compose(time, day, months);
}

export function describeJa(cron: string): string | null {
  return describeIn(cron, "ja");
}

/** Description in `lang` (Japanese by default), or croner's English one as a fallback. */
export function describe(cron: string, lang = "ja"): string {
  try {
    const text = describeIn(cron, lang);
    if (text) return text;
  } catch {
    /* fall back */
  }
  try {
    return getCron(cron, "UTC").describe() ?? cron;
  } catch {
    return cron;
  }
}
