CREATE TABLE "kerbie_topics" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "kerbie_topics_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"day" date DEFAULT ((now() at time zone 'Europe/London'))::date NOT NULL,
	"actor" text NOT NULL,
	"topic" text NOT NULL,
	"answered" boolean NOT NULL,
	"handed_off" boolean NOT NULL,
	"page" text,
	CONSTRAINT "kerbie_topics_actor_check" CHECK ("kerbie_topics"."actor" in ('guest', 'customer')),
	CONSTRAINT "kerbie_topics_topic_check" CHECK ("kerbie_topics"."topic" in ('car_cover', 'home_cover', 'excess', 'claims', 'payments', 'renewals', 'policy_changes', 'documents', 'quotes', 'reviews', 'van', 'motorbike', 'pet', 'travel', 'life', 'landlord', 'business', 'account', 'complaints', 'off_topic', 'other', 'unlabelled'))
);
--> statement-breakpoint
ALTER TABLE "ai_usage" DROP CONSTRAINT "ai_usage_task_check";--> statement-breakpoint
CREATE INDEX "kerbie_topics_day_topic_idx" ON "kerbie_topics" USING btree ("day","topic");--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_task_check" CHECK ("ai_usage"."task" in ('chat', 'topic'));--> statement-breakpoint
-- 7.4b, hand-written: append-only (0002's refuse_change), a delete recorded for the copy
-- (record_delete('id')), and the app may only add and read rows
CREATE TRIGGER kerbie_topics_append_only BEFORE UPDATE ON kerbie_topics
	FOR EACH ROW EXECUTE FUNCTION refuse_change();--> statement-breakpoint
CREATE TRIGGER kerbie_topics_record_delete AFTER DELETE ON kerbie_topics
	FOR EACH ROW EXECUTE FUNCTION record_delete('id');--> statement-breakpoint
REVOKE UPDATE, DELETE ON kerbie_topics FROM kerb_app;
