-- Gmail moves from one account per project to one account per employee, and the server's apps with Google, Slack,
-- Linear and Notion are stored in the database (entered by a super admin) instead of environment variables.
-- Gmail was not released, so no connection is carried over: the old tables are dropped.
DROP TABLE "gmail_access";--> statement-breakpoint
DROP TABLE "gmail_connections";--> statement-breakpoint
CREATE TABLE "gmail_connections" (
	"employee_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"email" text NOT NULL,
	"refresh_token_encrypted" text NOT NULL,
	"read_query" text DEFAULT 'in:inbox newer_than:7d' NOT NULL,
	"level" text DEFAULT 'read' NOT NULL,
	"status" text DEFAULT 'connected' NOT NULL,
	"checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "oauth_apps" (
	"service" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"client_secret_encrypted" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "gmail_connections" ADD CONSTRAINT "gmail_connections_employee_fk" FOREIGN KEY ("employee_id","project_id") REFERENCES "public"."ai_employees"("id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gmail_connections" ADD CONSTRAINT "gmail_connections_project_fk" FOREIGN KEY ("project_id","organization_id") REFERENCES "public"."projects"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gmail_connections_project_id_index" ON "gmail_connections" USING btree ("project_id");
--> statement-breakpoint
ALTER TABLE gmail_connections ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE gmail_connections FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON gmail_connections
  USING (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid);
