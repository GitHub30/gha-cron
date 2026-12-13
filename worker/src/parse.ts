import { canonicalTimezone, getCron, isValidTimezone } from "./cron";
import { MESSAGES, type ParseMessages } from "./messages";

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
export function tokenize(s: string, msg: ParseMessages = MESSAGES.ja): string[] {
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
  if (quote) throw new Error(msg.unclosedQuote);
  if (started) tokens.push(cur);
  return tokens;
}

export function normalizeRaw(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

/**
 * Parses the text after "cf-cron:". Never throws: problems end up in `error`, worded with `msg`
 * (Japanese by default, which is what the Worker stores).
 */
export function parseSpec(raw: string, line = 0, nowMs = Date.now(), msg: ParseMessages = MESSAGES.ja): CronSpec {
  const spec: CronSpec = { line, raw: normalizeRaw(raw), cron: "", timezone: "UTC", ref: null, inputs: null, error: null };
  const errors: string[] = [];
  let tokens: string[] = [];
  try {
    tokens = tokenize(raw, msg);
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
      if (!value) errors.push(msg.emptyTimezone);
      else if (!isValidTimezone(value)) errors.push(msg.unknownTimezone(value));
      else spec.timezone = canonicalTimezone(value);
    } else if (lower === "ref") {
      if (!value) errors.push(msg.emptyRef);
      else spec.ref = value;
    } else if (lower.startsWith("inputs.") || lower.startsWith("input.")) {
      const name = key.slice(key.indexOf(".") + 1);
      if (!name) errors.push(msg.emptyInputName(tok));
      else (spec.inputs ??= {})[name] = value;
    } else {
      errors.push(msg.unknownOption(key));
    }
  }

  spec.cron = cronParts.join(" ");
  if (cronParts.length === 0) {
    errors.push(msg.noCron);
  } else if (cronParts.length === 1 && cronParts[0].startsWith("@")) {
    const nick = cronParts[0].toLowerCase();
    if (!NICKNAMES.has(nick)) errors.push(msg.unknownNickname(cronParts[0]));
    else spec.cron = nick;
  } else if (cronParts.length !== 5) {
    errors.push(msg.fieldCount(spec.cron, cronParts.length));
  }
  if (spec.inputs && Object.keys(spec.inputs).length > MAX_INPUTS) errors.push(msg.tooManyInputs(MAX_INPUTS));

  if (errors.length === 0) {
    try {
      const next = getCron(spec.cron, spec.timezone).nextRun(new Date(nowMs));
      if (!next) errors.push(msg.neverRuns);
    } catch (e) {
      errors.push(msg.invalidCron((e as Error).message));
    }
  }
  if (errors.length) spec.error = errors.join(msg.separator);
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

export function parseWorkflow(text: string, nowMs = Date.now(), msg: ParseMessages = MESSAGES.ja): ParsedWorkflow {
  const specs: CronSpec[] = [];
  let name: string | null = null;
  let hasWorkflowDispatch = false;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = CF_CRON_LINE.exec(line);
    if (m) {
      specs.push(parseSpec(m[1], i + 1, nowMs, msg));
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
      if (!s.error) s.error = msg.noWorkflowDispatch;
    }
  }
  return { name, hasWorkflowDispatch, specs };
}
