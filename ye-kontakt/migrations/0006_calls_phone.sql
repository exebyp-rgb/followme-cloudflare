-- Один реальний дзвінок на номер (дублікати OSM/Google мають той самий телефон)
CREATE UNIQUE INDEX IF NOT EXISTS uq_calls_phone ON calls(phone) WHERE status != 'dry_run';
