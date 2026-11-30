-- 6.3e (plan/phases/06-account-claims/03e-renewal.md, decisions 9 and 15): renewal quotes
-- (quotes.status renewal_offered, each item linked to the policy it renews), scheduled rating
-- versions and their price_change_reason. The renewal column is new in this migration, so no row
-- can already hold a value: nothing to dedupe before its unique constraint. The foreign key to
-- policies (id, product) is written here, as 0026 wrote quotes_bundle_policy_fk: quotes and policies
-- already reference each other.
ALTER TABLE "quotes" DROP CONSTRAINT "quotes_status_check";--> statement-breakpoint
ALTER TABLE "rating_versions" DROP CONSTRAINT "rating_versions_status_check";--> statement-breakpoint
ALTER TABLE "quote_items" ADD COLUMN "renewal_of_policy_id" uuid;--> statement-breakpoint
ALTER TABLE "rating_versions" ADD COLUMN "price_change_reason" text;--> statement-breakpoint
ALTER TABLE "policies" ADD CONSTRAINT "policies_id_product_unique" UNIQUE("id","product");--> statement-breakpoint
ALTER TABLE "quote_items" ADD CONSTRAINT "quote_items_renewal_of_policy_id_unique" UNIQUE("renewal_of_policy_id");--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_status_check" CHECK ("quotes"."status" in ('draft', 'priced', 'referred', 'declined', 'accepted', 'expired', 'renewal_offered'));--> statement-breakpoint
ALTER TABLE "rating_versions" ADD CONSTRAINT "rating_versions_status_check" CHECK ("rating_versions"."status" in ('draft', 'scheduled', 'active', 'retired'));--> statement-breakpoint
ALTER TABLE "quote_items" ADD CONSTRAINT "quote_items_renewal_fk" FOREIGN KEY ("renewal_of_policy_id","product") REFERENCES "public"."policies"("id","product") ON DELETE restrict ON UPDATE no action;
