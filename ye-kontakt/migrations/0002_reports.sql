-- Публічні звіти-діагностики: доступ лише за випадковим кодом
CREATE TABLE IF NOT EXISTS reports (
  token TEXT PRIMARY KEY,
  business_id TEXT NOT NULL UNIQUE REFERENCES businesses(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  views INTEGER NOT NULL DEFAULT 0,
  last_viewed TEXT,
  interest_at TEXT                -- натиснув «Хочу виправити»
);
