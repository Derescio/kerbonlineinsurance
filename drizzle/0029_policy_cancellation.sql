-- 6.3d (plan/phases/06-account-claims/03d-cancel-policy.md, decisions 1 and 5): policy_changes
-- takes the cancellation kind and the scheduled and withdrawn statuses. Both checks only widen, so
-- every existing row still passes them; nothing to dedupe or backfill.
ALTER TABLE "policy_changes" DROP CONSTRAINT "policy_changes_kind_check";--> statement-breakpoint
ALTER TABLE "policy_changes" DROP CONSTRAINT "policy_changes_status_check";--> statement-breakpoint
ALTER TABLE "policy_changes" ADD CONSTRAINT "policy_changes_kind_check" CHECK ("policy_changes"."kind" in ('address', 'driver_added', 'driver_removed', 'cover', 'car_replaced', 'home_contents', 'home_security', 'cancellation'));--> statement-breakpoint
ALTER TABLE "policy_changes" ADD CONSTRAINT "policy_changes_status_check" CHECK ("policy_changes"."status" in ('priced', 'awaiting_payment', 'applied', 'failed', 'abandoned', 'refused', 'scheduled', 'withdrawn'));