CREATE TABLE "device_enrollments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"device_id" text NOT NULL,
	"secret_hash" text NOT NULL,
	"code_hash" text NOT NULL,
	"poll_hash" text NOT NULL,
	"fw" text DEFAULT '' NOT NULL,
	"takeover" boolean DEFAULT false NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"claimed_at" timestamp with time zone,
	"display_id" uuid,
	"name" text,
	"token_enc" text,
	"token_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "device_enrollments_code_hash_unique" UNIQUE("code_hash"),
	CONSTRAINT "device_enrollments_poll_hash_unique" UNIQUE("poll_hash")
);
--> statement-breakpoint
CREATE TABLE "display_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"display_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"on" text NOT NULL,
	"name" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"method" text DEFAULT 'POST' NOT NULL,
	"url" text NOT NULL,
	"query" jsonb,
	"headers" jsonb,
	"body" jsonb,
	"auth_type" text DEFAULT 'none' NOT NULL,
	"auth_name" text,
	"auth_secret_enc" text,
	"sign" boolean DEFAULT false NOT NULL,
	"sign_secret_enc" text,
	"apply_response_vars" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "display_template_docs" (
	"display_id" uuid NOT NULL,
	"template_id" text NOT NULL,
	"instructions" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "display_template_docs_display_id_template_id_pk" PRIMARY KEY("display_id","template_id")
);
--> statement-breakpoint
ALTER TABLE "displays" ADD COLUMN "secret_hash" text;--> statement-breakpoint
ALTER TABLE "device_enrollments" ADD CONSTRAINT "device_enrollments_display_id_displays_id_fk" FOREIGN KEY ("display_id") REFERENCES "public"."displays"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "display_actions" ADD CONSTRAINT "display_actions_display_id_displays_id_fk" FOREIGN KEY ("display_id") REFERENCES "public"."displays"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "display_template_docs" ADD CONSTRAINT "display_template_docs_display_id_displays_id_fk" FOREIGN KEY ("display_id") REFERENCES "public"."displays"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "device_enrollments_device" ON "device_enrollments" USING btree ("device_id");--> statement-breakpoint
CREATE INDEX "device_enrollments_expires" ON "device_enrollments" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "display_actions_display" ON "display_actions" USING btree ("display_id","position");--> statement-breakpoint
-- Los webhooks pasan a ser acciones (POST firmada con el JSON de siempre, y su respuesta {"vars"} se aplica).
INSERT INTO "display_actions" ("id", "display_id", "position", "on", "name", "method", "url", "sign", "sign_secret_enc", "apply_response_vars", "created_at")
SELECT "id", "display_id", (row_number() OVER (PARTITION BY "display_id" ORDER BY "event", "url") - 1)::integer, "event", "event", 'POST', "url", true, "secret_enc", true, "created_at"
FROM "display_webhooks";
