# Operational module event coverage

21 December 2026. This checkpoint prioritizes owning-source transitions, current audience authorization, foreground delivery, client reconciliation and recovery across the application.

## Read contract and inventory

A TypeScript AST check reads every native backend GET controller and verifies the shared mobile read policy. The retained fixture database includes 167 distinct delivered or queued event type names and 67 distinct semantic refresh names. A separate coverage check requires every event without a source refresh array and every observed explicit refresh name to resolve to a client target.

| Operational owner | Read views and current event families |
| --- | --- |
| Today, Work, Areas, badges, notifications | Workspace cursor, exact authorized Work projection, owner family changes, notification reads and current-account authority |
| Timetable, Daily Plan, academic calendar, activities and teaching sessions | Calendar, institutional dates, schedule planning, activity register, attendance windows and campus-term changes |
| Attendance and photo attendance | Attendance model/registers/continuity, exact class permissions, private photo setup changes |
| Assessment, results, academic reports, learning assignments, teaching feedback | Assessment, academic report, learning, teaching and feedback changes with related calendar and owner dependencies |
| People, classes, staff, organization, responsibilities, invitations | Canonical identity and role authority, staff/people changes, organization and exact invitation lifecycle and email delivery receipts |
| Campus setup, campus geometry and virtual campus | Institution, campus asset, scene, published viewer and related operation changes |
| Resources and repairs | Resource inventory, condition, reservations, loan/custody, due changes, repairs and facility work |
| Accommodation, dining, departure, transportation, In & Out | Stay and allocation, dining plan/session/participation, transport and departure, visits and private QR invalidation |
| Governance, care, fees | Policy version and acknowledgements, current case ownership and scoped cache removal, fee and checkout status |
| Messages, notices, diary and class practice | Chat, campus coordination, notices, audience-scoped acknowledgements and diary/homework changes |
| Insights and reports | Dependency-based reads across relevant owners, no scheduled full read while delivery is healthy |
| Assistant and Pro preference | Owner-only conversation, execution/action/input state and account preference events through the same outbox |

The route inventory covers 343 GET paths, 317 with event-maintained campus read policies and 26 separately classified control-protocol paths. Control protocols cover authentication/session and security commands, company-only operator administration, external calendar connections, AI/provider requests, environment management, and the SSE transport itself. They retain their own explicit authority/read/recovery protocol. Simulation behavior remains isolated.

Healthy foreground subscriptions suppress scheduled operational read polling. An owner timestamp or current campus civil-day boundary schedules a one-shot read. An incomplete Workspace or unhealthy transport retains bounded recovery. The private QR and pending checkout screens use authorized event signals plus expiry or provider recovery rather than continuous sampling while delivery is healthy. Private credential IDs are neutral generation IDs; tokens, images, prompts, narratives and payment-provider identifiers never enter the signal.

## New owning-source coverage and proof

- 411: protected care events revalidate current ownership, and a neutral former-owner scope change immediately evicts private case caches across same-session browser tabs.
- 412 and 414: QR, daily attendance, event observation/attendance, and campus-term windows publish immutable exact rule-review receipts with scoped audiences.
- 413: invitation lifecycle and asynchronous delivery events use immutable receipts without invitee address or token.
- 415: consumed/replaced/corrected student, pickup and visitor pass generation receipts invalidate only the issuer's private presentation.
- 416: provider-verified changed pending or failed checkout status publishes an invoice-scoped owner receipt; repeated identical status does not create another event.
- 417–418: assistant run/action/input/thread and preference changes and photo attendance setup/session changes publish neutral receipt-backed hints without exposing content.

The inventory check found and corrected missing fallback aliases for the persisted `resource_loans`, `resource_item`, `campus.coordination` and singular assessment producers, and for explicit calendar/schedule names. Every tested source uses the existing outbox, event source fence, current authorization function, namespace segregation, and transport; the additions retain the owning records and commands.

## Verification

- `module-owner-event-inventory.jsonl`, `module-owner-refresh-inventory.txt`: exact synthetic event-type and semantic target inventory, containing counts and names only.
- `module-owner-coverage-final.log`: 343 route classifications, 167 event names and 67 semantic refresh names checked, 15 tests passing.
- `module-realtime-care-tests.log`: 15 Live role/current-owner checks passed; one Simulation-specific case unselected.
- `module-realtime-invitation-tests.log`: 31 invitation and delivery tests passed.
- `module-realtime-owner-focused.log`: 44 real PostgreSQL/HTTP rules, timetable, gate and Razorpay checks passed.
- `module-realtime-owner-regression.log` and `module-realtime-scope-adapter-rerun.log`: 25 owner/current-scope checks passed initially, one test for isolated function rebinding exposed a stale fixture that cloned only the old scalar functions, and one case was skipped. After adding the actual set-qualified dependency to the fixture, all six current-scope checks passed. No Simulation product behavior was changed.
- `module-realtime-private-owner-focused.log` and `module-realtime-private-owner-privacy.log`: 21 and 20 checks, including actual assistant run and photo-profile source receipt authorization, private payload exclusion and existing action behavior.
- `module-policy-live/browser-policy-live.json`: six browser UI changes after publication, acknowledgement, previous-audience retirement and new-audience delivery, 313–814 ms with one owner read each and no unrelated learner refresh.
- `module-final-concurrent/concurrent-load.json`: 24 simultaneous authenticated streams, 144 successful mixed Workspace requests, 161 ms p95 publish-to-24-recipient delivery, maximum concurrency 16, p95 Workspace 1621 ms. SQL measurement is retained as diagnostics only.
- `module-realtime-backend-fast-final.log`: 635 fast checks passed.
- `module-realtime-mobile-all.log`: all 2,506 mobile/shared tests passed after aligning mounted harnesses with the new shared event policy, including real query observer recovery, calendar and private Gate/Assistant UI behavior.
- `module-idle-runtime/browser-module-idle.json`: seven authenticated browser views (insights, timetable, assessments, fees, repairs, gate and restricted care), each with a successful owning query and stream, then zero scheduled owner/Workspace reads over 65 seconds. Seven screenshots retained.

## Release boundary

The isolated build includes all source changes through migration 418. Existing production HA and alert delivery are previously verified. Cloud role separation and the managed request-woken worker require current, explicit approval under the repository's separate topology authorization rule. They have not been newly provisioned or promoted. Production deployment remains open, along with actual cloud concurrency, managed invoker and cost acceptance.
