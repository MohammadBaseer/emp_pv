CREATE TABLE "linear_access" (
	"employee_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"level" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "linear_connections" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"workspace_id" text NOT NULL,
	"workspace_name" text NOT NULL,
	"url_key" text NOT NULL,
	"user_name" text NOT NULL,
	"key_encrypted" text NOT NULL,
	"status" text DEFAULT 'connected' NOT NULL,
	"checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "linear_connections_org_unique" UNIQUE("project_id","organization_id")
);
--> statement-breakpoint
CREATE TABLE "linear_teams" (
	"project_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"team_id" text NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "linear_teams_project_id_team_id_pk" PRIMARY KEY("project_id","team_id")
);
--> statement-breakpoint
ALTER TABLE "linear_access" ADD CONSTRAINT "linear_access_employee_fk" FOREIGN KEY ("employee_id","project_id") REFERENCES "public"."ai_employees"("id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linear_access" ADD CONSTRAINT "linear_access_connection_fk" FOREIGN KEY ("project_id","organization_id") REFERENCES "public"."linear_connections"("project_id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linear_connections" ADD CONSTRAINT "linear_connections_project_fk" FOREIGN KEY ("project_id","organization_id") REFERENCES "public"."projects"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linear_teams" ADD CONSTRAINT "linear_teams_connection_fk" FOREIGN KEY ("project_id","organization_id") REFERENCES "public"."linear_connections"("project_id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "linear_access_project_id_index" ON "linear_access" USING btree ("project_id");--> statement-breakpoint
ALTER TABLE linear_connections ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE linear_connections FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON linear_connections
  USING (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE linear_teams ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE linear_teams FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON linear_teams
  USING (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE linear_access ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE linear_access FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON linear_access
  USING (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid);
