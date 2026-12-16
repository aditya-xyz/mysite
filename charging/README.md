# 2021 Supercharging Passport

[charging.adityapatil.xyz](https://charging.adityapatil.xyz/) serves a personal
charging passport on the `charging-passport` Cloudflare Worker. The React,
TypeScript, Vite, and MapLibre GL JS app bundles its basemap, glyphs, and data
at build time and requires no backend.

The replay moves quickly through quiet stretches, holds longer on event days,
and pulses the active station pins. It honors the OS reduced-motion setting.
**Export PNG** creates a 2,000 × 1,620 full-year image.

## Build with local data

This repository contains the application source, public basemap, and importer.
The detailed charging dataset, driving summary and reviewed invoice-to-station crosswalk are
local build inputs. Keep `src/data.json` and `scripts/station-crosswalk.json` and `src/driving.json` out
of Git. Copy them from your local passport workspace into this directory to
build the same passport.

With Node.js 22 or newer, run these commands from `charging/`.

```sh
npm ci
npm run dev
npm run build
```

Vite binds to loopback for local development. With Wrangler authenticated to
the Cloudflare account that owns the domain, run `npx wrangler deploy` after
building to publish the static `dist` directory to the Worker.

## Import a Tesla archive

The importer requires macOS PDFKit, Python 3.9 or newer, and the reviewed
local station crosswalk. Download the public
[Supercharge.info station catalog](https://supercharge.info/service/supercharge/allSites)
and save it as JSON. Then run:

```sh
python3 scripts/prepare.py "/path/to/Tesla archive" "/path/to/allSites.json"
```

Invoice IDs deduplicate the charging PDFs. Invoice event dates support the
map, visits, and aggregate costs. UTC CSV start timestamps support the
session, energy, and duration totals. Estimated links compare either UTC or
station-local dates and require a unique match within the importer’s energy
or duration tolerance. Invoice totals and telemetry totals retain their
individual source coverage. Session-level miles added are unavailable.

The raw archive contains account and vehicle identifiers. The importer emits
only the historical charging fields used by the app. Deployments built with
the full dataset expose those charging fields to visitors.

Map data comes from [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/)
and [Supercharge.info](https://supercharge.info/data), with
[OpenMapTiles Open Sans glyphs](https://fonts.openmaptiles.org/).
This design draws on [Tesla’s 2026 Passport](https://www.tesla.com/support/tesla-app/2026-passport).

## Driving and Autopilot mileage

The build also needs Git-ignored `src/driving.json`. Copy it from the local
passport workspace or regenerate it from the original ZIP using Python 3.9+
with `pypdf` installed.

```sh
python3 scripts/driving.py "/path/to/Tesla archive.zip"
```

This importer is specific to the 2021 passport. It uses the August 2020
checkout and April 2021 check-in to interpolate the January 1 odometer,
then interpolates daily mileage through the June and October check-ins.
Starting at October 5 check-in (Buena Park local time converted to UTC),
it adds Safety Score miles by UTC trip start date. Trips overlapping the
earlier odometer interval count only toward the separate Safety Score
summary. Autopilot distance is the difference between total and non-Autopilot
mileage across all available 2021 trips. No extrapolation is applied to it.
The app bundles cumulative daily distances and summary totals. It does not
need the raw service PDFs or individual trip timestamps.

## Offline route visualization

Before development or a production build, `scripts/journeys.mjs` caches the
paths and cumulative miles in Git-ignored `src/journeys.json`. The cache
refreshes when the dataset, road file or generator changes. No station data
is sent to a routing service.

The replay follows invoice order, including on days when exact visit order
is unknown. Consecutive visits at the same station add zero. The estimator
uses the shortest undirected path on the simplified Natural Earth roads,
bridging endpoint gaps under 3 miles and connecting stations to road
segments within 12 miles. It falls back to straight-line distance for
missing connections or paths exceeding 1.65 times the direct distance.
This line is illustrative and independent of the driving mileage counter. The archive contains
neither a recorded driving route nor a measurement of range added.
