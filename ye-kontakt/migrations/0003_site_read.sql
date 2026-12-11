-- Чи вдалося реально прочитати HTML сайту (а не лише отримати статус)
ALTER TABLE diagnoses ADD COLUMN site_read INTEGER;
