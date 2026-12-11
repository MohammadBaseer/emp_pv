-- Removes the tables used before Integration Tools. Their connections were copied into "integrations" (0069 to 0072),
-- except Google's, which the owner chose not to keep. They still held copies of tokens. This cannot be undone.
-- Not additive, on purpose: the owner asked for it on 11 December 2026.
DROP TABLE "github_access" CASCADE;--> statement-breakpoint
DROP TABLE "github_connections" CASCADE;--> statement-breakpoint
DROP TABLE "github_repositories" CASCADE;--> statement-breakpoint
DROP TABLE "gmail_connections" CASCADE;--> statement-breakpoint
DROP TABLE "google_connections" CASCADE;--> statement-breakpoint
DROP TABLE "linear_access" CASCADE;--> statement-breakpoint
DROP TABLE "linear_connections" CASCADE;--> statement-breakpoint
DROP TABLE "linear_teams" CASCADE;--> statement-breakpoint
DROP TABLE "notion_access" CASCADE;--> statement-breakpoint
DROP TABLE "notion_connections" CASCADE;--> statement-breakpoint
DROP TABLE "notion_items" CASCADE;--> statement-breakpoint
DROP TABLE "slack_access" CASCADE;--> statement-breakpoint
DROP TABLE "slack_channels" CASCADE;--> statement-breakpoint
DROP TABLE "slack_connections" CASCADE;