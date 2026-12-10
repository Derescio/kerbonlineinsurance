CREATE TABLE "import_batches" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"upload_id" uuid NOT NULL,
	"dataset" text NOT NULL,
	"period" text NOT NULL,
	"sheet" text,
	"status" text DEFAULT 'ready' NOT NULL,
	"row_count" integer NOT NULL,
	"superseded_by" uuid,
	"withdrawn_by" text,
	"withdrawn_at" timestamp with time zone,
	"collected_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_batches_dataset_check" CHECK ("import_batches"."dataset" in ('marketing_spend', 'comparison_site_fees', 'email_campaigns')),
	CONSTRAINT "import_batches_period_check" CHECK ("import_batches"."period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "import_batches_status_check" CHECK ("import_batches"."status" in ('ready', 'withdrawn', 'superseded')),
	CONSTRAINT "import_batches_row_count_check" CHECK ("import_batches"."row_count" > 0),
	CONSTRAINT "import_batches_superseded_check" CHECK (("import_batches"."status" = 'superseded') = ("import_batches"."superseded_by" is not null)),
	CONSTRAINT "import_batches_withdrawn_check" CHECK (("import_batches"."status" = 'withdrawn') = ("import_batches"."withdrawn_by" is not null and "import_batches"."withdrawn_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "import_rows" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "import_rows_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"batch_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"data" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_rows_row_number_check" CHECK ("import_rows"."row_number" >= 2)
);
--> statement-breakpoint
CREATE TABLE "import_uploads" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"file_id" uuid NOT NULL,
	"uploaded_by" text NOT NULL,
	"file_name" text NOT NULL,
	"period" text NOT NULL,
	"format" text NOT NULL,
	"dataset" text,
	"status" text DEFAULT 'checking' NOT NULL,
	"errors" jsonb,
	"error_total" integer,
	"checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_uploads_file_id_unique" UNIQUE("file_id"),
	CONSTRAINT "import_uploads_period_check" CHECK ("import_uploads"."period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "import_uploads_format_check" CHECK ("import_uploads"."format" in ('xlsx', 'csv')),
	CONSTRAINT "import_uploads_dataset_check" CHECK (("import_uploads"."format" = 'csv' and "import_uploads"."dataset" is not null and "import_uploads"."dataset" in ('marketing_spend', 'comparison_site_fees', 'email_campaigns')) or ("import_uploads"."format" = 'xlsx' and "import_uploads"."dataset" is null)),
	CONSTRAINT "import_uploads_status_check" CHECK ("import_uploads"."status" in ('checking', 'accepted', 'rejected')),
	CONSTRAINT "import_uploads_checked_check" CHECK (("import_uploads"."status" = 'checking') = ("import_uploads"."checked_at" is null)),
	CONSTRAINT "import_uploads_errors_check" CHECK (("import_uploads"."status" = 'rejected') = ("import_uploads"."errors" is not null and "import_uploads"."error_total" is not null)),
	CONSTRAINT "import_uploads_file_name_check" CHECK (length("import_uploads"."file_name") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "files" DROP CONSTRAINT "files_kind_check";--> statement-breakpoint
ALTER TABLE "files" DROP CONSTRAINT "files_mime_check";--> statement-breakpoint
ALTER TABLE "files" DROP CONSTRAINT "files_parent_check";--> statement-breakpoint
ALTER TABLE "staff_roles" DROP CONSTRAINT "staff_roles_role_check";--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_upload_id_import_uploads_id_fk" FOREIGN KEY ("upload_id") REFERENCES "public"."import_uploads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_superseded_by_import_batches_id_fk" FOREIGN KEY ("superseded_by") REFERENCES "public"."import_batches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_withdrawn_by_staff_members_user_id_fk" FOREIGN KEY ("withdrawn_by") REFERENCES "public"."staff_members"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_rows" ADD CONSTRAINT "import_rows_batch_id_import_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."import_batches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_uploads" ADD CONSTRAINT "import_uploads_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_uploads" ADD CONSTRAINT "import_uploads_uploaded_by_staff_members_user_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."staff_members"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "import_batches_one_ready" ON "import_batches" USING btree ("dataset","period") WHERE "import_batches"."status" = 'ready';--> statement-breakpoint
CREATE INDEX "import_batches_updated_at_id_index" ON "import_batches" USING btree ("updated_at","id");--> statement-breakpoint
CREATE INDEX "import_batches_upload_id_index" ON "import_batches" USING btree ("upload_id");--> statement-breakpoint
CREATE UNIQUE INDEX "import_rows_batch_row_unique" ON "import_rows" USING btree ("batch_id","row_number");--> statement-breakpoint
CREATE INDEX "import_rows_updated_at_id_index" ON "import_rows" USING btree ("updated_at","id");--> statement-breakpoint
CREATE INDEX "import_uploads_created_at_id_index" ON "import_uploads" USING btree ("created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "import_uploads_updated_at_index" ON "import_uploads" USING btree ("updated_at");--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_kind_check" CHECK ("files"."kind" in ('claim_photo', 'claim_document', 'review_photo', 'data_import'));--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_mime_check" CHECK ("files"."mime" in ('image/webp', 'image/jpeg', 'application/pdf', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv'));--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_parent_check" CHECK ("files"."status" = 'deleted' or ("files"."kind" in ('claim_photo', 'claim_document') and "files"."claim_id" is not null and "files"."review_id" is null) or ("files"."kind" = 'review_photo' and "files"."review_id" is not null and "files"."claim_id" is null) or ("files"."kind" = 'data_import' and "files"."claim_id" is null and "files"."review_id" is null));--> statement-breakpoint
ALTER TABLE "staff_roles" ADD CONSTRAINT "staff_roles_role_check" CHECK ("staff_roles"."role" in ('claims_handler', 'admin', 'data_uploader'));--> statement-breakpoint
-- 6.12, hand-written: updated_at moves on every update (0002's set_updated_at), so a batch's
-- status change moves 6.13's watermark; import rows are kept as checked, so UPDATE and DELETE are
-- refused (0002's refuse_change). None of the three is copied to the lakehouse (6.13 serves them),
-- so they get no record_delete trigger.
CREATE TRIGGER import_uploads_set_updated_at BEFORE UPDATE ON import_uploads
	FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER import_batches_set_updated_at BEFORE UPDATE ON import_batches
	FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER import_rows_set_updated_at BEFORE UPDATE ON import_rows
	FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER import_rows_append_only BEFORE UPDATE OR DELETE ON import_rows
	FOR EACH ROW EXECUTE FUNCTION refuse_change();
