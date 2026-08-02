-- Keep the earliest relationship if historical data contains duplicates, then
-- enforce one relationship per show/comedian pair.
DELETE FROM `show_comedians`
WHERE `id` NOT IN (
    SELECT MIN(`id`)
    FROM `show_comedians`
    GROUP BY `show_id`, `comedian_id`
);

--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS `idx_show_comedians_show_comedian_unique`
ON `show_comedians` (`show_id`, `comedian_id`);

--> statement-breakpoint

-- Bring databases created solely through the journaled migrations in line with
-- the indexes already declared by the Drizzle schema. IF NOT EXISTS keeps this
-- safe for databases where older, unjournaled index migrations ran manually.
CREATE INDEX IF NOT EXISTS `idx_analytics_session_timestamp`
ON `analytics` (`session_id`, `timestamp`);

--> statement-breakpoint

CREATE INDEX IF NOT EXISTS `idx_cache_expires_at` ON `cache` (`expires_at`);

--> statement-breakpoint

CREATE INDEX IF NOT EXISTS `idx_comedians_name` ON `comedians` (`name`);

--> statement-breakpoint

CREATE INDEX IF NOT EXISTS `idx_comedians_popularity` ON `comedians` (`popularity`);

--> statement-breakpoint

CREATE INDEX IF NOT EXISTS `idx_show_comedians_show_id` ON `show_comedians` (`show_id`);

--> statement-breakpoint

CREATE INDEX IF NOT EXISTS `idx_show_comedians_comedian_id` ON `show_comedians` (`comedian_id`);

--> statement-breakpoint

CREATE INDEX IF NOT EXISTS `idx_shows_date` ON `shows` (`date`);

--> statement-breakpoint

CREATE INDEX IF NOT EXISTS `idx_shows_location` ON `shows` (`location`);

--> statement-breakpoint

CREATE INDEX IF NOT EXISTS `idx_shows_city_code` ON `shows` (`city_code`);

--> statement-breakpoint

CREATE INDEX IF NOT EXISTS `idx_shows_venue` ON `shows` (`venue`);

--> statement-breakpoint

CREATE INDEX IF NOT EXISTS `idx_shows_date_location` ON `shows` (`date`, `location`);

--> statement-breakpoint

CREATE INDEX IF NOT EXISTS `idx_shows_city_code_date` ON `shows` (`city_code`, `date`);

--> statement-breakpoint

CREATE INDEX IF NOT EXISTS `idx_shows_date_venue` ON `shows` (`date`, `venue`);
