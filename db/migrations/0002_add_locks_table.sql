CREATE TABLE `locks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`lock_name` text NOT NULL,
	`owner_id` text NOT NULL,
	`acquired_at` text DEFAULT (datetime('now')),
	`expires_at` text DEFAULT (datetime('now', '+10 seconds')),
	`created_at` text DEFAULT (datetime('now')),
	`updated_at` text DEFAULT (datetime('now'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `locks_lock_name_unique` ON `locks` (`lock_name`);--> statement-breakpoint
CREATE INDEX `idx_locks_expires_at` ON `locks` (`expires_at`);
