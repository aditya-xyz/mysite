-- person_id remains the primary recipient. NULL verifier_id uses that recipient's phone.
ALTER TABLE invites ADD COLUMN verifier_id TEXT REFERENCES people(id);
--> statement-breakpoint
DROP INDEX invites_edition_phone;
--> statement-breakpoint
DROP INDEX invites_edition_person;
--> statement-breakpoint
CREATE INDEX invites_edition_person ON invites(edition_year,person_id);
--> statement-breakpoint
CREATE INDEX invites_phone ON invites(phone);
--> statement-breakpoint
DROP TRIGGER people_require_verification_phone;
--> statement-breakpoint
CREATE TRIGGER people_require_verification_phone BEFORE UPDATE OF phone ON people
WHEN NEW.phone IS NULL AND EXISTS(SELECT 1 FROM invites WHERE coalesce(verifier_id,person_id)=NEW.id) BEGIN
  SELECT RAISE(ABORT,'verification contact needs a phone');
END;
--> statement-breakpoint
DROP TRIGGER people_sync_invitations;
--> statement-breakpoint
CREATE TRIGGER people_sync_invitations AFTER UPDATE OF name,phone ON people BEGIN
  DELETE FROM sessions WHERE invite_id IN (SELECT id FROM invites WHERE coalesce(verifier_id,person_id)=NEW.id) AND OLD.phone IS NOT NEW.phone;
  UPDATE invites SET name=NEW.name,phone=NEW.phone,version=version+1,
    challenge_expires_at=CASE WHEN OLD.phone IS NOT NEW.phone THEN 0 ELSE challenge_expires_at END
    WHERE coalesce(verifier_id,person_id)=NEW.id;
END;
--> statement-breakpoint
CREATE TRIGGER invitation_verifier_changed AFTER UPDATE OF verifier_id ON invites
WHEN OLD.verifier_id IS NOT NEW.verifier_id BEGIN
  DELETE FROM sessions WHERE invite_id=NEW.id;
  UPDATE invites SET challenge_expires_at=0 WHERE id=NEW.id;
END;
--> statement-breakpoint
-- SMS verification is phone-scoped. Only the most recently requested link may redeem a code.
CREATE TRIGGER invitation_sms_scope AFTER UPDATE OF challenge_expires_at ON invites
WHEN NEW.challenge_expires_at>0 BEGIN
  UPDATE invites SET challenge_expires_at=0 WHERE phone=NEW.phone AND id<>NEW.id AND challenge_expires_at>0;
END;
