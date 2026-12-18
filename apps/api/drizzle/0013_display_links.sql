CREATE TABLE "display_link_members" (
	"link_id" uuid NOT NULL,
	"display_id" uuid NOT NULL,
	CONSTRAINT "display_link_members_link_id_display_id_pk" PRIMARY KEY("link_id","display_id")
);
--> statement-breakpoint
CREATE TABLE "display_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "display_link_members" ADD CONSTRAINT "display_link_members_link_id_display_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."display_links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "display_link_members" ADD CONSTRAINT "display_link_members_display_id_displays_id_fk" FOREIGN KEY ("display_id") REFERENCES "public"."displays"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "display_links" ADD CONSTRAINT "display_links_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "display_link_members_display" ON "display_link_members" USING btree ("display_id");