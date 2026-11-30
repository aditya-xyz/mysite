ALTER TABLE invites ADD COLUMN opened_at INTEGER;
ALTER TABLE invites ADD COLUMN open_count INTEGER NOT NULL DEFAULT 0 CHECK(open_count>=0);
ALTER TABLE invites ADD COLUMN imported_open_count INTEGER NOT NULL DEFAULT 0 CHECK(imported_open_count>=0);
