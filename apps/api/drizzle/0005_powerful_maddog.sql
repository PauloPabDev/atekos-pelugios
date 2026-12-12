CREATE TABLE "display_assets" (
	"display_id" uuid NOT NULL,
	"asset_id" text NOT NULL,
	"hash" text NOT NULL,
	"fmt" text NOT NULL,
	"z" text NOT NULL,
	"w" integer NOT NULL,
	"h" integer NOT NULL,
	"n" integer NOT NULL,
	"key" text,
	"bytes" integer NOT NULL,
	"data" "bytea" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "display_assets_display_id_asset_id_pk" PRIMARY KEY("display_id","asset_id")
);
--> statement-breakpoint
CREATE TABLE "display_webhooks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"display_id" uuid NOT NULL,
	"event" text NOT NULL,
	"url" text NOT NULL,
	"secret_enc" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "display_templates" ADD COLUMN "rev" text;--> statement-breakpoint
ALTER TABLE "displays" ADD COLUMN "protocol" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "display_assets" ADD CONSTRAINT "display_assets_display_id_displays_id_fk" FOREIGN KEY ("display_id") REFERENCES "public"."displays"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "display_webhooks" ADD CONSTRAINT "display_webhooks_display_id_displays_id_fk" FOREIGN KEY ("display_id") REFERENCES "public"."displays"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "display_webhooks_display" ON "display_webhooks" USING btree ("display_id");