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
| Universal client real-time | One foreground stream bound to the same API authentication epoch, with bounded UTF-8 SSE parser, reconnect cursor, semantic query target invalidation, and visible-session lifecycle. Browser tabs share an exclusive Web Lock and relay only semantic cache targets, never event payload/credentials. Existing fallback refresh remains until complete source/role parity and capacity coverage. Source/unit checks pass. Two isolated mobile WebKit clients (director and teacher) demonstrated browser delivery without manual refresh: campus-date publication visible in 934 ms, cancellation in 333 ms, one Workspace read after publication, no JS errors, two successful logouts. See browser-live.json and screenshots. A second local mobile WebKit check after the cursor handoff passed (926 ms publication, 906 ms cancellation). Two same-session visible tabs opened one connection; both received the publication within 974 ms, and the peer acquired the stream on leader close and received a new publication in 1388 ms. See browser-peers.json. Native, forced network-gap replay, revocation and full topic coverage remain open. |
| Cloud runtime/cost | Existing regional HA and bounded API pool remain in production. Separate stream request capacity from ordinary reads before rollout; assess managed delivery/worker sizing and real idle/load cost. No infra changes made during this phase. |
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
