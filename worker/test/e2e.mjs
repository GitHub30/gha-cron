// End-to-end test: runs the real Worker with `wrangler dev` (local D1) against a mock GitHub API.
//   npm run test:e2e
// Covers: /setup manifest flow, webhooks (installation / push / repositories), the GraphQL sync,
// the per-minute scheduler (dispatch + claim), the Pages API, manual dispatch and OAuth login.
import { spawn, execFileSync } from "node:child_process";
import { createHmac, generateKeyPairSync, createVerify } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

// `node test/e2e.mjs --demo` stops after the scheduler checks and keeps the Worker + mock running,
// so the Pages UI can be tried locally: http://localhost:8000/?api=http://127.0.0.1:8799 (token: ghu_user)
const DEMO = process.argv.includes("--demo");
const WORKER_PORT = Number(process.env.E2E_PORT || 8799);
const WORKER = `http://127.0.0.1:${WORKER_PORT}`;
const PAGES = "http://localhost:8000/";
const SETUP_TOKEN = "test-setup-token";
const WEBHOOK_SECRET = "whsec-test";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = privateKey.export({ type: "pkcs1", format: "pem" }).toString();

// ---------------------------------------------------------------- mock GitHub
const wf = {
  ci: `name: CI
on:
  #cf-cron: * * * * * timezone=Asia/Tokyo
  #cf-cron: 0 9 * * 1-5 timezone=Asia/Tokyo inputs.mode=morning
  push:
  workflow_dispatch:
    inputs:
      mode: { default: manual }
jobs: { build: { runs-on: ubuntu-latest, steps: [ { run: echo hi } ] } }
`,
  nodispatch: `on:\n  #cf-cron: 0 * * * *\n  push:\n`,
  deploy: `name: Deploy\non:\n  # cf-cron: */5 * * * * ref=release\n  workflow_dispatch:\n`,
  big: `name: Big\non:\n  #cf-cron: 30 3 * * * tz=Europe/London\n  workflow_dispatch:\n`,
};
const state = {
  repos: {
    101: { id: 101, node_id: "R_alpha", full_name: "octo/alpha", private: false, archived: false, default_branch: "main", oid: "a1",
      files: { "ci.yml": wf.ci, "nodispatch.yaml": wf.nodispatch, "README.md": "# hi" } },
    102: { id: 102, node_id: "R_beta", full_name: "octo/beta", private: true, archived: false, default_branch: "main", oid: "b1",
      files: { "deploy.yml": wf.deploy, "big.yml": wf.big }, truncated: ["big.yml"] },
    103: { id: 103, node_id: "R_gamma", full_name: "octo/gamma", private: false, archived: false, default_branch: "main", oid: "c1", files: null },
  },
  installationRepos: [101, 102, 103],
  calls: [],
  dispatches: [],
  dispatchTimes: [], // arrival time of each dispatch (same index as dispatches)
};
const AVATAR = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#3b5bdb"/><text x="5" y="7.2" font-size="6" text-anchor="middle" fill="#fff" font-family="sans-serif">O</text></svg>');
const installation = { id: 1, account: { login: "octo", id: 9, type: "Organization", avatar_url: AVATAR, html_url: "https://github.com/octo" },
  repository_selection: "selected", html_url: "https://github.com/organizations/octo/settings/installations/1", suspended_at: null };

function verifyJwt(auth) {
  const jwt = (auth || "").replace(/^Bearer /, "");
  const [h, p, s] = jwt.split(".");
  const v = createVerify("RSA-SHA256");
  v.update(`${h}.${p}`);
  if (!v.verify(publicKey, Buffer.from(s, "base64url"))) return false;
  const payload = JSON.parse(Buffer.from(p, "base64url").toString());
  return payload.iss === "4242" && payload.exp > Date.now() / 1000;
}

function repoNode(r) {
  return {
    databaseId: r.id, nameWithOwner: r.full_name, isArchived: r.archived, isPrivate: r.private,
    defaultBranchRef: { name: r.default_branch, target: { oid: r.oid } },
    object: r.files === null ? null : {
      entries: Object.entries(r.files).map(([name, text]) => ({
        name, type: "blob",
        object: (r.truncated || []).includes(name) ? { text: text.slice(0, 10), isTruncated: true, isBinary: false } : { text, isTruncated: false, isBinary: false },
      })),
    },
  };
}

const mock = http.createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const url = new URL(req.url, "http://x");
  const auth = req.headers.authorization || "";
  state.calls.push({ method: req.method, path: url.pathname, auth, body });
  const send = (status, data) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(data === undefined ? "" : JSON.stringify(data));
  };
  const p = url.pathname;
  let m;
  if (req.method === "POST" && (m = /^\/app-manifests\/(\w+)\/conversions$/.exec(p))) {
    return send(201, { id: 4242, slug: "gha-cron-test", name: "gha-cron-test", client_id: "Iv1.test", client_secret: "cs-test",
      webhook_secret: WEBHOOK_SECRET, pem: PEM, html_url: "https://github.com/apps/gha-cron-test", owner: { login: "octo", type: "Organization" } });
  }
  if (req.method === "POST" && (m = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(p))) {
    if (!verifyJwt(auth)) return send(401, { message: "bad jwt" });
    return send(201, { token: `ghs_inst_${m[1]}`, expires_at: new Date(Date.now() + 3600_000).toISOString() });
  }
  if (req.method === "GET" && p === "/app/installations") {
    if (!verifyJwt(auth)) return send(401, { message: "bad jwt" });
    return send(200, state.installationRepos.length || state.keepInstallation ? [installation] : []);
  }
  if (req.method === "GET" && p === "/installation/repositories") {
    if (auth !== "Bearer ghs_inst_1") return send(401, { message: "Bad credentials" });
    const repos = state.installationRepos.map((id) => state.repos[id]);
    return send(200, { total_count: repos.length, repositories: repos });
  }
  if (req.method === "POST" && p === "/graphql") {
    if (auth !== "Bearer ghs_inst_1") return send(401, { message: "Bad credentials" });
    const { query } = JSON.parse(body);
    const data = {};
    const errors = [];
    for (const mm of query.matchAll(/r(\d+): node\(id: "([^"]+)"\)/g)) {
      const r = Object.values(state.repos).find((x) => x.node_id === mm[2] && state.installationRepos.includes(x.id));
      data[`r${mm[1]}`] = r ? repoNode(r) : null;
      if (!r) errors.push({ type: "NOT_FOUND", path: [`r${mm[1]}`], message: `Could not resolve to a node with the global id of '${mm[2]}'` });
    }
    return send(200, errors.length ? { data, errors } : { data });
  }
  if (req.method === "GET" && (m = /^\/repos\/([^/]+\/[^/]+)\/contents\/\.github\/workflows\/(.+)$/.exec(p))) {
    const r = Object.values(state.repos).find((x) => x.full_name === m[1]);
    res.writeHead(200, { "content-type": "text/plain" });
    return res.end(r.files[decodeURIComponent(m[2])]);
  }
  if (req.method === "POST" && (m = /^\/repos\/([^/]+\/[^/]+)\/actions\/workflows\/([^/]+)\/dispatches$/.exec(p))) {
    const b = JSON.parse(body);
    const id = state.dispatches.length + 1;
    state.dispatches.push({ repo: m[1], workflow: decodeURIComponent(m[2]), auth, ...b });
    state.dispatchTimes.push(Date.now());
    if (b.inputs && m[2] === "deploy.yml") return send(422, { message: "Unexpected inputs provided" });
    return b.return_run_details
      ? send(200, { workflow_run_id: id, run_url: `https://api.github.com/repos/${m[1]}/actions/runs/${id}`, html_url: `https://github.com/${m[1]}/actions/runs/${id}` })
      : send(204);
  }
  if (req.method === "GET" && p === "/user/installations") {
    if (auth !== "Bearer ghu_user") return send(401, { message: "Bad credentials" });
    return send(200, { total_count: 1, installations: state.installationRepos.length ? [installation] : [] });
  }
  if (req.method === "GET" && (m = /^\/user\/installations\/(\d+)\/repositories$/.exec(p))) {
    if (auth !== "Bearer ghu_user") return send(401, { message: "Bad credentials" });
    const repos = state.installationRepos.map((id) => ({ ...state.repos[id], html_url: `https://github.com/${state.repos[id].full_name}`, permissions: { push: true, pull: true } }));
    return send(200, { total_count: repos.length, repositories: repos });
  }
  if (req.method === "GET" && (m = /^\/repos\/([^/]+\/[^/]+)$/.exec(p))) {
    if (auth !== "Bearer ghu_user") return send(401, { message: "Bad credentials" });
    const r = Object.values(state.repos).find((x) => x.full_name === m[1]);
    return r ? send(200, { ...r, permissions: { push: true } }) : send(404, { message: "Not Found" });
  }
  if (req.method === "POST" && p === "/login/oauth/access_token") {
    const b = JSON.parse(body);
    if (b.client_secret !== "cs-test" || b.code !== "oauth-code") return send(200, { error: "bad_verification_code" });
    return send(200, { access_token: "ghu_user", expires_in: 28800, token_type: "bearer" });
  }
  if (req.method === "DELETE" && p === "/applications/Iv1.test/token") return send(204);
  send(404, { message: `mock: no route for ${req.method} ${p}` });
});

// ---------------------------------------------------------------- helpers
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, label, timeout = 15000) {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > timeout) throw new Error(`timeout waiting for ${label}`);
    await sleep(150);
  }
}
async function hook(event, payload, { sign = true } = {}) {
  const body = JSON.stringify(payload);
  const headers = { "content-type": "application/json", "x-github-event": event };
  if (sign) headers["x-hub-signature-256"] = "sha256=" + createHmac("sha256", WEBHOOK_SECRET).update(body).digest("hex");
  return fetch(`${WORKER}/webhook`, { method: "POST", headers, body });
}
const userApi = (path, init = {}) => fetch(`${WORKER}${path}`, { ...init, headers: { authorization: "Bearer ghu_user", origin: "http://localhost:8000", ...(init.headers || {}) } });
async function installations() {
  const r = await userApi("/api/installations");
  assert.equal(r.status, 200, await r.clone().text());
  return (await r.json()).installations;
}
const repoOf = (insts, name) => insts[0].repositories.find((r) => r.full_name === name);
const tick = async (time) => {
  const r = await fetch(`${WORKER}/cdn-cgi/local/scheduled?time=${time}&format=json`);
  assert.equal(r.status, 200, await r.clone().text());
};
const minuteAfter = (ms) => Math.ceil((ms + 1) / 60000) * 60000;

// ---------------------------------------------------------------- run
const persist = mkdtempSync(join(tmpdir(), "gha-cron-e2e-"));
await new Promise((r) => mock.listen(0, "127.0.0.1", r));
const MOCK = `http://127.0.0.1:${mock.address().port}`;
let wrangler;
let failed = false;
function stopWrangler() {
  // wrangler starts child processes: signal the whole process group.
  if (wrangler?.pid && wrangler.exitCode === null) {
    try {
      process.kill(-wrangler.pid, "SIGTERM");
    } catch {
      /* already gone */
    }
  }
}
try {
  execFileSync("npx", ["wrangler", "d1", "execute", "gha-cron", "--local", "--persist-to", persist, "--file=schema.sql"], { stdio: "pipe" });
  wrangler = spawn(
    "node_modules/.bin/wrangler",
    ["dev", "--test-scheduled", "--ip", "127.0.0.1", "--port", String(WORKER_PORT), "--persist-to", persist,
      "--var", `GITHUB_API_URL:${MOCK}`, "--var", `GITHUB_URL:${MOCK}`, "--var", `SETUP_TOKEN:${SETUP_TOKEN}`,
      "--var", `PAGES_URL:${PAGES}`, "--var", "ALLOWED_ORIGINS:http://localhost:8000"],
    { stdio: ["ignore", "pipe", "pipe"], detached: true, env: { ...process.env, WRANGLER_SEND_METRICS: "false" } },
  );
  let log = "";
  wrangler.stdout.on("data", (d) => (log += d));
  wrangler.stderr.on("data", (d) => (log += d));
  process.on("exit", () => {
    stopWrangler();
    rmSync(persist, { recursive: true, force: true });
  });
  await waitFor(async () => fetch(`${WORKER}/health`).then((r) => r.ok).catch(() => false), "wrangler dev", 60000);
  const step = (name) => console.log(`✓ ${name}`);

  // --- setup (manifest flow)
  let cfg = await (await fetch(`${WORKER}/api/config`)).json();
  assert.equal(cfg.configured, false);
  assert.equal((await fetch(`${WORKER}/setup`)).status, 403);
  assert.equal((await fetch(`${WORKER}/setup?token=wrong`)).status, 403);
  const setupHtml = await (await fetch(`${WORKER}/setup?token=${SETUP_TOKEN}`)).text();
  const stateTok = /const state = "([^"]+)"/.exec(setupHtml)[1];
  assert.match(setupHtml, /"default_permissions":\{"actions":"write","contents":"read","metadata":"read"\}/);
  assert.equal((await fetch(`${WORKER}/setup/callback?code=abc&state=bogus`)).status, 403);
  const cb = await fetch(`${WORKER}/setup/callback?code=abc&state=${encodeURIComponent(stateTok)}`);
  assert.equal(cb.status, 200, await cb.clone().text());
  cfg = await (await fetch(`${WORKER}/api/config`)).json();
  assert.equal(cfg.configured, true);
  assert.equal(cfg.app.slug, "gha-cron-test");
  assert.equal(cfg.app.install_url, "https://github.com/apps/gha-cron-test/installations/new");
  step("setup: GitHub App created through the manifest flow and stored in D1");

  // --- webhook auth
  assert.equal((await hook("ping", { zen: "x" }, { sign: false })).status, 401);
  assert.equal((await hook("ping", { zen: "x" })).status, 200);
  step("webhook: signature is enforced");

  // --- installation created -> sync
  const created = await hook("installation", {
    action: "created", installation,
    repositories: [101, 102, 103].map((id) => ({ id, node_id: state.repos[id].node_id, full_name: state.repos[id].full_name, private: state.repos[id].private })),
  });
  assert.equal(created.status, 202);
  let insts = await waitFor(async () => {
    const i = await installations();
    const a = repoOf(i, "octo/alpha");
    return a && a.sync.synced_at && repoOf(i, "octo/beta").sync.synced_at && repoOf(i, "octo/gamma").sync.synced_at ? i : null;
  }, "initial sync");
  const alpha = repoOf(insts, "octo/alpha");
  assert.deepEqual(alpha.schedules.map((s) => [s.workflow_path, s.cron, s.timezone, !!s.error]), [
    [".github/workflows/ci.yml", "* * * * *", "Asia/Tokyo", false],
    [".github/workflows/ci.yml", "0 9 * * 1-5", "Asia/Tokyo", false],
    [".github/workflows/nodispatch.yaml", "0 * * * *", "UTC", true],
  ]);
  assert.equal(alpha.schedules[0].workflow_name, "CI");
  assert.deepEqual(alpha.schedules[1].inputs, { mode: "morning" });
  assert.match(alpha.schedules[2].error, /workflow_dispatch/);
  assert.equal(alpha.schedules[2].next_run_at, null);
  assert.equal(alpha.schedules[0].file_url, "https://github.com/octo/alpha/blob/main/.github/workflows/ci.yml#L3".replace("https://github.com", MOCK));
  const beta = repoOf(insts, "octo/beta");
  assert.deepEqual(beta.schedules.map((s) => [s.workflow_path, s.cron, s.timezone, s.ref]), [
    [".github/workflows/big.yml", "30 3 * * *", "Europe/London", null],
    [".github/workflows/deploy.yml", "*/5 * * * *", "UTC", "release"],
  ]);
  assert.equal(repoOf(insts, "octo/gamma").schedules.length, 0);
  assert.ok(state.calls.some((c) => c.path.includes("/contents/.github/workflows/big.yml")), "truncated blob fetched over REST");
  const graphqlCalls = state.calls.filter((c) => c.path === "/graphql").length;
  step("installation.created: 3 repositories scanned (GraphQL + REST fallback), errors reported");

  // --- scheduler
  const every = alpha.schedules[0];
  const t1 = every.next_run_at;
  assert.equal(t1 % 60000, 0);
  const ciDispatches = () => state.dispatches.filter((d) => d.repo === "octo/alpha" && d.workflow === "ci.yml");
  await tick(t1);
  await waitFor(() => ciDispatches().length >= 1, "dispatch");
  assert.equal(ciDispatches().length, 1, JSON.stringify(state.dispatches));
  assert.deepEqual(
    { ...ciDispatches()[0] },
    { repo: "octo/alpha", workflow: "ci.yml", auth: "Bearer ghs_inst_1", ref: "main", return_run_details: true },
  );
  const afterFirst = state.dispatches.length;
  await tick(t1); // same minute again: must not dispatch twice
  insts = await installations();
  let s0 = repoOf(insts, "octo/alpha").schedules[0];
  assert.equal(state.dispatches.length, afterFirst);
  assert.equal(s0.next_run_at, t1 + 60000);
  assert.equal(s0.last_run_at, t1);
  assert.equal(s0.last_status, 200);
  assert.match(s0.last_run_url, /^https:\/\/github\.com\/octo\/alpha\/actions\/runs\/\d+$/);
  assert.equal(s0.runs.length, 1);
  assert.equal(s0.runs[0].trigger, "cron");
  step("scheduler: due workflow dispatched once with run details, next run advanced");

  // a tick 10+ minutes later: missed minutes of the every-minute schedule coalesce into one run, */5 fires too
  const t2 = minuteAfter(Date.now() + 10 * 60000);
  const before = state.dispatches.length;
  await tick(t2);
  await waitFor(() => state.dispatches.length > before, "second dispatch");
  await sleep(300);
  const fired = state.dispatches.slice(before).map((d) => `${d.repo}/${d.workflow}@${d.ref}`).sort();
  assert.ok(fired.includes("octo/alpha/ci.yml@main"));
  assert.ok(fired.includes("octo/beta/deploy.yml@release"));
  assert.ok(!fired.some((f) => f.includes("nodispatch")));
  insts = await installations();
  s0 = repoOf(insts, "octo/alpha").schedules[0];
  assert.equal(s0.next_run_at, t2 + 60000, "missed minutes are coalesced into a single run");
  step(`scheduler: catch-up tick dispatched ${fired.length} workflows (${fired.join(", ")})`);

  if (DEMO) {
    console.log(`DEMO_READY worker=${WORKER} mock=${MOCK} token=ghu_user`);
    process.on("SIGTERM", () => process.exit(0));
    process.on("SIGINT", () => process.exit(0));
    await new Promise(() => {});
  }

  // --- Cloudflare fires "* * * * *" at a fixed second inside the minute: runs due at the next
  //     minute boundary must go out at that boundary, not at the (earlier or later) trigger time.
  const t3 = s0.next_run_at;
  let ciBefore = ciDispatches().length;
  await tick(t3 - 25000); // simulated time far ahead of the clock: dispatched without waiting
  await waitFor(() => ciDispatches().length > ciBefore, "boundary dispatch");
  insts = await installations();
  s0 = repoOf(insts, "octo/alpha").schedules[0];
  assert.equal(s0.last_run_at, t3, "the run due at the boundary was dispatched for the boundary");
  assert.equal(s0.next_run_at, t3 + 60000);
  step("scheduler: a mid-minute tick dispatches the runs due at the next minute boundary");

  // real clock: the invocation waits for the boundary and dispatches right after it
  const b = minuteAfter(Date.now() + 5000);
  execFileSync("node_modules/.bin/wrangler", ["d1", "execute", "gha-cron", "--local", "--persist-to", persist,
    "--command", `UPDATE schedules SET next_run_at = ${b} WHERE id = ${s0.id}`], { stdio: "pipe" });
  while (b - Date.now() > 55000) await sleep(250);
  ciBefore = ciDispatches().length;
  const tickDone = tick(b - 1);
  await waitFor(() => ciDispatches().length > ciBefore, "on-time dispatch", 70000);
  const at = state.dispatchTimes[state.dispatches.indexOf(ciDispatches()[ciBefore])];
  assert.ok(at >= b - 100 && at <= b + 3000, `dispatched ${at - b} ms after the boundary`);
  await tickDone;
  insts = await installations();
  s0 = repoOf(insts, "octo/alpha").schedules[0];
  const onTimeRun = s0.runs.find((r) => r.scheduled_at === b);
  assert.ok(onTimeRun && onTimeRun.status === 200, JSON.stringify(s0.runs));
  assert.equal(s0.next_run_at, b + 60000);
  step(`scheduler: waited for the minute boundary and dispatched ${at - b} ms after it`);

  // --- push changes a workflow
  state.repos[101].files["ci.yml"] = wf.ci.replace("#cf-cron: * * * * * timezone=Asia/Tokyo", "#cf-cron: 0 10 * * * timezone=Asia/Tokyo");
  state.repos[101].oid = "a2";
  const pushRes = await hook("push", {
    ref: "refs/heads/main", after: "a2", installation: { id: 1 },
    repository: { id: 101, node_id: "R_alpha", full_name: "octo/alpha", private: false, default_branch: "main" },
    commits: [{ added: [], modified: [".github/workflows/ci.yml"], removed: [] }],
  });
  assert.equal(pushRes.status, 202);
  insts = await waitFor(async () => {
    const i = await installations();
    return repoOf(i, "octo/alpha").sync.synced_sha === "a2" ? i : null;
  }, "push sync");
  assert.deepEqual(repoOf(insts, "octo/alpha").schedules.map((s) => s.cron), ["0 10 * * *", "0 9 * * 1-5", "0 * * * *"]);
  step("push: workflow change picked up, schedules rewritten");

  const gqlBefore = state.calls.filter((c) => c.path === "/graphql").length;
  await hook("push", { ref: "refs/heads/feature", after: "zz", installation: { id: 1 },
    repository: { id: 101, node_id: "R_alpha", full_name: "octo/alpha", default_branch: "main" },
    commits: [{ modified: [".github/workflows/ci.yml"] }] });
  await hook("push", { ref: "refs/heads/main", after: "a3", installation: { id: 1 },
    repository: { id: 101, node_id: "R_alpha", full_name: "octo/alpha", default_branch: "main" },
    commits: [{ modified: ["src/index.js"] }] });
  await sleep(500);
  assert.equal(state.calls.filter((c) => c.path === "/graphql").length, gqlBefore);
  step("push: other branches / non-workflow changes are ignored");

  // --- manual dispatch with the user's token
  const target = repoOf(insts, "octo/alpha").schedules[1];
  const md = await userApi(`/api/schedules/${target.id}/dispatch`, { method: "POST" });
  assert.equal(md.status, 200, await md.clone().text());
  const last = state.dispatches.at(-1);
  assert.equal(last.auth, "Bearer ghu_user");
  assert.deepEqual(last.inputs, { mode: "morning" });
  const errSched = repoOf(insts, "octo/alpha").schedules[2];
  assert.equal((await userApi(`/api/schedules/${errSched.id}/dispatch`, { method: "POST" })).status, 400);
  assert.equal((await fetch(`${WORKER}/api/schedules/${target.id}/dispatch`, { method: "POST" })).status, 401);
  step("api: manual dispatch uses the user's own token; invalid/anonymous requests refused");

  // --- manual resync
  const rs = await userApi("/api/repositories/102/sync", { method: "POST" });
  assert.equal(rs.status, 200, await rs.clone().text());
  assert.equal((await rs.json()).ok, true);
  step("api: manual resync");

  // --- CORS
  const pre = await fetch(`${WORKER}/api/installations`, { method: "OPTIONS", headers: { origin: "http://localhost:8000", "access-control-request-method": "GET" } });
  assert.equal(pre.headers.get("access-control-allow-origin"), "http://localhost:8000");
  const evil = await fetch(`${WORKER}/api/config`, { headers: { origin: "https://evil.example" } });
  assert.equal(evil.headers.get("access-control-allow-origin"), null);
  step("cors: only the Pages origin is allowed");

  // --- OAuth login
  const login = await fetch(`${WORKER}/auth/login?return_to=${encodeURIComponent("http://localhost:8000/?tab=1")}`, { redirect: "manual" });
  assert.equal(login.status, 302);
  const authorize = new URL(login.headers.get("location"));
  assert.equal(authorize.origin + authorize.pathname, `${MOCK}/login/oauth/authorize`);
  assert.equal(authorize.searchParams.get("client_id"), "Iv1.test");
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const oauthState = authorize.searchParams.get("state");
  const noCookie = await fetch(`${WORKER}/auth/callback?code=oauth-code&state=${encodeURIComponent(oauthState)}`, { redirect: "manual" });
  assert.equal(noCookie.status, 400);
  const back = await fetch(`${WORKER}/auth/callback?code=oauth-code&state=${encodeURIComponent(oauthState)}`, { redirect: "manual", headers: { cookie } });
  assert.equal(back.status, 302);
  assert.match(back.headers.get("location"), /^http:\/\/localhost:8000\/\?tab=1#access_token=ghu_user&expires_in=28800$/);
  const evilLogin = await fetch(`${WORKER}/auth/login?return_to=${encodeURIComponent("https://evil.example/")}`, { redirect: "manual" });
  const evilState = new URL(evilLogin.headers.get("location")).searchParams.get("state");
  const evilBack = await fetch(`${WORKER}/auth/callback?code=oauth-code&state=${encodeURIComponent(evilState)}`, {
    redirect: "manual", headers: { cookie: evilLogin.headers.get("set-cookie").split(";")[0] } });
  assert.match(evilBack.headers.get("location"), /^http:\/\/localhost:8000\/#access_token=/);
  const installBack = await fetch(`${WORKER}/auth/callback?code=oauth-code&installation_id=1&setup_action=install`, { redirect: "manual" });
  assert.match(installBack.headers.get("location"), /^http:\/\/localhost:8000\/#installation_id=1&setup_action=install&access_token=ghu_user/);
  assert.equal((await userApi("/auth/logout", { method: "POST" })).status, 200);
  step("oauth: login round trip, nonce cookie enforced, open redirects blocked, install flow logs in");

  // --- repositories removed / installation deleted
  state.installationRepos = [101, 103];
  await hook("installation_repositories", { action: "removed", installation, repositories_added: [], repositories_removed: [{ id: 102, full_name: "octo/beta" }] });
  insts = await installations();
  assert.equal(repoOf(insts, "octo/beta"), undefined);
  const dbCheck = execFileSync("npx", ["wrangler", "d1", "execute", "gha-cron", "--local", "--persist-to", persist, "--json",
    "--command", "SELECT (SELECT COUNT(*) FROM schedules WHERE repository_id = 102) AS s, (SELECT COUNT(*) FROM repositories WHERE id = 102) AS r"]).toString();
  assert.deepEqual(JSON.parse(dbCheck)[0].results[0], { s: 0, r: 0 });
  step("installation_repositories.removed: repository and its schedules deleted");

  await hook("installation", { action: "deleted", installation });
  const left = JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "gha-cron", "--local", "--persist-to", persist, "--json",
    "--command", "SELECT (SELECT COUNT(*) FROM schedules) AS s, (SELECT COUNT(*) FROM repositories) AS r, (SELECT COUNT(*) FROM installations) AS i, (SELECT COUNT(*) FROM runs) AS runs"]).toString());
  assert.deepEqual(left[0].results[0], { s: 0, r: 0, i: 0, runs: 0 });
  step("installation.deleted: everything cleaned up");
  console.log(`\nAll E2E checks passed (graphql calls for initial sync: ${graphqlCalls}).`);
  if (process.env.E2E_LOG) console.log(log);
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  stopWrangler();
  mock.close();
  rmSync(persist, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}
