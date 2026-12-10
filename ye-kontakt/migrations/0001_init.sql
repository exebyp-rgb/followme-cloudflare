CREATE TABLE IF NOT EXISTS businesses (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  source_id TEXT NOT NULL,
  niche TEXT NOT NULL,
  city TEXT NOT NULL,
  name TEXT NOT NULL,
  website TEXT,
  phone TEXT,
  email TEXT,
  address TEXT,
  rating REAL,
  reviews_count INTEGER,
  has_hours INTEGER,                -- NULL = невідомо
  links TEXT,                       -- JSON array
  first_seen TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_biz_niche_city ON businesses(niche, city);
CREATE INDEX IF NOT EXISTS idx_biz_website ON businesses(website);

CREATE TABLE IF NOT EXISTS diagnoses (
  business_id TEXT PRIMARY KEY REFERENCES businesses(id),
  checked_at TEXT NOT NULL DEFAULT (datetime('now')),
  http_status INTEGER,
  response_ms INTEGER,
  problems TEXT NOT NULL,           -- JSON Problem[]
  contacts TEXT NOT NULL,           -- JSON Contacts
  outdated_score INTEGER NOT NULL,
  competitor_present INTEGER NOT NULL,
  reachable INTEGER NOT NULL,
  offer TEXT NOT NULL
);

-- Стоп-лист: відписки, скарги, «не пишіть». Перевіряється ПЕРЕД будь-яким контактом.
CREATE TABLE IF NOT EXISTS suppression (
  value TEXT PRIMARY KEY,           -- email / телефон / домен
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Журнал помилок: конвеєр не зупиняється, але все видно.
CREATE TABLE IF NOT EXISTS errors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  stage TEXT NOT NULL,
  ref TEXT,
  attempt INTEGER NOT NULL,
  message TEXT NOT NULL,
  final INTEGER NOT NULL DEFAULT 0, -- 1 = вичерпано спроби
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_errors_final ON errors(final, created_at);

-- Запуски сканування (ідемпотентність: одна пара niche+city+source на день).
CREATE TABLE IF NOT EXISTS scan_runs (
  id TEXT PRIMARY KEY,              -- `${day}:${source}:${niche}:${city}`
  status TEXT NOT NULL,              -- running / done / failed
  found INTEGER,
  claimed_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
