ALTER TABLE invites ADD COLUMN last_visit_at INTEGER;
ALTER TABLE invites ADD COLUMN return_visits INTEGER NOT NULL DEFAULT 0 CHECK(return_visits>=0);
