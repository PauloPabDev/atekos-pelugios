ALTER TABLE "display_assets" ADD COLUMN "enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "display_templates" ADD COLUMN "enabled" boolean DEFAULT true NOT NULL;