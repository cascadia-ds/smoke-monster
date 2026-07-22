#!/usr/bin/env python3
"""Download historical daily air quality data for Bend, Oregon (Deschutes County).

Primary source (no API key needed): EPA pre-generated annual files
    https://aqs.epa.gov/aqsweb/airdata/
Each national annual zip is downloaded, filtered to Deschutes County, OR
(state 41, county 017), and the matching rows are appended to a combined
per-dataset CSV under data/. Zips are deleted after processing, and processed
years are recorded in data/.state.json so reruns only fetch what's missing.

Optional source (finer-grained, requires free signup): EPA AQS Data API
    https://aqs.epa.gov/aqsweb/documents/data_api.html
    Sign up:  python3 download_bend_air_quality.py --signup you@example.com
    Then set AQS_EMAIL / AQS_KEY env vars and pass --api to pull daily data
    by county directly (smaller downloads, same underlying database).

Usage:
    python3 download_bend_air_quality.py                 # bulk files, 1980-present
    python3 download_bend_air_quality.py --start 1985
    python3 download_bend_air_quality.py --datasets aqi,88101
    python3 download_bend_air_quality.py --api           # use AQS API instead
"""

import argparse
import csv
import io
import json
import os
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from datetime import date
from pathlib import Path

BASE_URL = "https://aqs.epa.gov/aqsweb/airdata"
API_URL = "https://aqs.epa.gov/data/api"

STATE_CODE = "41"       # Oregon
COUNTY_CODE = "017"     # Deschutes (Bend)

DATA_DIR = Path(__file__).parent / "data"
STATE_FILE = DATA_DIR / ".state.json"

# dataset key -> (zip filename pattern, human label)
DATASETS = {
    "aqi":   ("daily_aqi_by_county_{year}.zip", "Daily AQI by county"),
    "88101": ("daily_88101_{year}.zip", "PM2.5 FRM/FEM (ug/m3)"),
    "88502": ("daily_88502_{year}.zip", "PM2.5 non-FRM/FEM (ug/m3)"),
    "81102": ("daily_81102_{year}.zip", "PM10 (ug/m3)"),
    "44201": ("daily_44201_{year}.zip", "Ozone (ppm)"),
    "42101": ("daily_42101_{year}.zip", "Carbon monoxide (ppm)"),
    "TEMP":  ("daily_TEMP_{year}.zip", "Temperature (deg F)"),
}
DEFAULT_DATASETS = ["aqi", "88101", "88502", "81102", "44201", "42101"]

UA = {"User-Agent": "bend-air-quality-downloader/1.0 (personal research)"}


def log(msg):
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def load_state():
    if STATE_FILE.exists():
        return json.loads(STATE_FILE.read_text())
    return {"done": {}}


def save_state(state):
    STATE_FILE.write_text(json.dumps(state, indent=2))


def _code(value):
    value = value.strip().strip('"')
    return str(int(value)) if value.isdigit() else value


def matches_deschutes(row, header_idx):
    """Row belongs to Deschutes County, OR — works for both file layouts."""
    if "State Code" in header_idx and "County Code" in header_idx:
        return (_code(row[header_idx["State Code"]]) == str(int(STATE_CODE))
                and _code(row[header_idx["County Code"]]) == str(int(COUNTY_CODE)))
    if "State Name" in header_idx:  # older daily AQI by county layout
        return (row[header_idx["State Name"]] == "Oregon"
                and row[header_idx["county Name"]] == "Deschutes")
    return False


def process_year(key, year, out_path, state):
    pattern, label = DATASETS[key]
    fname = pattern.format(year=year)
    url = f"{BASE_URL}/{fname}"

    req = urllib.request.Request(url, headers=UA)
    try:
        with urllib.request.urlopen(req, timeout=300) as resp, \
                tempfile.NamedTemporaryFile(suffix=".zip", delete=False) as tmp:
            tmp_path = tmp.name
            while True:
                chunk = resp.read(1 << 20)
                if not chunk:
                    break
                tmp.write(chunk)
    except urllib.error.HTTPError as e:
        if e.code == 404:
            log(f"  {fname}: not published (404), skipping")
            state["done"].setdefault(key, []).append(year)
            return 0
        raise

    kept = 0
    try:
        with zipfile.ZipFile(tmp_path) as zf:
            member = zf.namelist()[0]
            with zf.open(member) as raw:
                reader = csv.reader(io.TextIOWrapper(raw, encoding="utf-8-sig"))
                header = next(reader)
                header_idx = {h: i for i, h in enumerate(header)}

                write_header = not out_path.exists()
                with open(out_path, "a", newline="") as out:
                    writer = csv.writer(out)
                    if write_header:
                        writer.writerow(header)
                    for row in reader:
                        if matches_deschutes(row, header_idx):
                            writer.writerow(row)
                            kept += 1
    finally:
        os.unlink(tmp_path)

    log(f"  {fname}: kept {kept} Deschutes County rows")
    state["done"].setdefault(key, []).append(year)
    return kept


def run_bulk(datasets, start, end):
    DATA_DIR.mkdir(exist_ok=True)
    state = load_state()
    grand_total = 0

    for key in datasets:
        _, label = DATASETS[key]
        out_path = DATA_DIR / f"deschutes_daily_{key}.csv"
        log(f"=== {label} ({key}) -> {out_path.name} ===")
        for year in range(start, end + 1):
            if year in state["done"].get(key, []):
                continue
            for attempt in range(3):
                try:
                    grand_total += process_year(key, year, out_path, state)
                    break
                except Exception as e:
                    if attempt == 2:
                        log(f"  {key} {year}: FAILED after 3 attempts: {e}")
                    else:
                        log(f"  {key} {year}: retry after error: {e}")
                        time.sleep(5 * (attempt + 1))
            save_state(state)

    log(f"Done. {grand_total} new rows total. Output in {DATA_DIR}/")


# ---------------------------------------------------------------- AQS API ---

def api_signup(email):
    url = f"{API_URL}/signup?email={urllib.parse.quote(email)}"
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA)) as r:
        print(r.read().decode())
    print(f"A verification email with your API key was sent to {email}.")
    print("Then: export AQS_EMAIL=... AQS_KEY=... and rerun with --api")


def api_get(endpoint, params):
    qs = urllib.parse.urlencode(params)
    req = urllib.request.Request(f"{API_URL}/{endpoint}?{qs}", headers=UA)
    with urllib.request.urlopen(req, timeout=300) as r:
        return json.loads(r.read().decode())


def run_api(datasets, start, end):
    email, key = os.environ.get("AQS_EMAIL"), os.environ.get("AQS_KEY")
    if not (email and key):
        sys.exit("Set AQS_EMAIL and AQS_KEY env vars (see --signup), or omit --api.")

    DATA_DIR.mkdir(exist_ok=True)
    params = [k for k in datasets if k != "aqi" and k != "TEMP"]
    for param in params:
        out_path = DATA_DIR / f"deschutes_daily_{param}_api.csv"
        writer = None
        out = open(out_path, "w", newline="")
        log(f"=== AQS API dailyData/byCounty param {param} -> {out_path.name} ===")
        for year in range(start, end + 1):
            data = api_get("dailyData/byCounty", {
                "email": email, "key": key, "param": param,
                "bdate": f"{year}0101", "edate": f"{year}1231",
                "state": STATE_CODE, "county": COUNTY_CODE,
            })
            rows = data.get("Data", [])
            for rec in rows:
                if writer is None:
                    writer = csv.DictWriter(out, fieldnames=list(rec.keys()))
                    writer.writeheader()
                writer.writerow(rec)
            log(f"  {param} {year}: {len(rows)} rows")
            time.sleep(6)  # API courtesy limit: <=10 requests/min
        out.close()
    log("API pull complete.")


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--start", type=int, default=1980)
    ap.add_argument("--end", type=int, default=date.today().year)
    ap.add_argument("--datasets", default=",".join(DEFAULT_DATASETS),
                    help=f"comma-separated keys from: {', '.join(DATASETS)}")
    ap.add_argument("--api", action="store_true",
                    help="use the AQS Data API instead of bulk files")
    ap.add_argument("--signup", metavar="EMAIL",
                    help="register EMAIL for an AQS API key and exit")
    args = ap.parse_args()

    if args.signup:
        api_signup(args.signup)
        return

    datasets = [d.strip() for d in args.datasets.split(",") if d.strip()]
    unknown = [d for d in datasets if d not in DATASETS]
    if unknown:
        sys.exit(f"Unknown dataset keys: {unknown}. Valid: {list(DATASETS)}")

    if args.api:
        run_api(datasets, args.start, args.end)
    else:
        run_bulk(datasets, args.start, args.end)


if __name__ == "__main__":
    main()
