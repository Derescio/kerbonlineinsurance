CREATE TABLE "import_pulls" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "import_pulls_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"route" text NOT NULL,
	"dataset" text,
	"since" timestamp with time zone,
	"cursor_at" timestamp with time zone,
	"row_count" integer NOT NULL,
	"status" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_pulls_route_check" CHECK ("import_pulls"."route" in ('rows', 'withdrawals')),
	CONSTRAINT "import_pulls_dataset_check" CHECK (("import_pulls"."route" = 'rows') = ("import_pulls"."dataset" is not null) and ("import_pulls"."dataset" is null or "import_pulls"."dataset" in ('marketing_spend', 'comparison_site_fees', 'email_campaigns'))),
	CONSTRAINT "import_pulls_row_count_check" CHECK ("import_pulls"."row_count" >= 0),
	CONSTRAINT "import_pulls_status_check" CHECK ("import_pulls"."status" between 100 and 599)
);
--> statement-breakpoint
CREATE INDEX "import_pulls_created_at_index" ON "import_pulls" USING btree ("created_at");--> statement-breakpoint
CREATE TRIGGER import_pulls_append_only BEFORE UPDATE ON import_pulls
	FOR EACH ROW EXECUTE FUNCTION refuse_change();
