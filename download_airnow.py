#!/usr/bin/env python3
"""Download AirNow daily summaries for all Deschutes County, OR sites.

Oregon DEQ's newer nephelometers (Redmond High School, La Pine, Sunriver,
and several Bend school sites) report to the real-time AirNow network but
were never submitted to EPA's AQS archive — AirNow's public daily files are
the only downloadable history for them.

Source: https://files.airnowtech.org/airnow/YYYY/YYYYMMDD/daily_data_v2.dat
(pipe-delimited, one file per day, all North American sites). Values are
preliminary/unvalidated by definition. Coverage: Redmond from Oct 2019;
La Pine Jul 2020; Sunriver + Bend schools late 2020/2021.

Output: data/airnow_deschutes_daily.csv (resume-safe via data/.airnow_state.json)
"""

import csv
import json
import time
import urllib.error
import urllib.request
from datetime import date, timedelta
from pathlib import Path

START = date(2019, 10, 1)
END = date.today() - timedelta(days=1)

HERE = Path(__file__).parent
OUT = HERE / "data" / "airnow_deschutes_daily.csv"
STATE_FILE = HERE / "data" / ".airnow_state.json"

FIELDS = ["date", "aqsid", "site", "parameter", "units", "value",
          "avg_hours", "agency", "aqi", "aqi_category", "lat", "lon"]


def log(msg):
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def is_deschutes(aqsid):
    core = aqsid[3:] if len(aqsid) == 12 and aqsid.startswith("840") else aqsid
    return core.startswith("41017")


state = json.loads(STATE_FILE.read_text()) if STATE_FILE.exists() else {"done": []}
done = set(state["done"])

new_file = not OUT.exists()
out = open(OUT, "a", newline="")
writer = csv.writer(out)
if new_file:
    writer.writerow(FIELDS)

d, kept_total, fetched = START, 0, 0
while d <= END:
    key = d.isoformat()
    if key in done:
        d += timedelta(days=1)
        continue
    url = f"https://files.airnowtech.org/airnow/{d.year}/{d:%Y%m%d}/daily_data_v2.dat"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "bend-air-quality/1.0"})
        with urllib.request.urlopen(req, timeout=120) as r:
            body = r.read().decode("utf-8", "replace")
        for line in body.splitlines():
            f = line.split("|")
            if len(f) < 12 or not is_deschutes(f[1]):
                continue
            mm, dd, yy = f[0].split("/")
            iso = f"20{yy}-{mm}-{dd}"
            writer.writerow([iso] + f[1:12])
            kept_total += 1
        done.add(key)
    except urllib.error.HTTPError as e:
        if e.code == 404:
            done.add(key)  # file never published for that day
        else:
            log(f"{key}: HTTP {e.code}, will retry on next run")
    except Exception as e:
        log(f"{key}: {e}, will retry on next run")

    fetched += 1
    if fetched % 100 == 0:
        out.flush()
        STATE_FILE.write_text(json.dumps({"done": sorted(done)}))
        log(f"{key}: {fetched} files fetched, {kept_total} Deschutes rows so far")
    time.sleep(0.2)
    d += timedelta(days=1)

out.close()
STATE_FILE.write_text(json.dumps({"done": sorted(done)}))
log(f"Done. {kept_total} rows appended -> {OUT}")
