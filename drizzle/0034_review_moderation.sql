UPDATE "reviews" SET "moderation_reason" = CASE WHEN "moderation_reason" = 'Contains personal details' THEN 'personal_details' ELSE NULL END WHERE "moderation_reason" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "reviews" ADD COLUMN "moderated_at" timestamp with time zone;--> statement-breakpoint
UPDATE "reviews" SET "moderated_at" = CASE "status" WHEN 'published' THEN "published_at" WHEN 'rejected' THEN "updated_at" END WHERE "status" <> 'pending';--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_moderation_reason_check" CHECK ("reviews"."moderation_reason" is null or "reviews"."moderation_reason" in ('personal_details', 'offensive', 'not_about_kerb', 'advertising', 'unsuitable_photo'));
