ALTER TABLE "claims" DROP CONSTRAINT "claims_incident_type_check";--> statement-breakpoint
ALTER TABLE "claims" ADD COLUMN "someone_else_responsible" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "claims" ADD COLUMN "home_uninhabitable" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "claims" ADD COLUMN "emergency_repairs_done" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- One draft per policy (6.4, decision 4): keep each policy's newest draft before the index, since
-- previews and the seed may already hold more than one (the 0018 lesson). Their files are marked
-- deleted first (files_parent_check), and the daily cleanup removes the objects
UPDATE "files" SET "status" = 'deleted' WHERE "claim_id" IN (SELECT c."id" FROM "claims" c JOIN "claims" d ON c."policy_id" = d."policy_id" AND d."status" = 'draft' WHERE c."status" = 'draft' AND (c."created_at", c."id") < (d."created_at", d."id"));--> statement-breakpoint
DELETE FROM "claims" c USING "claims" d WHERE c."status" = 'draft' AND d."status" = 'draft' AND c."policy_id" = d."policy_id" AND (c."created_at", c."id") < (d."created_at", d."id");--> statement-breakpoint
CREATE UNIQUE INDEX "claims_one_draft_per_policy" ON "claims" USING btree ("policy_id") WHERE "claims"."status" = 'draft';--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_incident_type_check" CHECK ("claims"."incident_type" in ('collision', 'theft', 'glass', 'other', 'escape_of_water', 'fire', 'storm', 'accidental_damage'));