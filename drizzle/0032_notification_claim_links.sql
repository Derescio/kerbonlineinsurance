-- 6.6, decision 16: the seed linked claim notifications to /claims/{uuid}, a page that never
-- existed. Point them at the claim page by reference; a claim that's gone leads to the Claims
-- centre instead. Data only, and safe to run again: nothing matches once rewritten.
UPDATE "notifications" AS n
SET "link_path" = '/account/claims/' || c."reference"
FROM "claims" AS c
WHERE n."link_path" ~ '^/claims/[0-9a-f-]{36}$'
  AND c."id" = substring(n."link_path" from 9)::uuid;
--> statement-breakpoint
UPDATE "notifications"
SET "link_path" = '/account/claims'
WHERE "link_path" ~ '^/claims/[0-9a-f-]{36}$';
