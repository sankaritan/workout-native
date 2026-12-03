CREATE TABLE workout_access (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  emails TEXT NOT NULL CHECK (json_valid(emails))
);
CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  queue_key TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE workout_records (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  record_key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (account_id, kind, record_key)
);
CREATE TABLE workout_operations (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  operation_id TEXT NOT NULL,
  workout_id INTEGER,
  commit_key TEXT NOT NULL,
  PRIMARY KEY (account_id, operation_id)
);
