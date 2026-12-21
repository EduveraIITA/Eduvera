# Event-maintained Workspace implementation and acceptance

Goal: deliver the agreed DT Core cloud read architecture through every owning
workflow, including real-time UI, concurrency, cost evidence and deployment.
This is a working evidence index; no production promotion while acceptance is open.
The controlling contracts are the Model Core section 24.1, Operating Experience
section 11.1 and current Implementation Plan.

## Current state and coverage

| Phase | Evidence and status |
| --- | --- |
| Baseline and source discovery | `production-baseline.json` records the previous verified live 179.5/154.5 Workspace query averages, concurrency and existing tier. `event-refresh-producers.json` inventories static owner refresh hints; dynamic producers, effective recipients and all workflow event delivery still need end-to-end validation. |
| Shared persisted DT Core read models | First source: facility repair Work candidates. `401_core_workspace_repair_facts.sql` backfills current source facts, preserves source-event lineage, and indexes active repair facts. The Core service applies each accepted source event after its exact coordination receipt in the same owner transaction, with one shared fact per repair/version/world. Source access remains live and the exact operational message trace is read set-wise; a missing/stale fact fails visibly. Work uses the persisted read model. Second source: resource return obligations are generated from the receipt-derived custody balance once in the accepted loan transaction (migration 402). Current campus and person/custodian authority remain live. Source-event linkage, partial return, final return and selected-world isolation are asserted. Remaining domains open. |
| Universal client real-time | One foreground stream bound to the same API authentication epoch, with bounded UTF-8 SSE parser, reconnect cursor, semantic query target invalidation, and visible-session lifecycle. Browser tabs share an exclusive Web Lock and relay only semantic cache targets, never event payload/credentials. Existing fallback refresh remains until complete source/role parity and capacity coverage. Source/unit checks pass. Two isolated mobile WebKit clients (director and teacher) demonstrated browser delivery without manual refresh: campus-date publication visible in 934 ms, cancellation in 333 ms, one Workspace read after publication, no JS errors, two successful logouts. See browser-live.json and screenshots. A second local mobile WebKit check after the cursor handoff passed (926 ms publication, 906 ms cancellation). Two same-session visible tabs opened one connection; both received the publication within 974 ms, and the peer acquired the stream on leader close and received a new publication in 1388 ms. See browser-peers.json. Native, forced network-gap replay, revocation and full topic coverage remain open. Separate local API/stream/worker roles now also pass the same mobile browser and peer checks. |
| Cloud runtime/cost | Existing regional HA and bounded API pool remain in production. Independent API/stream/worker execution roles are implemented in the same release and verified locally, with independent pool limits (4/2/2), same-origin test routing, separate health and restricted route admission. Actual Google Cloud service sizing, ingress, cost and staged failover are still required. No production infra change made during this phase. |
| Final acceptance | Full owner workflow parity, query budget, time transitions, event gaps/rebuild, revocation, concurrent reads/writes/streams, native/web rendered updates and cloud resilience/cost are open. Deployment pending. |

## Owning read-model migration inventory

- Academic: effective recurring/overridden sessions, attendance tasks and outcomes, assignment and elective work, assessments and report stages, feedback. Respect recorded/valid time, term/section/offering and guardian scope.
- Operations: facilities repair candidates (first migrated source); resource loans and reservations, staff leave/coverage, dining, accommodation, visits, gate, departure/transport, care, fee review and arrangements. Retain exact custody, duty/role, named participant, assignment grants, expiry and private source access.
- Community: notices/responses/follow-up, events/invitations/duties, informational dates and closures, policy acknowledgements and completion. Preserve member/relationship privacy and exact current source revision.
- Shared shell: responsibility discovery, role/permission changes, notification/attention counts, Today, Work, Areas and More; avoid per-user dashboard fan-out. Identity and source authorization remain fresh. Current manifest is the parity oracle until all migrated projections pass.

The repair projection is intentionally a per-source candidate, not a per-user dashboard.
It stores the shortest existing Work title and routing references; private details,
photos, commands and source truth stay in the owner. Current external grants,
repair visibility, time and coordination are checked on every authorized read.
The source revision acts as the transactional checkpoint for this bounded synchronous
projection. Broader asynchronous projection/rebuild and explicit time-boundary
work are still required.

## Second milestone — source projection and snapshot boundary

- `resource-loan-workspace-postgres.log`: 89 passing PostgreSQL, HTTP, COW and Workspace tests. `setwise-workspace-postgres.log`: 106 passing checks after the set-wise Core change, including responsibility, role, source and COW checks.
- `cursor-mobile-tests.log`: 2495 passing universal client tests.
- The complete Workspace response retains its initial repeatable-read delivery cursor. If a current snapshot already covers a change, the client skips that refresh. Matching in-flight reads are explicitly cancelled before active invalidation, and interrupted or failed reconciliation resets the stream cursor.
- The Core responsibility projection uses one effective-owner CTE to return teams, assignments and unresolved operational messages together.
- `workspace-query-profile.json`: isolated Aaroh coaching requests produced 153/129 queries for the director (agenda/navigation) and 178/155 for the teacher. These are local, role-specific fixture measurements and show the query budget remains unmet. Profile includes only static source table names, query-template hashes and durations (no SQL binds or identities). Repeated membership, institutional authority, and current account endpoint reads are the next measured hotspot; subsequent work must merge these via Core's scoped read authority and source projections.

## Third milestone — source-safe delivery and separately bounded runtime

- The measured learning assignment hot spot was ineffective reviewer-queue rows, repeated current reviewer account lookups, and N+1 exact message checks. Work now filters to actionable reviewer submissions, shares the Core current actor for scoped reviewer reads, and checks retained handoffs set-wise. The director fixture remained at 153/129 queries; the teacher fell from 178/155 to 156/133 for agenda/navigation. See `learning-after-profile.jsonl`; `learning-setwise-final.log` has 56 passing tests including actual COW and exact trace parity.
- Runtime config is `CAMPUS_RUNTIME_ROLE=combined|api|stream|worker`. Combined remains the default for installed deployments. Stream admits its existing authenticated SSE route and health endpoints only. API rejects SSE, and worker carries durable publication and scheduled owner work.
- The initial split-runtime browser run exposed a real head-of-line failure: historical assignment handover events could not be claimed after later handovers because insertion-time source checks ran again on metadata updates. Migration 403 separates source envelope immutability from claim/retry state across the existing owner guards. Delivery eligibility is still rechecked, with explicit terminal suppression for sources no longer eligible. A targeted historical-event publication, obsolete repair follow-up suppression, and legacy malformed envelope test now pass. The original failed browser receipt is retained in `split-runtime/initial-publisher-poison-failure.json`; the corrected local worker drained the pending queue with no dead letters.
- `split-runtime/browser-live.json` shows automatic publication in 1383 ms and cancellation in 909 ms through distinct local execution roles. `split-runtime/browser-peers.json` shows both tabs receiving the same update in 952 ms and leader handoff in 1400 ms.
- `split-runtime/concurrent-load.json`: 24 live SSE sessions across six synthetic role types, 144 simultaneous mixed Workspace reads across concurrency 4/8/16, zero failures, p95 338/692/1483 ms respectively. Event fan-out to all 24 streams p95 165 ms. The average 138.33 SQL calls and p95 at concurrency 16 fail the final target.
- `split-runtime/worker-recovery.json`: with the local worker stopped, owner command committed and short API remained available; the teacher received no premature signal. After worker restart, the same saved date became visible in 3040 ms without manual refresh. This verifies local durable handoff, not Cloud SQL HA or cloud cost.
- `outbox-role-integrity-final.log`: 42 passing integration and COW checks including the current delivery boundary. A stale static expectation in the Staff Leave test was corrected to assert its existing stronger category gate; the older branch fixture now installs the same virtual clock as a real branch. `runtime-fast-final.log`: 632 passing fast backend tests.

## Fourth milestone — batched source discovery and cloud readiness research

- `workspace-operational-discovery.ts` reuses four domain presence predicates for Resources, Repairs, Accommodation and Dining. One grouped read uses the already-fenced current Core actor/permissions. The standalone owner reads use the same source predicates. Finance arrangement Work now resolves reviewer authority only if there is a candidate. `operational-discovery-final.log` passes 66 checks, with one finance COW check selected separately via the explicit target. `finance-arrangement-cow.log` passes all eight cases with zero skips. The actual director and neutral member parity test compares four independently owned presence responses with the grouped result.
- The existing production custom-domain Cloudflare Worker can route the exact SSE GET path to a separately configured, strictly allowlisted stream service without a new load balancer or a new cookie origin. `split-runtime/edge-tests.log` passes all eight edge checks. The existing production configuration remains unchanged.
- `split-runtime/cloud-baseline.json` retains read-only Cloud Monitoring observations for the last 24 hours. The existing customer service consumed approximately 86,561 aggregate billable instance seconds, and the shared database's observed highest CPU utilization was 51.7%. Billing catalog access returned HTTP 403. Regional SKU pricing and actual invoice allocation remain unverified; no new paid cloud services were provisioned.
- Compare an always-available small publisher plus on-demand short-request API and shared high-concurrency stream against the existing nearly-continuously billed combined instance. The final deployment must budget aggregate database pools including current unrelated services, confirm the single existing edge origin route, preserve HA and check separate stream/worker backlog telemetry and actual cost.

## Fifth milestone — bounded agenda reads and reconnect replay

- The shared Core source-existence read now covers eleven Work candidate families. A negative result skips an empty owner read. A positive result still calls the current owner and its source-level authority. Visit questions now compose Core's canonical current-account SQL projection into the exact visit query instead of retrieving every institution endpoint first. 15 real PostgreSQL, HTTP, and COW tests pass in `work-source-presence-final.log`.
- A populated local academic schedule exposed a query plan that remained active for more than 42 seconds. The previous lateral plan joined event and entity history before restricting the selected schedule candidates. The bounded replacement materializes the selected occurrence rows first, joins exact mandatory source records, preserves the 500-per-scope order and bound, and enriches only those rows. The real eight-day PostgreSQL explain in `operating-window-explain.json` returned in 7.863 ms execution and 8.869 ms planning. `operating-window-final.log` records 35 passing affected source and HTTP tests.
- `work-source-presence-profile.jsonl` shows the director falling to 127/103 queries and teacher to 129/106 queries, for agenda/navigation respectively. The new mixed test `optimized-runtime/concurrent-load.json` averages 111.83 SQL calls, with 144 Workspace requests and 24 streams, zero failed requests, and p95 438/989/1593 ms at concurrency 4/8/16. Raw event fanout p95 was 466 ms. These results do not satisfy the final query or high-concurrency latency budget.
- `split-runtime/stream-replay.json` proves a real stream service interruption: an owning date command committed and became durably published while the stream was unavailable, the API remained reachable, and the foreground WebKit client resumed using a retained cursor. The saved date was visible 14.401 seconds after stream restart, including reconnect backoff. The screenshot `split-runtime/stream-replay.png` was visually inspected.
- Transport and departure now batch six exact source projections, share the current family relation in one SQL statement, and compute per-trip scoped collection permission in the same owner query. The same permission predicate replaces separate membership and binding trips for short permission checks. `transport-batch-final.log` records 40 passing checks with one branch-only test run separately. `transport-outing-cow.log` records all eight passing cases including the branch check. `transport-compiled-http.log` records six passing authenticated current-build checks. These tests retain the current permission boundary and do not alter the domain command state model.
- On the final source-scope revision, `transport-batch-profile.jsonl` shows 119/95 director and 118/96 teacher SQL calls for agenda/navigation (HTTP 200, complete coverage). `work-source-owners-final.log` records 28 passing source-owner/HTTP checks and three explicitly unselected COW cases. `transport-fast-final.log` records all 632 passing fast checks including the Core persistence boundary; visit SQL uses the existing composable Core identity projection.
- Session-expiry and environment-change controls now signal same-session browser peers before the leader invalidates its own credentials or selected world. The universal client tests pass all 16 stream/invalidation cases, and the Expo web export succeeds. `authority-runtime/browser-authority.json` records server-side logout with one live stream and two browser tabs: both returned to sign-in within 7.345 seconds. The peer and leader screenshots show neither retained the former private campus view.


## Sixth milestone — grouped source and current-account reads

- Learning readiness now fetches its current enrollment and matching assignment contexts with one bounded SQL statement; 20 affected source and branch checks pass in `learning-readiness-batch.log`.
- Staff leave and finance discovery check exact source presence before resolving expensive authority. `governance-discovery-batch-final.log` records 18 passes.
- Migration 404 adds a canonical set-qualified current-account function and preserves the previous single/all endpoint contract. Dining, accommodation, repair and resource questions resolve recipient endpoints and exact trace receipts in batches. The independent scalar-versus-batch and revoked membership parity checks pass with the source owners and branch fixtures: 70 tests in `recipient-route-batch-migration.log`.
- Notice source reads and the community date/calendar/policy projection are grouped, while each original owning authority remains in scope. `community-projection-batch.log` records 25 passing source/HTTP checks and the initially missing reference-data suite; the isolated, seeded reference database subsequently passed all seven notice tests in `notices-reference-fixture.log`. No actual customer database was used.
- `community-batch-profile.jsonl` records HTTP 200 and complete coverage for director and teacher (agenda 96 SQL each, navigation 76/78). The result remains above the approved query budget. The source-presence activity gate passed seven integration/unit checks in `activity-presence-final.log`. `community-fast-final.log` records 632 passing fast checks.
- Revalidated design against official Cloud Run documentation for streaming billing, scaling from zero and request-based capacity, Microsoft CQRS guidance, and PostgreSQL listener ordering. The decision remains shared source projections through DT Core, bounded API/worker/stream roles, durable replay and timestamp transitions. Cloud Run push can wake scale-to-zero workers when a managed broker is justified. A listening socket alone does not provide durable event history. Production deployment has not been promoted.

  Research: [Cloud Run scaling](https://docs.cloud.google.com/run/docs/about-instance-autoscaling), [Cloud Run billing](https://docs.cloud.google.com/run/docs/configuring/billing-settings), [streaming](https://docs.cloud.google.com/run/docs/triggering/websockets), [CQRS](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs), [PostgreSQL LISTEN](https://www.postgresql.org/docs/current/sql-listen.html).

### Gross Cloud Run scenario at published Tier 1 rates

21 December 2026. This is a sensitivity model, not a billing statement. Mumbai
is listed in Tier 1. At the published default instance rates ($0.000018/vCPU-s,
$0.000002/GiB-s) the existing observed 86,561 billable seconds/day with 1 vCPU
and 2 GiB equates to approximately $57.13 per 30-day month before free allowances,
discounts, tax and other services. Request-active list rates in the same table
are $0.000024/vCPU-s and $0.0000025/GiB-s.

| Scenario | Assumed billable instance hours/day | Gross compute and memory/month USD |
| --- | --- | ---: |
| Existing combined customer service | 24.04 h at 1 vCPU, 2 GiB | 57.13 |
| Independent API, stream, always-on worker | API 1 h (1 vCPU, 2 GiB), stream 8 h (1 vCPU, 1 GiB), worker 24 h (1 vCPU, 1 GiB) | 72.25 |
| Independent API, stream, request-woken worker | Same API and stream, worker 1 h request-active (1 vCPU, 1 GiB) | 23.27 |

The API and worker active-hour assumptions are illustrative and must be
replaced by measured aggregate billable seconds, including startup and
instance overlap. A single remaining connection still keeps a stream billable;
eight hours is an example and may underestimate a global campus workload.
Existing database, other applications, request count, network, logging, and
broker charges are excluded. The price model demonstrates the importance of
durable wake-up and recovery when selecting a worker deployment mode.
A managed Pub/Sub push can start a zero-instance Cloud Run service. An accepted
PostgreSQL command and transactional outbox must commit before a wake-up is
sent; retry and periodic bounded reconciliation are still necessary if a
wake-up is missed. Validate the existing publisher's running timer and lease
requirements before switching the worker to request-driven execution. Pub/Sub
basic delivery pricing includes the first 10 GiB per billing account/month,
then $40/TiB, so the durable event references can be inexpensive at development
volumes, subject to the actual billing account's existing usage.

Sources: [Cloud Run pricing](https://cloud.google.com/run/pricing),
[Cloud Run scaling](https://docs.cloud.google.com/run/docs/about-instance-autoscaling),
[Pub/Sub pricing](https://cloud.google.com/pubsub/pricing).

### Known time-driven Workspace invalidation

The complete Live snapshot now provides the earliest known civil-day,
visible schedule, responsibility end, message deadline/expiry and work due
transition. The client schedules an earlier refresh when that deadline
precedes ordinary reconciliation, using the server's snapshot clock anchored
to receipt time. Explicitly passive reads and Simulation remain unaffected.
The timezone tests cover shortened and lengthened civil days; 66 backend
manifest, projection and authenticated HTTP checks passed, and the universal
client passed 16 query recovery checks and typechecking. Remaining hidden
source and future effective-membership transition coverage is open, so this
field alone does not authorize changing the existing general polling default.

## Seventh milestone — Legacy Work source gating and recovery

- The same Core grouped source discovery provides conservative absence evidence for 28 legacy Work source categories. An absent source skips the owning read; positive candidates still take the original exact authority, eligibility, and source-state path (including staff leave and transport decision authority). The original and grouped legacy Work lists were exactly equal for seven different real synthetic coaching roles in `legacy-source-parity.jsonl`. This prevents unnecessary governance transactions and read queries, without treating a presence flag as authority.
- `legacy-source-gates-final.log` validates 105 integration, unit and selected COW cases. `legacy-source-profile.jsonl` measures director agenda/navigation at 71/51 SQL, teacher 79/61 SQL. Compared with the previous checkpoint's 96/76 and 96/78, the source-qualified reads are meaningfully lower.
- The two event-maintained sources now have a Core-owned exact recovery operation and bounded verification. The operator command `DATABASE_URL=... npm run db:workspace-facts -- --school <UUID>` verifies both source families; `--source repairs|resource_returns` selects one source and `--apply` explicitly enables reconstruction. Rebuilding locks the canonical owner, resolves the exact accepted source event, and replaces only the matching world/source fact in one transaction. Existing legacy snapshots lacking event lineage are verified against their canonical snapshot and are never fabricated into accepted events. The operation refuses unavailable or ambiguous accepted lineage. An operator may verify a full campus after migration with no user-facing endpoint.
- `fact-recovery-final.log` records 90 passing real source, manifest, and actual branch tests, including missing or corrupt facts, exact event lineage, cross-world source isolation, and preserved canonical custody. `fact-recovery-fast.log` passes all 633 fast tests. `fact-recovery-demo-verify.log` confirms all five repairs and four custody facts in the synthetic coaching campus.
- `fact-recovery-http.jsonl` and `fact-recovery-http-rebuild.log` record an actual currently compiled HTTP corruption/rebuild test on the isolated synthetic campus. An intentionally mismatched repair fact caused a partial HTTP 200 manifest with the same six Areas, an explicit source limitation and no complete read cursor. Exact source rebuild restored all nine Work items and a complete cursor. The source record remained canonical, and the other sources remained available.
- `source-recovery-runtime/concurrent-load.json` passes 144 authenticated requests with 24 live stream sessions and six role types, zero failed requests, p95 353/643/1241 ms at concurrency 4/8/16, 66.17 SQL calls/request, and event fan-out p95 164 ms. The SQL budget and concurrency-16 API budget remain open. The fact-recovery command and partial UI do not yet establish general event-driven recovery delivery or fully persisted source coverage.

## Eighth milestone — stream delivery health and first safe polling cutover

- Live delivery now checks the committed watermark and outstanding outbox work once per streaming instance. The local isolated split-role test in `stream-health-runtime.json` detected a stopped worker in 19.867 s, replayed the committed event 2.836 s after worker restart, and recovered from a terminated broker connection. `stream-membership-revoke.json` confirms current-campus authorization revocation closed live access in 4.488 s while the account session remained valid.
- The universal client uses a scoped, expiring stream-health lease. Cross-tab leader handoff was exercised in WebKit. The complete Live published-date calendar source now stops its scheduled polling while delivery is healthy, retaining recovery on disconnect. The actual calendar test in `calendar-event-cutover-runtime/calendar-event-cutover.json` displayed a published date in 356 ms and displayed its subsequent cancellation automatically. One separate publication-authority date read remained during a 65-second quiet interval. The first test expected cancellation to remove the visible entry; the corrected test asserts the existing Cancelled state. Both screenshots are retained. Twenty-four client tests, typechecking and the web export passed.
- The grouped Core lookup now includes hidden temporal deadlines for current authorized notice managers, import creators, gate operators, attendance follow-up owners, dining coordination, external repair grants and current membership expiry. Seventy backend checks passed in `hidden-transition-source-final.log`. Other future and hidden temporal boundaries remain open.
- Finance, arranged visits, restricted care and departure discovery now reuse their exact owner predicates in a single Core read. Seven synthetic role comparisons passed in `discovery-batch-parity.jsonl`. The final configured PostgreSQL and COW run in `discovery-batch-final.log` passed all 100 tests. The actual HTTP profile in `discovery-batch-profile.jsonl` measures director agenda/navigation at 62/42 SQL and teacher at 69/51 SQL, with complete responses and cursors. This is still above the target.
- The architecture decision remains shared, source-owned indexed PostgreSQL projections, atomic accepted event/outbox, scoped resumable SSE and demand-woken execution with durable recovery. Cloud Run, Pub/Sub, Cloud SQL and the alternative Firestore listener billing were reviewed against current primary documentation. A separate database engine would multiply permission and synchronization responsibilities; a permanently connected worker would increase idle compute costs. The current stage is local only. Complete source projection coverage, general Workspace healthy-polling cutover, mixed cloud load/failover and measured costs remain release gates.

## Ninth milestone — accepted Dining Work facts

- Migration 405 adds one compact, shared, source-versioned fact per Dining session and report, with exact accepted event lineage and tenant/world bounds. Both individual and weekly date commands maintain the fact in the accepted transaction before refresh delivery. Existing native records remain canonical. Work now qualifies current owner visibility/location, reads accepted facts and checks their exact current message state in one set-wise query, followed by the current recipient batch. The previous separate session, issue and trace reads have been removed. Private menus, report detail and serving counts are not replicated into the projection.
- The Core verification/recovery CLI now supports `dining_sessions` and `dining_issues`. The new source integration test deliberately corrupts a session fact revision and deletes a report fact, verifies the source-unavailable response, reconstructs exact accepted lineage and compares full Work results and unchanged owner records. The CLI verified both populated source families with zero mismatches in `dining-facts-recovery-cli.log`.
- Migration and build succeeded against the isolated local operational source. The first test used an incorrectly migrated disposable COW target; the target correctly rejected the operational tables. A fresh dedicated COW test target was created and the initial conformance-revision mismatch was resolved before rerunning. `dining-facts-final.log` passes all 32 owner, authenticated HTTP, weekly, projection and actual isolated COW checks. `dining-facts-fast.log` passes all 633 fast checks. Existing simulation functionality was only exercised for isolation regression.
- This adds two native source kinds to event-maintained Work and removes redundant query trips for actors with Dining responsibility. The populated coaching fixture has no Dining records, so a new whole-Workspace query count for that fixture would not measure this change. The full read-model, live-polling and cloud release gates remain open.

## Tenth milestone — shared academic/staff discovery and candidate-qualified contributions

- Learning readiness, current staff leave/coverage discovery and assessment navigation now read the same owner SQL fragments within Core's grouped discovery. Staff's governance decision check and assignment continuation remain with the source owners when a real candidate exists. Grouped facts are consumed only inside the matching, fenced Workspace authority context. The direct-owner seven-role parity script uses the same fixed Live execution instant as Workspace; its first comparison incorrectly allowed the evaluation timestamps to differ by milliseconds, which was corrected before the passing run.
- Twelve supplementary agenda/Work source predicates now prove absence before visiting an expensive domain owner. They preserve exact current authorization for every candidate, detect a missing resource-return projection even after source revision changes, and treat an absent movement source as covered only when all contributing native source families are absent. Repair Work source qualification uses the same current visibility and manager-recovery predicate as its fact reader. The full direct and qualified academic/operational contributions match for all seven synthetic coaching roles.
- `academic-discovery-final.log` passes 90 checks with two explicitly unselected COW cases; `academic-discovery-cow-final.log` passes all 13 checks including those two. `contribution-presence-tests.log` passes 138 checks including six ordinary authenticated campus-filter workflows and 2 unselected COW cases. `contribution-presence-cow.log` passes the 20 visits and residential outing cases including both branches. `contribution-presence-fast.log` passes all 633 fast checks.
- The actual HTTP profile dropped from director agenda/navigation 62/42 to 42/31 and teacher 69/51 to 49/40 SQL with complete responses. `contribution-runtime/concurrent-load.json` records 144 authenticated Workspace requests across six roles while 24 live streams were connected. Average SQL is 41.83 per request, p95 296/493/994 ms at concurrency 4/8/16, zero failed requests, and event fanout p95 506 ms. This meets the local API-latency target at that load; the query-count and actual cloud release budgets remain open.
- `workspace-query-shapes.jsonl` and its script retain table names, statement fingerprints and counts for the remaining local read path without query parameters or raw SQL. The large residual costs are repeated canonical identity/membership and authority envelope reads, academic schedule/attendance, legacy Work owner calls and positive assignment/repair source enrichment. These facts direct the next work; general healthy Workspace polling and production deployment remain gated.

## Eleventh milestone — future authority and weekly duty transitions

- The Core grouped transition read now accounts for current actor endpoint start/end, effective responsibility and team membership, role/exception/care authority dates, assigned teaching cover, individual offering enrollment/teaching dates, accommodation move boundaries and the exact exam invigilation readiness/closing window. It gives only the minimum future instant. The actor-scoped scheduled endpoint-end test uses the actual Core close command, checks that the affected actor receives that boundary while another actor does not, and confirms the acting endpoint ends at the declared instant.
- Weekly duties use their own IANA time zone and exact existing wall-clock instants, including both occurrences of a repeated time. A bounded offset-discontinuity check ensures a duty is re-evaluated even when its declared wall time is skipped. Unit cases cover ordinary start/end, a spring gap and autumn fold. The transition computation remains additive and does not change native duty state.
- `temporal-coverage-next.log` passes 72 checks including ordinary authenticated campus filtering, future endpoint authority and hidden notice deadline. `temporal-coverage-next-fast.log` passes 633. The compiled HTTP profile remains director 42/31 and teacher 49/40 SQL, with complete responses. Additional source-owner temporal/lifecycle and end-to-end event coverage remain required before a general Workspace polling cutover.
