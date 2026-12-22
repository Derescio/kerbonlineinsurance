CREATE TABLE "kerbie_actions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"customer_id" uuid NOT NULL,
	"user_id" text,
	"policy_id" uuid NOT NULL,
	"tool" text NOT NULL,
	"kind" text NOT NULL,
	"change_id" uuid,
	"request" jsonb,
	"status" text DEFAULT 'proposed' NOT NULL,
	"failure_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kerbie_actions_change_id_unique" UNIQUE("change_id"),
	CONSTRAINT "kerbie_actions_tool_check" CHECK ("kerbie_actions"."tool" in ('addDriver', 'changeAddons', 'changeAddress', 'removeDriver')),
	CONSTRAINT "kerbie_actions_kind_check" CHECK ("kerbie_actions"."kind" in ('address', 'driver_added', 'driver_removed', 'cover', 'car_replaced', 'home_contents', 'home_security', 'cancellation')),
	CONSTRAINT "kerbie_actions_status_check" CHECK ("kerbie_actions"."status" in ('proposed', 'confirmed', 'cancelled', 'expired', 'refused', 'sent_for_review'))
);
--> statement-breakpoint
ALTER TABLE "kerbie_actions" ADD CONSTRAINT "kerbie_actions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kerbie_actions" ADD CONSTRAINT "kerbie_actions_change_id_policy_changes_id_fk" FOREIGN KEY ("change_id") REFERENCES "public"."policy_changes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kerbie_actions" ADD CONSTRAINT "kerbie_actions_policy_fk" FOREIGN KEY ("policy_id","customer_id") REFERENCES "public"."policies"("id","customer_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "kerbie_actions_customer_created_idx" ON "kerbie_actions" USING btree ("customer_id","created_at");--> statement-breakpoint
-- 7.5, hand-written: updated_at moves on every update, and a deleted row is recorded for the copy
-- (set_updated_at() and record_delete('id') from 0002), as policy_changes does.
CREATE TRIGGER kerbie_actions_set_updated_at BEFORE UPDATE ON kerbie_actions
	FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER kerbie_actions_record_delete AFTER DELETE ON kerbie_actions
	FOR EACH ROW EXECUTE FUNCTION record_delete('id');
