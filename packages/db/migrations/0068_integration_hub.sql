CREATE TABLE "integration_grants" (
	"employee_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"level" text NOT NULL,
	"scope" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_grants_employee_id_provider_pk" PRIMARY KEY("employee_id","provider")
);
--> statement-breakpoint
CREATE TABLE "integrations" (
	"project_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"organization_id" uuid NOT NULL,
	"account_label" text NOT NULL,
	"credential_encrypted" text NOT NULL,
	"scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'connected' NOT NULL,
	"checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integrations_project_id_provider_pk" PRIMARY KEY("project_id","provider"),
	CONSTRAINT "integrations_org_unique" UNIQUE("project_id","provider","organization_id")
);
--> statement-breakpoint
ALTER TABLE "integration_grants" ADD CONSTRAINT "integration_grants_employee_fk" FOREIGN KEY ("employee_id","project_id") REFERENCES "public"."ai_employees"("id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_grants" ADD CONSTRAINT "integration_grants_integration_fk" FOREIGN KEY ("project_id","provider","organization_id") REFERENCES "public"."integrations"("project_id","provider","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integrations" ADD CONSTRAINT "integrations_project_fk" FOREIGN KEY ("project_id","organization_id") REFERENCES "public"."projects"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "integration_grants_project_id_index" ON "integration_grants" USING btree ("project_id");--> statement-breakpoint
ALTER TABLE integrations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE integrations FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON integrations
  USING (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE integration_grants ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE integration_grants FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON integration_grants
  USING (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid);
