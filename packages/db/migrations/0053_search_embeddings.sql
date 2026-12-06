CREATE TABLE "search_embeddings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"document_id" uuid,
	"memory_id" uuid,
	"text_hash" text NOT NULL,
	"vectors" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "search_embeddings_document_id_unique" UNIQUE("document_id"),
	CONSTRAINT "search_embeddings_memory_id_unique" UNIQUE("memory_id"),
	CONSTRAINT "search_embeddings_one_source" CHECK (("search_embeddings"."document_id" IS NULL) <> ("search_embeddings"."memory_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "search_embeddings" ADD CONSTRAINT "search_embeddings_document_id_knowledge_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."knowledge_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_embeddings" ADD CONSTRAINT "search_embeddings_memory_id_memories_id_fk" FOREIGN KEY ("memory_id") REFERENCES "public"."memories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_embeddings" ADD CONSTRAINT "search_embeddings_project_fk" FOREIGN KEY ("project_id","organization_id") REFERENCES "public"."projects"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "search_embeddings_project_id_index" ON "search_embeddings" USING btree ("project_id");--> statement-breakpoint
ALTER TABLE search_embeddings ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE search_embeddings FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON search_embeddings
  USING (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid);
