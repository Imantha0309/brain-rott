import 'dotenv/config';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const rawPath = process.env.DB_PATH || path.join(root, 'data', 'brain-upgrade.sqlite');

if (rawPath !== ':memory:') {
  fs.mkdirSync(path.dirname(rawPath), { recursive: true });
}

export const db = new Database(rawPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

db.exec(`
  CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  );
`);

const migrationsDir = path.join(here, 'migrations');
const migrations = fs.readdirSync(migrationsDir).filter((file) => file.endsWith('.sql')).sort();

const applyMigration = db.transaction((name, sql) => {
  db.exec(sql);
  db.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)').run(
    name,
    new Date().toISOString(),
  );
});

for (const name of migrations) {
  const applied = db.prepare('SELECT 1 FROM schema_migrations WHERE name = ?').get(name);
  if (applied) continue;
  applyMigration(name, fs.readFileSync(path.join(migrationsDir, name), 'utf8'));
}

export function closeDb() {
  db.close();
}
