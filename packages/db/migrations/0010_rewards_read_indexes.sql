CREATE INDEX "points_season_rank" ON "points_ledger" ("season_id", "status", "user_id");
--> statement-breakpoint
CREATE INDEX "points_user_history" ON "points_ledger" ("user_id", "created_at", "id");
--> statement-breakpoint
CREATE INDEX "points_event_lookup" ON "points_ledger" ("event_key");
