#!/usr/bin/env python3
"""Split the Deschutes County AQS daily CSVs into per-city files.

Reads data/deschutes_daily_<param>_api.csv (which carry a city column) and
writes data/by_city/<city>_daily_<param>.csv. Also splits the hourly PM2.5
file by site if present.
"""

import csv
from collections import defaultdict
from pathlib import Path

DATA = Path(__file__).parent / "data"
OUT = DATA / "by_city"
OUT.mkdir(exist_ok=True)

# AQS site number -> city (from list/sitesByCounty for 41-017)
SITE_CITY = {
    "0001": "bend", "0002": "bend", "0003": "bend", "0113": "bend",
    "0114": "bend", "0115": "bend", "0116": "bend", "0120": "bend",
    "0121": "bend", "0122": "bend", "0123": "bend",
    "0004": "sisters", "0117": "sunriver", "1001": "redmond", "2002": "lapine",
}

counts = defaultdict(int)
for path in sorted(DATA.glob("deschutes_daily_*_api.csv")):
    param = path.stem.split("_")[2]
    writers, files = {}, {}
    with open(path) as f:
        reader = csv.DictReader(f)
        for row in reader:
            city = SITE_CITY.get(row["site_number"], "other")
            if city not in writers:
                fh = open(OUT / f"{city}_daily_{param}.csv", "w", newline="")
                w = csv.DictWriter(fh, fieldnames=reader.fieldnames)
                w.writeheader()
                writers[city], files[city] = w, fh
            writers[city].writerow(row)
            counts[f"{city}_daily_{param}"] += 1
    for fh in files.values():
        fh.close()

hourly = DATA / "deschutes_hourly_pm25.csv"
if hourly.exists():
    writers, files = {}, {}
    with open(hourly) as f:
        reader = csv.DictReader(f)
        for row in reader:
            city = SITE_CITY.get(row["site_number"], "other")
            if city not in writers:
                fh = open(OUT / f"{city}_hourly_pm25.csv", "w", newline="")
                w = csv.DictWriter(fh, fieldnames=reader.fieldnames)
                w.writeheader()
                writers[city], files[city] = w, fh
            writers[city].writerow(row)
            counts[f"{city}_hourly_pm25"] += 1
    for fh in files.values():
        fh.close()

for name in sorted(counts):
    print(f"{name}: {counts[name]} rows")
