CREATE TABLE invitation_activity (
  id INTEGER PRIMARY KEY,
  invite_id TEXT NOT NULL REFERENCES invites(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('code', 'return', 'link')),
  occurred_at INTEGER,
  source_key TEXT UNIQUE,
  device TEXT CHECK(device IN ('phone', 'tablet', 'desktop', 'unknown'))
);
--> statement-breakpoint
CREATE INDEX invitation_activity_timeline ON invitation_activity(invite_id, occurred_at DESC, id DESC);
--> statement-breakpoint
INSERT INTO invitation_activity(invite_id,kind,occurred_at)
  SELECT id,'code',opened_at FROM invites WHERE open_count>0 AND imported_open_count=0 AND opened_at IS NOT NULL;
--> statement-breakpoint
INSERT INTO invitation_activity(invite_id,kind,occurred_at)
  SELECT id,'return',last_visit_at FROM invites WHERE return_visits>0 AND last_visit_at IS NOT NULL;
--> statement-breakpoint
CREATE TRIGGER invitation_activity_code AFTER UPDATE OF open_count ON invites
WHEN NEW.open_count>OLD.open_count BEGIN
  INSERT INTO invitation_activity(invite_id,kind,occurred_at) VALUES(NEW.id,'code',unixepoch());
END;
--> statement-breakpoint
CREATE TRIGGER invitation_activity_return AFTER UPDATE OF return_visits ON invites
WHEN NEW.return_visits>OLD.return_visits BEGIN
  INSERT INTO invitation_activity(invite_id,kind,occurred_at) VALUES(NEW.id,'return',NEW.last_visit_at);
END;
--> statement-breakpoint
CREATE TRIGGER invitation_activity_clear AFTER UPDATE OF token_hash ON invites
WHEN NEW.token_hash<>OLD.token_hash BEGIN
  DELETE FROM invitation_activity WHERE invite_id=NEW.id;
END;
