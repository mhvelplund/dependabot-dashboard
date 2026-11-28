-- Who may sign in.
CREATE TABLE users (
  login     TEXT NOT NULL PRIMARY KEY COLLATE NOCASE,
  role      TEXT NOT NULL CHECK (role IN ('member', 'admin')),
  -- Bound on first sign-in, so a re-registered username cannot take the account over.
  github_id INTEGER UNIQUE,
  added_at  TEXT NOT NULL,
  added_by  TEXT NOT NULL
);

-- One GitHub App per account. The private key is AES-GCM encrypted.
CREATE TABLE github_apps (
  app_id         INTEGER PRIMARY KEY,
  key_iv         TEXT NOT NULL,
  key_ciphertext TEXT NOT NULL,
  saved_at       TEXT NOT NULL,
  saved_by       TEXT NOT NULL,
  -- Filled in by the sync job.
  account_login  TEXT,
  sync_status    TEXT CHECK (sync_status IN ('ok', 'error')),
  sync_message   TEXT,
  synced_at      TEXT
);

-- Points at the snapshot the dashboard shows. Switching it is what publishes a sync.
CREATE TABLE sync_state (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  snapshot_id TEXT,
  synced_at   TEXT,
  summary     TEXT,
  notice      TEXT
);
INSERT INTO sync_state (id) VALUES (1);

-- The snapshot tables are WITHOUT ROWID: one row written per row, which matters for D1's daily write limit.
CREATE TABLE repos (
  snapshot_id     TEXT NOT NULL,
  full_name       TEXT NOT NULL,
  owner           TEXT NOT NULL,
  visibility      TEXT NOT NULL,
  url             TEXT NOT NULL,
  -- NULL: the feature is not enabled for this repository.
  advisories      INTEGER,
  dependabot      INTEGER,
  code_scanning   INTEGER,
  secret_scanning INTEGER,
  total_open      INTEGER NOT NULL,
  PRIMARY KEY (snapshot_id, full_name)
) WITHOUT ROWID;

CREATE TABLE alerts (
  snapshot_id   TEXT NOT NULL,
  kind          TEXT NOT NULL,
  repo          TEXT NOT NULL,
  ref           TEXT NOT NULL,
  title         TEXT NOT NULL,
  url           TEXT NOT NULL,
  opened_at     TEXT NOT NULL,
  severity      TEXT,
  severity_rank INTEGER,
  cvss          REAL,
  package       TEXT,
  fix_version   TEXT,
  state         TEXT,
  rule_id       TEXT,
  tool          TEXT,
  location      TEXT,
  validity      TEXT,
  bypassed      TEXT,
  PRIMARY KEY (snapshot_id, kind, repo, ref)
) WITHOUT ROWID;

CREATE TABLE facets (
  snapshot_id TEXT NOT NULL,
  table_id    TEXT NOT NULL,
  data        TEXT NOT NULL,
  PRIMARY KEY (snapshot_id, table_id)
) WITHOUT ROWID;
