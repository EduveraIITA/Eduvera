# Customer service reliability and database architecture

## Scope

Customer application at https://app2.thatcampus.com. Previous incident evidence is in the adjacent incident-503 directory. User approved a single dedicated production vCPU plus 3.75 GiB memory on the existing shared instance on 21 December 2026. Sale-demo DB retains its dedicated isolation. The application pool and concurrency limits remain as configured.

## Infrastructure acceptance

- On-demand backup before resize succeeded (backup ID 1797843828038).
- Cloud SQL resize operation 266d606a-14b4-46ec-a233-64570000002f completed. PostgreSQL 17.12 reported max_connections 100 and shared_buffers 1222 MB. The dedicated machine is still single-zone.
- After the resize, the previous release completed all 64 sustained HTTP reads in eight waves with four concurrent clients, across director and faculty. p95 3,387 ms, maximum 3,802 ms, all responses HTTP 200. Both sessions revoked with HTTP 204.
- Cloud Monitoring samples before 09:03 UTC reported 100% memory utilization (16 samples). Samples after 09:10 UTC averaged 32.1% memory utilization (14 samples), with maximum 33.7%. CPU averaged 24.5% before and 20.7% after. These are shared-instance observations during different workloads, so they demonstrate resource headroom but do not isolate a per-request CPU improvement.
- Eight browser captures demonstrate the Today, Work, Areas and Insights routes settling on both desktop and mobile. This checks rendered reads, rather than a physical phone build or business mutation.
- The early readiness monitor used a user agent that Cloudflare rejected with HTTP 403. That monitor is unsuitable for measuring the restart outage. The separate readiness request with browser user agent returned HTTP 200.

## Operational monitoring

There were no existing Google Cloud Monitoring alert policies or notification channels in the project before this review. Three enabled, validated policies now cover sustained shared database CPU/memory pressure, repeated ThatCampus customer service HTTP 5xx responses, and sustained Cloud Run p95 latency. Definitions and resource receipts are retained in the monitoring-policy JSON files. Incidents will appear in Cloud Monitoring. There is no configured external notification destination; no channel delivery is claimed. Google currently states alert policy pricing begins no sooner than September 1, 2027 (https://cloud.google.com/products/observability/pricing). The policies use existing Google Cloud metrics and require no custom ingestion service.

The read-only Cloud Run request-log query reported zero recorded 5xx since the completed resize through the queried time.

## Database work

Baseline sequential global-counter observations on dedicated capacity measure 301–302 SQL executions for a director Workspace refresh and 277–310 for faculty. The window includes incidental background work and occasional other requests. The current database has no pg_stat_statements extension, so there is no per-statement execution history from this source.

The source correction at customer commit ea34398306414e673cf499f38de84b7622487f61 moves domain ownership upstream of the legacy Work queries. Academic, Community and Operations contributors explicitly declare which legacy kinds they supplied, and a failed contributor leaves applicable fallback work intact. Oversight reads now run only for existing authorized categories. The native source of authority remains DT Core and owning services.

The same release adds content-free cumulative SQL executions, request counts, execution seconds and failed SQL counts by registered API route template with bounded label cardinality. No SQL content, user identifiers or session data are captured. The request-level instrumentation permits measuring query cost without mixing background jobs into the requested route. These counters are memory-resident and reset on process restarts.

Local verification passed 90 focused tests, 628 fast tests, targeted lint, backend typecheck, strict conformance seals for both source branches, and 17 release guard tests. The [customer deployment workflow](https://github.com/EduveraIITA/Eduvera/actions/runs/50769126346) passed 628 fast checks, 43 source/behavior checks, 396 isolated PostgreSQL checks, 2,479 mobile checks, and 45 release checks. Customer revision thatcampus-dt-r-ea3439830641-50769126346-1 serves 100% of customer traffic; migration execution thatcampus-dt-migrate-n2vx6 and candidate/public smoke passed.

## Remaining cost drivers and architectural boundaries

The Workspace coordinator still composes authorization-sensitive state from domain owners. Today, Work, Areas, and shell badges currently share the full manifest query. The client uses a scoped TanStack query key and coalesces concurrent fetches of that exact key, but Workspace is immediately stale and active reads poll at 60 seconds by default. A full manifest is therefore heavier than the information needed on many detail screens. A later optimization should expose dedicated discovery and actionable-count projections from the same DT Core ownership model, with exact current actor/campus/namespace and scope checks. Use source-event invalidation plus a bounded recovery refresh for missed notifications; time-sensitive schedules also require chronological refresh. Do not substitute an unscoped cache for authorization. A new persistence projection requires explicit source ownership and completeness guarantees. Route cost telemetry lets this work target observed expensive consumers.

The existing shared instance is single-zone, so CPU and memory headroom alone does not provide failover during a zone outage. Separate database capacity or HA topology decisions remain subject to the existing owner approval boundary. No claim of production-wide peak capacity or failover acceptance is made from these bounded tests.

## Repeating acceptance

Run acceptance.py using one or two designated test logins only and the existing protected metrics credential. Private account file format is an object keyed by role, each containing identifier, password and optional school_id. The metrics file holds metricsToken. Keep both private files outside the tracked artifact folder.

```sh
python3 acceptance.py --origin https://app2.thatcampus.com \
  --credentials /private/designated-accounts.json \
  --metrics-secret /private/metrics.json \
  --output accepted-release.json
```

The program checks route attribution, eight bounded waves, HTTP and response shape, p95 no greater than 5 seconds, maximum no greater than 10 seconds, and session logout. These are acceptance thresholds for the tested workload. Long-term service-level targets require ongoing monitoring and representative peak load measurements.

## Post-deployment acceptance

The new customer revision served 100% traffic. Public readiness returned HTTP 200 and unauthenticated metrics returned HTTP 401. The repeatable acceptance program completed eight sustained waves with four concurrent clients, 64 HTTP 200 responses, p95 3.639s, maximum 4.227s, zero failed reads or failed route-attributed queries. The eight extra sequential requests also passed. Both native sessions were revoked (HTTP 204).

The per-route metrics now measure the director Workspace refresh as exactly 262 SQL executions and faculty as exactly 271 SQL executions in isolated sequential windows where the corresponding API request count was one. The earlier global-counter baseline was 301–302 and 277–310 respectively. The director measurement is about 13% lower; before and after measurement methods differ because the baseline included incidental work. Other measured routes: me 15/10, pro-features 3/3 and notifications 5/5 queries for director/faculty.

All 18 Workspace reads in the acceptance run accounted for 4,801 SQL executions (average 266.7 per read) and zero SQL failures. Exact per-route request deltas also matched all scheduled reads for the three other endpoints. The final desktop and mobile browser checks each passed all four route loads and revoked their sessions, with rendered screenshots. Desktop settled in 3.343–6.345 seconds and mobile in 3.980–6.593 seconds, including script visibility waits.

The new revision request-log read returned 0 HTTP 5xx entries from its creation through the final browser checks. The sustained acceptance gate that failed on the micro tier is closed for the tested workload. The data and tests do not establish a production-wide availability SLA, unlimited scale, or multi-zone failover.
