CREATE TABLE "github_access" (
	"employee_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"repo" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_access_employee_id_user_id_pk" PRIMARY KEY("employee_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "github_connections" (
	"project_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"repo" text,
	"token_encrypted" text,
	"accounts" jsonb,
	"status" text DEFAULT 'connected' NOT NULL,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_connections_project_id_user_id_pk" PRIMARY KEY("project_id","user_id"),
	CONSTRAINT "github_connections_owner_unique" UNIQUE("project_id","user_id","organization_id")
);
--> statement-breakpoint
CREATE TABLE "github_repositories" (
	"project_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"repository_id" bigint NOT NULL,
	"installation_id" bigint NOT NULL,
	"full_name" text NOT NULL,
	"private" boolean NOT NULL,
	"description" text,
	"default_branch" text NOT NULL,
	"branch" text NOT NULL,
	CONSTRAINT "github_repositories_project_id_user_id_repository_id_pk" PRIMARY KEY("project_id","user_id","repository_id")
);
--> statement-breakpoint
ALTER TABLE "github_access" ADD CONSTRAINT "github_access_employee_fk" FOREIGN KEY ("employee_id","project_id") REFERENCES "public"."ai_employees"("id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_access" ADD CONSTRAINT "github_access_connection_fk" FOREIGN KEY ("project_id","user_id","organization_id") REFERENCES "public"."github_connections"("project_id","user_id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_connections" ADD CONSTRAINT "github_connections_project_fk" FOREIGN KEY ("project_id","organization_id") REFERENCES "public"."projects"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_connections" ADD CONSTRAINT "github_connections_member_fk" FOREIGN KEY ("organization_id","user_id") REFERENCES "public"."memberships"("organization_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_repositories" ADD CONSTRAINT "github_repositories_connection_fk" FOREIGN KEY ("project_id","user_id","organization_id") REFERENCES "public"."github_connections"("project_id","user_id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "github_access_project_id_user_id_index" ON "github_access" USING btree ("project_id","user_id");