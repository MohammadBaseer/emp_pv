ALTER TYPE "public"."approval_status" ADD VALUE 'expired';--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "reminded_at" timestamp with time zone;--> statement-breakpoint
-- The background worker finds requests that are old, in any organization. It only reads; it changes them
-- one organization at a time, like any other request.
CREATE POLICY worker_read ON approvals FOR SELECT
  USING (current_setting('app.worker', true) = 'on');
