ALTER TABLE invites ADD COLUMN last_visit_device TEXT CHECK(last_visit_device IN ('phone', 'tablet', 'desktop', 'unknown'));
--> statement-breakpoint
DROP TRIGGER invitation_activity_return;
--> statement-breakpoint
CREATE TRIGGER invitation_activity_return AFTER UPDATE OF return_visits ON invites
WHEN NEW.return_visits>OLD.return_visits BEGIN
  INSERT INTO invitation_activity(invite_id,kind,occurred_at,device)
    VALUES(NEW.id,'return',NEW.last_visit_at,NEW.last_visit_device);
END;
