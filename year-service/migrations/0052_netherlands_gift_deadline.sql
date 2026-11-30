UPDATE card_fallback_jobs AS job
SET (cutoff_at, run_at) = (
  SELECT us_cutoff, us_run_at FROM card_fallback_policies WHERE year=job.year
), updated_at=unixepoch()
WHERE EXISTS (
  SELECT 1 FROM card_fallback_policies policy
  WHERE policy.year=job.year
    AND job.cutoff_at=policy.international_cutoff AND job.run_at=policy.international_run_at
    AND (job.cutoff_at<>policy.us_cutoff OR job.run_at<>policy.us_run_at)
) AND EXISTS (
  SELECT 1 FROM invites i JOIN people p ON p.id=i.person_id
  WHERE i.id=job.invitation_id AND i.edition_year=job.year
    AND CASE WHEN json_valid(p.mailing_address) THEN json_extract(p.mailing_address,'$.country') END='NL'
);
