CREATE TABLE "policy_approvals" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"policy_id" uuid NOT NULL,
	"reason_code" text NOT NULL,
	"subject" text NOT NULL,
	"subject_key" text NOT NULL,
	"driver_id" uuid,
	"approved_figure" bigint,
	"loading_percent" smallint NOT NULL,
	"underwriting_decision_id" bigint NOT NULL,
	"source_change_id" uuid,
	"live_from" timestamp with time zone,
	"cleared_at" timestamp with time zone,
	"cleared_by_change_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "policy_approvals_reason_code_check" CHECK ("policy_approvals"."reason_code" in ('outside_cover_area', 'vehicle_value_too_high', 'young_driver_high_group', 'high_insurance_group', 'high_vehicle_value', 'past_claims', 'new_licence_high_group', 'driver_age', 'rebuild_cost_too_high', 'high_rebuild_cost', 'high_contents_value', 'old_property', 'high_turnover', 'many_employees', 'high_risk_employees', 'premium_above_max', 'vehicle_not_rated')),
	CONSTRAINT "policy_approvals_subject_check" CHECK ("policy_approvals"."subject" in ('vehicle', 'driver', 'property', 'business', 'policy')),
	CONSTRAINT "policy_approvals_loading_percent_check" CHECK ("policy_approvals"."loading_percent" between 0 and 100),
	CONSTRAINT "policy_approvals_driver_check" CHECK (("policy_approvals"."subject" = 'driver') = ("policy_approvals"."driver_id" is not null or "policy_approvals"."subject_key" = 'new')),
	CONSTRAINT "policy_approvals_cleared_check" CHECK (("policy_approvals"."cleared_at" is null) = ("policy_approvals"."cleared_by_change_id" is null))
);
--> statement-breakpoint
ALTER TABLE "policy_changes" DROP CONSTRAINT "policy_changes_reason_code_check";--> statement-breakpoint
ALTER TABLE "policy_changes" DROP CONSTRAINT "policy_changes_status_check";--> statement-breakpoint
ALTER TABLE "quote_items" DROP CONSTRAINT "quote_items_reason_code_values_check";--> statement-breakpoint
ALTER TABLE "underwriting_decisions" DROP CONSTRAINT "underwriting_decisions_reason_code_values_check";--> statement-breakpoint
ALTER TABLE "underwriting_decisions" ALTER COLUMN "quote_item_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "policies" ADD COLUMN "loading_percent" smallint;--> statement-breakpoint
ALTER TABLE "policy_changes" ADD COLUMN "approved_change_id" uuid;--> statement-breakpoint
ALTER TABLE "underwriting_decisions" ADD COLUMN "policy_change_id" uuid;--> statement-breakpoint
ALTER TABLE "policy_approvals" ADD CONSTRAINT "policy_approvals_policy_id_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."policies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_approvals" ADD CONSTRAINT "policy_approvals_underwriting_decision_id_underwriting_decisions_id_fk" FOREIGN KEY ("underwriting_decision_id") REFERENCES "public"."underwriting_decisions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_approvals" ADD CONSTRAINT "policy_approvals_source_change_id_policy_changes_id_fk" FOREIGN KEY ("source_change_id") REFERENCES "public"."policy_changes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_approvals" ADD CONSTRAINT "policy_approvals_cleared_by_change_id_policy_changes_id_fk" FOREIGN KEY ("cleared_by_change_id") REFERENCES "public"."policy_changes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "policy_approvals_live_idx" ON "policy_approvals" USING btree ("policy_id") WHERE "policy_approvals"."cleared_at" is null;--> statement-breakpoint
CREATE INDEX "policy_approvals_underwriting_decision_id_index" ON "policy_approvals" USING btree ("underwriting_decision_id");--> statement-breakpoint
CREATE INDEX "policy_approvals_source_change_id_index" ON "policy_approvals" USING btree ("source_change_id");--> statement-breakpoint
CREATE INDEX "policy_approvals_updated_at_index" ON "policy_approvals" USING btree ("updated_at");--> statement-breakpoint
ALTER TABLE "policy_changes" ADD CONSTRAINT "policy_changes_approved_change_id_policy_changes_id_fk" FOREIGN KEY ("approved_change_id") REFERENCES "public"."policy_changes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "underwriting_decisions" ADD CONSTRAINT "underwriting_decisions_policy_change_id_policy_changes_id_fk" FOREIGN KEY ("policy_change_id") REFERENCES "public"."policy_changes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "policy_changes_one_waiting_per_policy" ON "policy_changes" USING btree ("policy_id") WHERE "policy_changes"."status" in ('referred', 'approved');--> statement-breakpoint
CREATE INDEX "policy_changes_status_created_at_id_index" ON "policy_changes" USING btree ("status","created_at","id");--> statement-breakpoint
CREATE INDEX "policy_changes_approved_change_id_index" ON "policy_changes" USING btree ("approved_change_id");--> statement-breakpoint
CREATE INDEX "underwriting_decisions_policy_change_id_index" ON "underwriting_decisions" USING btree ("policy_change_id");--> statement-breakpoint
ALTER TABLE "policies" ADD CONSTRAINT "policies_loading_percent_check" CHECK ("policies"."loading_percent" is null or "policies"."loading_percent" between 0 and 100);--> statement-breakpoint
ALTER TABLE "policy_changes" ADD CONSTRAINT "policy_changes_reason_code_check" CHECK ("policy_changes"."reason_code" in ('outside_cover_area', 'vehicle_value_too_high', 'young_driver_high_group', 'high_insurance_group', 'high_vehicle_value', 'past_claims', 'new_licence_high_group', 'driver_age', 'rebuild_cost_too_high', 'high_rebuild_cost', 'high_contents_value', 'old_property', 'high_turnover', 'many_employees', 'high_risk_employees', 'premium_above_max', 'vehicle_not_rated'));--> statement-breakpoint
ALTER TABLE "policy_changes" ADD CONSTRAINT "policy_changes_status_check" CHECK ("policy_changes"."status" in ('priced', 'awaiting_payment', 'applied', 'failed', 'abandoned', 'refused', 'scheduled', 'withdrawn', 'referred', 'approved', 'declined'));--> statement-breakpoint
ALTER TABLE "quote_items" ADD CONSTRAINT "quote_items_reason_code_values_check" CHECK ("quote_items"."reason_code" in ('outside_cover_area', 'vehicle_value_too_high', 'young_driver_high_group', 'high_insurance_group', 'high_vehicle_value', 'past_claims', 'new_licence_high_group', 'driver_age', 'rebuild_cost_too_high', 'high_rebuild_cost', 'high_contents_value', 'old_property', 'high_turnover', 'many_employees', 'high_risk_employees', 'premium_above_max', 'vehicle_not_rated'));--> statement-breakpoint
ALTER TABLE "underwriting_decisions" ADD CONSTRAINT "underwriting_decisions_one_subject_check" CHECK (num_nonnulls("underwriting_decisions"."quote_item_id", "underwriting_decisions"."policy_change_id") = 1);--> statement-breakpoint
ALTER TABLE "underwriting_decisions" ADD CONSTRAINT "underwriting_decisions_reason_code_values_check" CHECK ("underwriting_decisions"."reason_code" in ('outside_cover_area', 'vehicle_value_too_high', 'young_driver_high_group', 'high_insurance_group', 'high_vehicle_value', 'past_claims', 'new_licence_high_group', 'driver_age', 'rebuild_cost_too_high', 'high_rebuild_cost', 'high_contents_value', 'old_property', 'high_turnover', 'many_employees', 'high_risk_employees', 'premium_above_max', 'vehicle_not_rated'));--> statement-breakpoint
-- 6.11b (plan/phases/06-account-claims/11b-referred-changes.md, decisions 14 and 19). policy_approvals
-- is a mutable, copied table (set_updated_at() and record_delete('id') from 0002). Its rows are
-- inserted, then only go live once and are cleared once: the guard refuses any other UPDATE, and
-- DELETE except through a foreign-key action (none cascade to it today).
CREATE FUNCTION policy_approvals_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
	IF TG_OP = 'DELETE' THEN
		IF pg_trigger_depth() > 1 THEN
			RETURN OLD;
		END IF;
		RAISE EXCEPTION 'DELETE on policy_approvals is refused: approvals are cleared, not removed'
			USING ERRCODE = 'insufficient_privilege';
	END IF;
	IF (to_jsonb(NEW) - 'live_from' - 'cleared_at' - 'cleared_by_change_id' - 'updated_at')
		IS DISTINCT FROM (to_jsonb(OLD) - 'live_from' - 'cleared_at' - 'cleared_by_change_id' - 'updated_at')
		OR (OLD.live_from IS NOT NULL AND NEW.live_from IS DISTINCT FROM OLD.live_from)
		OR (OLD.cleared_at IS NOT NULL AND NEW.cleared_at IS DISTINCT FROM OLD.cleared_at)
		OR (OLD.cleared_by_change_id IS NOT NULL AND NEW.cleared_by_change_id IS DISTINCT FROM OLD.cleared_by_change_id)
	THEN
		RAISE EXCEPTION 'UPDATE on policy_approvals is refused: an approval only goes live and is cleared, once each'
			USING ERRCODE = 'insufficient_privilege';
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER policy_approvals_guard BEFORE UPDATE OR DELETE ON policy_approvals
	FOR EACH ROW EXECUTE FUNCTION policy_approvals_guard();--> statement-breakpoint
CREATE TRIGGER policy_approvals_set_updated_at BEFORE UPDATE ON policy_approvals
	FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER policy_approvals_record_delete AFTER DELETE ON policy_approvals
	FOR EACH ROW EXECUTE FUNCTION record_delete('id');
