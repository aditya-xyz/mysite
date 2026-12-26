ALTER TABLE invites ADD COLUMN postcard_cutoff_exempt INTEGER NOT NULL DEFAULT 0 CHECK (postcard_cutoff_exempt IN (0, 1));
