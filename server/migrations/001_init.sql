-- Brain Upgrade schema.
-- Dates are supplied by the client as local YYYY-MM-DD strings. The server never
-- turns a UTC timestamp into a calendar day.

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT,
  seeded INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  theme TEXT NOT NULL DEFAULT 'light',
  task_sound INTEGER NOT NULL DEFAULT 1,
  timer_sound INTEGER NOT NULL DEFAULT 1,
  focus_min INTEGER NOT NULL DEFAULT 25,
  short_min INTEGER NOT NULL DEFAULT 5,
  long_min INTEGER NOT NULL DEFAULT 15,
  timezone TEXT NOT NULL DEFAULT 'local'
);

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT,
  title TEXT NOT NULL,
  start_time TEXT NOT NULL,
  duration_min INTEGER NOT NULL,
  category TEXT NOT NULL,
  art TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '[]',
  position INTEGER NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  UNIQUE(user_id, client_id)
);

CREATE INDEX IF NOT EXISTS idx_tasks_order ON tasks(user_id, archived, position);

CREATE TABLE IF NOT EXISTS completions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  completed_at TEXT NOT NULL,
  task_title TEXT NOT NULL,
  duration_min INTEGER NOT NULL,
  category TEXT NOT NULL,
  UNIQUE(user_id, task_id, date)
);

CREATE INDEX IF NOT EXISTS idx_completions_date ON completions(user_id, date);

CREATE TABLE IF NOT EXISTS day_totals (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  total_tasks INTEGER NOT NULL,
  PRIMARY KEY(user_id, date)
);

CREATE TABLE IF NOT EXISTS focus_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT,
  date TEXT NOT NULL,
  minutes INTEGER NOT NULL,
  completed_at TEXT NOT NULL,
  UNIQUE(user_id, client_id)
);

CREATE TABLE IF NOT EXISTS train_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  passed INTEGER NOT NULL DEFAULT 0,
  UNIQUE(user_id, date, kind)
);

CREATE TABLE IF NOT EXISTS goals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT,
  date TEXT NOT NULL,
  text TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  UNIQUE(user_id, client_id)
);

CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(user_id, client_id)
);

CREATE TABLE IF NOT EXISTS badges (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  badge_id TEXT NOT NULL,
  unlocked_on TEXT NOT NULL,
  PRIMARY KEY(user_id, badge_id)
);
