"""Build the minimized 2021 app dataset from the archive and public references."""
import argparse
import csv
from collections import defaultdict
from datetime import datetime
from decimal import Decimal
import json
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
import unicodedata
from zoneinfo import ZoneInfo
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
YEAR = '2021'
DATE = r'(?:\d{4}/\d{2}/\d{2}|\d{2}/[A-Za-z]{3}/\d{4})'
AMOUNTS = r'[\d.]+\s+(\d+(?:\.\d+)?)\s*(?:kwh\s*)?[\d.]+\s+[\d.]+'
ZONE = {'WA': 'Los_Angeles', 'OR': 'Los_Angeles', 'CA': 'Los_Angeles',
        'NV': 'Los_Angeles', 'CO': 'Denver', 'NM': 'Denver', 'UT': 'Denver',
        'ID': 'Los_Angeles', 'AZ': 'Phoenix', 'TX': 'Chicago'}

def iso(raw):
    return datetime.strptime(raw, '%Y/%m/%d' if raw[:4].isdigit() else '%d/%b/%Y').date().isoformat()

def require(pattern, value):
    match = re.search(pattern, value, re.I | re.M)
    if not match:
        raise ValueError(f'Missing pattern {pattern}')
    return match[1]

def pdfs(archive):
    folder = archive / 'Invoices'
    with TemporaryDirectory() as scratch:
        paths = list(folder.rglob('*.pdf'))
        for index, zipped in enumerate(sorted(folder.rglob('*.zip'))):
            with ZipFile(zipped) as z:
                for entry in z.infolist():
                    if entry.filename.startswith('__MACOSX/') or not entry.filename.lower().endswith('.pdf'):
                        continue
                    path = Path(scratch) / str(index) / str(len(paths)) / Path(entry.filename).name
                    path.parent.mkdir(parents=True)
                    path.write_bytes(z.read(entry))
                    paths.append(path)
        docs = {}
        for start in range(0, len(paths), 40):
            batch = paths[start:start+40]
            raw = subprocess.check_output(['osascript', '-l', 'JavaScript', str(ROOT/'scripts/extract.js'), *map(str,batch)], text=True)
            for row in map(json.loads, raw.splitlines()):
                body = unicodedata.normalize('NFKC', row['text'])
                number = require(r'^Invoice Number\s+(\w+)', body)
                if number in docs and body != docs[number]:
                    raise ValueError('Conflicting text for the same invoice ID')
                docs[number] = body
    return docs, len(paths)

def invoices(docs):
    records = []
    premium = 0
    for number, body in docs.items():
        billed = iso(require(r'^Invoice date\s+('+DATE+')', body))
        if 'charging location\n' not in body.lower():
            if billed.startswith(YEAR) and 'premium connectivity' in body.lower():
                premium += 1
            continue
        event = {iso(x) for x in re.findall(r'^('+DATE+r')\s+(?:Charging|Supercharging|Energy fee)', body, re.M | re.I)}
        if len(event) != 1:
            raise ValueError('Missing or multiple event dates')
        date = event.pop()
        if not date.startswith(YEAR):
            continue
        address = require(r'^Charging Location\n([\s\S]+?)\nUS(?:\n|$)', body).strip()
        minutes = None
        kwh = None
        if re.search(r'fee - (?:High|Low)', body, re.I):
            tokens = re.findall(r'(?:power \(min\)|(?:^|\n))\s*'+AMOUNTS+r'\s*$', body.split('Subtotal')[0], re.I | re.M)
            minutes = sum(map(float, tokens))
            assert minutes > 0
        else:
            kwh = float(require(r'Supercharging fee\s*(?:\(kwh\))?\s*'+AMOUNTS, body))
        cents = int(Decimal(require(r'Total Amount \(USD\)\s+([\d.]+)',body))*100)
        records.append(dict(number=number,date=date,billed=billed,address=address,kwh=kwh,minutes=minutes,cents=cents))
    return sorted(records,key=lambda a:(a['date'], a['number'])), premium

WORDS = dict(street='st', road='rd', drive='dr', boulevard='blvd', avenue='ave',
             north='n', south='s', east='e', west='w', highway='hwy')

def tokens(value):
    return {WORDS.get(w,w) for w in re.findall(r'[a-z]+|\d+', value.lower())}

def ranked(address, catalog):
    lines = address.splitlines()
    raw = tokens(address)
    candidates = []
    for s in catalog:
        a = s['address']
        if not a.get('city') or not a.get('street'):
            continue
        city, street, name = tokens(a['city']),tokens(a['street']),tokens(s['name'])
        if (not city <= raw or a['state'].lower() not in raw) and not ('marshall' in raw and s['id']==2309):
            continue
        overlap = raw & street
        if not any(len(w)>2 and w.isalpha() for w in overlap):
            continue
        score = 8*len(overlap) - 2*len(street-raw) + 3*len(name & tokens(lines[0]))
        candidates.append((score,s))
    return sorted(candidates,key=lambda x:-x[0])

def read_csv(archive):
    with (archive/'Charging Data/Charging Data.csv').open(newline='',encoding='utf-8-sig') as f:
        rows = list(csv.DictReader(f))
    current = [a for a in rows if a['Charge Start Time (UTC)'].startswith(YEAR)]
    return [dict(start=a['Charge Start Time (UTC)'].replace(' ','T')+'Z',
                 end=a['Charge End Time (UTC)'].replace(' ','T')+'Z',
                 seconds=int(a['Charge Duration (s)']), wh=int(Decimal(a['Energy Added (kWh)'])*1000))
            for a in current if a['Charger Type']=='Supercharger'],len(current)

def build(records, telemetry, catalog, audit):
    crosswalk = json.loads((ROOT/'scripts/station-crosswalk.json').read_text())
    lookup = {s['id']:s for s in catalog}
    stations = {}
    candidates = defaultdict(list)
    reverse = defaultdict(list)
    for idx, record in enumerate(records):
        site = lookup[crosswalk[record['address']]]
        address = site['address']
        state = address['state']
        zone = ZoneInfo('America/' + ('Denver' if site['id']==1022 else ZONE[state]))
        assert not site.get('dateOpened') or site['dateOpened'] <= record['date'], site['name']
        stations[site['id']] = dict(id=site['id'],name=site['name'],state=state,
            address=f"{address['street']}, {address['city']}, {state} {address['zip']}",
            coordinates=[site['gps']['longitude'], site['gps']['latitude']],
            source=f"https://supercharge.info/map?siteID={site['id']}")
        record['station'] = site['id']
        for ti, session in enumerate(telemetry):
            start, end = (datetime.fromisoformat(session[k].replace('Z','+00:00')) for k in ('start','end'))
            dates = {stamp.date().isoformat() for value in (start,end) for stamp in (value,value.astimezone(zone))}
            if record['date'] not in dates:
                continue
            if record['kwh'] is not None:
                consistent = abs(record['kwh'] - session['wh']/1000) <= 1.0
            else:
                consistent = abs(record['minutes'] - session['seconds']/60) <= 2.0
            if consistent:
                candidates[idx].append(ti)
                reverse[ti].append(idx)
    for idx, record in enumerate(records):
        possible = candidates[idx]
        record['match'] = possible[0] if len(possible)==1 and len(reverse[possible[0]])==1 else None
        record['candidateCount'] = len(possible)
        del record['number']
    def write(path, value):
        path.write_text(json.dumps(value, separators=(',',':'), ensure_ascii=True)+'\n')
    write(ROOT/'src/data.json', dict(stations=list(stations.values()), telemetry=telemetry, invoices=records,audit=audit))
    print('Audit',audit)
    print('Invoices, stations, tentative links, no candidate, ambiguous',
          len(records), len(stations), sum(r['match'] is not None for r in records),
          sum(not r['candidateCount'] for r in records),
          sum(r['candidateCount'] and r['match'] is None for r in records))
    print('Invoice cost, billed kWh, billed minutes, minute-based invoices',
          sum(r['cents'] for r in records), sum(r['kwh'] or 0 for r in records),
          sum(r['minutes'] or 0 for r in records),sum(r['minutes'] is not None for r in records))
    print('Telemetry rows, Wh, seconds',len(telemetry),sum(r['wh'] for r in telemetry),sum(r['seconds'] for r in telemetry))

def main():
    p = argparse.ArgumentParser()
    p.add_argument('archive',type=Path)
    p.add_argument('catalog',type=Path)
    p.add_argument('--candidates',action='store_true')
    args=p.parse_args()
    docs, copies = pdfs(args.archive)
    records, premium = invoices(docs)
    csv_rows, year_rows = read_csv(args.archive)
    catalog = [s for s in json.loads(args.catalog.read_text()) if s['address'].get('country')=='USA'
               and (s.get('dateOpened') or '0000')[:4] <= YEAR]
    if args.candidates:
        for addr in sorted({r['address'] for r in records}):
            best=ranked(addr,catalog)[:3]
            print(addr.replace('\n',' | '),'=>',[(score,s['id'],s['name'],s['address']['street']) for score,s in best])
        return
    build(records, csv_rows, catalog, dict(pdfCopies=copies, distinctInvoices=len(docs), premium=premium, csvYearRows=year_rows))

if __name__=='__main__':
    main()
