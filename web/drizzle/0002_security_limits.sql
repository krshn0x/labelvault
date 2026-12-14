CREATE TABLE `api_rate_limits` (
	`key` text PRIMARY KEY NOT NULL,
	`count` integer NOT NULL,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `api_rate_expiry` ON `api_rate_limits` (`expires`);--> statement-breakpoint
CREATE INDEX `challenge_wallet_expiry` ON `wallet_challenges` (`wallet`,`expires`);--> statement-breakpoint
CREATE INDEX `content_author_created` ON `vault_content` (`author`,`created`);--> statement-breakpoint
CREATE INDEX `content_unpublished_created` ON `vault_content` (`created`) WHERE "vault_content"."published" is null;