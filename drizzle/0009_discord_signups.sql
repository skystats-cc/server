CREATE TABLE "discord_signups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"discord_id" text NOT NULL,
	"discord_username" text,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "discord_signups_discord_id_unique" UNIQUE("discord_id"),
	CONSTRAINT "discord_signups_token_hash_unique" UNIQUE("token_hash")
);
