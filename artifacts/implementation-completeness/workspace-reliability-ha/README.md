# DT Core workspace efficiency and customer database resilience

## Owner-approved scope

On 21 December 2026 the owner requested completion of the architecture repair, database failover, production alerting, concurrent acceptance and deployment. The approved existing shared PostgreSQL instance is the Cloud SQL target. User supplied the operations notification destination. No independent production database or cross-region replica is introduced.

## Phase 1. Evidence and diagnosis

The previous deployed full Workspace API averaged 266.7 SQL executions per read in a sequential-plus-concurrent customer acceptance. The new local trace used a disposable copy of the synthetic sales fixture, a real Nest application, and scoped SQL metrics attributable only to the specific DT Core Workspace invocation. The source diagnosis isolated 28–34 repeated account endpoint queries with another roughly equal number of executor namespace checks, repeated school membership checks, repeated effective permission reads, and individual retained operating-day schedule calls. The exact baseline (225, 242, 237, 201 for admin, faculty, student and guardian) excludes background work. The previous live result and local fixture are different populations.

## Phase 2. Source architecture

- The Core responsibility snapshot carries the exact current active identity. The live Workspace reads evaluate current school authority once in the same repeatable-read source transaction. Domain projection entry points explicitly reuse this immutable, request-bound, actor/institution/world/time-qualified read authority. Command entry points retain their independent authority and lock checks. A fresh authority check before returning the response fences identity, membership and effective permission changes during composition. Other identities, instants, simulation worlds, commands and standalone owner reads use their original checks.
- The Core operating-day port batches up to 32 authorized selectors while applying the previous 500-row bound separately to each selector and retaining dated/campus/environment semantics.
- The explicit navigation projection includes all Work, completion and Areas/More facts but omits purely agenda-oriented reads. The API marks the agenda as excluded, the Today client requires an agenda-bearing response, and cache identities remain scoped by actor/campus/world/projection. Existing full-manifest clients continue to work. Attendance projections also avoid unused daily-class/subject-session work where no relevant register mode applies.
- The application handles idle PostgreSQL client failures so the pool can remove the dead client and reconnect. PostgreSQL connection failures receive HTTP 503 with bounded read recovery and uncertain-write handling. The readiness endpoint reports 503 when PostgreSQL cannot be reached.

The isolated application profile after the identity, scope and batching changes observed agenda/navigation counts of 147/121 for admin, 154/130 for staff, 164/136 for student and 128/100 for guardian. Work IDs and Areas matched between projections for all four roles. The later attendance-mode query elimination can reduce the applicable cases further. This is actual SQL execution evidence on a synthetic local fixture.

## Phase 3. Infrastructure and monitoring

- Fresh on-demand backup succeeded before enabling HA and PITR. Cloud SQL operation b5d1790d-4623-4c56-b8d5-64aa0000002f completed. The instance reports REGIONAL availability, primary asia-south1-c, standby asia-south1-a, seven days of transaction log retention in Cloud Storage, automated backups and RUNNABLE state.
- The readiness monitor retained the interruption and recovery while Cloud SQL reconfigured. This was an expected live restart on the shared database, not an uninterrupted migration.
- Attached the enabled email notification channel to the existing three production alerts and created a five-location public HTTPS readiness monitor and multi-location failure alert. The five checkers observed successful readiness after the HA configuration. Added Cloud SQL specific failover event monitoring.
- A temporary, explicitly labeled delivery-test policy exercises the configured email channel on existing CPU telemetry, with no custom resource ingestion. Notification delivery errors are queried through Cloud Logging. Cloud Monitoring opened incident `0.oggtzv25b2uc` at 15:57:40 IST. The matching Google Cloud Alerting message was independently observed unread in the designated operations inbox at 15:57 IST. The owner also confirmed receipt. The temporary test policy was deleted and verified absent; five enabled permanent policies remain.

## Phase 4. Verification and release

Local 632 fast backend tests, 81 focused source/unit checks, 10 targeted PostgreSQL tests, 2,479 mobile tests, typechecks, lint and 17 release guards passed. The source commit dbac2cbaa7a7dd6c58ab317a4f18ed6aed856450 is pushed, with customer gated deployment at https://github.com/EduveraIITA/Eduvera/actions/runs/50781992036.

The customer deployment succeeded on 21 December 2026. Immutable revision `thatcampus-dt-r-dbac2cbaa7a7-50781992036-1` serves 100% of traffic. CI passed 632 fast backend tests, 43 additional backend tests, 396 real PostgreSQL checks across 72 files, 2,479 universal application tests, 45 release guards, and the reviewed source conformance, type/build and release checks. Public readiness returned database and events OK; protected metrics returned 401 without authentication. See `ci-final-status.json`, `release/release.json` and `deployed-service.json`.

## Phase 5. Production acceptance and failover drill

### Exact SQL measurements

| Role | Previous full Workspace | New full Workspace | New navigation |
| --- | ---: | ---: | ---: |
| Director | 262 | 181 | 156 |
| Faculty | 271 | 178 | 153 |
| Mean | 266.5 | 179.5 | 154.5 |

Same authorized customer fixture, route-attributed counter deltas, one request per observation, no failed SQL calls. Full Workspace fell 32.6%; navigation fell 42.0% relative to the former full Workspace count. The 267 summary was rounded. Remaining queries reflect owning-domain projections and current authorization; these counts do not establish a lower bound. `final-concurrent-load.json` retains the exact sequential measurements, then real API workloads and timing.

### Concurrent load before and after failover

Four distinct logged-in clients (two director sessions and two faculty sessions) issue the actual core boot/navigation requests in waves, including both Workspace projections, auth/me, pro-features and notifications. This tests simultaneous API calls through the configured 16-request Cloud Run concurrency limit, not a prediction of maximum users or traffic. All 192 concurrent requests across three waves per stage returned valid 200 responses; all four sessions logged out with 204.

| Concurrent API requests | Requests per stage | Before p95 | Before max | After p95 | Failures before / after |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 4 | 48 | 2.845s | 3.186s | 2.295s | 0 / 0 |
| 8 | 48 | 2.975s | 3.353s | 2.979s | 0 / 0 |
| 12 | 48 | 3.158s | 3.702s | 3.080s | 0 / 0 |
| 16 | 48 | 3.487s | 3.861s | 3.111s | 0 / 0 |

Post-failover repeated one wave per stage (64 requests total) and ten sequential measured reads; every request passed, and all four sessions logged out. See `post-failover-load.json`. Both workspaces preserve exact authenticated actor and institution identity. The browser independently verified route-specific projections.

### Real regional failover

- Cloud SQL failover operation `ce32190d-7fd3-496a-9f61-95840000002f` started 2026-12-21 11:11:52 UTC and completed 11:12:22 UTC (30.53 seconds), swapping primary from `asia-south1-c` to `asia-south1-a`. `database-after-failover.json` confirms RUNNABLE, regional standby in `asia-south1-c`, backups and PITR still enabled.
- During transition the application deliberately returned four HTTP 503s (two readiness probes and two authorized Workspace reads), with zero HTTP 500s observed by the drill. Both same-session Workspace reads succeeded again at 11:12:22 UTC. All three endpoints first returned 200 in wave 4 by 11:12:30 UTC, then remained successful for the next two waves. The drill passed after 52 seconds, requiring three consecutive stable waves plus completed Cloud SQL operation. Both test sessions logged out with 204. No manual application restart or traffic change was performed during recovery.
- Cloud Audit Logs matched the permanent failover alert filter twice (start and completion). The real failover notification was observed unread in the designated operations email inbox at 16:42 IST, proving the production alert path end to end. Five geographically distributed uptime checks passed after failover. The post-recovery Cloud Run logs showed no 5xx responses in the observed interval.
- HA covers a zone failure within the India region. PITR is enabled and retained; cross-region disaster recovery and a restore drill are outside this failover scope.

### Rendered application checks

Desktop 1280×800 and mobile 393×852 WebKit sessions loaded Today, Work, Areas and Insights on the live customer origin after failover. Eight screenshots and two browser JSON receipts show valid pages, normal Workspace agenda/navigation requests, no API 5xx or browser exceptions, and successful logout. The test accounts use synthetic data. This release verification is for the customer web/API target; the sales source has the same efficiency changes committed but was not separately released.

### Observed shared-instance issue

The Cloud Monitoring test incident's database log view also exposed repeated event-outbox retention FK failures in the separate `omnischool` database. That application remains a separate service and was not changed by this customer DT release. This is retained as an independent shared-instance observation, not a finding in the validated customer DT workflow.
