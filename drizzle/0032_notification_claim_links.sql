-- 6.6, decision 16: the seed linked claim notifications to /claims/{uuid}, a page that never
-- existed. Point them at the claim page by reference; a claim that's gone leads to the Claims
-- centre instead. Data only, and safe to run again: nothing matches once rewritten.
UPDATE "notifications" AS n
SET "link_path" = '/account/claims/' || c."reference"
FROM "claims" AS c
WHERE n."link_path" ~ '^/claims/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  -- Cast only what matched: Postgres may test the join before the pattern
  AND c."id" = CASE
    WHEN n."link_path" ~ '^/claims/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN substring(n."link_path" from 9)::uuid
  END;
--> statement-breakpoint
UPDATE "notifications"
SET "link_path" = '/account/claims'
WHERE "link_path" ~ '^/claims/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
