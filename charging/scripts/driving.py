"""Produce 2021 mileage totals locally, without exporting trip records or VINs."""
import csv
import io
import json
import re
import sys
from collections import defaultdict
from datetime import date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from zipfile import ZipFile
from zoneinfo import ZoneInfo

from pypdf import PdfReader

ROOT = Path(__file__).resolve().parents[1]
YEAR_START = date(2021, 1, 1)


def service(archive, day, outgoing=False):
    path = next(n for n in archive.namelist()
                if n.endswith(f'/Service History/{day}.pdf') and not n.startswith('__MACOSX/'))
    text = PdfReader(io.BytesIO(archive.read(path))).pages[0].extract_text()
    section = text.split('Odometer Out')[1].split('Ready Date')[0]
    values = re.findall(r'([0-9,]+)\s+Miles', section)
    miles = int(values[int(outgoing)].replace(',', ''))
    return date.fromisoformat(day), miles, text


def calculate(archive):
    # The prior visit ended at 4,488 miles. Use check-in mileage for 2021.
    readings = [service(archive, '2020-08-04', outgoing=True)]
    readings += [service(archive, day) for day in ('2021-04-26', '2021-06-10', '2021-10-05')]
    last, odometer, text = readings[-1]
    # The final 2021 service was in Buena Park, California. The first trip
    # that day started after check-in but before the invoice's ready time.
    received = re.search(r'05-Oct-2021 (\d\d:\d\d:\d\d)', text)[1]
    local = datetime.fromisoformat(f'{last}T{received}').replace(tzinfo=ZoneInfo('America/Los_Angeles'))
    cutoff = local.astimezone(ZoneInfo('UTC')).replace(tzinfo=None)

    path = next(n for n in archive.namelist() if n.endswith('/Safety Score/Safety Score Data.csv'))
    rows = csv.reader(io.StringIO(archive.read(path).decode('utf-8-sig')))
    header = next(row for row in rows if row and row[0] == 'Start time of trip (UTC)')
    total = header.index('Miles driven on the trip')
    manual = header.index('Miles driven on the trip while not using Autopilot')
    trips = {}
    after = defaultdict(Decimal)
    for row in rows:
        if not row:
            continue
        start = datetime.fromisoformat(row[0].strip('="'))
        if start.year != 2021:
            continue
        distance, off = Decimal(row[total]), Decimal(row[manual])
        if start in trips or not 0 <= off <= distance:
            raise ValueError('Duplicate or invalid Safety Score trip')
        trips[start] = (distance, distance - off)
        if start >= cutoff:
            after[start.date()] += distance
    if not min(trips) <= cutoff <= max(trips):
        raise ValueError('Trip history must cover the last odometer reading')

    def interpolate(day):
        for (a, low, _), (b, high, _) in zip(readings, readings[1:]):
            if a <= day <= b:
                return low + (high-low) * (day-a) / (b-a)
        raise ValueError('No bracketing service readings')

    baseline = interpolate(YEAR_START)
    cumulative = []
    driven = Decimal(0)
    for i in range(365):
        day = YEAR_START + timedelta(days=i)
        if day < last:
            end = interpolate(day + timedelta(days=1))
        else:
            driven += after[day]
            end = odometer + float(driven)
        cumulative.append(round(end-baseline, 2))
    return dict(cumulative=cumulative, trips=len(trips),
                first=min(trips).date().isoformat(), last=max(trips).date().isoformat(),
                tripMiles=float(sum(t[0] for t in trips.values())),
                autopilot=float(sum(t[1] for t in trips.values())),
                postService=float(driven))


if __name__ == '__main__':
    with ZipFile(sys.argv[1]) as archive:
        result = calculate(archive)
    (ROOT/'src/driving.json').write_text(json.dumps(result))
    print('Estimated miles:', result.pop('cumulative')[-1], result)
