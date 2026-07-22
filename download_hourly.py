#!/usr/bin/env python3
"""Download hourly PM2.5 samples for Deschutes County via the AQS Data API.

Writes data/deschutes_hourly_pm25.csv with 1-hour samples from both PM2.5
parameters (88101 FRM/FEM and 88502 non-FRM). Needs AQS_EMAIL / AQS_KEY
(see .env). Skips years already present in the output (resume-safe).
"""

import csv
import json
import os
import sys
import time
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

API_URL = "https://aqs.epa.gov/data/api"
STATE, COUNTY = "41", "017"
PARAMS = ["88101", "88502"]
START, END = 1999, date.today().year

OUT = Path(__file__).parent / "data" / "deschutes_hourly_pm25.csv"
FIELDS = ["date_local", "time_local", "sample_measurement", "sample_duration",
          "parameter_code", "site_number"]

email, key = os.environ.get("AQS_EMAIL"), os.environ.get("AQS_KEY")
if not (email and key):
    sys.exit("Set AQS_EMAIL and AQS_KEY (source .env)")


def log(msg):
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


done = set()
if OUT.exists():
    with open(OUT) as f:
        for row in csv.DictReader(f):
            done.add((row["parameter_code"], row["date_local"][:4]))

new_file = not OUT.exists()
out = open(OUT, "a", newline="")
writer = csv.DictWriter(out, fieldnames=FIELDS)
if new_file:
    writer.writeheader()

for param in PARAMS:
    for year in range(START, END + 1):
        if (param, str(year)) in done:
            log(f"{param} {year}: already downloaded, skipping")
            continue
        qs = urllib.parse.urlencode({
            "email": email, "key": key, "param": param,
            "bdate": f"{year}0101", "edate": f"{year}1231",
            "state": STATE, "county": COUNTY,
        })
        req = urllib.request.Request(f"{API_URL}/sampleData/byCounty?{qs}",
                                     headers={"User-Agent": "bend-air-quality/1.0"})
        for attempt in range(3):
            try:
                with urllib.request.urlopen(req, timeout=600) as r:
                    data = json.loads(r.read())
                break
            except Exception as e:
                if attempt == 2:
                    log(f"{param} {year}: FAILED: {e}")
                    data = {"Data": []}
                else:
                    log(f"{param} {year}: retry after {e}")
                    time.sleep(10)
        rows = data.get("Data", [])
        kept = 0
        for rec in rows:
            if rec.get("sample_duration") != "1 HOUR":
                continue
            if rec.get("sample_measurement") is None:
                continue
            writer.writerow({k: rec.get(k) for k in FIELDS})
            kept += 1
        out.flush()
        log(f"{param} {year}: {kept} hourly samples (of {len(rows)} records)")
        time.sleep(6)  # API courtesy limit

out.close()
log(f"Done -> {OUT}")
