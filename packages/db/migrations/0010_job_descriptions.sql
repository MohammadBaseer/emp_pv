CREATE TYPE "public"."jd_status" AS ENUM('draft', 'pending_approval', 'approved', 'superseded');--> statement-breakpoint
CREATE TABLE "job_description_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"job_description_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"content_md" text NOT NULL,
	"status" "jd_status" DEFAULT 'draft' NOT NULL,
	"authored_by" uuid,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "jd_versions_number_unique" UNIQUE("job_description_id","version")
);
--> statement-breakpoint
CREATE TABLE "job_descriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"title" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_descriptions_id_org_unique" UNIQUE("id","organization_id"),
	CONSTRAINT "job_descriptions_id_project_unique" UNIQUE("id","project_id")
);
--> statement-breakpoint
ALTER TABLE "ai_employees" ADD COLUMN "job_description_id" uuid;--> statement-breakpoint
ALTER TABLE "job_description_versions" ADD CONSTRAINT "job_description_versions_authored_by_users_id_fk" FOREIGN KEY ("authored_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_description_versions" ADD CONSTRAINT "job_description_versions_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_description_versions" ADD CONSTRAINT "jd_versions_job_description_fk" FOREIGN KEY ("job_description_id","organization_id") REFERENCES "public"."job_descriptions"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_descriptions" ADD CONSTRAINT "job_descriptions_project_fk" FOREIGN KEY ("project_id","organization_id") REFERENCES "public"."projects"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_descriptions_project_id_index" ON "job_descriptions" USING btree ("project_id");--> statement-breakpoint
ALTER TABLE "ai_employees" ADD CONSTRAINT "ai_employees_job_description_fk" FOREIGN KEY ("job_description_id","project_id") REFERENCES "public"."job_descriptions"("id","project_id") ON DELETE no action ON UPDATE no action;