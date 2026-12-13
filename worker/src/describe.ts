import { getCron } from "./cron";

// Japanese, human readable description of a 5-field cron expression ("平日 09:00").
// Falls back to croner's English description for patterns it does not know how to say.

const DOW = ["日", "月", "火", "水", "木", "金", "土"];
const DOW_NAMES: Record<string, number> = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 };
const MON_NAMES: Record<string, number> = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
const NICKNAMES: Record<string, string> = {
  "@yearly": "毎年1月1日 00:00",
  "@annually": "毎年1月1日 00:00",
  "@monthly": "毎月1日 00:00",
  "@weekly": "毎週日曜 00:00",
  "@daily": "毎日 00:00",
  "@midnight": "毎日 00:00",
  "@hourly": "毎時0分",
};

type Field = { kind: "any" } | { kind: "step"; step: number } | { kind: "values"; values: number[]; text: string };

function toNum(tok: string, names?: Record<string, number>): number | null {
  if (/^\d+$/.test(tok)) return Number(tok);
  const u = tok.toUpperCase();
  return names && u in names ? names[u] : null;
}

function field(tok: string, names?: Record<string, number>, map?: (n: number) => number): Field | null {
  if (tok === "*" || tok === "?") return { kind: "any" };
  const step = /^\*\/(\d+)$/.exec(tok);
  if (step) return { kind: "step", step: Number(step[1]) };
  const values: number[] = [];
  const text: string[] = [];
  for (const part of tok.split(",")) {
    const r = /^([A-Za-z0-9]+)-([A-Za-z0-9]+)$/.exec(part);
    if (r) {
      const a = toNum(r[1], names);
      const b = toNum(r[2], names);
      if (a === null || b === null || b < a) return null;
      for (let i = a; i <= b; i++) values.push(map ? map(i) : i);
      text.push(`${map ? map(a) : a}-${map ? map(b) : b}`);
      continue;
    }
    const v = toNum(part, names);
    if (v === null) return null;
    values.push(map ? map(v) : v);
    text.push(String(map ? map(v) : v));
  }
  return { kind: "values", values: [...new Set(values)].sort((x, y) => x - y), text: text.join("・") };
}

const pad = (n: number) => String(n).padStart(2, "0");

function describeTime(mi: string, ho: string): { text: string; daily: boolean } | null {
  const m = field(mi);
  const h = field(ho);
  if (!m || !h) return null;
  if (m.kind === "any" && h.kind === "any") return { text: "毎分", daily: false };
  if (m.kind === "step" && h.kind === "any") return { text: `${m.step}分ごと`, daily: false };
  if (m.kind === "values" && h.kind === "any") return { text: `毎時${m.text}分`, daily: false };
  if (m.kind === "values" && h.kind === "step") return { text: `${h.step}時間ごと (${m.text}分)`, daily: false };
  if (h.kind !== "values") return null;
  if (m.kind === "any") return { text: `${h.text}時台の毎分`, daily: true };
  if (m.kind === "step") return { text: `${h.text}時台に${m.step}分ごと`, daily: true };
  const times = h.values.length * m.values.length;
  if (times <= 6) {
    const list: string[] = [];
    for (const hh of h.values) for (const mm of m.values) list.push(`${pad(hh)}:${pad(mm)}`);
    return { text: list.join("・"), daily: true };
  }
  return { text: `${h.text}時の${m.text}分`, daily: true };
}

function describeDays(dom: string, dow: string): string | null {
  const domAny = dom === "*" || dom === "?";
  const dowAny = dow === "*" || dow === "?";
  let dowText = "";
  if (!dowAny) {
    const nth = /^([A-Za-z0-7]+)#([1-5])$/.exec(dow);
    const last = /^([A-Za-z0-7]+)L$/.exec(dow);
    if (nth || last) {
      const d = toNum((nth || last)![1], DOW_NAMES);
      if (d === null) return null;
      dowText = nth ? `毎月第${nth[2]}${DOW[d % 7]}曜` : `毎月最終${DOW[d % 7]}曜`;
    } else {
      const f = field(dow, DOW_NAMES, (n) => n % 7);
      if (!f || f.kind !== "values") return null;
      const v = f.values.join(",");
      if (v === "1,2,3,4,5") dowText = "平日";
      else if (v === "0,6") dowText = "土日";
      else if (v === "0,1,2,3,4,5,6") dowText = "毎日";
      else dowText = `毎週${f.values.map((n) => DOW[n]).join("・")}曜`;
    }
  }
  let domText = "";
  if (!domAny) {
    const up = dom.toUpperCase();
    if (up === "L") domText = "毎月末日";
    else if (up === "LW") domText = "毎月最終平日";
    else if (/^\d+W$/.test(up)) domText = `毎月${parseInt(up, 10)}日に最も近い平日`;
    else {
      const f = field(dom);
      if (!f) return null;
      domText = f.kind === "step" ? `${f.step}日ごと` : f.kind === "values" ? `毎月${f.text}日` : "";
    }
  }
  if (domText && dowText) return `${domText} または ${dowText}`;
  return domText || dowText;
}

function describeMonths(mon: string): string | null {
  if (mon === "*" || mon === "?") return "";
  const f = field(mon, MON_NAMES);
  if (!f) return null;
  if (f.kind === "step") return `${f.step}か月ごと`;
  if (f.kind === "values") return `${f.text}月`;
  return "";
}

export function describeJa(cron: string): string | null {
  const c = cron.trim();
  const nick = NICKNAMES[c.toLowerCase()];
  if (nick) return nick;
  const parts = c.split(/\s+/);
  if (parts.length !== 5) return null;
  const [mi, ho, dom, mon, dow] = parts;
  if (dow.startsWith("+")) return null; // croner's AND modifier
  const time = describeTime(mi, ho);
  const days = describeDays(dom, dow);
  const months = describeMonths(mon);
  if (!time || days === null || months === null) return null;
  const day = days || (time.daily || months ? "毎日" : "");
  const prefix = months && day ? `${months}の${day.replace(/^毎月/, "")}` : months || day;
  return prefix ? `${prefix} ${time.text}` : time.text;
}

/** Japanese description, or croner's English one as a fallback. */
export function describe(cron: string): string {
  try {
    const ja = describeJa(cron);
    if (ja) return ja;
  } catch {
    /* fall back */
  }
  try {
    return getCron(cron, "UTC").describe() ?? cron;
  } catch {
    return cron;
  }
}
