CREATE TABLE "github_access" (
	"employee_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"repo" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "github_access" ADD CONSTRAINT "github_access_employee_fk" FOREIGN KEY ("employee_id","project_id") REFERENCES "public"."ai_employees"("id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_connections" ADD CONSTRAINT "github_connections_project_org_unique" UNIQUE("project_id","organization_id");--> statement-breakpoint
ALTER TABLE "github_access" ADD CONSTRAINT "github_access_connection_fk" FOREIGN KEY ("project_id","organization_id") REFERENCES "public"."github_connections"("project_id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "github_access_project_id_index" ON "github_access" USING btree ("project_id");