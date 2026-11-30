"""Preview or import a pre-tracking Twilio Verify export into D1."""

import argparse
import csv
from datetime import datetime
import json
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory


def read_requests(path):
    requests = {}
    services = set()
    with path.open(encoding='utf-8-sig', newline='') as source:
        for row in csv.DictReader(source):
            services.add(row['service_sid'])
            if 'SMS' not in row['channels'].split() or row['attempts_sent'] == '0':
                continue
            sid, phone = row['sid'], row['sent_to'].strip()
            if not re.fullmatch(r'VE[0-9a-fA-F]{32}', sid) or not re.fullmatch(r'\+[1-9]\d{7,14}', phone, re.ASCII):
                raise ValueError('Expected a verification SID and full international phone number.')
            sent = int(row['attempts_sent'])
            if sent < 1:
                raise ValueError('Expected a positive SMS attempt count.')
            stamp = int(datetime.strptime(row['date_created'], '%Y-%m-%d %H:%M:%S %z UTC').timestamp())
            record = (phone, stamp, sent)
            if requests.setdefault(sid, record) != record:
                raise ValueError('Conflicting rows for the same verification SID.')
    if len(services) != 1 or not requests:
        raise ValueError('Expected SMS activity from one Verify service.')
    return requests


def backfill_sql(requests, year, apply, history_only=False):
    values = ',\n'.join(f"('{sid}', '{phone}', {stamp}, {sent})" for sid, (phone, stamp, sent) in requests.items())
    matched = f"""WITH RECURSIVE requests(sid, phone, stamp, sent) AS (VALUES {values}),
    matched AS (
      SELECT i.id, i.imported_open_count, r.sid, r.stamp, r.sent
      FROM invites i JOIN requests r ON r.phone=i.phone
      WHERE i.edition_year={year} AND i.last_sent_at>0
        AND r.stamp<=i.last_sent_at+10
        AND (i.revoked_at IS NULL OR r.stamp<=i.revoked_at)
        AND NOT EXISTS (SELECT 1 FROM invites other
          WHERE other.edition_year=i.edition_year AND other.phone=i.phone AND other.id<>i.id)
        AND NOT EXISTS (SELECT 1 FROM admin_events e WHERE e.target=i.id AND e.created_at>r.stamp
          AND e.action IN ('add-person','create-invitation','change-phone','rotate-invite'))
        AND NOT EXISTS (SELECT 1 FROM sms_test_invites t WHERE t.verification_sid=r.sid)
    )"""
    if history_only:
        history = matched + """, history(id,sid,stamp,remaining,ordinal) AS (
          SELECT id,sid,stamp,sent,1 FROM matched WHERE imported_open_count>0
          UNION ALL
          SELECT id,sid,NULL,remaining-1,ordinal+1 FROM history WHERE remaining>1
        )"""
        if apply:
            return history + """
            INSERT INTO invitation_activity(invite_id,kind,occurred_at,source_key)
            SELECT id,'code',stamp,sid||':'||ordinal FROM history WHERE true
            ON CONFLICT(source_key) DO NOTHING RETURNING 1 AS updated;"""
        return history + """
        SELECT count(DISTINCT id) AS invitations,count(stamp) AS timestamps,
          count(*)-count(stamp) AS missing_timestamps FROM history;"""

    candidates = matched + """, candidates AS (
      SELECT id,count(*) AS verifications,min(stamp) AS first_open,sum(sent) AS opens
      FROM matched GROUP BY id
    )"""
    if apply:
        return candidates + """
        UPDATE invites SET
          opened_at=min(coalesce(opened_at,candidates.first_open),candidates.first_open),
          imported_open_count=max(imported_open_count,candidates.opens)
        FROM candidates WHERE invites.id=candidates.id
          AND (opened_at IS NULL OR opened_at>candidates.first_open OR imported_open_count<candidates.opens)
        RETURNING 1 AS updated;"""
    return candidates + """
    SELECT count(*) AS invitations, coalesce(sum(verifications),0) AS verifications,
      coalesce(sum(opens),0) AS code_requests FROM candidates;"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('csv', type=Path)
    parser.add_argument('--year', type=int, required=True)
    parser.add_argument('--remote', action='store_true')
    parser.add_argument('--apply', action='store_true', help='Write the historical data. Default is preview.')
    parser.add_argument('--history-only', action='store_true', help='Import timestamps for previously backfilled counts.')
    args = parser.parse_args()
    try:
        requests = read_requests(args.csv)
    except (OSError, KeyError, ValueError, TypeError, csv.Error):
        parser.exit(1, 'Could not read a valid Twilio Verify CSV. No invitation data was written.\n')

    root = Path(__file__).resolve().parents[1]
    with TemporaryDirectory(prefix='invitation-opens-') as temp:
        result = subprocess.run(
            ['node', 'node_modules/wrangler/bin/wrangler.js', 'd1', 'execute', 'DB',
             '--remote' if args.remote else '--local', '--command', backfill_sql(requests, args.year, args.apply, args.history_only), '--json'],
            cwd=root, env={**os.environ, 'WRANGLER_LOG_PATH': temp}, capture_output=True, text=True,
        )
        if result.returncode:
            parser.exit(1, 'D1 command failed. Check Wrangler authorization and database migrations.\n')
        try:
            rows = json.loads(result.stdout)[0]['results']
        except (ValueError, IndexError, KeyError):
            parser.exit(1, 'Wrangler did not return a D1 result. Check the database before retrying.\n')
    print(json.dumps({'updated': len(rows)} if args.apply else rows[0]))


if __name__ == '__main__':
    main()
