CREATE INDEX `idx_shows_date_venue` ON `shows` (`date`, `venue`);
--> statement-breakpoint
CREATE INDEX `idx_shows_date_location` ON `shows` (`date`, `location`);
