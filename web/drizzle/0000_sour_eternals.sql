CREATE TABLE `wallet_challenges` (
	`id` text PRIMARY KEY NOT NULL,
	`wallet` text NOT NULL,
	`message` text NOT NULL,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `challenge_expiry` ON `wallet_challenges` (`expires`);--> statement-breakpoint
CREATE TABLE `vault_content` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`account` text NOT NULL,
	`campaign` text NOT NULL,
	`task_index` integer,
	`author` text NOT NULL,
	`fingerprint` text NOT NULL,
	`salt` text NOT NULL,
	`body` text NOT NULL,
	`created` integer NOT NULL,
	`published` integer
);
--> statement-breakpoint
CREATE INDEX `content_campaign` ON `vault_content` (`campaign`,`kind`,`published`);--> statement-breakpoint
CREATE INDEX `content_author` ON `vault_content` (`author`,`published`);--> statement-breakpoint
CREATE TABLE `reviewer_requests` (
	`wallet` text PRIMARY KEY NOT NULL,
	`created` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `wallet_sessions` (
	`digest` text PRIMARY KEY NOT NULL,
	`wallet` text NOT NULL,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `session_expiry` ON `wallet_sessions` (`expires`);