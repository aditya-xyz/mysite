ALTER TABLE invites ADD COLUMN mug_cutoff_exempt INTEGER NOT NULL DEFAULT 0 CHECK (mug_cutoff_exempt IN (0, 1));
