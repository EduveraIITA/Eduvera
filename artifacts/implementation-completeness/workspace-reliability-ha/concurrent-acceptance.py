"""Bounded customer API acceptance, with explicit optional Cloud SQL failover drill.
Only designated synthetic accounts. No credentials or response bodies in evidence.
"""
import argparse
import concurrent.futures
import datetime
import json
import math
import re
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path

USER_AGENT = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 Version/18.2 Mobile/15E148 Safari/604.1"
READS = (
    "/api/v1/workspace",
    "/api/v1/workspace?view=navigation",
    "/api/v1/auth/me/",
    "/api/v1/auth/pro-features/",
    "/api/v1/notifications/?limit=1",
)
METRIC = re.compile(r'^thatcampus_api_database_(requests|queries|query_seconds|query_failures)_total\{route="([^"]+)",method="GET"\}\s+([0-9.eE+-]+)$')


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def timestamp():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def request(origin, path, token=None, payload=None, timeout=30):
    headers = {"Accept": "application/json", "User-Agent": USER_AGENT}
    if token:
        headers["Authorization"] = "Bearer " + token
    data = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload).encode()
    started = time.monotonic()
    try:
        with urllib.request.build_opener(NoRedirect()).open(
            urllib.request.Request(origin + path, headers=headers, data=data), timeout=timeout
        ) as response:
            return response.status, response.read(), round((time.monotonic() - started) * 1000)
    except urllib.error.HTTPError as error:
        return error.code, None, round((time.monotonic() - started) * 1000)
    except (OSError, ValueError):
        return 0, None, round((time.monotonic() - started) * 1000)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True)
    parser.add_argument("--credentials", required=True, type=Path)
    parser.add_argument("--metrics-secret", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--mode", choices=["load", "failover"], required=True)
    parser.add_argument("--waves", type=int, default=3, choices=range(1, 5))
    args = parser.parse_args()
    if args.origin != "https://app2.thatcampus.com":
        parser.error("The recorded drill targets only the approved customer origin.")
    accounts = json.loads(args.credentials.read_text())
    if set(accounts) != {"director", "faculty"}:
        parser.error("Use only the two approved synthetic acceptance identities.")
    secret = json.loads(args.metrics_secret.read_text())["metricsToken"]
    tokens = {}
    expected_context = {}
    report = {"origin": args.origin, "mode": args.mode, "startedAt": timestamp(),
              "status": "failed", "measurements": [], "routeMetrics": [], "phases": []}

    def metric(label):
        status, raw, _ = request(args.origin, "/metrics", secret)
        if status != 200:
            raise RuntimeError("Protected metrics unavailable")
        values = {}
        for line in raw.decode().splitlines():
            match = METRIC.match(line)
            if match:
                name, path, value = match.groups()
                if path.rstrip("/") in {r.split("?")[0].rstrip("/") for r in READS}:
                    values.setdefault(path, {})[name] = float(value)
        report["routeMetrics"].append({"label": label, "values": values})
        return values

    def measure(job):
        session, path, phase, wave = job
        status, raw, ms = request(args.origin, path, tokens.get(session), timeout=30)
        shape = False
        if status == 200:
            try:
                data = json.loads(raw)
                shape = isinstance(data, (dict, list))
                if path.startswith("/api/v1/workspace"):
                    shape = isinstance(data, dict) and all(k in data for k in ("today", "work", "areas", "context"))
                    expected = expected_context.get(session, {})
                    shape = shape and data["context"].get("actor_user_id") == expected.get("actor") and data["context"].get("institution_id") == expected.get("school")
                    if path.endswith("view=navigation"):
                        shape = shape and data["today"].get("agenda_included") is False
                if path == "/readyz":
                    shape = data.get("status") == "ready"
            except (ValueError, TypeError):
                pass
        return {"role": session.split("-")[0], "session": session, "path": path,
                "phase": phase, "wave": wave, "status": status, "ms": ms, "shape": shape, "at": timestamp()}

    def batch(jobs, workers):
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
            result = list(pool.map(measure, jobs))
        report["measurements"].extend(result)
        return result

    try:
        # Four simultaneous application sessions, with two separate authenticated
        # clients per role. Each produces the same four reads as application boot.
        for role, account in accounts.items():
            for index in range(2 if args.mode == "load" else 1):
                name = f"{role}-{index + 1}"
                status, raw, _ = request(args.origin, "/api/v1/auth/native/login/", payload={
                    "identifier": account["identifier"], "password": account["password"]})
                if status != 200:
                    raise RuntimeError(f"Login failed for {name}: HTTP {status}")
                data = json.loads(raw)
                tokens[name] = data["access_token"]
                expected_context[name] = {"actor": data["user"]["id"], "school": data["user"].get("active_school_id") or account["school_id"]}
                if not data["user"].get("active_school_id"):
                    status, _, _ = request(args.origin, "/api/v1/auth/active-school/", tokens[name], {"school_id": account["school_id"]})
                    if status != 200:
                        raise RuntimeError(f"School selection failed for {name}: HTTP {status}")

        if args.mode == "load":
            # Measure these two exact projections independently before concurrency.
            for session in [name for name in tokens if name.endswith("-1")]:
                for path in READS:
                    before = metric("before " + session + " " + path)
                    item = measure((session, path, "sequential", 0))
                    after = metric("after " + session + " " + path)
                    route = path.split("?")[0].rstrip("/")
                    key = next((key for key in after if key.rstrip("/") == route), None)
                    if key is None:
                        raise RuntimeError(f"No telemetry for {route}")
                    item["routeDelta"] = {k: v - before.get(key, {}).get(k, 0) for k, v in after[key].items()}
                    report["measurements"].append(item)
            for workers in (4, 8, 12, 16):
                metric(f"before concurrency {workers}")
                samples = []
                for wave in range(1, args.waves + 1):
                    jobs = []
                    for i, session in enumerate(tokens):
                        workspace = READS[0] if (i + wave) % 2 else READS[1]
                        jobs.extend((session, path, f"concurrency-{workers}", wave)
                                    for path in (workspace, *READS[2:]))
                    samples.extend(batch(jobs, workers))
                    if wave < args.waves:
                        time.sleep(15)
                metric(f"after concurrency {workers}")
                times = sorted(x["ms"] for x in samples)
                failures = sum(x["status"] != 200 or not x["shape"] for x in samples)
                phase = {"concurrency": workers, "requests": len(samples), "p95Ms": times[math.ceil(len(times)*.95)-1],
                         "maxMs": max(times), "failures": failures}
                report["phases"].append(phase)
                print(phase, flush=True)
                # Fail closed on a degraded stage instead of driving more traffic.
                if failures or phase["maxMs"] > 15000 or phase["p95Ms"] > 8000:
                    raise RuntimeError(f"Concurrent stage {workers} exceeded its bounded acceptance threshold")
            sequential = [x for x in report["measurements"] if x["phase"] == "sequential"]
            if not all(x["shape"] and x["routeDelta"].get("requests") == 1 and x["routeDelta"].get("query_failures", 0) == 0 for x in sequential):
                raise RuntimeError("Sequential projection or exact route count failed")
            report["status"] = "passed"
        else:
            instance = json.loads(subprocess.check_output(["gcloud","sql","instances","describe","eduera-db","--project=eduera-511111", "--format=json(name,state,region,settings.availabilityType)"],text=True))
            if instance.get("state") != "RUNNABLE" or instance.get("region") != "asia-south1" or instance.get("settings",{}).get("availabilityType") != "REGIONAL":
                raise RuntimeError("Approved regional database is not ready for the controlled drill")
            jobs = [("-", "/readyz", "failover", 0)] + [(name, READS[1], "failover", 0) for name in tokens]
            initial = batch(jobs, 3)
            if not all(x["shape"] for x in initial):
                raise RuntimeError("Pre-failover readiness or authenticated reads failed")
            op = subprocess.run(["gcloud", "sql", "instances", "failover", "eduera-db", "--project=eduera-511111",
                                 "--async", "--quiet", "--format=json(name,status,operationType,targetId)"],
                                capture_output=True, text=True, timeout=40)
            if op.returncode:
                raise RuntimeError("Cloud SQL did not accept the controlled failover")
            operation = json.loads(op.stdout)
            report["failoverOperation"] = operation
            op_id = operation["name"]
            failed_seen = False
            consecutive = 0
            start = time.monotonic()
            for wave in range(1, 61):
                current = batch([(session,path,"failover",wave) for session,path,_,_ in jobs], 3)
                all_good = all(x["shape"] for x in current)
                if not all_good:
                    failed_seen = True
                    consecutive = 0
                else:
                    consecutive += 1
                operation = json.loads(subprocess.check_output(["gcloud","sql","operations","describe",op_id,
                    "--project=eduera-511111","--format=json(name,status,error,startTime,endTime)"],text=True))
                if operation.get("status") == "DONE" and operation.get("error"):
                    raise RuntimeError("Cloud SQL reported a failover error")
                if operation.get("status") == "DONE" and consecutive >= 3:
                    report["failoverCompleted"] = operation
                    report["recovery"] = {"elapsedSeconds": round(time.monotonic()-start), "failureObserved": failed_seen,
                                          "consecutiveRecoveryWaves": consecutive}
                    report["status"] = "passed"
                    break
                if time.monotonic() - start > 480:
                    raise RuntimeError("Failover recovery exceeded eight minutes")
                time.sleep(5)
            if report["status"] != "passed":
                raise RuntimeError("Failover did not reach stable recovery")
    except (RuntimeError, KeyError, ValueError, OSError, subprocess.SubprocessError) as error:
        report["failure"] = str(error) if isinstance(error, RuntimeError) else type(error).__name__
    finally:
        report["logout"] = {name: request(args.origin, "/api/v1/auth/native/logout/", token, {})[0]
                            for name, token in tokens.items()}
        if any(status != 204 for status in report["logout"].values()):
            report["status"] = "failed"
        report["finishedAt"] = timestamp()
        args.output.write_text(json.dumps(report, indent=2)+"\n")
        print(report["status"], report.get("failure"), flush=True)
    return 0 if report["status"] == "passed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
