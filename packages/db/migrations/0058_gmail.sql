CREATE TABLE "gmail_access" (
	"employee_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"level" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gmail_connections" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"email" text NOT NULL,
	"refresh_token_encrypted" text NOT NULL,
	"read_query" text DEFAULT 'in:inbox newer_than:7d' NOT NULL,
	"status" text DEFAULT 'connected' NOT NULL,
	"checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gmail_connections_org_unique" UNIQUE("project_id","organization_id")
);
--> statement-breakpoint
ALTER TABLE "gmail_access" ADD CONSTRAINT "gmail_access_employee_fk" FOREIGN KEY ("employee_id","project_id") REFERENCES "public"."ai_employees"("id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gmail_access" ADD CONSTRAINT "gmail_access_connection_fk" FOREIGN KEY ("project_id","organization_id") REFERENCES "public"."gmail_connections"("project_id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gmail_connections" ADD CONSTRAINT "gmail_connections_project_fk" FOREIGN KEY ("project_id","organization_id") REFERENCES "public"."projects"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gmail_access_project_id_index" ON "gmail_access" USING btree ("project_id");
--> statement-breakpoint
ALTER TABLE gmail_connections ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE gmail_connections FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON gmail_connections
  USING (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid);

--> statement-breakpoint
ALTER TABLE gmail_access ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE gmail_access FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON gmail_access
  USING (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid);
