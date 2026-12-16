CREATE TABLE "ai_spend" (
	"scope" text NOT NULL,
	"day" date DEFAULT ((now() at time zone 'Europe/London'))::date NOT NULL,
	"reserved_micros" bigint DEFAULT 0 NOT NULL,
	"spent_micros" bigint DEFAULT 0 NOT NULL,
	"turns" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "ai_spend_scope_day_pk" PRIMARY KEY("scope","day"),
	CONSTRAINT "ai_spend_counts_check" CHECK ("ai_spend"."reserved_micros" >= 0 and "ai_spend"."spent_micros" >= 0 and "ai_spend"."turns" >= 0)
);
--> statement-breakpoint
CREATE TABLE "ai_usage" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ai_usage_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"day" date DEFAULT ((now() at time zone 'Europe/London'))::date NOT NULL,
	"user_id" text,
	"actor" text NOT NULL,
	"task" text NOT NULL,
	"model" text NOT NULL,
	"input_tokens" integer NOT NULL,
	"cache_read_tokens" integer NOT NULL,
	"cache_write_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"steps" smallint NOT NULL,
	"tools" text[] DEFAULT '{}'::text[] NOT NULL,
	"ttft_ms" integer,
	"latency_ms" integer NOT NULL,
	"cost_micros" bigint NOT NULL,
	"reserved_micros" bigint NOT NULL,
	"outcome" text NOT NULL,
	"page" text,
	"dont_know" boolean NOT NULL,
	"handoff" boolean NOT NULL,
	CONSTRAINT "ai_usage_actor_check" CHECK ("ai_usage"."actor" in ('guest', 'customer', 'staff')),
	CONSTRAINT "ai_usage_task_check" CHECK ("ai_usage"."task" in ('chat')),
	CONSTRAINT "ai_usage_outcome_check" CHECK ("ai_usage"."outcome" in ('ok', 'length', 'aborted', 'error')),
	CONSTRAINT "ai_usage_counts_check" CHECK ("ai_usage"."input_tokens" >= 0 and "ai_usage"."cache_read_tokens" >= 0 and "ai_usage"."cache_write_tokens" >= 0 and "ai_usage"."output_tokens" >= 0 and "ai_usage"."steps" >= 0 and "ai_usage"."latency_ms" >= 0 and "ai_usage"."cost_micros" >= 0 and "ai_usage"."reserved_micros" >= 0)
);
--> statement-breakpoint
ALTER TABLE "kerbie_settings" ADD COLUMN "daily_cap_micros" bigint DEFAULT 5000000 NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_usage_user_day_idx" ON "ai_usage" USING btree ("user_id","day");--> statement-breakpoint
CREATE INDEX "ai_usage_day_idx" ON "ai_usage" USING btree ("day");--> statement-breakpoint
ALTER TABLE "kerbie_settings" ADD CONSTRAINT "kerbie_settings_daily_cap_check" CHECK ("kerbie_settings"."daily_cap_micros" > 0);