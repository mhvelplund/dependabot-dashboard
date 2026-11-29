-- Dashboard settings: one row.
CREATE TABLE settings (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  -- 1: visitors who are not signed in may see the public copy.
  public_mode INTEGER NOT NULL DEFAULT 0 CHECK (public_mode IN (0, 1))
);
INSERT INTO settings (id) VALUES (1);

-- The public copy of the current snapshot: public repositories and public alert kinds only. Written with every sync.
ALTER TABLE sync_state ADD COLUMN public_snapshot_id TEXT;
ALTER TABLE sync_state ADD COLUMN public_summary TEXT;
