CREATE TABLE "recurring_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description_md" text DEFAULT '' NOT NULL,
	"priority" "task_priority" DEFAULT 'none' NOT NULL,
	"assignee_employee_id" uuid,
	"frequency" text NOT NULL,
	"hour" integer NOT NULL,
	"minute" integer NOT NULL,
	"weekday" integer,
	"day_of_month" integer,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"auto_run" boolean DEFAULT false NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"next_run_at" timestamp with time zone NOT NULL,
	"last_run_at" timestamp with time zone,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recurring_tasks_frequency" CHECK ("recurring_tasks"."frequency" in ('daily', 'weekly', 'monthly')),
	CONSTRAINT "recurring_tasks_time" CHECK ("recurring_tasks"."hour" between 0 and 23 and "recurring_tasks"."minute" between 0 and 59)
);
--> statement-breakpoint
ALTER TABLE "recurring_tasks" ADD CONSTRAINT "recurring_tasks_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_tasks" ADD CONSTRAINT "recurring_tasks_project_fk" FOREIGN KEY ("project_id","organization_id") REFERENCES "public"."projects"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_tasks" ADD CONSTRAINT "recurring_tasks_employee_fk" FOREIGN KEY ("assignee_employee_id","project_id") REFERENCES "public"."ai_employees"("id","project_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "recurring_tasks_enabled_next_run_at_index" ON "recurring_tasks" USING btree ("enabled","next_run_at");--> statement-breakpoint
ALTER TABLE recurring_tasks ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE recurring_tasks FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON recurring_tasks
  USING (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
-- The background worker finds rules that are due, in any organization. It only reads; it changes each rule inside that organization.
CREATE POLICY worker_read ON recurring_tasks FOR SELECT
  USING (current_setting('app.worker', true) = 'on');
