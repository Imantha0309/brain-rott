ALTER TABLE plan_snapshots ADD COLUMN mode TEXT NOT NULL DEFAULT 'full';
ALTER TABLE plan_snapshots ADD COLUMN keep_ticks INTEGER NOT NULL DEFAULT 0;
ALTER TABLE plan_snapshots ADD COLUMN completions TEXT NOT NULL DEFAULT '[]';
ALTER TABLE plan_snapshots ADD COLUMN override_before TEXT;

CREATE TABLE IF NOT EXISTS day_overrides (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  blocks TEXT NOT NULL,
  plan_id INTEGER REFERENCES plans(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, date)
);
