CREATE TABLE `analytics` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session_id` text NOT NULL,
	`event` text NOT NULL,
	`data` text,
	`user_agent` text,
	`ip_address` text,
	`timestamp` integer NOT NULL,
	`created_at` text DEFAULT (datetime('now'))
);
--> statement-breakpoint
CREATE TABLE `cache` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`key` text NOT NULL,
	`data` blob NOT NULL,
	`expires_at` integer NOT NULL,
	`source` text NOT NULL,
	`metadata` text,
	`created_at` text DEFAULT (datetime('now')),
	`updated_at` text DEFAULT (datetime('now'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cache_key_unique` ON `cache` (`key`);--> statement-breakpoint
CREATE TABLE `comedians` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`bio` text,
	`website` text,
	`social_media` text,
	`image_url` text,
	`popularity` integer DEFAULT 0,
	`total_shows` integer DEFAULT 0,
	`last_seen` text,
	`created_at` text DEFAULT (datetime('now')),
	`updated_at` text DEFAULT (datetime('now'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `comedians_name_unique` ON `comedians` (`name`);--> statement-breakpoint
CREATE TABLE `settings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	`type` text NOT NULL,
	`description` text,
	`is_public` integer DEFAULT false,
	`created_at` text DEFAULT (datetime('now')),
	`updated_at` text DEFAULT (datetime('now'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `settings_key_unique` ON `settings` (`key`);--> statement-breakpoint
CREATE TABLE `show_comedians` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`show_id` text NOT NULL,
	`comedian_id` integer NOT NULL,
	`order` integer DEFAULT 0,
	`is_headliner` integer DEFAULT false,
	`created_at` text DEFAULT (datetime('now')),
	FOREIGN KEY (`show_id`) REFERENCES `shows`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`comedian_id`) REFERENCES `comedians`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `shows` (
	`id` text PRIMARY KEY NOT NULL,
	`date` text NOT NULL,
	`display_date` text,
	`time` text NOT NULL,
	`venue` text NOT NULL,
	`location` text NOT NULL,
	`city` text NOT NULL,
	`city_code` text NOT NULL,
	`show_title` text,
	`title` text,
	`show_description` text,
	`note` text,
	`is_special_show` integer DEFAULT false,
	`soldout` integer DEFAULT false,
	`almost_sold_out` integer DEFAULT false,
	`mint` integer DEFAULT false,
	`cover` real,
	`cover_price` text,
	`available` integer,
	`max` integer,
	`reservation_url` text,
	`forward_url` text,
	`website` text,
	`external_url` text,
	`url` text,
	`room_id` integer,
	`timestamp` integer,
	`data_source` text DEFAULT 'web_scraping',
	`last_updated` text DEFAULT (datetime('now')),
	`created_at` text DEFAULT (datetime('now')),
	`updated_at` text DEFAULT (datetime('now'))
);
--> statement-breakpoint
CREATE TABLE `venues` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`key` text NOT NULL,
	`name` text NOT NULL,
	`address` text,
	`city` text NOT NULL,
	`state` text,
	`country` text DEFAULT 'US',
	`phone` text,
	`website` text,
	`capacity` integer,
	`description` text,
	`amenities` text,
	`is_active` integer DEFAULT true,
	`created_at` text DEFAULT (datetime('now')),
	`updated_at` text DEFAULT (datetime('now'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `venues_key_unique` ON `venues` (`key`);