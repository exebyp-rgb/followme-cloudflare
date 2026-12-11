-- Дзвінки: один на бізнес, повна історія і згода
CREATE TABLE IF NOT EXISTS calls (
  id TEXT PRIMARY KEY,                 -- наш ref, передається провайдеру в SIP-заголовку X-YK-Ref
  business_id TEXT NOT NULL REFERENCES businesses(id),
  phone TEXT NOT NULL,
  status TEXT NOT NULL,                -- dry_run / dialing / in_call / done / failed / skipped
  reason TEXT,
  openai_call_id TEXT,
  outcome TEXT,                        -- consent / refused / human / no_answer
  consent_at TEXT,                     -- коли сказали «так, скидайте»
  instructions TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Один реальний дзвінок на бізнес (пробні не рахуються)
CREATE UNIQUE INDEX IF NOT EXISTS uq_calls_biz ON calls(business_id) WHERE status != 'dry_run';
CREATE INDEX IF NOT EXISTS idx_calls_openai ON calls(openai_call_id);
