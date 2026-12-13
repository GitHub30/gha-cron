import { canonicalTimezone, getCron, isValidTimezone } from "./cron";

/**
 * One "#cf-cron:" line, e.g.
 *
 *   on:
 *     #cf-cron: 0 9 * * 1-5 timezone=Asia/Tokyo
 *     #cf-cron: 0 21 * * * timezone=Asia/Tokyo inputs.mode=night ref=main
 *     workflow_dispatch:
 */
export interface CronSpec {
  line: number;
  raw: string;
  cron: string;
  timezone: string;
  ref: string | null;
  inputs: Record<string, string> | null;
  error: string | null;
}

export interface ParsedWorkflow {
  name: string | null;
  hasWorkflowDispatch: boolean;
  specs: CronSpec[];
}

export const CF_CRON_LINE = /^\s*#\s*cf-cron\s*:(.*)$/i;
const WORKFLOW_PATH = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const NICKNAMES = new Set(["@yearly", "@annually", "@monthly", "@weekly", "@daily", "@midnight", "@hourly"]);
export const MAX_INPUTS = 25;

export function isWorkflowPath(path: string): boolean {
  return WORKFLOW_PATH.test(path);
}

/** Splits on whitespace, honouring '…' / "…" quoting. A token starting with # ends the line (comment). */
export function tokenize(s: string): string[] {
  const tokens: string[] = [];
  let cur = "";
  let started = false;
  let quote: string | null = null;
  for (const ch of s) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (started) {
        tokens.push(cur);
        cur = "";
        started = false;
      }
      continue;
    }
    if (ch === "#" && !started) break;
    cur += ch;
    started = true;
  }
  if (quote) throw new Error("閉じられていない引用符があります");
  if (started) tokens.push(cur);
  return tokens;
}

export function normalizeRaw(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

/** Parses the text after "cf-cron:". Never throws: problems end up in `error`. */
export function parseSpec(raw: string, line = 0, nowMs = Date.now()): CronSpec {
  const spec: CronSpec = { line, raw: normalizeRaw(raw), cron: "", timezone: "UTC", ref: null, inputs: null, error: null };
  const errors: string[] = [];
  let tokens: string[] = [];
  try {
    tokens = tokenize(raw);
  } catch (e) {
    spec.error = (e as Error).message;
    return spec;
  }

  const cronParts: string[] = [];
  for (const tok of tokens) {
    const eq = tok.indexOf("=");
    if (eq < 0) {
      cronParts.push(...tok.split(/\s+/).filter(Boolean));
      continue;
    }
    const key = tok.slice(0, eq).trim();
    const value = tok.slice(eq + 1).trim();
    const lower = key.toLowerCase();
    if (lower === "timezone" || lower === "tz") {
      if (!value) errors.push("timezone が空です");
      else if (!isValidTimezone(value)) errors.push(`不明なタイムゾーンです: ${value} (例: Asia/Tokyo, UTC)`);
      else spec.timezone = canonicalTimezone(value);
    } else if (lower === "ref") {
      if (!value) errors.push("ref が空です");
      else spec.ref = value;
    } else if (lower.startsWith("inputs.") || lower.startsWith("input.")) {
      const name = key.slice(key.indexOf(".") + 1);
      if (!name) errors.push(`input の名前が空です: ${tok}`);
      else (spec.inputs ??= {})[name] = value;
    } else {
      errors.push(`不明なオプションです: ${key} (使えるのは timezone= / ref= / inputs.名前=)`);
    }
  }

  spec.cron = cronParts.join(" ");
  if (cronParts.length === 0) {
    errors.push("cron 式がありません (例: #cf-cron: 0 9 * * * timezone=Asia/Tokyo)");
  } else if (cronParts.length === 1 && cronParts[0].startsWith("@")) {
    const nick = cronParts[0].toLowerCase();
    if (!NICKNAMES.has(nick)) errors.push(`不明なニックネームです: ${cronParts[0]} (@hourly, @daily, @weekly, @monthly, @yearly)`);
    else spec.cron = nick;
  } else if (cronParts.length !== 5) {
    errors.push(`cron 式は「分 時 日 月 曜日」の5フィールドで書いてください ("${spec.cron}" は${cronParts.length}フィールド)`);
  }
  if (spec.inputs && Object.keys(spec.inputs).length > MAX_INPUTS) errors.push(`inputs は${MAX_INPUTS}個までです`);

  if (errors.length === 0) {
    try {
      const next = getCron(spec.cron, spec.timezone).nextRun(new Date(nowMs));
      if (!next) errors.push("この cron 式は今後一度も実行されません");
    } catch (e) {
      errors.push(`cron 式が不正です: ${(e as Error).message}`);
    }
  }
  if (errors.length) spec.error = errors.join(" / ");
  return spec;
}

/** Removes a YAML comment (" #..." or a leading "#") from a line, roughly honouring quotes. */
export function stripComment(line: string): string {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "#" && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

function unquote(s: string): string {
  const t = s.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) return t.slice(1, -1).replace(/\\"/g, '"');
  if (t.length >= 2 && t.startsWith("'") && t.endsWith("'")) return t.slice(1, -1).replace(/''/g, "'");
  return t;
}

export function parseWorkflow(text: string, nowMs = Date.now()): ParsedWorkflow {
  const specs: CronSpec[] = [];
  let name: string | null = null;
  let hasWorkflowDispatch = false;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = CF_CRON_LINE.exec(line);
    if (m) {
      specs.push(parseSpec(m[1], i + 1, nowMs));
      continue;
    }
    const code = stripComment(line);
    if (!code.trim()) continue;
    if (name === null) {
      const nm = /^name\s*:\s*(.+?)\s*$/.exec(code);
      if (nm) name = unquote(nm[1]) || null;
    }
    if (!hasWorkflowDispatch && /\bworkflow_dispatch\b/.test(code)) hasWorkflowDispatch = true;
  }
  if (!hasWorkflowDispatch) {
    for (const s of specs) {
      if (!s.error) s.error = "このワークフローに workflow_dispatch トリガーがありません (on: に workflow_dispatch: を追加してください)";
    }
  }
  return { name, hasWorkflowDispatch, specs };
}
