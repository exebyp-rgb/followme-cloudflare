-- Журнал усіх контактів: одна спроба на бізнес на канал, повна історія
CREATE TABLE IF NOT EXISTS outreach (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  channel TEXT NOT NULL,            -- form / email / call / viber
  status TEXT NOT NULL,             -- dry_run / sent / skipped / failed
  reason TEXT,                      -- чому пропущено / помилка
  message TEXT,
  screenshot_key TEXT,              -- R2
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_outreach_biz ON outreach(business_id, channel, status);
-- Не більше одного РЕАЛЬНОГО відправлення на бізнес і канал
CREATE UNIQUE INDEX IF NOT EXISTS uq_outreach_sent ON outreach(business_id, channel) WHERE status = 'sent';
