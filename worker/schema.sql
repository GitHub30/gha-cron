-- gha-cron D1 schema. Safe to run repeatedly (IF NOT EXISTS everywhere).
-- All timestamps are epoch milliseconds.

-- Key/value settings. "app" holds the GitHub App credentials created by /setup.
CREATE TABLE IF NOT EXISTS config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS installations (
  id INTEGER PRIMARY KEY,                 -- GitHub installation id
  account_login TEXT NOT NULL,
  account_id INTEGER,
  account_type TEXT,                      -- User / Organization
  account_avatar_url TEXT,
  repository_selection TEXT,              -- all / selected
  suspended INTEGER NOT NULL DEFAULT 0,
  access_token TEXT,                      -- cached installation token (1h)
  access_token_expires_at INTEGER,
  reconciled_at INTEGER,                  -- last full repository list check
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS repositories (
  id INTEGER PRIMARY KEY,                 -- GitHub repository id
  node_id TEXT,                           -- GraphQL node id (stable across renames)
  installation_id INTEGER NOT NULL,
  full_name TEXT NOT NULL,
  default_branch TEXT,
  private INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  needs_sync INTEGER NOT NULL DEFAULT 1,  -- 1 = workflows must be (re)scanned
  next_sync_at INTEGER NOT NULL DEFAULT 0,
  sync_attempts INTEGER NOT NULL DEFAULT 0,
  expected_sha TEXT,                      -- head sha announced by the last push
  sync_gen INTEGER NOT NULL DEFAULT 0,    -- bumped on every sync request (guards against races)
  synced_sha TEXT,
  synced_at INTEGER,
  sync_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS repositories_installation ON repositories(installation_id);
CREATE INDEX IF NOT EXISTS repositories_sync_queue ON repositories(needs_sync, next_sync_at);

-- One row per "#cf-cron:" line found in a workflow file on the default branch.
CREATE TABLE IF NOT EXISTS schedules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repository_id INTEGER NOT NULL,
  workflow_path TEXT NOT NULL,            -- .github/workflows/foo.yml
  workflow_name TEXT,
  spec_key TEXT NOT NULL,                 -- identity of the line inside the file
  line INTEGER NOT NULL,
  raw TEXT NOT NULL,                      -- text after "cf-cron:"
  cron TEXT NOT NULL,
  timezone TEXT NOT NULL,
  ref TEXT,
  inputs TEXT,                            -- JSON object or NULL
  error TEXT,                             -- parse/validation error => never dispatched
  next_run_at INTEGER,                    -- NULL when not scheduled
  last_run_at INTEGER,                    -- cron time of the last dispatch
  last_dispatched_at INTEGER,
  last_status INTEGER,
  last_error TEXT,
  last_run_url TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS schedules_key ON schedules(repository_id, spec_key);
CREATE INDEX IF NOT EXISTS schedules_due ON schedules(next_run_at);

-- Recent dispatch history (trimmed to the latest rows per schedule).
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  schedule_id INTEGER NOT NULL,
  repository_id INTEGER NOT NULL,
  trigger TEXT NOT NULL DEFAULT 'cron',   -- cron / manual
  scheduled_at INTEGER NOT NULL,
  dispatched_at INTEGER NOT NULL,
  status INTEGER,                         -- HTTP status, 0 = network error, -1 = skipped
  error TEXT,
  run_id INTEGER,
  run_url TEXT
);
CREATE INDEX IF NOT EXISTS runs_schedule ON runs(schedule_id, id);
CREATE INDEX IF NOT EXISTS runs_repository ON runs(repository_id);
