import { describe, expect, it } from "vitest";
import { nextRunAfter, nextRuns } from "../src/cron";
import { isWorkflowPath, parseSpec, parseWorkflow, stripComment, tokenize } from "../src/parse";
import { pushTouchesWorkflows } from "../src/webhook";

const NOW = Date.parse("2026-12-13T00:00:30Z"); // 09:00:30 JST, Sunday

describe("tokenize", () => {
  it("splits on whitespace and honours quotes", () => {
    expect(tokenize(` 0 9 * * *  timezone=Asia/Tokyo  inputs.msg="hello world" `)).toEqual([
      "0",
      "9",
      "*",
      "*",
      "*",
      "timezone=Asia/Tokyo",
      "inputs.msg=hello world",
    ]);
  });
  it("stops at a trailing comment but keeps # inside a token", () => {
    expect(tokenize("0 9 * * MON#2 # second monday")).toEqual(["0", "9", "*", "*", "MON#2"]);
  });
  it("rejects unterminated quotes", () => {
    expect(() => tokenize(`0 9 * * * inputs.a="x`)).toThrow();
  });
});

describe("parseSpec", () => {
  it("parses the example from the README", () => {
    const s = parseSpec(" * * * * * timezone=Asia/Tokyo", 3, NOW);
    expect(s).toMatchObject({ line: 3, cron: "* * * * *", timezone: "Asia/Tokyo", ref: null, inputs: null, error: null });
  });
  it("defaults to UTC and accepts tz=, ref= and inputs", () => {
    const s = parseSpec("30 2 * * 1-5 tz=asia/tokyo ref=release inputs.mode=night input.dry=true", 1, NOW);
    expect(s.error).toBeNull();
    expect(s.timezone).toBe("Asia/Tokyo");
    expect(s.ref).toBe("release");
    expect(s.inputs).toEqual({ mode: "night", dry: "true" });
    expect(parseSpec("0 0 * * *", 1, NOW).timezone).toBe("UTC");
  });
  it("accepts a quoted cron expression (copied from on.schedule)", () => {
    expect(parseSpec(`'0 9 * * *' timezone=Asia/Tokyo`, 1, NOW)).toMatchObject({ cron: "0 9 * * *", error: null });
  });
  it("accepts nicknames", () => {
    expect(parseSpec("@daily timezone=Asia/Tokyo", 1, NOW)).toMatchObject({ cron: "@daily", error: null });
    expect(parseSpec("@HOURLY", 1, NOW)).toMatchObject({ cron: "@hourly", error: null });
    expect(parseSpec("@reboot", 1, NOW).error).toMatch(/ニックネーム/);
  });
  it("reports problems instead of throwing", () => {
    expect(parseSpec("", 1, NOW).error).toMatch(/cron 式がありません/);
    expect(parseSpec("0 9 * *", 1, NOW).error).toMatch(/5フィールド/);
    expect(parseSpec("0 0 9 * * *", 1, NOW).error).toMatch(/5フィールド/);
    expect(parseSpec("61 9 * * *", 1, NOW).error).toMatch(/cron 式が不正/);
    expect(parseSpec("0 9 * * * timezone=Asia/Tokio", 1, NOW).error).toMatch(/タイムゾーン/);
    expect(parseSpec("0 9 * * * foo=bar", 1, NOW).error).toMatch(/不明なオプション/);
    expect(parseSpec("0 0 31 2 *", 1, NOW).error).toMatch(/一度も実行されません/);
  });
});

describe("parseWorkflow", () => {
  const yaml = `name: "Nightly build" # comment
on:
  #cf-cron: * * * * * timezone=Asia/Tokyo
  # cf-cron: 0 9 * * 1-5 timezone=Asia/Tokyo
  push:
  workflow_dispatch:
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - run: echo hi
`;
  it("finds every #cf-cron line with its line number", () => {
    const w = parseWorkflow(yaml, NOW);
    expect(w.name).toBe("Nightly build");
    expect(w.hasWorkflowDispatch).toBe(true);
    expect(w.specs.map((s) => [s.line, s.cron, s.error])).toEqual([
      [3, "* * * * *", null],
      [4, "0 9 * * 1-5", null],
    ]);
  });
  it("flags workflows without workflow_dispatch", () => {
    const w = parseWorkflow(`on:\n  #cf-cron: 0 * * * *\n  push:\n# workflow_dispatch:\n`, NOW);
    expect(w.hasWorkflowDispatch).toBe(false);
    expect(w.specs[0].error).toMatch(/workflow_dispatch/);
  });
  it("detects inline workflow_dispatch forms", () => {
    expect(parseWorkflow("on: [push, workflow_dispatch]\n#cf-cron: @daily\n", NOW).specs[0].error).toBeNull();
    expect(parseWorkflow("on: workflow_dispatch\n#cf-cron: @daily\n", NOW).specs[0].error).toBeNull();
  });
  it("handles CRLF", () => {
    const w = parseWorkflow("on:\r\n  #cf-cron: 0 9 * * * timezone=Asia/Tokyo\r\n  workflow_dispatch:\r\n", NOW);
    expect(w.specs[0]).toMatchObject({ line: 2, timezone: "Asia/Tokyo", error: null });
  });
});

describe("helpers", () => {
  it("stripComment", () => {
    expect(stripComment(`  run: echo "#not a comment" # real`)).toBe(`  run: echo "#not a comment" `);
    expect(stripComment("# full line")).toBe("");
    expect(stripComment("url: http://x/#frag")).toBe("url: http://x/#frag");
  });
  it("isWorkflowPath", () => {
    expect(isWorkflowPath(".github/workflows/ci.yml")).toBe(true);
    expect(isWorkflowPath(".github/workflows/ci.yaml")).toBe(true);
    expect(isWorkflowPath(".github/workflows/sub/ci.yml")).toBe(false);
    expect(isWorkflowPath(".github/workflows/README.md")).toBe(false);
    expect(isWorkflowPath("x/.github/workflows/ci.yml")).toBe(false);
  });
});

describe("cron timing", () => {
  it("computes the next run strictly after the given time, in the time zone", () => {
    // 09:00 JST == 00:00 UTC
    const nine = Date.parse("2026-12-13T00:00:00Z");
    expect(new Date(nextRunAfter("0 9 * * *", "Asia/Tokyo", nine - 1)!).toISOString()).toBe("2026-12-13T00:00:00.000Z");
    expect(new Date(nextRunAfter("0 9 * * *", "Asia/Tokyo", nine)!).toISOString()).toBe("2026-12-14T00:00:00.000Z");
    expect(nextRuns("*/15 * * * *", "UTC", 3, nine).map((t) => new Date(t).toISOString())).toEqual([
      "2026-12-13T00:15:00.000Z",
      "2026-12-13T00:30:00.000Z",
      "2026-12-13T00:45:00.000Z",
    ]);
  });
  it("uses OR between day-of-month and day-of-week like POSIX cron", () => {
    const runs = nextRuns("0 0 1 * MON", "UTC", 3, Date.parse("2026-12-26T00:00:00Z")).map((t) => new Date(t).toISOString().slice(0, 10));
    expect(runs).toEqual(["2026-12-28", "2027-01-01", "2027-01-04"]);
  });
  it("handles daylight saving time (America/New_York)", () => {
    // 2027-03-14 is the spring-forward day: 09:00 local is 13:00 UTC afterwards (was 14:00 UTC before).
    const runs = nextRuns("0 9 * * *", "America/New_York", 2, Date.parse("2027-03-13T12:00:00Z")).map((t) => new Date(t).toISOString());
    expect(runs).toEqual(["2027-03-13T14:00:00.000Z", "2027-03-14T13:00:00.000Z"]);
  });
});

describe("pushTouchesWorkflows", () => {
  const base = {
    ref: "refs/heads/main",
    after: "abc",
    repository: { id: 1, full_name: "o/r", default_branch: "main" },
    commits: [{ added: [], modified: ["README.md"], removed: [] }],
  };
  it("ignores unrelated pushes and other branches", () => {
    expect(pushTouchesWorkflows(base)).toBe(false);
    expect(pushTouchesWorkflows({ ...base, ref: "refs/heads/dev", commits: [{ modified: [".github/workflows/a.yml"] }] })).toBe(false);
  });
  it("detects added / modified / removed workflow files", () => {
    for (const k of ["added", "modified", "removed"]) {
      expect(pushTouchesWorkflows({ ...base, commits: [{ [k]: [".github/workflows/a.yaml"] }] })).toBe(true);
    }
  });
  it("rescans after force pushes or truncated commit lists", () => {
    expect(pushTouchesWorkflows({ ...base, forced: true })).toBe(true);
    expect(pushTouchesWorkflows({ ...base, commits: Array.from({ length: 20 }, () => ({ modified: ["x"] })) })).toBe(true);
  });
});

describe("localized parse errors", () => {
  it("uses the given message table and Japanese by default", async () => {
    const { MESSAGES, messagesFor } = await import("../src/messages");
    expect(parseSpec("0 9 * *", 1, NOW).error).toBe(MESSAGES.ja.fieldCount("0 9 * *", 4));
    expect(parseSpec("0 9 * *", 1, NOW, MESSAGES.en).error).toBe('A cron expression has 5 fields: minute hour day month weekday ("0 9 * *" has 4)');
    expect(parseSpec("0 9 * * * timezone=Mars/Base", 1, NOW, messagesFor("zh-CN")).error).toBe("未知的时区：Mars/Base（例如 Asia/Tokyo、UTC）");
    expect(parseSpec(`0 9 * * * inputs.a="x`, 1, NOW, messagesFor("ko")).error).toBe("닫히지 않은 따옴표가 있습니다");
    expect(parseSpec("0 9 * * * color=red tz=", 1, NOW, messagesFor("vi")).error).toBe(
      "Tùy chọn không xác định: color (dùng timezone=, ref= hoặc inputs.NAME=) / timezone đang để trống",
    );
    expect(messagesFor("fr")).toBe(MESSAGES.en);
    const wf = parseWorkflow("on:\n  #cf-cron: 0 9 * * *\njobs: {}\n", NOW, MESSAGES.en);
    expect(wf.specs[0].error).toBe(MESSAGES.en.noWorkflowDispatch);
    expect(parseWorkflow("on:\n  #cf-cron: 0 9 * * *\njobs: {}\n", NOW).specs[0].error).toBe(MESSAGES.ja.noWorkflowDispatch);
  });
  it("has every message in every language", async () => {
    const { MESSAGES } = await import("../src/messages");
    const keys = Object.keys(MESSAGES.ja).sort();
    for (const table of Object.values(MESSAGES)) {
      expect(Object.keys(table).sort()).toEqual(keys);
      for (const v of Object.values(table)) expect(typeof v === "function" ? v("x", 1) : v).toBeTruthy();
    }
  });
});
