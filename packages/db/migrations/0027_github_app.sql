CREATE TABLE "github_repositories" (
	"project_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"repository_id" bigint NOT NULL,
	"installation_id" bigint NOT NULL,
	"full_name" text NOT NULL,
	"private" boolean NOT NULL,
	"description" text,
	"default_branch" text NOT NULL,
	"branch" text NOT NULL,
	CONSTRAINT "github_repositories_project_id_repository_id_pk" PRIMARY KEY("project_id","repository_id")
);
--> statement-breakpoint
ALTER TABLE "github_connections" ALTER COLUMN "repo" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "github_connections" ALTER COLUMN "token_encrypted" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "github_connections" ADD COLUMN "accounts" jsonb;--> statement-breakpoint
ALTER TABLE "github_connections" ADD COLUMN "status" text DEFAULT 'connected' NOT NULL;--> statement-breakpoint
ALTER TABLE "github_connections" ADD COLUMN "last_synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "github_repositories" ADD CONSTRAINT "github_repositories_connection_fk" FOREIGN KEY ("project_id","organization_id") REFERENCES "public"."github_connections"("project_id","organization_id") ON DELETE cascade ON UPDATE no action;