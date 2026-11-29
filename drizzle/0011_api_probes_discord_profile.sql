CREATE TABLE "api_probes" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"ms" integer,
	"ok" boolean NOT NULL,
	"status" integer
);
--> statement-breakpoint
ALTER TABLE "discord_identities" ADD COLUMN "discord_name" text;--> statement-breakpoint
ALTER TABLE "discord_identities" ADD COLUMN "discord_avatar" text;--> statement-breakpoint
CREATE INDEX "api_probes_at_idx" ON "api_probes" USING btree ("at");