-- Підключені клієнти (ті, хто погодився на сторінку запису)
CREATE TABLE IF NOT EXISTS clients (
  business_id TEXT PRIMARY KEY REFERENCES businesses(id),
  status TEXT NOT NULL DEFAULT 'trial',   -- trial / active / paused
  plan TEXT,                              -- month / year
  notify_tg_chat TEXT,                    -- Telegram chat_id власника
  notify_sms TEXT,                        -- +380… для SMS
  link_code TEXT UNIQUE,                  -- код для прив'язки Telegram (t.me/bot?start=код)
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Записи клієнтів бізнесу
CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  service TEXT, day TEXT, time TEXT, name TEXT, phone TEXT,
  notified_at TEXT, notify_via TEXT, notify_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_bookings_biz ON bookings(business_id, created_at);
-- Налаштування сервісу (напр. Telegram-чат оператора)
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
