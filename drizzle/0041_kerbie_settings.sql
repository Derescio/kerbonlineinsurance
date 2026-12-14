CREATE TABLE "kerbie_settings" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kerbie_settings_one_row" CHECK ("kerbie_settings"."id")
);--> statement-breakpoint
-- 7.2, hand-written: updated_at moves on every update (0002's set_updated_at), and the one row
-- exists from the start, so Kerbie is on once the migration runs. A missing row reads as off.
CREATE TRIGGER kerbie_settings_set_updated_at BEFORE UPDATE ON kerbie_settings
	FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- The app reads and flips it but never deletes it (a missing row reads as off)
REVOKE DELETE ON kerbie_settings FROM kerb_app;--> statement-breakpoint
INSERT INTO kerbie_settings DEFAULT VALUES ON CONFLICT DO NOTHING;
