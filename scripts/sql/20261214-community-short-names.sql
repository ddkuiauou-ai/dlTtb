BEGIN;

SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';

ALTER TABLE sites ADD COLUMN IF NOT EXISTS short_name varchar(100);

UPDATE sites AS site
SET short_name = label.short_name
FROM (VALUES
  ('82cook', '82쿡'),
  ('arca', '아카'),
  ('bobae', '보배'),
  ('clien', '클리앙'),
  ('damoang', '다모앙'),
  ('dogdrip', '개드립'),
  ('etoland', '이토'),
  ('fmkorea', '펨코'),
  ('gasengi', '가생이'),
  ('humoruniv', '웃대'),
  ('instiz', '인티'),
  ('inven', '인벤'),
  ('ppomppu', '뽐뿌'),
  ('ruliweb', '루리웹'),
  ('slrclub', 'SLR'),
  ('theqoo', '더쿠'),
  ('todayhumor', '오유')
) AS label(id, short_name)
WHERE site.id = label.id AND site.short_name IS DISTINCT FROM label.short_name;

UPDATE sites
SET name = '오늘의유머'
WHERE id = 'todayhumor' AND (name IS NULL OR btrim(name) = '');

COMMIT;
