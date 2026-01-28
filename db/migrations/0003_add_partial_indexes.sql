-- Partial index for future shows (most common query pattern)
-- This index only includes shows with date >= current date, making queries for upcoming shows much faster
CREATE INDEX IF NOT EXISTS `idx_shows_future` ON `shows` (`date`, `time`) WHERE `date` >= date('now');

--> statement-breakpoint

-- Partial index for future shows by venue (common filter pattern)
CREATE INDEX IF NOT EXISTS `idx_shows_future_venue` ON `shows` (`date`, `venue`, `time`) WHERE `date` >= date('now');

--> statement-breakpoint

-- Partial index for available shows (not sold out)
CREATE INDEX IF NOT EXISTS `idx_shows_available` ON `shows` (`date`, `soldout`, `time`) WHERE `soldout` = 0;
