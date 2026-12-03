CREATE TYPE "public"."autonomy_level" AS ENUM('suggest', 'ask_before_external', 'act_and_report');--> statement-breakpoint
CREATE TYPE "public"."employee_kind" AS ENUM('teammate', 'subagent');--> statement-breakpoint
CREATE TYPE "public"."employee_status" AS ENUM('draft', 'pending_approval', 'active', 'paused', 'fired');--> statement-breakpoint
CREATE TABLE "ai_employees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" "employee_kind" DEFAULT 'teammate' NOT NULL,
	"name" text NOT NULL,
	"title" text NOT NULL,
	"specialty" text,
	"current_focus" text,
	"manager_id" uuid,
	"parent_id" uuid,
	"status" "employee_status" DEFAULT 'draft' NOT NULL,
	"callable" boolean DEFAULT true NOT NULL,
	"autonomy" "autonomy_level" DEFAULT 'ask_before_external' NOT NULL,
	"monthly_budget_cents" integer,
	"hired_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"fired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_employees_id_project_unique" UNIQUE("id","project_id"),
	CONSTRAINT "ai_employees_subagent_has_parent" CHECK ("ai_employees"."kind" <> 'subagent' OR "ai_employees"."parent_id" IS NOT NULL)
);--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_id_organization_id_unique" UNIQUE("id","organization_id");--> statement-breakpoint
ALTER TABLE "ai_employees" ADD CONSTRAINT "ai_employees_project_id_organization_id_projects_id_organization_id_fk" FOREIGN KEY ("project_id","organization_id") REFERENCES "public"."projects"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_employees" ADD CONSTRAINT "ai_employees_manager_fk" FOREIGN KEY ("manager_id","project_id") REFERENCES "public"."ai_employees"("id","project_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_employees" ADD CONSTRAINT "ai_employees_parent_fk" FOREIGN KEY ("parent_id","project_id") REFERENCES "public"."ai_employees"("id","project_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_employees_project_id_status_index" ON "ai_employees" USING btree ("project_id","status");
