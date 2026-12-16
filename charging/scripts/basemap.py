"""Trim Natural Earth GeoJSON into a small local basemap."""
from pathlib import Path
import json
import sys

source = Path(sys.argv[1])
destination = Path(__file__).resolve().parents[1] / 'public'

def features(name):
    return json.loads((source / (name+'.json')).read_text())['features']

def save(name, values):
    for value in values:
        value['properties'] = value['properties'] if name == 'cities' else {}
        for key in list(value):
            if key not in ('type', 'properties', 'geometry'):
                del value[key]
    (destination/(name+'.geojson')).write_text(json.dumps(dict(type='FeatureCollection', features=values),separators=(',', ':')))

countries = ('USA', 'CAN', 'MEX')
save('land', [f for f in features('countries') if f['properties']['ADM0_A3'] in countries])
save('borders', [f for f in features('borders') if f['properties']['ADM0_A3'] in countries])
cities = []
for feature in features('cities'):
    p = feature['properties']
    if p['iso_a2'] in ('US','CA','MX') and -129 < p['longitude'] < -87 and 25 < p['latitude'] < 53 and p['pop_max'] >= 85000:
        feature['properties'] = dict(name=p['nameascii'], pop=p['pop_max'])
        cities.append(feature)
save('cities',cities)
roads = []
for f in features('roads'):
    p = f['properties']
    if p['sov_a3'] not in countries or p['type'] not in ('Major Highway','Primary Road') and not p['expressway']:
        continue
    geometry = f['geometry']
    lines = geometry['coordinates'] if geometry['type'] == 'MultiLineString' else [geometry['coordinates']]
    if any(-132 < point[0] < -87 and 24 < point[1] < 54 for line in lines for point in line):
        roads.append(f)
save('roads', roads)
