"""Bounded authenticated workspace acceptance. Uses external test credentials.
The report records status, timing, structure, and content-free route counters.
It never records session tokens, response data, SQL, or credentials.
"""
import argparse
import concurrent.futures
import datetime
import json
import math
import re
import time
import urllib.error
import urllib.request
from pathlib import Path

ROUTES = (
    "/api/v1/workspace",
    "/api/v1/auth/me/",
    "/api/v1/auth/pro-features/",
    "/api/v1/notifications/?limit=1",
)
PROXY_USER_AGENT = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) "
    "AppleWebKit/605.1.15 Version/18.2 Mobile/15E148 Safari/604.1"
)
METRIC_LINE = re.compile(
    r'^thatcampus_api_database_(requests|queries|query_seconds|query_failures)_total'
    r'\{route="([^"]+)",method="GET"\}\s+([0-9.eE+-]+)$'
)


class RefuseRedirect(urllib.request.HTTPRedirectHandler):
    """Never forward a credentialed probe to a redirect destination."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def request(origin, path, token=None, payload=None):
    headers = {"User-Agent": PROXY_USER_AGENT, "Accept": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    data = None
    if payload is not None:
        data = json.dumps(payload).encode()
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(origin + path, data=data, headers=headers)
    started = time.monotonic()
    try:
        with urllib.request.build_opener(RefuseRedirect()).open(req, timeout=40) as response:
            status, raw = response.status, response.read()
    except urllib.error.HTTPError as error:
        status, raw = error.code, None
    except (OSError, ValueError, urllib.error.URLError):
        status, raw = 0, None
    return status, raw, round((time.monotonic() - started) * 1000)


def timestamp():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True, help="Exact HTTPS application origin")
    parser.add_argument("--credentials", required=True, type=Path,
                        help="Private JSON containing named roles with identifier, password, optional school_id")
    parser.add_argument("--metrics-secret", required=True, type=Path,
                        help="Private JSON containing metricsToken")
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--waves", default=8, type=int, choices=range(1, 9))
    parser.add_argument("--concurrency", default=4, type=int, choices=range(1, 9))
    parser.add_argument("--interval", default=30, type=int, choices=range(15, 61))
    args = parser.parse_args()
    if not re.fullmatch(r"https://[a-zA-Z0-9.-]+(?::\d+)?", args.origin):
        parser.error("Use an exact HTTPS origin, without a path or credentials.")
    credentials = json.loads(args.credentials.read_text())
    metric_token = json.loads(args.metrics_secret.read_text())["metricsToken"]
    if not 1 <= len(credentials) <= 2:
        parser.error("Use one or two designated acceptance accounts.")
    report = {
        "origin": args.origin, "startedAt": timestamp(), "maxConcurrent": args.concurrency,
        "waveCount": args.waves, "intervalSeconds": args.interval,
        "measurements": [], "routeMetrics": [], "status": "failed",
    }
    tokens = {}

    def metrics(label):
        status, raw, _ = request(args.origin, "/metrics", metric_token)
        if status != 200:
            raise RuntimeError("Metrics unavailable")
        values = {}
        for line in raw.decode().splitlines():
            match = METRIC_LINE.match(line)
            if match:
                name, route, value = match.groups()
                values.setdefault(route, {})[name] = float(value)
        report["routeMetrics"].append({"label": label, "routes": values})
        return values

    def measure(job):
        role, path, wave = job
        status, raw, ms = request(args.origin, path, tokens[role])
        shape = False
        if status == 200:
            try:
                obj = json.loads(raw)
                shape = isinstance(obj, (dict, list))
                if path == ROUTES[0]:
                    shape = isinstance(obj, dict) and all(key in obj for key in ("today", "work", "areas"))
            except (TypeError, ValueError):
                shape = False
        return {"role": role, "path": path, "wave": wave, "status": status, "ms": ms, "shape": shape}

    try:
        for role, account in credentials.items():
            status, raw, _ = request(args.origin, "/api/v1/auth/native/login/", payload={
                "identifier": account["identifier"], "password": account["password"],
            })
            if status != 200:
                raise RuntimeError(f"Login failed for {role}, HTTP {status}")
            user = json.loads(raw)
            tokens[role] = user["access_token"]
            if not user["user"].get("active_school_id"):
                status, _, _ = request(args.origin, "/api/v1/auth/active-school/", tokens[role],
                                       {"school_id": account["school_id"]})
                if status != 200:
                    raise RuntimeError(f"School selection failed for {role}, HTTP {status}")
        metrics("before")
        for role in tokens:
            for path in ROUTES:
                before = metrics(f"before {role} {path}")
                measurement = measure((role, path, 0))
                after = metrics(f"after {role} {path}")
                route = path.split("?")[0].rstrip("/")
                matches = [key for key in after if key.rstrip("/") == route]
                if len(matches) != 1:
                    raise RuntimeError(f"Missing unique route telemetry for {route}")
                key = matches[0]
                measurement["routeDelta"] = {
                    name: value - before.get(key, {}).get(name, 0)
                    for name, value in after[key].items()
                }
                report["measurements"].append(measurement)
                print(measurement, flush=True)
        for wave in range(1, args.waves + 1):
            jobs = [(role, path, wave) for path in ROUTES for role in tokens]
            with concurrent.futures.ThreadPoolExecutor(max_workers=args.concurrency) as pool:
                measurements = list(pool.map(measure, jobs))
            report["measurements"].extend(measurements)
            print(f"wave {wave}", [(item["status"], item["ms"]) for item in measurements], flush=True)
            if wave != args.waves:
                time.sleep(args.interval)
        metrics("after")
        measured = [item for item in report["measurements"] if item["wave"] > 0]
        timings = sorted(item["ms"] for item in measured)
        p95 = timings[math.ceil(len(timings) * 0.95) - 1]
        failures = sum(item["status"] != 200 or not item["shape"] for item in report["measurements"])
        route_failures = sum(
            item["routeDelta"].get("requests", 0) < 1
            or item["routeDelta"].get("queries", 0) < 1
            or item["routeDelta"].get("query_failures", 0) > 0
            for item in report["measurements"] if item["wave"] == 0
        )
        report["summary"] = {
            "wavesRequests": len(timings), "p95Ms": p95, "maxMs": max(timings),
            "failures": failures, "routeTelemetryFailures": route_failures,
            "acceptanceCriteria": {"maxP95Ms": 5000, "maxIndividualMs": 10000, "maxFailures": 0},
        }
        if not failures and not route_failures and p95 <= 5000 and max(timings) <= 10000:
            report["status"] = "passed"
    except (RuntimeError, KeyError, ValueError, TypeError) as error:
        # Do not copy exception values from arbitrary response data.
        report["failure"] = str(error) if isinstance(error, RuntimeError) else type(error).__name__
    finally:
        report["logout"] = {
            role: request(args.origin, "/api/v1/auth/native/logout/", token, {})[0]
            for role, token in tokens.items()
        }
        if any(status != 204 for status in report["logout"].values()):
            report["status"] = "failed"
        report["finishedAt"] = timestamp()
        args.output.write_text(json.dumps(report, indent=2) + "\n")
        print(report["status"], report.get("summary"), flush=True)
    return 0 if report["status"] == "passed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
