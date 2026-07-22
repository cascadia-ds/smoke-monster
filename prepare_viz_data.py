#!/usr/bin/env python3
"""Aggregate data/deschutes_daily_aqi.csv into viz_data.js for smoke_story.html."""

import csv
import json
from collections import defaultdict
from datetime import date
from pathlib import Path

HERE = Path(__file__).parent
rows = list(csv.DictReader(open(HERE / "data" / "deschutes_daily_aqi.csv")))

PARAM_CODES = {"PM2.5": 1, "PM10": 2, "CO": 3, "Ozone": 4, "NO2": 5, "SO2": 6}

daily = []          # [year, day-of-year, aqi, param_code]
byyear = defaultdict(list)
for r in rows:
    y, m, d = (int(x) for x in r["Date"].split("-"))
    doy = date(y, m, d).timetuple().tm_yday
    aqi = int(r["AQI"])
    daily.append([y, doy, aqi, PARAM_CODES.get(r["Defining Parameter"], 0)])
    byyear[y].append((r["Date"], m, aqi))

annual = []
for y in sorted(byyear):
    if y == 2026:  # partial year: heatmap only
        continue
    rs = byyear[y]
    summer = [(dt, aqi) for dt, m, aqi in rs if 6 <= m <= 10]
    mx_date, _, mx = max(rs, key=lambda t: t[2])
    annual.append({
        "y": y,
        "obs": len(rs),
        "sobs": len(summer),
        "s101": sum(1 for _, a in summer if a >= 101),
        "s151": sum(1 for _, a in summer if a >= 151),
        "max": mx,
        "maxd": mx_date,
    })

# Era seasonal profiles: pooled mean AQI per day-of-year, +/-7-day window
ERAS = [
    ("1983–89", 1983, 1989),
    ("1990s", 1990, 1999),
    ("2000s", 2000, 2009),
    ("2010s", 2010, 2019),
    ("2020–26", 2020, 2026),
]
profiles = []
for label, a, b in ERAS:
    bydoy = defaultdict(list)
    n = 0
    for y, doy, aqi, _ in daily:
        if a <= y <= b:
            bydoy[doy].append(aqi)
            n += 1
    vals = []
    for doy in range(1, 366):
        pool = []
        for w in range(doy - 7, doy + 8):
            w = (w - 1) % 365 + 1  # wrap the year boundary
            pool.extend(bydoy.get(w, []))
        vals.append(round(sum(pool) / len(pool), 1) if len(pool) >= 8 else None)
    profiles.append({"label": label, "n": n, "vals": vals})

top10 = sorted(rows, key=lambda r: -int(r["AQI"]))[:10]
top10 = [{"date": r["Date"], "aqi": int(r["AQI"])} for r in top10]

# Extend the daily calendar past the certified AQS record with AirNow's
# preliminary feed (county max daily AQI, matching the AQS county AQI rule).
# Appended AFTER era profiles are computed so those stay certified-data-only.
# Preliminary entries carry a 5th element = 1.
AIRNOW_PARAM = {"PM2.5-24hr": 1, "PM10": 2, "CO-8hr": 3, "OZONE-8HR": 4, "OZONE-1HR": 4}
airnow_path = HERE / "data" / "airnow_deschutes_daily.csv"
last_aqs = max(r["Date"] for r in rows)
if airnow_path.exists():
    bydate = {}
    for r in csv.DictReader(open(airnow_path)):
        if r["date"] <= last_aqs:
            continue
        try:
            aqi = int(r["aqi"])
        except ValueError:
            continue
        if aqi < 0:
            continue
        if r["date"] not in bydate or aqi > bydate[r["date"]][0]:
            bydate[r["date"]] = (aqi, AIRNOW_PARAM.get(r["parameter"], 0))
    for iso, (aqi, param) in sorted(bydate.items()):
        y, m, d = (int(x) for x in iso.split("-"))
        doy = date(y, m, d).timetuple().tm_yday
        daily.append([y, doy, aqi, param, 1])
    print(f"AirNow tail: {len(bydate)} preliminary days appended "
          f"({min(bydate) if bydate else '—'} .. {max(bydate) if bydate else '—'})")

# Peak hour of PM2.5 per day, from hourly samples (both 88101 and 88502).
# Bend sites only — the county hourly file also carries Sisters (0004).
BEND_SITES = {"0113", "0120"}
daily_peak = []
hourly_path = HERE / "data" / "deschutes_hourly_pm25.csv"
if hourly_path.exists():
    peaks = {}  # (year, doy) -> (value, hour)
    for r in csv.DictReader(open(hourly_path)):
        if r["site_number"] not in BEND_SITES:
            continue
        v = float(r["sample_measurement"])
        if v < 0:  # nephelometers can report small negatives in clean air
            v = 0.0
        y, m, d = (int(x) for x in r["date_local"].split("-"))
        doy = date(y, m, d).timetuple().tm_yday
        hour = int(r["time_local"][:2])
        k = (y, doy)
        if k not in peaks or v > peaks[k][0]:
            peaks[k] = (v, hour)
    daily_peak = [[y, doy, round(v, 1), h] for (y, doy), (v, h) in sorted(peaks.items())]

payload = {
    "daily": daily,
    "annual": annual,
    "profiles": profiles,
    "top10": top10,
    "dailyPeak": daily_peak,
    "params": {v: k for k, v in PARAM_CODES.items()},
}
out = HERE / "viz_data.js"
out.write_text("const DATA = " + json.dumps(payload, separators=(",", ":")) + ";\n")
print(f"wrote {out} ({out.stat().st_size/1024:.0f} KB), "
      f"{len(daily)} days, {len(annual)} years, {len(profiles)} era profiles")
