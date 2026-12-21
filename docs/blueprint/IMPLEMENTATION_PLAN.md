# Current delivery and next work

Updated 8 November 2026. This is current bounded delivery status, not a release diary
or a claim that the full product blueprint is complete. Requirements live in the
[contract index](README.md); repeatable checks, exact receipts and fixture tours
live in [Verification](../VERIFICATION.md). The original chronological record is
recoverable through its [archive manifest](../VERIFICATION.md#documentation-recovery).

## Next architectural delivery — event-maintained cloud projections

The 21 December decision is recorded in the [Core read and real-time contract](THATCAMPUS_MODEL_CORE_BLUEPRINT.md#241-cloud-read-and-real-time-architecture-decision)
and [foreground interaction contract](THATCAMPUS_OPERATING_EXPERIENCE.md#111-calm-real-time-updates).
Current production is healthy and HA was proven; [baseline and failover receipts](../artifacts/implementation-completeness/workspace-reliability-ha/README.md)
show remaining request-time composition and polling. The repair and resource-return projections, set-wise Core responsibility read,
initial Workspace cursor and foreground SSE transport are implemented. Isolated
PostgreSQL and browser acceptance includes cross-tab leader handoff. Remaining
owners, complete snapshot parity, polling reduction, cloud capacity and release
acceptance are open. Set-wise assignment handoffs, separate runtime roles and
source-immutable outbox delivery and four-owner batch discovery are also implemented. Local mixed testing with
24 live streams initially produced 138.33 SQL calls per Workspace request.
Batched Work source discovery and bounded academic occurrence reads reduced that to 111.83 SQL
with p95 1593 ms at concurrency 16, and cursor replay after stream interruption passed.
Transport movement source batching and scoped permission consolidation are implemented;
The next measured local checkpoint batches exact current-account recipients and community reads across owning domains, reducing director and teacher agenda reads to 96 SQL calls, with navigation at 76 and 78 respectively. Legacy Work now uses 28 conservative negative source predicates. Local mixed load at 24 streams averaged 66.17 SQL per request and p95 1.241 s at concurrency 16. The two persisted fact families have scoped recovery and a verified partial response while a fact awaits recovery. The subsequent grouped Finance, visit, care and departure discovery reduces director agenda/navigation to 62/42 SQL and teacher to 69/51. Stream health/replay and live membership revocation passed real isolated runtime tests, and the published campus-date calendar source now suppresses healthy scheduled polling. Hidden authorized temporal deadlines are partially covered. Accepted Dining session and report facts now join repairs and resource returns as persisted source families with exact rebuild support, 32 owner/HTTP/COW checks and 633 fast checks. Shared learning/staff/assessment discovery and twelve conservative supplementary source predicates now give director 42/31 SQL and teacher 49/40. The local mixed 24-stream test averages 41.83 SQL and p95 994 ms at concurrency 16 with zero errors. The next-transition contract also covers future actor endpoints, team/role/learning/cover authority, exact assessment and stay boundaries, and timezone-aware weekly duty starts/ends and offset changes (72 tests). The shared initial membership and campus read, canonical authorization fence and realm lookup now bring director agenda/navigation to 37/26 and teacher to 42/33. A new local mixed load averages 35.83 SQL per request, zero failures, p95 1177 ms at concurrency 16. The next grouped source-owned repair, resource-return, community/policy and attendance candidate read gives director 30/19 SQL and teacher 33/24, with exact seven-role parity and 45 focused checks. Hidden attendance deadlines and school civil midnight are now covered. Local mixed load averages 28.83 SQL, zero failures, 400 ms event fanout p95 and p95 1343 ms at concurrency 16. Browser Work acceptance now proves notice publication, acknowledgement and cancellation, and report-to-verified repair changes in 296–1016 ms with no unrelated parent read. Dual staff/admin notice authorization and duplicate recipient selection were corrected. Measured grouped-query execution identified unused attendance-mode branches. Specializing the actual mode and reconciling a concurrent rule change preserves exact parity for all modes and reduces the observed teacher discovery time. Local mixed 24-stream p95 at concurrency 16 is now 1310 ms with 28.83 SQL and zero failures. Learning Work now batches exact reviewer authority and current handover references (teacher agenda/navigation 30/21 SQL). Browser testing found and fixed missing frozen-learner publication refresh, covered learner/guardian event scope, and verified the assignment lifecycle and automatic cutoff 665 ms after the deadline. The mixed 24-stream run retains zero errors, 28.67 SQL and p95 1363 ms at concurrency 16. Migration 406 repairs policy register and former-audience event delivery, with six browser Work transitions in 803–818 ms and exact publication/acknowledgement/retirement scope. Current Care owner/recovery and recent verified repair facts now share the grouped owner read, bringing director agenda/navigation to 27/16 and teacher to 29/20 SQL. Seven-role exact parity passed after a same-day policy acknowledgement scope regression was reproduced and corrected. The latest local mixed load averages 28.5 SQL, p95 1314 ms at concurrency 16, with 24 streams and zero failures. Exact grouped campus event duty and register candidates now supply current and hidden window transitions and lower director agenda/navigation to 26/15 SQL and teacher to 27/18. Latest concurrent local verification averages 27.67 SQL and p95 1408 ms at concurrency 16, with 24 streams, zero failures and 332 ms event fanout p95. The scoped assessment calendar now combines its exact class and course owner relation, eliminates private-result reads for calendar authorization and reuses the current Core identity for read-only academic and event owners. Director agenda/navigation is 21/14 SQL and teacher 22/17. The latest mixed load passes 144 requests and 24 streams with 24.17 SQL, p95 1292 ms at concurrency 16 and zero failures. The Live publisher now waits for a transactional empty outbox wake or durable retry/recovery deadline, reducing idle claim scans to one over 16 seconds and event fanout p95 to 114 ms across 24 streams. A restarted worker delivered 596 ms after a retained retry deadline. Seven-day Cloud Monitoring usage and database CPU/connection metrics are retained; current production remains unchanged. Accommodation now maintains minimum accepted source facts and shares the exact Work and agenda read, including custody and route availability. Reassignment withdraws the former recipient’s Work using immutable predecessor evidence. All seven role parity checks, 14 native accommodation checks and 12 affected browser lifecycle updates (397–681 ms, one reconciliation each) passed. The 24-stream load retains 24.17 SQL, p95 1324 ms at concurrency 16, zero failures and 111 ms event fanout p95. The request-only outbox role now uses the same durable publisher and a neutral managed wake promoted only after a real accepted Live transaction commits and releases its connection. Real PostgreSQL verifies rollback, savepoints, zero idle claim scans, bounded request drain and idempotent repeat delivery. Signed invoker and role-route checks pass locally. Managed role deployment and actual Pub/Sub/Scheduler authentication remain unverified. The initial Live realm/current-actor read and final authority fence now use the same canonical Core endpoint and membership relations in a coherent SQL statement. The after-snapshot account revocation test passes. Director agenda/navigation is 17/10, teacher 18/13; mixed 24-stream load has 20.17 SQL, p95 1333 ms at concurrency 16 and no failures. The focused release checks are wired into CI. The target remains 5–15 SQL and p95 <= 1 s; full persisted projection parity, general Workspace polling cutover, remaining temporal transitions and cloud acceptance remain open. See the retained
[event-maintained Workspace evidence](../../artifacts/implementation-completeness/event-maintained-workspace/README.md).


**Module coverage checkpoint, 21 December:** the operational client now uses one shared event read policy across all owner routes. The controller inventory classifies 343 GET paths (317 campus event policies and 26 distinct control-protocol routes), and the retained event inventory verifies 167 distinct source event names and 67 refresh hints. Migrations 411–418 cover current restricted-care ownership, campus rule and term changes, invitation delivery, private QR invalidation, fee checkout status, Assistant lifecycle and photo attendance. Healthy foreground operational reads reconcile from exact source events and documented time boundaries, retaining bounded recovery on transport loss. Focused PostgreSQL/HTTP, browser policy, and concurrent-role tests are retained in [module event coverage](../../artifacts/implementation-completeness/event-maintained-workspace/MODULE_EVENT_COVERAGE.md). Managed cloud role promotion is still subject to the explicit topology authorization and release verification.

**Notification trail checkpoint, 22 December:** the authenticated bell read now exposes grouped unread destinations for the selected institution under the existing visibility and preference predicates. One shared client cache derives tab, directory and record indicators. Recipient-scoped notifications invalidate the bell on the existing DT Core stream, including committed operational notifications. Exact owner acknowledgement and open-work counts retain their independent semantics. A synthetic coaching browser session verified live cross-session read propagation and removal of the Messages dot while other areas and outstanding work remained marked. See [verification and screenshots](../VERIFICATION.md#notification-trail).

1. Inventory all source events, projections, time dependencies and visibility boundaries;
   retain baseline SQL, rendering, cloud usage and exact role/source parity fixtures.
2. Implement incremental persisted Core read models, checkpoint/rebuild and safe
   migration of Today, Work, Areas, badges, and other high-read views by measured need.
3. Connect the existing authorized SSE server to the universal Expo clients, define
   coherent snapshot/cursor handoff, narrow cache invalidation, and manual/foreground
   reconciliation. Cut healthy polling by screen after parity, revoke and gap tests.
4. Validate cloud roles and concurrency, event delivery, cost per active user and
   recoverability on cloud infrastructure. Use independently bounded stream capacity
   and managed delivery where warranted. Preserve HA, monitoring and aggregate pool
   budgets; review actual cloud sizing against measured workload.
5. Run mixed read/write and stream tests, offline/reconnect, controlled failover,
   projection rebuild, privacy/revocation and browser/native acceptance before rollout.

## Personal campus briefing and operational work

The [19 December operating-experience decision](THATCAMPUS_OPERATING_EXPERIENCE.md#5-today)
separates personal campus life from unresolved responsibilities. Today includes the
connected current civil day and the next seven days in chronological groups. Work
retains all eligible open needs-me and waiting items with search, source, priority,
and date filters. It discloses recent actual source outcomes and source limitations.
Areas remain one authorized domain catalogue; More owns setup and account settings.

The shared workspace now reads Academic, Operations and Community source owners.
It projects complete eligible schedules within the horizon, direct addressed notices,
assessment and reporting stages, resource returns, visits, accommodation, departure,
care recovery and other existing responsibilities using their current domain access.
Existing owner actions, receipts and source states remain authoritative. The current
local implementation has authenticated multi-role and isolated domain verification.
See [Today and Work capability verification](../VERIFICATION.md#today-and-work-capability-verification)
for scope, complete evidence and release gates. The dedicated sales demo was published and verified on the coaching and school
accounts. The customer release has passed its complete verification and guarded
deployment. Physical native-device acceptance remains separate.

Today includes a tucked-away published campus overview for authorized Live accounts.
The ordinary feed starts with the date and time. Pulling down or using its map
icon reveals only the full-bleed published drawing and scoped spatial activity,
issue and capacity indicators. The compact 210/240-point window fits the
actual campus with immersive surrounding scenery. Map actions remain inside the drawing. The full campus viewer uses the shared live marker layer and
maintains its explicit layout-only and detailed source filters. See the
[verification](../VERIFICATION.md#today-live-campus-and-staff-leave-verification).

## Published virtual campus viewer

The focused map viewer retains the shared Back navigation and supplies a compact
campus identity, fit-first map, expandable phone details sheet and desktop
inspector. Building, floor, room, equipment and live-marker selections name the
exact entity and expose the current authorized action first. Search, map layers
and settings remain separate. The [verified local walkthrough](../VERIFICATION.md#published-virtual-campus-viewer-experience)
records the owner and guardian flows, exact resource report handoff, navigation
and camera interactions, and the refreshed 8082 preview. Hosted school and
coaching browser checks passed on the dedicated sales release. Build 53 was
installed and launched on the owner's iPhone 15. Customer CI,
immutable release promotion and public health checks passed.

## Sales demo entry

The [sales entry contract](PROGRESSIVE_CAPABILITY_ONBOARDING.md#sales-demonstration-entry)
uses PIN, institution and account selection. Aaroh Learning Centre (coaching)
and Nirvaan Grove School are available with eight distinct accounts each.
Meridian Institute of Engineering & Technology is available with 17 showcase
accounts across Coimbatore, Srinagar and Lucknow, and 24 additional faculty
accounts. The dedicated service uses ordinary tenant-scoped authentication
and domain workflows.

Nirvaan Grove School contains 240 learners, 240 linked guardians, 24 active staff,
ten classes, published timetables, attendance, assessments and reports, connected
operations, fictional fees, and a published navigable campus with 36 mapped places.
See the [school fixture and live checks](../VERIFICATION.md#sales-demonstration-fixture-nirvaan-grove-school).
The transfer preserved the existing coaching business records. The school now
has an independently reviewed staff leave delegation, one approved future leave
and one pending request, verified through the ordinary hosted endpoints.

The engineering fixture has 1,080 adult course learners, 76 active staff, three
B.Tech programmes, 36 intake groups, 180 course offerings, 648 weekly sessions,
1,080 published progress reports, realistic operations and three published editable
campuses. See [engineering fixture and live checks](../VERIFICATION.md#sales-demonstration-fixture-meridian-institute-of-engineering--technology)
for initial verified workflow coverage. The [college workflow follow-up](../VERIFICATION.md#college-role-workflow-completion)
adds adult Finance, course announcements, confidential learner wellbeing and college
governance policy publication and acknowledgement. Authorized operational fee routes
are available. Both the dedicated sales and customer releases passed deployment and
public smoke checks. The dedicated sales release also includes bounded roster
retrieval and exact session resolution under concurrent map reads.

Three consecutive incorrect PIN attempts per validated ingress client trigger a
15-minute lockout, shared across web and native. The signed selection grant
expires after five minutes and is restricted to server-verified demo accounts.
See the [PIN verification](../VERIFICATION.md#sales-demo-pin-entry-19-december-2026).

## International institution setup

The [coaching sales-demo fixture](../VERIFICATION.md#sales-demonstration-fixture-aaroh-learning-centre)
exercises the ordinary institution profile, staff/learner relationships, teaching,
attendance, assessments, reports and operational workflows in isolated fictional
data. The remaining coaching policy-pack review is tracked by Governance.

[First setup and research](PROGRESSIVE_CAPABILITY_ONBOARDING.md#61-one-first-setup-for-each-new-workspace),
[configuration scopes](UNIVERSAL_INSTITUTION_MODEL.md#13-locale-jurisdiction-and-terminology)
and [academic structure](PEOPLE_GROUPS_AND_CONNECTIONS.md#academic-structure-for-multiple-education-models)
define the product direction. The first implementation is available in an isolated
preview. Founders pick a purpose, optionally save shared preferences, and continue to the
ordinary domain action. Fresh sign-in restores an unfinished draft, and current-domain
continuations keep precedence. Institution settings edits the same saved profile.
First Gate setup asks for a confirmed operating zone before generating a site. Existing
physical sites keep their own configured operating clocks. Institution and
Campus Setup validate new country choices against the picker catalogue. Existing
unknown values survive unrelated edits without driving a locale default or a new
Gate site's country.

Academic Setup leads to the existing class, programme, subject, period and People import
owners. It supports rolling batches and workshops before roster assignment, and dated
programme intake groups tied to an existing programme. Calendar-year labels join existing
split-year labels without modifying previous keys. Campus Setup stores a site's country
and zone independently. Academic and campus screens read approved display defaults from
the selected store. Core command, event and receipt machinery was reused.

The academic setup review, catalogue and create form now use the same institution
vocabulary, including regional higher-education defaults and explicit overrides.
Campus edits from older clients retain the stored time zone when they omit that
field. Both changes are covered by the [current verification](../VERIFICATION.md#international-institution-setup).
The member-safe institution presentation read supplies approved vocabulary and
locale. Academic Setup uses it for its display defaults. The restricted staff
Assessment form uses it for the subject label and reviewed date format while
keeping the actual assessment time zone. Existing Campus Setup reads are still
used for authorised campus and room placement. Campus Setup now saves and resets
a campus regional format using the existing campus revision. Teaching Schedule
month and year summaries apply the selected campus format or its inherited
institution default. The existing campus and programme editors now save and
reset academic vocabulary. Campus placement and course screens consume their
own scope. First setup now retains the reviewed institution starter terminology
version and its six values independently of regional formats and custom labels.
Institution Settings previews a changed suggestion before an administrator adopts
it. The existing programme editor now saves and resets regional format.
An authorised course uses its programme wording and format, inherited from
institution defaults where unset. Saved course plans with a physical place use
explicit campus format and programme academic wording. Their detail explains
conflicting choices while the scheduling zone remains independent. Additional
contextual editors and reports, scoped starter presets and calendar bindings
remain open.
An eligible class teacher can now open Assessments from Areas and plan their
first class test before receiving an examiner assignment. Workspace discovery
and the assessment owner use the same dated teaching and reviewer scope.
The administrator still schedules the draft.
Recurring class timetable now includes named teaching periods and limits class
and target choices to the selected calendar and year. Insights distinguishes
parallel classes and applies the exact teaching period to selected class
Analytics. Principal Insights counts historical placements within their supported
dates. Institution and campus Insights can also select one exact teaching period
for aggregate attendance, assessments, registers and enrolment. The existing
campus appointment and primary-placement scope continue to govern those reads.
A course room now supplies the campus time zone during draft and publication.
Online and off-site courses accept the reviewed scheduling zone. Publication
checks for overlapping instants across local dates and retains accepted times
after a campus clock change. Activity register authority continues to follow the
institution day while session dates follow the occurrence.
Migration 353 establishes calendar identity and teaching, grading and intake
purposes without rewriting existing terms. Daily Plan distinguishes compatible
periods from ambiguous overlaps and preserves issued plan references. Daily class
Attendance scopes register selection to the class’s calendar. It retains the exact
teaching period on opened registers, capture batches and authorised queue links.
The first Attendance setup API keeps an existing class on its own calendar,
uses the institution calendar for new classes and opens the first scheduled day.
Activity Planning now shows the exact class calendar and teaching period in
the draft review. Adding the same class as a participant group leaves its roster
bound to the selected period. Course Setup distinguishes identically named terms
by calendar and keeps intake and grading windows out of teaching choices.
People enrolment and CSV choices now identify their teaching calendars, and CSV
upload requires an explicit teaching period. Compatibility writers apply the
same class and teaching-calendar guard. The existing Promote a class editor
filters compatible classes and binds named-calendar confirmation to the reviewed
roster and effective dates. Future placements take effect in the People current
placement when the destination date arrives. Issued records retain their
original placement. The [enrolment and promotion checks](../VERIFICATION.md#international-institution-setup)
cover the dated review, browser confirmation and selected-world isolation.
The class Assignment composer and publication owner now use exact teaching
periods from that class’s calendar. Published audiences and submitted work
retain their original references. Assessment creation, scheduling and a new
roster freeze validate the class's exact teaching calendar. The Assessment
and Report forms identify the calendar and filter the class choices. New class
schemes use that same teaching calendar. Issued reports and freezes retain their
original references after a class move. The verification section links the
focused scope and historical correction checks. Academic Structure now creates
and renames named calendar identities using exact catalogue receipts and an
additive revision migration. The same catalogue writes and recovers named teaching,
intake and grading periods and classes. Teaching dates in separate calendars
can overlap. Named classes select a compatible teaching period, and first
Attendance uses that exact authored calendar. Prepare academic year supports
named calendars and explicit source teaching periods. Copied timetable drafts
remain unpublished, new terms remain inactive, and legacy institution requests
retain their existing scope. Campus and programme editors save an optional
current calendar default. Class creation from Campus Setup and new course
setup use the relevant default, allow an explicit override and keep existing
record bindings. Each editor can schedule one replacement or reset and retain
the reviewed operating midnight across later clock edits. Programme intake
combines campus and programme defaults, asks for an explicit calendar if they
disagree and saves a reviewed intake-window revision with the existing People
group. First Attendance and the linked daily-class register now take their
operating clock from the class's primary campus. An already bound register keeps
its accepted time bounds. Assessment cycles can retain a separate reviewed marking
window while the teaching period continues to identify the roster. An automatic
exam policy respects that window and can still finalize attendance independently.
Report schemes can separately review a window that sets the first day for
generating from published marks. Review, issuance and corrections retain their
existing authority and evidence. Further combined-scope consumers, downstream
calendar coverage and site closures remain open. Recurring timetables
now retain a clock for every published period date. A linked room or the class’s
dated primary campus supplies the zone. Conflict checks compare accepted instants
across civil dates, and the published arrangement displays the zones it used.
Daily Plan now retains the operating clock for each published period and checks
room, class and teacher conflicts across civil dates. The draft and published
plan show the applicable zone per period. Calendar exports use the same retained
instants and preserve the selected schedule date and audience. Campus-scoped
closure data now filters the effective teaching timetable and blocks affected
Daily Plan publication without changing sibling campuses. The Core timeline
preserves the active closure when institution and campus closures overlap and
restores teaching after the last condition is removed. Working days and
holidays now reviews, publishes and removes campus closures through the
existing calendar owner. The command checks current campus scope, protects
recorded attendance and teaching, reconciles affected cover and targets emergency
notifications to affected teaching audiences. Wider multi-site operational
coverage and native acceptance remain open.
Calendar and saved Attendance now use the member-safe institution regional format
for month display. An institution can choose the first weekday independently or
use the regional order. Both grids retain the same civil dates. Teaching patterns
and closures remain with their operational owners.
The calendar-year school acceptance used an ordinary new founder account,
one exact January–December teaching period and the first Attendance setup.
The submitted register retains both the original mark and its reasoned
correction. An upcoming closure reports that no attendance is required,
while a future scheduled teaching day still shows when attendance opens.
The selected date and corrected attendance survive a renewed sign-in and
an independent calendar week-start change. A split-year school rehearsal
preserved the archived calendar keys, homerooms, import receipt, attendance
and an issued report through migrations 353–370 and year rollover. Reusing
the class structure created inactive terms and timetable drafts. The
read-only campus register view now opens exact daily records and history
using existing authority. The wider restricted-role repeat remains open.
An interruption inside migration 353 rolled back its schema and ledger
entry. The standard retry applied all 18 outstanding migrations through
370 and retained all 12 original record groups in the synthetic upgrade.
The standalone setup header now keeps the review's Back action available
after a fresh sign-in. A mixed founder resumed a private draft, returned
to edit learning choices, recovered a save whose response was lost, and
created a school class and a university programme in the same workspace.
Fresh coaching and vocational founders used the first-group path with
their confirmed scheduling zones. A returning founder can switch between
institutions without carrying the previous scope or terminology across.
The same institution can restore default wording, and Academic Setup
explains confirmed permission loss while retaining retry for a temporary
failure. The cross-role matrix and native runtime acceptance remain open.
The scoped timetable uses the approved institution or selected campus
format for lesson dates and times. Activity review, saved plans and plan lists
use the same approved display precedence. A course may retain its programme
terms while using its physical campus date and clock format. A new sign-in retained non-Latin setup
names and terminology. A sibling campus, an unrelated learner and a
revoked timetable appointment were refused by the owning timetable API.
The [multi-programme workload](../VERIFICATION.md#multi-programme-academic-workload)
verified separate calendars, scoped pagination and exact replays across four
sites, 12 programmes, 72 courses and 144 plans. The same bounded catalogue
reads batch related records. First-page queries fell from 166 to 18 for plans
and from 53 to 15 for courses. No migration was needed.
Recurring timetable tests cover both gaps and repeated times for New York
and Lord Howe. In the combined London and Perth browser journey, Today
showed each site's local date and the recurring timetable kept distinct
instants for the same wall time. A campus-only closure left the sibling
active. Removing overlapping campus and institution closures in either
order restored teaching only when no applicable closure remained.
The closure review now states the impact of the selected scope and clears
the prior save message when a new review opens.
An authenticated Perth register retained an offline observation through a
browser restart and recovered its exact receipt after the response was lost.
Sync produced one submission revision. The notice now asks the user to
confirm submission through sync. With staff access revoked, the submitted
request and roster read were refused and the queued observations stayed on
the device. Once access returned, a manual retry recovered the original
capture. Native restarts remain part of acceptance.
The Android QA register now stays on its authorized signed roster when its
workspace refresh loses connectivity. The emulator verified offline save,
restart, exact recovery after a dropped response and a correction kept on
device without changing the accepted server revision. iOS runtime remains
open.
Native institution setup can find countries by common name or code and time
zones by their IANA identifier. Runtimes without region display names use
English labels for supported format choices.

Elective selection and review agree on programme eligibility for courses
sharing a teaching period. The combined authenticated university journey
verified linked intakes, same-subject sections on separate calendars, a
shared lab with independently enrolled participants, a timetable collision
and a reviewed elective transfer. Plan an activity supports hybrid and
online workshops through its existing room and joining-link fields. The
vocational founder journey covers workshop setup, learner and instructor
selection, publication in a selected scheduling zone and learner access.
Basic learning groups support dated enrollment starts and ends. The ordinary
Activity and Attendance owners verify an open-ended coaching schedule, a
reviewed future roster change and retained submitted attendance without an
academic calendar.
Full cross-role and native acceptance remains open.

Student Care directs users to emergency services for the incident location
and requires an explicit external authority for a reporting record. A reviewed
emergency-contact directory remains outside the current intake contract.

Finance checks completed institution country before admitting new INR
charges, paid events or optional RSVP invoices. Older institutions without
a verified setup choice retain their INR ledger workflow. Sandbox checkout
requires confirmed India for a new order. Existing INR records and exact
command recovery retain their access checks. Authorized operational Fees and
fee-review Work routes are visible in beta; the Finance Insights destination
and fee onboarding starter remain paused.
Governance asks an administrator to confirm the regulatory jurisdiction and
recalculates carried policy packs. The same eligibility check protects the
register and policy authoring, submission and publication. A scope change
preserves published versions and acknowledgements and allows returning a
pending review to draft.

Today follows the selected campus’s civil date and retains each item’s published
zone and source link date. Exact academic periods are read by accepted interval
overlap, and dining uses the same view-day boundary. Work preserves existing
operational scope and class placement uses the selected campus date. Daily Plan
uses the selected campus date for an unplaced class when the administrator
chooses a one-day campus. It preserves class placement, term restrictions and
the published clocks of periods that have started. Supplemental class
activities coexist with the repeating schedule in the combined agenda.
Only academic versions can replace the recurring timetable, and changed
Daily Plan periods recheck published activity clashes. Cross-zone occurrence
ordering is verified on accepted instants. Activity publication applies the
approved full-day or half-day leave interval in the institution’s clock, including
activities in another time zone. Staff leave preview and approval compare that
interval with the retained instants of published class periods, including a
period on the previous campus date. The selected lesson also governs automated
cover fallback and expiry. The [verification receipt](../VERIFICATION.md#staff-leave-cover-across-campus-clocks)
covers staff preview, authorized approval and exact retry. The subsequent
[cover availability check](../VERIFICATION.md#cross-campus-replacement-availability)
verified the cross-date conflict at offer and again at acceptance, exact retry
and effective staffing on the original lesson date. Cover now checks standalone
activity commitments through their published recurrence and reviewed roster.
Activity publication reciprocally checks accepted operational cover, including
future dates outside the initial occurrence window. The [standalone activity
receipt](../VERIFICATION.md#standalone-activities-and-cover) covers both booking
orders and cancellation. [Configured cover delivery](../VERIFICATION.md#configured-cover-delivery)
verified the authorized available recipient, one Work item, the rendered
notification link and exact acceptance and retry. The approved replacement rule
was seeded in the isolated fixture. [Cover response deadline and expiry](../VERIFICATION.md#cover-response-deadline-and-expiry)
now notify administrators once, return an expired duty to review, close its
retained message, and permit a freshly reviewed replacement. [Staff cover offer
rule approval](../VERIFICATION.md#staff-cover-offer-rule-approval) verifies the
existing Operating rules editor, explicit selected accounts and timing, legacy
rule replacement, durable approval replay, stale review refusal, activation
rollback, and disabling with a real outstanding configured offer. Native runtime
and broader cross-role acceptance remain open. [Event and Examination conflict verification](../VERIFICATION.md#event-staffing-and-examination-availability)
covers the administrator's Event entry, newly published Event duties, retained
venue dates, cancellation, exact refusal recovery, and physical Examination
scheduling against an invigilator's neighboring-date duty. [Legacy Event duty
availability](../VERIFICATION.md#legacy-event-duty-availability) checks active
published sessions with missing duty claims or no schedule footprint, including
cover acceptance, activity publication and cancellation. [Daily Plan conflict
and recovery](../VERIFICATION.md#daily-plan-event-and-examination-conflict-recovery)
verifies a changed lesson against a Honolulu Event and scheduled Examination,
legacy class-test containment, exact refusal replay through compiled HTTP and
the native pending action journal. [Physical examination invitation and readiness
verification](../VERIFICATION.md#physical-examination-invitation-and-readiness)
checks authenticated institution policy approval, invited staff Work and response,
refusal before roster freeze, neighboring-date teaching conflicts and exam-day
completion for a class, plus the existing course practical amendment and
completion. [Examination venue clock authoring and retained history](../VERIFICATION.md#examination-venue-clock-authoring-and-retained-history)
verifies the exact room clock, stale review, local roster date, course amendment,
Calendar range, legacy fallback and rendered arrangement edit. Native runtime,
complete rendered exam creation and wider cross-role acceptance remain open.
[Event venue clock authoring](../VERIFICATION.md#event-venue-clock-authoring)
verified the actual editor, local date and time validation, independent
session sites, named locations and retained publication time zones.

Arrange visit uses the selected room or campus clock. The server rechecks
that destination at confirmation. It records the reviewed clock and exact
instants for manager, organiser and visitor views, while older plans keep
their accepted times and display fallback.

The [current acceptance checkpoint](../VERIFICATION.md#current-acceptance-checkpoint-18-december-2026)
records 137 focused backend passes and six ordinary browser journeys. Each of
the eight international setup cases has concrete evidence. The subsequent [regional presentation and coaching checkpoint](../VERIFICATION.md#regional-presentation-and-coaching-completion)
closes the rendered coaching register, verifies format changes in a current
Android QA client, and fixes explicit and inherited campus clocks plus the
class activity feed date window. It also applies the approved format to Today,
Insights, learner results and leave. [Class-test operating period and dated roster](../VERIFICATION.md#class-test-operating-period-and-dated-roster)
closes the exact operating period check, teacher authoring, administrator
draft correction, Calendar clock and dated marking roster across civil dates.
[Company geography and Gate visit formats](../VERIFICATION.md#company-geography-and-gate-visit-formats)
closes the company initial country and timezone path, neutral foreign governance,
the foreign INR gate, exact duplicate-review recovery and the Gate destination
format projection. The browser verified the first administrator's inherited
geography and a cross-zone visit. [Regional intervals and examination presentation](../VERIFICATION.md#regional-intervals-and-examination-presentation)
closes examination and residential outing format gaps, with the issued print
UTC release-date convention retained. Remaining work includes the other
source-candidate audits and final acceptance reconciliation. The [class practice and attendance reminder checkpoint](../VERIFICATION.md#class-practice-and-attendance-reminder-scope)
closes the class diary’s teaching-period and campus-date gap and the archival
attendance reminder scanner’s cross-midnight daily/session gap. The [staff leave and retained class-test calendar checkpoint](../VERIFICATION.md#staff-leave-and-retained-class-test-calendar-selection)
keeps existing leave policy years and class assignment choices visible, and
verifies the legacy class-test save, exact roster, publication and cancellation
through the ordinary app. [Academic Work operating dates and teacher assignments](../VERIFICATION.md#academic-work-operating-dates-and-teacher-assignments)
closes the campus-local draft urgency, next actual teaching day and retained
lesson due instant findings, including non-login staff and campus filtering.
[Academic editor regional dates and assignment deadlines](../VERIFICATION.md#academic-editor-regional-dates-and-assignment-deadlines)
closes regional presentation gaps in planning, important dates, learning and
report windows. Assignment authoring uses the service clock and refuses an
invalid optional deadline until corrected or explicitly cleared.
[Teaching lesson and scheduled attendance operating clocks](../VERIFICATION.md#teaching-lesson-and-scheduled-attendance-operating-clocks)
closes the cross-zone lesson report, legacy scheduled-register materialization,
QR and canonical attendance import findings, preserving older fingerprints.
[Teaching feedback calendar eligibility](../VERIFICATION.md#teaching-feedback-calendar-eligibility)
closes the campus date and independent class picker findings, including current
student and guardian routing, Work, notification and submission checks.
[Named calendar class batches and campus-local academic availability](../VERIFICATION.md#named-calendar-class-batches-and-campus-local-academic-availability)
covers scoped bulk class creation, the scheduled register completion cutoff,
the residential room conversion guard and the current relationship class date.
[Academic attendance projections and regional operating presentation](../VERIFICATION.md#academic-attendance-projections-and-regional-operating-presentation)
closes the subject attendance projection, named-calendar principal rollup,
learner and guardian date, campus Analytics and Insights clock, and reviewed
regional People and operational display findings.
The [assignment and operational format receipt](../../artifacts/beta-polish-local/international-operations/assignment-and-format-closure/verification.json)
covers the class-campus assignment eligibility and exact audience, regional
operational display fallback correction and institution-approved assigned-class
wording.
The [final ordinary review](../VERIFICATION.md#final-ordinary-international-setup-review)
closes the international institution setup and academic operations goal's
24 in-scope checklist items. The final scoped fixes apply the dated class
campus vocabulary and equipment campus format. Both synthetic acceptance
rounds are retained, including current founder first operations and returning
administrators, staff, learners and guardians, role changes, cross-site scope
and exact offline recovery. Twenty-one focused backend tests, 2,431 mobile
tests, both type checks, ordinary build, three exports and twelve browser test
runs passed. The iOS runtime is unavailable locally. Institutional pilot and
production/store acceptance remain separate. Simulation development, runtime
and acceptance are deferred by owner direction. Interface translation, independent credit
schemes and awards, connector certification, country-specific compliance and
cross-institution legal entities remain separately scoped. The app stays English.

## Pilot follow-up on the isolated preview

The six reported pilot gaps were addressed in the active Expo app and owning
backend. Initial primary-campus setup can name a generated institution and
carry its confirmed zone into the default institution clock. An already-named
institution keeps its profile and clock. Older unnamed institutions can adopt
an existing primary campus through the current reviewed campus save. The
assessment landing shows the existing authorized coordination flow and academic
setup when the term is missing. Calendar and equipment presets prefill their
existing editors and keep the existing reviews.

Recurring Timetable and Daily Plan can assign teaching to active staff without
a login. A dated draft and its published day retain the exact assigned person
and keep attendance and coverage response authority separate. The
[Daily Plan verification](../VERIFICATION.md#daily-plan-teaching-appointments-without-an-app-account) covers the reproduced bug, browser publication and selected-world isolation. Repair intake can list an offline worker with an explicit app coordinator, who remains
responsible for the inbox, work updates and verification routing. See the
[local checks](../VERIFICATION.md#pilot-follow-up-onboarding-staff-and-screen-polish)
for the precise evidence and release limits.

### Ordinary app reliability and usability audit

The five-persona audit reached 109 route views and repeated eight focused views
on the initial corrected build. Its four original defects and the follow-up
ordinary workflow findings have implemented fixes. Learner Updates now uses
explicit reviewed learner audiences in the existing notices owner, exact self
access, private acknowledgement/choice, Work and notification visibility.
Guardian-only records retain their audience. Empty Reports, Departure, Dining
and Policies link to their existing next action; staff leave and messaging
show current setup and communication availability. The web shell clips the
scrolling area before the dock; deadline labels use compact durations and shared
screen controls no longer depend on the Resources feature. See the
[ordinary app audit verification](../VERIFICATION.md#ordinary-app-reliability-and-usability-audit)
for current checks, evidence and native/higher-volume acceptance limits.
Assistant, Virtual Campus and Simulation development remain parked.

## Verified local baseline

The latest normal activation is **release209/schema280**, fingerprint
`sha256:9d26530bb392241b87758aa195c387216b2ac8bf79277f58d18e81e66b2d2e9e`. The
[reviewed stage](../../artifacts/native-web-ui-20261029/profile-polish/visit-campus209-reviewed-stage.json),
[activation receipt](../../artifacts/native-web-ui-20261029/profile-polish/visit-campus209-activation-verification.json)
and [native Bearer check](../../artifacts/native-web-ui-20261029/profile-polish/visit-campus209-native-http.json)
bind the source-only campus-metadata correction, strict types/conformance and
preserved existing domain rows. The
[208 activation](../../artifacts/native-web-ui-20261029/profile-polish/visit-campus208-activation-verification.json)
retains migration279/280 proof, with
checksums through278, two protected worlds and unchanged environment/public origin.
The sole API supervisor remains ready. The regression proves campus metadata and
identity revisions stay unchanged; normal had no entire-campus visits before the
fix. Private Live/Simulation backups and prior205/208
binaries are retained. 208 contains the reproduced metadata defect; prefer repair
forward. 205 binary fallback is safe only before any whole-campus
visit is saved. Afterwards preserve current data and repair forward; no automatic
schema/data downgrade is authorized or claimed tested. Fresh209 captures are
required for the new destination shape; protected older worlds stay unchanged.
Coverage remains incomplete. Email remains off and the SMS adapter disconnected.
The profile API is now active, with 24 isolated private-profile checks; current
rendered profile/photo/phone-flow acceptance remains separate.

Live development is active at
[the same temporary HTTPS origin](https://quit-cloth-shore-listing.trycloudflare.com).
The managed Mac web host runs `mobile/scripts/serve-web-preview.cjs --mode
development --metro-origin 'http://[::1]:8084'`, using the SSD checkout, normal
`dev.thatcampus.web` job and existing port 5173/Cloudflare process. The same-origin
API routing to loopback8001 retains the cookie/CSRF ceremony and campus history; no Vite server
is involved. [18 HTTP/WebSocket checks](../../artifacts/native-web-ui-20261029/live-development-host-tests.log),
the [real Metro probe](../../artifacts/native-web-ui-20261029/live-development-existing-metro-probe.json)
and [isolated candidate](../../artifacts/native-web-ui-20261029/live-development-host-root-candidate.json)
verify local routing/HMR protocol boundaries. The
[public activation](../../artifacts/native-web-ui-20261029/live-development-public-activation.json)
and [rendered source probe](../../artifacts/native-web-ui-20261029/live-development-hmr-source-probe.json)
confirm the signed-in app and a component edit/restoration without reload, with
input retained and the owned test input cleared. Refresh an old frozen client
once; subsequent supported universal edits use Fast Refresh. Hook/signature
changes can still reset state. The eager development graph has a larger initial load and is not a
production deployment. Static exports remain for release review and rollback;
the [previous routing evidence](../../artifacts/native-web-ui-20261029/native-web-cloudflare-preview.json)
covers public authentication/data, map rendering, deep reload and Copy. Quick
Tunnel remains temporary and SSE-limited; the app continues ordinary polling.
One PostgreSQL 17 server hosts distinct application databases and
the explicitly retained isolated Simulation store. See the root [README](../../README.md)
and [backend operations](../../backend/README.md); do not start a second preview
supervisor over the maintained jobs. The [supervisor receipt](../../artifacts/native-web-ui-20261029/visit-onboarding205-supervisor.json)
records the sole normal launchd API service, `dev.thatcampus.api`, with its existing
plist and environment retained, one normal listener, rollback 204 and both private
database backups retained.
A Quick Tunnel URL is temporary, not a product
deployment promise. Git-dependent validation/push remains deferred while metadata
points into the protected Omnischool directory.

The owner reserved local8000 for Kite on12November. The existing managed API is
now on8001 and the5173 mobile web host proxies to that port. Local environment
and proxy/native development defaults were updated together. Six direct/proxied
liveness/readiness/release checks passed with identical runtime release identity;
24 existing proxy/web-host checks passed, including cookie, CSRF and native Bearer
forwarding. Exact local receipts are `.runtime/port-8001-{before,config,after}.json`.
Live/Simulation impact is transport-only: both keep the same domain routes,
tenant/world/session headers and stores. No migration, seed or domain workflow
was changed, and no full workflow regression is claimed for this port edit.

Owner decision, 29 October 2026: React Native/Expo is the sole actively developed
frontend across browser, iPhone, iPad and Android. Put new features and fixes there
once; freeze the old React/Vite implementation as reference/rollback only. The
bounded source audit covers all129 active routes and every identified screen/control
omission now has a universal source port. The app has no old-frontend runtime/type/
build dependency. The [native-only checkpoint](../../artifacts/native-web-ui-20261029/native-only-final-verification.json)
records 1604 passing mobile tests, TypeScript and web/iOS/Android exports at that
boundary. The earlier In & Out checkpoint records1630 tests; the visitor checkpoint
and its narrower later recovery checks are bounded separately below.
The [independent inventory review](../../artifacts/native-web-ui-20261029/native-only-inventory-independent-review.json)
verified1424 source fingerprints at that boundary. The earlier
[In & Out reconciliation](../../artifacts/native-web-ui-20261029/gate-raw-text-source-reconciliation-supplement.json)
verified1426 sources with unchanged routes, statuses and acceptance. The
[visitor reconciliation](../../artifacts/native-web-ui-20261029/visitor-active-parity-reconciliation/review.json)
records a later 1440-source boundary, 129 unchanged legacy routes and 80 capability
entries, including two unverified native-only visitor additions. The later
[icon/dock reconciliation](../../artifacts/native-web-ui-20261029/icon-polish/active-parity-reconciliation.json)
reviews 1443 sources, with unchanged 129 routes/29 groups/80 capabilities and all
acceptance arrays. Ten inventory tests and the source check pass; retirement
remains blocked by 29 groups.
Retirement still needs the owner's review of actual browser/simulator/emulator functionality,
data links/history and rollback. Physical-device checks are unavailable and are
explicitly removed as an old-web retirement prerequisite; hardware-only behavior
remains untested, separately from store/distribution readiness.

Owner polish direction, 30 October: validate shared UI iteration on iOS now. Keep
source/type and relevant logic checks; defer the Android and browser visual and
interaction pass together until before release. This sequencing does not waive
platform, domain, Simulation, recovery or release acceptance.

The current local phone-width polish pass is still in progress. Its latest
bounded work clarifies academic register navigation and daily-register labels,
and improves Resources, Accommodation, assessment and visit forms. The
[verification record](../VERIFICATION.md) distinguishes fresh browser evidence
from earlier proof and lists untested role, populated-state and native checks.
The latest attendance label source correction is not active in the running
local compiled backend; no app2 release is implied.

## Isolated app2 release

Conformance **225** serves app2 from source `182b012b2ea1edd2d01b11c8017637747eecc3f5` and revision `thatcampus-dt-r-182b012b2ea1-42558280411-1`. Campus invitation links clear their proof from the browser address and the join form. [Actions run 42558280411](https://github.com/EduveraIITA/Eduvera/actions/runs/42558280411).

Conformance **224** shipped to app2 from source `77cb27766bab5e201f58b0933326e4675f009c90` and revision `thatcampus-dt-r-77cb27766bab-42521304159-1`. The verification and password-reset links carry the proof into the app without a token field. [Actions run 42521304159](https://github.com/EduveraIITA/Eduvera/actions/runs/42521304159).

Conformance **220** shipped to `https://app2.thatcampus.com`, source `b8fac640ce16c56016615ce1a2ebdbc7ed21e7f1`, image digest `sha256:8e31ff71964c84c60e9500a0f73149d0ca61810cae3b1257b2f07fdf37af6101`. [Actions run 42506869281](https://github.com/EduveraIITA/Eduvera/actions/runs/42506869281) and the [release receipt](../../artifacts/core-completeness-2/ci-release-42506869281/release.json) record CI release revision `thatcampus-dt-r-b8fac640ce16-42506869281-1`, one-attempt migration `thatcampus-dt-migrate-jxr4g` and candidate/public smoke. [Actual CI](../../artifacts/core-completeness-2/ci-220-verification.json) passes 217 PostgreSQL cases across 43 files with zero skips/todo, 571 fast backend cases/90 files, 37 source/auth cases/4 files, 1980 mobile cases and 45 release guards, plus strict conformance/types/build/web export. The lint gate accepts 42 exact unchanged prior errors; ordinary whole-backend lint is not clean. [Live reads](../../artifacts/core-completeness-2/cloud-read-220.json) pass for director, faculty and student with every owned session revoked and refused; the bounded first-page course/Calendar reads do not establish a nonzero production course cycle. Email configuration and recipient acceptance are recorded separately below. Physical installation/performance, rendered amber/hosted Simulation, actual printing, all-role journeys and sustained capacity remain open.

The owner chose to keep the existing shared PostgreSQL server and limits: no new server, resize or pool/concurrency increase. Release 214 source-scopes activity horizon expansion, reuses current notification authorization in one statement/client, stops terminal-error campus polling, clears stale resource intent on explicit Campus navigation and corrects the reproduced floor canvas/Back problem. [Local recovery evidence](../../artifacts/app2-cloud-deployment/notification-recovery-review.json) retains exact source hashes, 7 real notification parity cases, 39 existing checks, 207 focused mobile cases including 11 recovery cases, and types/lint. [Nine worker PG cases](../../artifacts/app2-cloud-deployment/bridge-native-tests-final.json) include a real mixed academic/activity COW checkpoint, current-policy refusal and unchanged Live/sibling. [Local four-client load proof](../../artifacts/app2-cloud-deployment/notifications-concurrency-local.json) preserves exact results for 20 bell reads/four native session restores; the [owned test DB was removed](../../artifacts/app2-cloud-deployment/notifications-cleanup.json).

The [first 214 native login failed](../../artifacts/app2-cloud-deployment/concurrent-native-214-transition.json). [Read-only diagnosis](../../artifacts/app2-cloud-deployment/pool-214-diagnostic-review.json) records old/new process overlap, pool acquisition failure and a nested notification timeout; by 10:52 UTC the older group had drained. This failure remains evidence; later passes do not establish an uninterrupted upgrade. After drain, [three six-request hosted waves](../../artifacts/app2-cloud-deployment/concurrent-native-214.json) all pass in 2636/2553/2476ms with pool 4 unchanged and owned-session revocation/refusal. [Fifteen native API checks](../../artifacts/app2-cloud-deployment/native-read-214.json) pass, including workspace 2437ms, In & Out 103ms, visit options 189ms and scene 350ms. Published DT data includes 3 mapped buildings, 84 rooms, 261 fixtures and 269 recorded states. These are bounded API/data checks, not sustained-load, occupancy or physical frame-rate acceptance.

A later failure at 11:06 UTC occurred after the old process had drained: map and personal-context requests again timed out waiting for a pooled client. The [later diagnostic review](../../artifacts/app2-cloud-deployment/pool-214-later-diagnostic-review.json) retains both request IDs and unsuccessful reproduction attempts. Fresh map/mine/bell reads, a fair JIT on/off pair and 90-second periodic-worker sampling subsequently passed; they do not identify the cause or close intermittent reliability. Idle PostgreSQL sessions alone do not prove clients were returned to the application pool. No persistent JIT or capacity setting was changed.

[Six rendered browser checks](../../artifacts/app2-cloud-deployment/browser-cloud-214.json) pass for fresh floor canvas, exact computer/status, report prefill, Report Back with visible canvas/exact floor-room-resource context, Campus clearing prior resource/interior intent and canonical first-floor selection. No report was submitted. This closes the reproduced floor/Back case in the listed browser scope; the historical transient outdoor issue remains unclosed. Native Release build 3 is [installed](../../artifacts/app2-cloud-deployment/ios-build3-install.json), with permanent [origin/version](../../artifacts/app2-cloud-deployment/ios-build3-origin.json), [ABI](../../artifacts/app2-cloud-deployment/ios-build3-abi.json) and [code-signing](../../artifacts/app2-cloud-deployment/ios-build3-codesign.log) evidence. Recorded iPhone checks showed Today and map loading, but remote coordinate input did not reliably reach the phone; the owner's In & Out/Arrange visit check is pending. Full physical touring, mutations, frame-rate, heat and battery remain unaccepted.

[Migration 281 verification](../../artifacts/app2-cloud-deployment/role-source-forward-migration-receipt.json) retains 5/6 before, 6/6 after and 42/42 PG checks, unchanged historical migration/trigger identity and safe refusal of unchanged old 211 captures. No automatic world upgrade is implied. Lint accepts exact existing debt, not clean ordinary lint. The prior inventory retained 49 source-review findings; the current audit records 53 and 29 implemented-unverified groups; deployment does not close retirement or full-workflow acceptance.

Simulation continuation `22wz4` [failed](../../artifacts/app2-cloud-deployment/restore-continuation-result.json). The [remaining-only comparison](../../artifacts/app2-cloud-deployment/simulation-postdata-continuation-plan-20261031.json) matches 4597 table counts/238 sequence states and selects 17905 missing DDL entries (14707 foreign keys/3198 RLS flags), not full row-content equivalence. The newer [bounded shared-capacity packet](../../artifacts/app2-cloud-deployment/bounded-postdata-shared-capacity-plan.json), review `b1be4c07e1463bc874ab9ff9aacfa8b608c0223177dd70fd2c354c12277d24d9`, passes 18 policy cases plus [independent review/three additional failure probes](../../artifacts/app2-cloud-deployment/bounded-postdata-independent-review.json). The hard job limit is 900 seconds; work stays capped at eight minutes/1000 entries with one restore connection, short transactions, health-paced pauses and an admission fence. The exact reviewed packet has been uploaded and job `thatcampus-dt-bounded-postdata` created with a 900-second timeout; it has never been executed. Fresh exact-job/catalogue/target/health and terminal-controller checks remain required. Every bounded invocation or partial failure requires a new reviewed remaining-only plan; an ambiguous fence acknowledgement requires its separate inspected recovery. Retain private archives/worlds; no DDL retry or full hosted Simulation readiness is implied.

Ordinary attachment upload/download remains open after the bounded file probe. Build 3's Personal Team profile expired `2026-11-07T04:18:20Z`; cloud hosting does not extend signing, and no Expo Updates delivery is configured. Apple Support shows a case confirmation, but paid enrollment/App Store Connect/TestFlight remain unconfirmed. The approved provider window ended `2026-11-08T00:00:00Z` without cloud inference acceptance. Wider parity, hosted Simulation, sustained shared-capacity performance and complete physical workflows remain open.

Release 215 restricts teaching-context horizon expansion to activity sources, preserves the caller transaction, adds bounded pool acquisition/lease telemetry, and returns a canonical read-versus-unconfirmed-action 503 for exact acquisition failures, including Fastify's pre-controller rate-limit hook. [Real pool tests](../../artifacts/app2-cloud-deployment/pool-telemetry-validation.json), [source/safety review](../../artifacts/app2-cloud-deployment/215-independent-source-and-seal-review.json), the retained red regression and CI cover these changes. Pool size remains four. The earlier 214 failures below remain evidence; the latest passes do not identify their historical cause.

The [8 November functional audit](../../artifacts/core-functionality-audit/review.json) records the pre-closure serving release215. Director, student and faculty [ordinary native-API tours](../../artifacts/core-functionality-audit/cloud-personas.json) pass with five/four/four concurrent map reads in 3154/2768/3165ms, expected management refusals and owned-session revocation. Main-pool metrics show zero held/waiting clients at both observations and zero recorded acquisition failures; these counters do not cover every Simulation pool or establish uninterrupted availability. The [readiness probe](../../artifacts/core-functionality-audit/cloud-readiness.json) returns onboarding/profile successfully, optional SMS unavailable and Assistant `ready=false`. [Current flags](../../artifacts/core-functionality-audit/provider-config.json) show transactional email disabled and the Vertex allowance expired at `2026-11-08T00:00:00Z`. No email, SMS, inference or domain command was dispatched. Distribution is deferred by the owner while core closure is prioritized.

## Everyday Live workflow fixes

The beta preview now omits parked tools from the directories, setup, and
Insights. Calendar, Governance, Organization and Connected apps are visible again after isolated checks of publication, profile, organization saves and export. Ordinary unverified accounts can choose a starter path and provision a
campus. Email verification continues to gate actions that specifically require
verified identity. Fresh founders receive an active campus Work Profile. The
upgrade also repairs the exact historical founder conflict where an unfinished
bootstrap Work Profile on a second person obscures the original account
endpoint. It retains the unfinished record without the duplicate account link.
Reviewed, revoked and ambiguous identities stay under their owning workflows.
Current institution administrators can open the register projection without
becoming an appointed recorder or reviewer. The academic catalogue accepts legacy year separators while preserving existing
class-to-term links. Institution administrators can read Attendance patterns
without receiving register authority. Enrollment reviews can be discarded with
server confirmation, including after a dropped commit request. Campus and
Resources discard serializes with the exact write and reconciles committed
saves. The browser can preserve an encrypted copy of an unkeyed legacy request
and release its active lock after a current read. Verified Work
Profile and repair setup receipts close their editors. Visit setup can add a
missing meeting place in the form. That picker uses canonical campus paths
and room codes even without a published map. Its schedule check includes
recorded descendants of a building. Accommodation choices survive room-editor
changes and show the campus path and code when selecting rooms and exact bed
items. New Accommodation stays use the selected room's campus clock for
planning and retain that clock for saved dates and later end changes.
Resources issue and due-date review use the selected item's campus clock.
The accepted clock follows the loan through later catalogue changes.
Repair finish estimates use the linked place or item campus clock and
retain it with their receipts. Unlinked repairs use the institution clock.
Governance effective dates use the same date labels as Calendar and history.
Dining presents venue-local serving hours and uses campus-qualified places.
A reviewed one-time serving date retains its venue clock after site changes.
Older one-time records keep their accepted instants. A weekly date uses its
plan's retained zone. The remaining beta fixes are
tracked in [Beta acceptance](../VERIFICATION.md#beta-acceptance). The assessment
editor and existing results lifecycle now support an explicit
[sole-staff pilot](OFFLINE_ASSESSMENTS_RESULTS.md#roles-and-authority) with an
audited review and an independent reviewer handover when another staff member
gains app access.

The existing bell now includes repair handoffs, accommodation acceptance and
movement records, and directly activated responsibilities. Each links to its
owning record and rechecks recipient access. Safeguarding and work offers keep
their typed delivery and exact acknowledgement path.

Student care now explains when a recipient route is unconfigured and links
administrators to Care team from the queue. The first primary appointment starts
on the campus date. The existing case-owner fallback and profile-name update
were verified on the same case in the isolated preview.

Responsibilities filters assignable roles by scope. Appointment review names
the exact target and any class subject, and save checks the reviewed role
revision. Responsibilities supports dated campus, building and department appointments
for reading the published teaching timetable. Campus and building appointments use
the exact Campus Setup record. A department appointment uses the saved Organization
department and the reviewed staff still linked to it. The scoped timetable appears
separately from the staff member's personal timetable. Institution administrators
can set or restore a campus QR check-in window for scheduled classes. The
effective timetable room takes priority over dated class placement. Academic
structure supports reviewed branch term windows for new recurring timetable
drafts, saves and publications. Daily Plan selects exact rooms with the shared
campus-qualified picker, checks new or moved periods by linked room or dated
class campus, and preserves the correction and cancellation
paths for existing periods. Class and academic course activity plans use the term
window of their linked campus place. Class plans without a linked place follow
the class placement in date validation and campus filters. Enrollment and exams
use their current term owners. Campus appointments can separately administer term
dates, QR check-in windows, staff event attendance windows and the daily
class register deadline at the assigned campus. A distinct campus appointment
also permits staff to review and change event observation hours or restore
inheritance. Administrators retain this control for all active campuses.
The observation appointment does not grant event register access or authority
over institution defaults. The resolved event session place determines the campus.
The event register uses the session campus clock or the institution fallback
for entry and history. History identifies when staff observed attendance and
when they saved the record. Repeated clock times require an explicit choice
of occurrence, preserving exact attendance evidence across offset changes.
A separate **View campus insights** grant opens the aggregate dashboard for that
campus. Campus Setup opens the selected branch's existing term and attendance
rule editors. Both app and browser Back retain the branch. Broader branch
administration and other operating-rule overrides remain open.
Profile now names institution memberships **Workspaces** and links to campuses
and branches through the existing Campus Setup contribution.

Recurring class timetable links open the selected class's weekly grid in
Timetable. Draft cells edit the exact weekday and period, including a canonical
campus room retained through saves and pattern copies. Published versions retain
their own read-only grids. The whole-campus starter and founder display-name
updates were verified in the isolated browser preview.
Starting-point saves refresh the exact onboarding view before opening its
workflow. Areas uses the saved starting points to group optional destinations
in the current Live administrator workspace.

Generated place and asset identifiers stay in their owning records. The setup
and catalogue screens show readable labels while preserving manually assigned
codes. Review switches use one shared control that accepts a press on the full
row. Governance opens the Register after a verified profile save, and the
published policy library accepts the current version acknowledgement. Policy
notifications open their exact published revision. An explicit acknowledgement
clears the corresponding Work item. Setup
readiness and Account access use the owning catalogue and membership services.
Generated Main campuses inherit the institution clock while separately
configured campuses keep their own time zones.
Today, Calendar, Insights and the institution and Governance histories share
the date and time display conventions. Institutional history uses the institution
clock. All-day dates retain their recorded day.

Signed-in users can send free-text app feedback from Profile or the workspace
header. Before confirming a submission the app waits for its PostgreSQL receipt.
Active company operators have a private, paged inbox in the Company console.
See [App feedback verification](../VERIFICATION.md#app-feedback-verification).

The Organization editor stages node edits separately from the outline. Adding or
discarding a child preserves the parent and the rest of the draft. The existing
organization service supports links to staff in onboarding. Staff onboarding and
Add work profile show saved Organization departments with their full reporting
paths and keep manual entry available. Intake rechecks the reviewed path.
The Work Profile retains the accepted label when the chart changes.

Campus Setup selects a newly created branch, keeps the place hierarchy open
after an edit, and supports child creation from exact search results. Repeated
place entry keeps the selected parent, and source approval verifies its owning
record. Staff onboarding can save all employment checks at once. Active staff
can hold a responsibility before accepting app access. From Responsibilities or
Invitations, one staff intake records an exact new or existing person, Work
Profile and placement without sending an invitation. Campus Setup supports
seminar halls, dining halls, clinics, server rooms and parking. A class can
select an eligible active teaching room through its campus placement.
Campus Setup displays the room path and code and prevents incompatible room
changes while current or future placements use it. Academic
Structure also records the initial campus and optional home room when saving a
new class. Administrator-created classes and new Work Profiles default to the sole active
campus. With multiple campuses, placement requires an explicit choice or the
record stays unplaced.
Academic Structure also supports coaching batches, with a course, batch name
and optional same-day shift on the same class-section record. Enrollment,
Timetable, daily and scheduled Attendance, attendance Work, new attendance
reminders, leave details and learner and guardian Today use the saved cohort label. Timetable can generate draft lesson times
within the shift. The existing academic-year and term requirements apply, and
campus-wide or overnight shifts remain outside this workflow.
Device and connection approvals and status changes retain exact receipts. When
discard finds the request already committed, Campus Setup verifies the receipt
and refreshes the current record without sending a second mutation.
Setup readiness shows each active campus and its space, class and staff counts.
Unplaced staff and class counts open filtered lists in Campus Setup for placement.
The placement lists can open class creation or staff onboarding with their
current campus and return to that view. Add people opens the existing staff,
import or single-person workflows. Import people offers a blank CSV template.
Academic Structure supports one reviewed grade-by-section batch of up to 100
classes, with exact recovery and all-or-none duplicate handling. Campus Setup
supports reviewed CSV uploads or pasted rows for up to 100 spaces or equipment
records per batch. Imports use one selected campus, support out-of-order parent
codes and use existing equipment types. Both imports provide blank CSV
templates and show qualified locations in review, including proposed ancestors.
Campus Setup separates campus equipment from institution-wide resource types,
with distinct counts, search and links to the equipment for each type. It groups
class and staff assignments separately from campus settings, connections and
setup activity. Campus Setup and Resources share the catalogue and reviewed CSV
flow for up to 100 types. The import preserves the manual draft, opens saved
types from the receipt and links duplicate codes to existing types without
a partial save. Equipment CSV lets reviewers change duplicate asset tags,
skip rows and confirm the remaining batch. Catalogue, lending and repairs
show themed icons and status labels. A resource type can save an icon from the
shared catalogue or use its automatic icon. The redesigned screens have local web evidence. Native visual
and hosted acceptance remain open.
Equipment holdings now record serial,
manufacturer, model, inspection, expiry, warranty and maintenance-contract
dates in the existing catalogue editor. The fields are optional. Campus Setup
and Resources Catalogue show the recorded campus and room path and search by
location, tag or serial number. Campus places also store optional
exam seating and AV notes. Assessment planning and Exam day show these details. Exam room choices,
Exam day and schedule revision review include the canonical place path and
room code.
Scheduling and schedule revisions use the exam seating limit and fall back to
general capacity when it is unset. Accommodation room setup searches available
residential rooms with their campus paths and applies room types in place.
The Rooms view filters active and inactive use and searches by campus,
hostel, room or code. Saved stays and their authorized search use the
same qualified location. The Resident picker starts with learners and current residents. New shared rooms
can generate up to 26 named beds in the same save. Individual named places
still get suggested labels. Room detail shows current occupancy, holds and unsettled
access items for each named bed, plus actual move-ins without a bed assignment.
[Bed status verification](../VERIFICATION.md#accommodation-named-bed-status) covers
the authorized projection and move-out. Bulk CSV for Accommodation room and bed
registration remains open. Campus Setup records optional hostel age, gender and
house criteria. A new arrangement requires a recorded review of the applicable
hostel rules and exact revisions. Repairs and Resources filter
their main lists, totals and place/item pickers by branch. Repairs and Work
prioritize the reported place when a linked item moves. Item-only reports follow
the item. Opening a repair or issue form
from a filtered list carries that branch into its picker. Timetable planning
also supports branch filtering by linked room or dated academic class
placement. Institution Insights can compare two active campuses for the same
reporting period and filters its overview and review topics through current class
and staff placements. The published activity agenda carries the
selected branch from planning and filters authorized dated occurrences. Today
and Work now filter location-backed schedule and operational entries in the
workspace and retain work without a confirmed campus. Today carries its
selection through All work. The workspace shares a selected branch across Today,
Work, Repairs, managed Resources, institution Insights, and activity Timetable
planning and agenda in the same account, institution and environment. Recurring
class planning, teaching targets and Daily Plan also filter class choices using
dated primary placements. Assigned teachers, learners and guardians can filter
their own published periods by campus, and teacher month and year totals follow
that selection. Exact links keep their class or period. Courses can select a
programme with an award and a linked Organization department. The existing
course code, term, credits and standalone programme keys stay readable. The
Courses catalogue searches authorized academic offerings by course code,
programme, department or term before pagination. Its setup entry opens
academic fields directly while retaining the reviewed instructor and
learner selection. Course details can also record reviewed weekly lecture,
tutorial and practical hours for reference in session planning. Class and coaching batch records can link an
optional same-year semester in Academic structure. Course lab sessions can
target a reusable People group with a dated roster and reviewed publication.
Branch-scoped Work also includes arranged visit questions, activity attendance
reviews, event attendance registers, exact sitting invigilation offers and
individual assignment tasks with a current primary class placement. Daily
register Work uses the class’s dated primary campus. Subject register Work
uses the effective lesson’s saved room with the class placement as fallback
when the lesson has no linked room. Event register tasks use the linked session
or inherited event place, with campus-qualified room labels. Register tasks
without a linked campus and walk-in approvals without a linked location
remain in each eligible branch view.
A dated campus appointment can open aggregate Insights. Finance, institution
review queues and named-record access keep their existing permissions. Additional
Work sources with reliable locations and broader per-campus authority remain open. See the [local
preview checks](../VERIFICATION.md#local-preview-checks-for-campus-setup-and-feedback).

The current scope prioritizes ordinary campus use. Development of the Assistant and Simulation is paused. The Virtual Campus
audit follow-up is active. The Expo app now opens the existing
campus picker before an unscoped signed-in destination, preserves previously
confirmed workspace and notification lists during transient failures, and exposes
only authorized next steps. Enrollment shows missing placement prerequisites
before collecting a new learner's details.

The owning services and screens now support exact visitor-approval handoffs,
campus-scoped searchable safeguarding queues, assessment overlap and cancellation
in Calendar, safer Attendance storage recovery, child-specific family decisions,
older Finance exception discovery and receipt-backed repair closure in Today and
Work. See the [current verification](../VERIFICATION.md#everyday-live-workflow-verification).
The provider gate and current domain permissions still apply. Signed-in browser
and device acceptance, rollout, and exact receipts for legacy uncertain Finance
settings or single-invoice submissions remain open.

Virtual Campus draws and saves boundary-only drafts without map tiles or a
feature provider. Both chooser entries use the searchable campus list. Place
review can close without leaving the editor. Indoor mapping selects existing
rooms on the exact floor and preserves their canonical IDs in the reviewed
save. The indoor editor also exposes resource linking in the individual placed
item disclosure, using the same campus-scoped holding picker as the map. Published search qualifies nested names and room inventory shows both
pooled and individual holdings to its authorized readers. Floor-plan intake
previews a PDF page or bounded ASCII DXF and uses the existing private tracing
and review workflow. Native acceptance and broader CAD formats remain open.
See [Virtual Campus audit verification](../VERIFICATION.md#virtual-campus-audit-verification).

The Campus Layout editor provides a full-width app bar, a single tucked asset
library, properties on selection, cursor-centred web zoom, multi-point path
drawing, editable rotation and a contrast-checked outdoor Plan. Guided setup
opens the drawing tools directly and supports drawing rooms by hand on both
existing and new floors. Both keep the existing campus scene draft and review
commands. See [Campus Layout editor verification](../VERIFICATION.md#campus-layout-editor-verification)
for browser, build and isolated-world evidence and the remaining device checks.

The current screen-polish pass groups related controls, surfaces status next to
the next action, and shortens repetitive instructions across the everyday
Expo screens. Calendar also distinguishes an empty Dining result from a source
failure. The [Live screen verification](../VERIFICATION.md#live-screen-design-verification)
records the rendered and mounted checks along with the role, device and
retirement gaps. Assistant and Simulation development remains paused.

The two-client follow-up fixes Governance self-appointment identity, published
Insights aggregation, draft assessment time recovery, Organization sheet
cleanup and manual Virtual Campus entry. Users can clear informational updates,
enroll another learner after the exact record is confirmed, open a currently
assigned attendance register from Today, and see observed room occupancy.
Urgent repairs carry their saved title in authorized Work. Approval and custody
rules remain with their owning services. The [verification record](../VERIFICATION.md#two-client-follow-up-verification)
lists the browser, backend and build evidence and the remaining scope.

Dining issue handoffs and saved borrowing changes now add exact, neutral bell
updates. Bulk read uses the total unread updates rather than the current page.
Repair settings support optional timed acceptance follow-up for new urgent
reports. The existing school worker reminds the handler and alerts a distinct
coordinator under the versioned rule. See the
[urgent repair verification](../VERIFICATION.md#urgent-repair-acceptance-follow-up).
Teaching Feedback can select an active teacher without app access while
retaining respondent eligibility and aggregate release gates. See
[operational notification and feedback verification](../VERIFICATION.md#operational-notifications-and-teaching-without-app-access).

The desktop sidebar now scrolls independently when vertical space is limited.
The current shell passed the tested route and viewport combinations and
browser clicks into the Resources issue and Accommodation room editors. See
[shared workspace navigation verification](../VERIFICATION.md#shared-workspace-navigation-at-desktop-heights)
for the reproduced failure and exact interaction coverage.

The bell has saved preferences for routine equipment and accommodation
updates. The list, badge and bulk-read use the same display rule, and current
source access remains required. See
[notification preference verification](../VERIFICATION.md#notification-preferences).

Personally addressed policy acknowledgements appear once in Today and Work,
including for administrators. The task links to its exact revision and clears
after that recipient acknowledges it. See
[policy acknowledgement verification](../VERIFICATION.md#policy-acknowledgements-in-today-and-work).

Today now includes authorized retained timetable periods when their Model Core
occurrence is missing. Dining availability uses actual overlap with the
institution day and retains the exact venue-local date. See
[Today schedule and dining verification](../VERIFICATION.md#active-class-and-dining-time-windows-on-today).

The protected-care owner now sees a neutral action in Today and Work. It follows
a handover, clears on closure and opens the current case inside Student care.
Requests uses the same owner check. See
[protected-care Work verification](../VERIFICATION.md#protected-care-work-ownership).

Published report releases support individual and packet printing and PDF
export through the existing report read. See
[report packet verification](../VERIFICATION.md#published-report-packet-export).

The staff directory supports reviewed CSV intake with one atomic commit,
exact recovery and a primary campus placement for each selected person. See
[staff CSV verification](../VERIFICATION.md#reviewed-staff-csv-intake).

Onboarding Work Profiles support one reviewed activation and first-role
command. It reuses the existing employment and role owners under one commit.
See [staff activation verification](../VERIFICATION.md#reviewed-staff-activation-and-first-role).

The ordinary role editor has editable starters for hostel, maintenance,
checkpoint and dining work. Role creation and appointment remain separately
reviewed. See [operational role verification](../VERIFICATION.md#operational-role-starters).

An accepted stay can open Resources issue for its exact resident when temporary
access is required and the actor holds both responsibilities. The saved loan
returns to that stay for a separate, recoverable link. See
[temporary access verification](../VERIFICATION.md#temporary-access-issue-from-a-stay).

An authorized In & Out administrator can withdraw the latest erroneous
student entry or staff movement. A reviewed residential return correction also
restores the linked outing to Away and retains the original movement. Checkpoint
visitor check-in and checkout also support exact revision corrections. A linked
pickup exit can be corrected while its handover is still current. Staff can
correct the latest arranged-visit headcount with its original observation time
and direction retained. See
[gate correction verification](../VERIFICATION.md#gate-movement-corrections).

An approved guardian can open a one-time pickup QR from the learner’s ready
same-day Departure plan. Gate still verifies identity and records the handover.
See [guardian pickup verification](../VERIFICATION.md#guardian-pickup-pass).

Current published reports can be exported as unsigned academic transcripts by
authorized learners and guardians and by institution administrators. Staff
can print one learner or the visible page of learners from a published release.
Overdue equipment loans now notify their current borrower and authorized
custodian in the bell. Upcoming priorities from the reports include escalation
beyond urgent repair acceptance and overdue borrowing, broader Today and Work contributions, signed transcript issuance,
and remaining offline staffing integrations where the
owning duties allow them. Residential outings support family request, warden
decision, linked Gate exit and return, and in-app overdue alerts for the current
coordinator and requesting guardian. Departure staff prepare or link the dated
collection plan directly from the exact approval, with the existing readiness
and Gate checks.
[Residential outing verification](../VERIFICATION.md#residential-outings).
Routine academic catalogue saves now submit directly from the form. Changes to
linked records keep the reason and impact confirmation, and reviewed enrollment
keeps its existing identity and placement checks.

## Core functionality closure

Owner direction, 8 November: defer TestFlight and finish bounded operating journeys.
The [initial audit](../../artifacts/core-functionality-audit/review.json) remains the
starting evidence. Release 220, actual complete current-source CI and post-release
reads are recorded above. Ten isolated IAB checks exercise the listed operating
journeys; physical-device, hosted Simulation and broader acceptance remain open.

The mobile inventory retains **129 routes, 29 implemented-unverified groups and80
capabilities**. Its source review now retains **52 prior findings**, down from53
only because this change independently reviewed the owned native account-entry
path. These are source/dependency mismatches, not52 reproduced functional defects.
[Exact reconciliation](../../artifacts/core-completeness-2/parity/review.json) changes
only45 current-wave fingerprints/dependencies, preserving every route, gap and acceptance
status. Model Core's **80 unverified capability-evidence slots across24 modules**
are a separate inventory; the current conformance audit still retains all80.

| Person and outcome | Bounded delivery and remaining work |
| --- | --- |
| Administrator safely finishes setup after a lost response | Release 220 retains exact accepted/refused catalogue commands and requires fresh review after typed refusal. It also admits the existing scoped Fees, Event, academic-register and Learning packing browser journals through the same finite encrypted grammar. Actual hooks/storage and all1980 mobile tests pass. Unknown intent remains retained; no credential/native-option fallback is admitted. Broader legacy membership/invitation inspect-only recovery remains open. |
| New user verifies email, accepts an invitation or recovers access | Account issuance commits purpose/address-bound single-use proof and encrypted delivery intent atomically. Reset/session/MFA races, ordinary compiled HTTP, queue uncertainty and canonical browser/native-link privacy pass bounded tests. Resend and its three approved DNS records are verified. The approved Resend sender was enabled with managed secret version 1 in release 220 mail-only revision `thatcampus-dt-mail-b8fac640-1794162217151`; image, non-mail settings and capacity are unchanged. [Actual mail outcome](../../artifacts/core-completeness-2/email/live-acceptance-followup-220.json) records 2 inbox receipts from 2 of three approved sends. The original verification email confirmed the address, and the original invitation gave the same verified account member access. The password-reset email is still unsent pending the user handoff. In release 220, the invitation code remained in the browser address until the campus opened. Provider acceptance, inbox arrival and recipient action are distinct; no universal delivery guarantee, fresh unverified-invite OTP coverage or fourth message is claimed. Optional SMS remains disconnected. Release 225 cleared the browser address and passed the fresh member invitation using the compiled API and an isolated TLS mailbox. [Invitation evidence](../../artifacts/core-completeness-2/email/invitation-acceptance-225.json). |
| Learner gets a submitted assignment reviewed after staff changes | Release 220 reissues exact pending Tasks to a currently eligible explicit reviewer, retaining original instructions, attempts, signatures and history. An isolated browser journey passed from learner submission through campus administrator handover and replacement review in Work. The learner saw feedback on the original attempt with the same manifest. Compiled HTTP denied the former reviewer after revocation. [Journey evidence](../../artifacts/core-completeness-2/rendered/assignment-handover-4ebd9ec4/journey.json). |
| Exam officer changes a scheduled room/time | Release 220 retains frozen candidates and old schedules, revises future never-started sittings and atomically updates canonical expected participation. Material invigilation changes require renewed current acceptance/readiness. Native/COW tests pass; completed rendered examination amendment remains open. |
| College learner follows parallel courses through teaching and reports | Optional Course details connect canonical People enrollment to Activity plans, teaching preparation/reporting, attendance, nonphysical assessment marking/moderation, configured percentage/grade/GPA reports and safe scheduled Calendar dates. Basic learning groups need no term/subject; configured courses use campus time and term bounds. Current own-person launchers/readers preserve null legacy identities. Assessment/report workspace DATA stays class-only by default unless the caller opts into academic_context=offering_v1; common Workspace discovery metadata has no such opt-in query. Native, compiled HTTP and actual COW assertions pass separately. Final isolated IAB review exercises two-learner letter-grade publication, all three learner report formats and configured GPA/CGPA precision; that earlier browser tour excludes physical offering exams and actual printing. |
| Coordinator changes an operating elective safely | Exact reviewed impact/catch-up disposition routes a named private Finance classification over the real person ledger basis. Only a current explicit no-financial-change decision permits the atomic dated enrollment and reviewed future-plan successors. Earlier marks, actuals, publications, parallel enrollment and money remain. Native/COW and mounted recovery cases pass. Final isolated IAB review exercises Finance decision/task removal, exact continuation/Back, transfer and pre/post-effective timetable. Catch-up is a plan, not accepted or completed remediation; charges/refunds require ordinary Finance owners. |
| Transport coordinator enables colleague cover in ordinary setup | Explicit colleague/decision routing still depends on the guarded development seed. Reviewed institution-owned routing and independently durable refused-attempt handoff remain open; existing administrator assignment is only a bounded fallback. |

[Current220 CI](../../artifacts/core-completeness-2/ci-220-verification.json) passes all217 PostgreSQL cases/43 files with zero skips/todo,571 fast backend cases/90 files,37 source/auth cases/4 files,1980 mobile tests and45 release guards. Strict conformance/types/build/web export pass;42 exact unchanged lint errors remain. [Manual220](../../artifacts/core-completeness-2/review/manual-seal-220.json) binds `sha256:6273f9bdc7c943497c299d45844694fde9d35f2da4e3adc1ef04423a5d0e9d73`; [local evidence](../../artifacts/core-completeness-2/mobile-final.json) separately includes the iOS export. The [source PG summary](../../artifacts/core-completeness-2/postgres/reviewed-source-final.json) retains earlier overlapping slices without adding their counts. [Ten IAB checks and cleanup](../../artifacts/core-completeness-2/rendered/final-acceptance.json) are isolated393×852 Live-web evidence, not production mutations, provider delivery, native installation, actual printing or rendered amber Simulation.

The local physical course-exam slice extends the existing class editor and
sitting owner. It freezes canonical course candidates on the scheduled date,
uses the same invigilation and attendance workflow, and opens marking from the
completed sitting. The verified scope and remaining release gates are in
[course examination verification](../VERIFICATION.md#course-and-class-examinations).

Pure operating-course withdrawal without a replacement has no reviewed owner
yet. One report scheme
accepts one offering per course code; complex overlapping future replacements use
the existing Activity resolution. Historical published fixture evidence is not
rewritten to improve presentation. Updated course UI requires a new native binary;
legacy installed clients keep their compatible default projections.

Each slice must preserve current authority/revocation, exact before/after-commit
recovery, immutable history, next-owner handoff and a meaningful isolated-world
change with unchanged Live/sibling state. Hosted historical Simulation restoration,
authenticated attachment roundtrips, complete rendered multi-account journeys,
renewed native distribution and sustained shared-capacity testing remain open.
A read-only production tour never proves a completed mutation workflow.

Other lifecycle backlog remains: legacy QR result recovery, general gate observation
supersession, exact older resource paging, native associated HTTPS links, admissions,
group graded submissions, graduation clearance, scoped payer sharing, mentoring,
aid, placement and general staff takeover. These are not prerequisites for starting
a bounded capability. Mapped resource faults/repairs drive DT visuals; moving people
use expected schedules, while observations remain separate anonymous evidence,
not confirmed personal trajectories.

## Product and architecture invariants

- One responsibility-composed application, canonical people/groups/places and
  native domain owners; no job-title portals or parallel writable legacy editors.
- Typed Model Core command/observation→current authority/rule/context→domain
  execution→correlated evidence/outcome→explicit handoff. Do not substitute a
  reporting mirror or generic graph/EAV writer for domain semantics.
- Buildings contain spaces; people and resources relate to canonical spaces with
  effective-time/provenance. A scene, schedule or reported presence is not physical
  occupancy evidence.
- Live and Simulation use the same owners/screens with server-selected stores,
  clocks, actors, caches, streams and sink-only external effects. Missing coverage
  fails closed, never reads Live. Every material platform change includes its
  matching Simulation checks and conformance update.
- Real operator burden governs granularity. Reuse stable arrangements, assist/bulk
  review and exceptions; do not demand a fictional complete campus or repeated
  person-by-person decisions merely because the model supports them.
- Institution configuration owns mutable automation; no hidden rules, inferred
  consent, fabricated payments, authority, attendance or physical handovers.
- Preserve Campus Model Core, Campus View, product Simulation and the Cambridge
  development harness until an explicit market-release cleanup decision.

## Current capability status

“Bounded” means the named paths have implementation/evidence, not that every
institutional policy, client, provider or all 22 lifecycle stories are accepted.
Read the owning contract before extending a workflow and inspect its exact receipts.

| Area | Current bounded implementation | Important remaining limits |
| --- | --- | --- |
| Shared application | Today/Work/Areas/More; effective responsibility and relationship composition; neutral domain routes; distinct Requests/Tasks/Offers and informational Updates | Genuine institution authority adoption and all-role/all-client journey acceptance remain separate from fictional fixtures. |
| People and setup | Canonical people/groups/connections, explicit app access, reviewed import/enrollment and progressive capability/whole-campus guidance | Names/contact details never authorize automatic merges; capability readiness is not a universal campus-completion percentage. |
| Authority and governance | Scoped, dated role/permission and governance records with revocation and decision evidence | Existing accounts/demo assignments do not prove a real institution adopted its authority policy. Support/company access remains separately scoped. |
| Timetable and Attendance | One activity/person-oriented foundation with native academic/duty specializations, published schedule lineage, registers, corrections and source-owned detail | Teaching-preference Requests and bounded generation remain targets, not a delivered general solver. Do not infer attendance from gate scans, completed work or visualization. Complete migration/parity must be proved per adapter, not assumed from the shared UI. |
| Calendar | Distinct important-date lookahead; Month/List, authorized source detail and native member-public dates | Direct personal fee/assignment deadlines, term/admission and public-facility feeds are incomplete. Assessment cancellation/overnight overlap require owning-feed work. |
| Learning and results | Dated teaching preparation/materials/reported coverage, individual assignments, offline assessment operations, grading and issued report evidence | Full curriculum/course-completion/admissions/placement stories are not implied. A claimed file or mark needs native artifact/revision evidence. |
| Staff leave and continuity | Task-first application, affected-work preview, assigned review and coverage/conflict/authority handling | Wider contractual staff calendars and real policy adoption are not complete. Review does not establish actual physical cover. |
| Finance | Person/group collections, posted-record correction, private instalment proposals and native ledger/provider reconciliation boundaries | Claimed payments, gateway success and reconciled receipts are different facts; arbitrary ERP cutover, refunds and all financial-aid stories are not implied. |
| Resources | Exact copies, quantity1–100 creation, loans, partial/claimed returns, custody correction and questions | Issue/return records are reported handovers, not independent physical proof; broad asset-accounting/procurement remains outside this slice. |
| Repairs and external work | Assisted report, accountable handling, claimed completion, independent verification/reopening; exact dated technician grants | Invitation/acceptance/job progress are not gate entry, broad contractor authority or procurement. |
| Accommodation | Canonical room types/places/capacity, stays, moves, responsibility continuity and linked resource custody | Assignment, planned dates and observed moves stay distinct. Do not require per-person confirmations without a real decision need. |
| Dining and coexistence | Native/reference service modes, one-time, daily and weekly menus/hours, dated exceptions, counts and shortage handling | General provider connectors, payments/entitlements/billing, verified serving evidence and replacement cutover remain scoped targets. |
| Visits, gate and transport | Campus-created guest/group plans, optional boundary observations, neutral joining and scoped gate/departure/transport owners | A visit arrangement grants neither general campus work authority nor proof of arrival. Public discovery and every international/regulatory variant are not complete. |
| Restricted Care | Exact case/handler authority, privacy-minimized discovery and continuity/recovery evidence | No general staff case feed; real safeguarding/institutional outcomes require their own acceptance. |
| Campus visualization | Reviewed map/floor-plan drafts, canonical place links, publications and authored interiors; native Skia v2 retained scenery, UI-thread camera/people atlases and exact resource-condition overlays. Installed iPad rendering and an isolated resource report→map change with unchanged Live are verified. Physical iPhone checks show campus/floor/room/resource exploration, recorded availability and improved floor sizing/local focus. The final installed Release shows building/floor actions above the dock. | Image inference is a proposal, not surveyed topology. Planned motion/sparse observations never establish continuous actual location. Fullscreen destination/report handoff, low-end frame pacing, sustained heat/battery and all-platform interaction remain open. See [rendering verification](../VERIFICATION.md#campus-rendering). |
| Assistant and messaging | Authorized domain tools, deterministic reviewed writes/recovery, provider abstraction, source visibility and scoped channel/bridge contracts | Provider credentials/readiness are deployment state, not permanent availability. Inbound Matrix/E2EE/real calling and unsupported side effects remain explicit gaps. |
| Universal app migration | React Native/Expo is the sole active frontend for browser, iPhone, iPad and Android. New features/fixes are not duplicated into the frozen React/Vite reference. The final physical iPhone15 Release passed signing/ABI and unchanged682-source checks, installed/launched with session retained. Native login, bounded campus exploration, Areas/sheet dock clearance and email-login/recovery keyboard layout have bounded hardware evidence. See [device evidence](../VERIFICATION.md). | [Native parity](../../mobile/PARITY.md) retains broader workflow/platform gaps. Registration lower-field keyboard layout is not accepted from its redacted capture; reset has mounted tests only. Fullscreen destination/report and physical mutations/performance remain open. Local signing expired 7 November 2026; distribution is deferred. Apple enrollment remains unresolved; the Support tab now shows a case confirmation and no TestFlight upload is confirmed. |
| Simulation | Institution-neutral capture/run, same-app amber context, virtual workers, isolated effects, owner capacity/retention, unified Saved/History/Compare and guarded draft discard | Safety readiness is not exhaustive capability evidence. Cold large-campus first-open reads still took14–38seconds; universal performance remains under review. Physical iPhone Simulation mutations remain unverified; hardware checks are not an old-web retirement prerequisite. |
| Cambridge Campus Lab | Retained synthetic development/sales reference and guarded normal-domain actor harness | Local-only conformance tooling, not a separate product route or production authority. Hosted enablement requires reviewed isolation/credentials. |

## Implementation completeness audit (verified and deployed)

The owner approved eight sequential phases on 21 December 2026. Track exact
findings and evidence in [the acceptance ledger](../../artifacts/implementation-completeness/ledger.json).
Phase 1 has verified critical recovery and navigation, event eligibility,
Insights period discovery, resources, transport prerequisites and explicit term
activation. Phase 2 verified People, governance, organization, invitations and fee
onboarding improvements. Phase 3 verified academic timetable, Calendar, attendance,
assessment and report workflows. Phase 4 verified communication, announcement
acknowledgement and notification delivery controls. Phase 5 verified recurring fee structures, reviewed charges, direct verified receipts, refunds, overdue balances and exact PDFs. Phase 6 verified connected visits, transport changes, room transfers and blocks, resource reservations, dining participation, maintenance and protected Care lookup. Phase 7 verified source-owned live map markers, private residential occupancy, exact operational links and reviewed walking suggestions. Phase 8 verified all 33 sales identities, all five published campuses, protected operational reads, and responsive hosted screens. The mandatory customer CI and both deployment gates passed. Customer release `e2cd750a8d6de893c06ccb3d1f3d762cdf9ed919` and sales release `06839dde3093020aa4cf6bbfab68bb9d3f9f1d07` serve 100% traffic. All 46 acceptance findings are closed in the ledger. Maintain owning domain/DT Core paths and existing authority boundaries. New Assistant and Simulation product development remain outside this scope. Web Push is configured and deployed; native provider delivery remains deferred.

## Latest accepted changes

### Map-first Virtual Campus setup

An administrator of a confirmed empty campus can outline it on a real map,
review an editable campus draft, and use an A2UI 1.0 interaction to name and
classify the mapped places before the existing place and publication reviews.
An isolated Simulation uses a labeled offline practice campus with the same
review flow. The marked-area draft shows the map provider, imported name and
floor-count coverage, the public-research outcome, and an aerial attachment
action. Floor counts stay unknown unless supported by an explicit tag or entered
during review. Public plan details remain cited suggestions. Initial mobile
coverage checks map coordinates and boundary validation, A2UI edit-to-action
binding, journal scope and place handoff.
See the [campus scene contract](CAMPUS_VISUAL_SCENES.md#sources-and-inference)
for provider configuration and limits.

### Universal navigation and current workflow ports

The React Native/Expo target now uses one destination-labelled top Back control,
actual router/browser history, retained tab origins and shared losing-exit guards
for the integrated editors. Read filters update the current view; return removes
a level rather than pushing duplicate parents. Same-identity session rechecks
preserve blocked mounted presentation, while access/scope changes clear it.
Browser and iPhone/iPad simulator checks cover hierarchy, origin and retained
filters; the browser also covers cancelled/approved unsaved exits and Forward.
Staff can open the dated timetable from the Assistant, including with timetable management access. Published activity and recorded attendance reads use the owning services. Assistant integration coverage includes an empty agenda, a day-only correction, revoked access and a recorded attendee alongside an unmarked participant.

The earlier Assistant [mobile test/build/export check](../../artifacts/native-web-ui-20261029/assistant-overlay-build-export-validation.json)
passes1544 TypeScript tests and9 theme tests, whole-mobile TypeScript and web,
iOS and Android exports. Switching tabs retains context; reselecting the active
workspace tab resets it after checking removed dirty/busy editors. One retained
Assistant body now overlays the actual workspace page. Compact mode keeps the
bottom navigation visible. Expansion on iPad keeps a usable operating app beside
its conversation pane; portrait retains navigation under the app. iPhone keeps
full-screen expansion. Both use the retained native Glass composer. Copy sits beside Expand/Collapse
and copies the latest displayed answer. Account Pro changes guard only the affected
Assistant state, preserving unrelated mounted drafts. The previous native-tab shim
and generated Assistant tab images are retired; actual domain native stacks and
shared navigation/exit owners remain.

In & Out now uses compact shared Visits/operator search, filters and wrapping
actions; form pickers retain their parent draft. The
[UI owner review](../../artifacts/native-web-ui-20261029/in-out-ui-root-source-review.json)
and [independent count-label closure](../../artifacts/native-web-ui-20261029/in-out-ui-independent-source-review/count-label-review.json)
bind the bounded layout changes. Explicit local `preservesDraft` Back retains
route-removal protection; parent guards remain active while a chooser/camera is
visible, nested person/import discard checks its exact source/instance, and
unsent-note handoffs require a separate keep/discard choice. Existing sharing
confirmation dialogs conditionally disclose note loss. The
[current verification](../VERIFICATION.md#in-out-ui) links exact caller, Back,
independent copy and bounded browser/iPhone rendering evidence. That earlier full mobile
suite records1630 passing tests and whole-mobile TypeScript. Its
[final verification](../../artifacts/native-web-ui-20261029/in-out-live-final-verification.json)
binds successful web/iOS/Android exports and exact bundle hashes to unchanged
reviewed sources, with current public/iPhone navigation and rendering evidence.
Two unintended text children in records/recovery have a mounted regression and
clean renderer recheck. Earlier checkpoint hashes are historical. Final Android gestures,
all-workflow Live/Simulation/recovery acceptance stay open; all 29 groups remain
implemented-unverified. Physical-device checks remain waived as a retirement
prerequisite and untested.

Current visit detail includes the grouped reference card, Invite visitors, visible
management/observation/history sections, and a sectioned editor with readable
native date/time controls. The
[Visit review](../../artifacts/native-web-ui-20261029/profile-polish/visit-campus-review.json)
binds193 focused shared checks,27 real PostgreSQL/COW checks without skips,
whole-mobile/backend TypeScript and bounded iPhone rendering. Destination preview,
categorized complete choices and visual building/floor/room or entire-campus
selection all use shared React Native owners. Yellow mapped geometry identifies
published timetable conflicts; this is advisory, not general room availability or
a reservation. The iPhone returned an exact campus choice to the unsaved form;
normal visit/movement/cancellation/link records were not changed by the tour.
Registered visitors retain minimized views and acquire no general campus-map
access. Deferred Android/browser presentation, full rendered Simulation/recovery,
mailbox/OS share and whole-app retirement acceptance remain open. Email stays off.
The [In & Out follow-through](../../artifacts/inout-journey-20261030/review.json)
binds historical snapshots, revision-bound observations, stale-edit review and
48 backend cases (19 unit/29 actual PostgreSQL-COW-HTTP). The current
[visitor journey review](../../artifacts/visitor-journey-20261030/review.json)
binds224 shared checks/mobile types and a bounded isolated iPhone tour. Native
invitation fragments now survive routing as volatile origin-bound nonces; the
preview rechecks returning access and reuses the grouped visit card. Existing
campus starting goals use the correct strict update endpoint. Two verified fixture
accounts signed in and explicitly joined their own separate visits; cancellation,
revoked workspace access, replaced-link refusal, Copy and dismissed native Share
were inspected. Email drafting/delivery remained unavailable. Both disposable
stores and private credentials were removed; normal API/account were restored and
no normal visit command was submitted. Multiple visitors on one link, real mailbox
proof, rendered Simulation/process-loss and deferred platform presentation remain
open; this is not whole-journey or retirement acceptance.
The shared
[feature icons](../../artifacts/native-web-ui-20261029/icon-feature-source-review.json)
and [independent semantic review](../../artifacts/native-web-ui-20261029/icon-polish/independent-review.json)
use distinct owning-destination glyphs and the established theme; original Assistant
artwork and utility controls remain. The
[dock source review](../../artifacts/native-web-ui-20261029/assistant-dock-glass-source-review.json)
and [independent review](../../artifacts/native-web-ui-20261029/assistant-dock-glass-independent-review.json)
cover four main destinations, the separate right Assistant bubble and measured
native-glass selection with accessibility fallbacks. The bounded
[iPhone rendered proof](../../artifacts/native-web-ui-20261029/icon-polish/ios-rendered-review.json)
shows the changed menus,36pt Assistant mark, moving glass selection and preserved
tab/Assistant presentation behavior. Current rendered polish is iOS-only;
Android/browser visual and interaction review is deferred together before release.
Wider UI and complete workflow acceptance remain open.

The current [area-colour review](../../artifacts/native-web-ui-20261029/icon-polish/area-colour-review.json)
replaces the intermediate neutral/purpose-colour iterations with stable area accents,
softened Light/Dark inks and flat symbols without individual icon boxes. Child
choices share their area; cross-links follow destination identity. Dock anchors,
Profile and Notifications also use restrained colours; status, action tint and
original Assistant artwork remain independent. Twenty-four focused checks and
whole-mobile TypeScript pass. Portrait iPhone Light/Dark screenshots establish the
bounded rendered review; four-theme contrast is source-tested, not a new isolated
Simulation workflow tour. This presentation-only change does not alter domain
queries, commands, stores, clocks or effects, or promote any retirement gate.
Deferred Android/browser UI review and whole-app workflow acceptance remain open.


The [iPad source reconciliation](../../artifacts/native-web-ui-20261029/assistant-ipad-split-parity-reconciliation.json)
records the earlier1354-path boundary. The [public-host addition](../../artifacts/native-web-ui-20261029/native-web-cloudflare-parity-reconciliation.json)
extends this to1355 watched runtime/style/build-input paths,129 canonical routes and no
source drift. It preserves every existing acceptance reference. At that checkpoint all 29 groups and
78 capabilities remained implemented-unverified; successful source/build checks
close none of their remaining runtime retirement gates.

The [current native binary receipt](../../artifacts/native-web-ui-20261029/assistant-overlay-native-binary-verification.json)
records data-preserving iPhone/iPad/Android installs with Clipboard support, matching
compiled/installed executable bytes, valid deep iOS signing and17 checked ARM64
binaries with1323 strong inter-Expo imports and no missing symbols. Native Print
continues to build from source; Razorpay3 and SQLCipher remain installed. The Android
emulator now supports bounded authenticated checks after the cold GLES workaround:
Today, Areas, Attendance reads and the retained Assistant conversation render.
Earlier host crashes/sign-in-control failures remain historical diagnostics, not
the current authenticated status. Both Debug clients still require Metro. Final
Android shared-host gestures remain unverified: the emulator is docked, but CUA
returns `noWindowsAvailable` despite rebinding, Raise and session reset.

Actual browser checks cover the real compact backdrop, full-answer clipboard
copy, full-screen presentation, lossless draft collapse/close/reopen, owning source
navigation with Back to Assistant, and tab retention/reselect. Native-specific
keyboard, rotation and Glass acceptance remain bounded by their rendered receipts.
An actual earlier iPhone provider question completed through the owning Assessment
tool; consequential action and interruption/relaunch recovery remain open.
Complete screen-by-screen browser, iPhone/iPad/Android, Live/Simulation, permissions,
accessibility and failure/recovery checks remain open. All29 active capability
groups still block web retirement. See [the parity map](../../mobile/PARITY.md) and
[bounded verification](../VERIFICATION.md#native-app).

Release203/schema277 activates the reviewed assigned-Insights eligibility,
bounded CampusView read admission, native Assistant tool-session forwarding and
configured Google sign-in protocol. Actual PostgreSQL tests reproduce and repair
the native MFA finalizer's foreign-key lock inversion while preserving enrollment
serialization. Activation retains the sole normal API supervisor, configuration,
both protected worlds, publication21 and canonical place/resource hashes. Google
is unconfigured in this runtime and remains availability-gated; no provider was
enabled. Release204 adds bounded64-subject temporal batches through the same Model Core resolver, with110 focused and 12 actual PostgreSQL tests, six conformance checks and unchanged schema/configuration/Live records at activation. Strict native30second concurrent cold campus acceptance now passes38/38 checks: first selected-Simulation mine/admin/operations reads take4.10/11.22/11.23seconds. Exact217spaces/269mappedassets, report/replay/map outcome and unchanged Live pass; the exact owned test draft/session were cleaned up. Prior203 diagnostic34.56/31.89second reads failed the app deadline and are retained as before-fix evidence. Full device, isolated-world and interrupted/relaunch acceptance remains separate from source and boundary checks.

### Simulation controls and storage

Release199 corrected the managed PostgreSQL17 snapshot-tool path and rejects an
unavailable/mismatched tool before reserving a new run, while preserving accepted
exact retry. One owner-paged Saved list replaces separate managers. History alone
shows removed worlds without consuming capacity; comparison requires explicit
selection mode. Draft discard uses exact revision/status-guarded Stop followed by
native fenced cleanup, with honest uncertain-result reconciliation.

Pause/Stop now wait at a bounded control admission gate for an existing fenced
checkpoint; pending recovery can finish and other institutions retain bounded
claim progress. Authority is rechecked at the final write. Independent Requests
readers use the existing FIFO3 before acquiring clients; pools/timeouts/locks were
not weakened. Actual public checks started/advanced20× worlds and exercised
Pause/Resume/Stop and ordinary amber Today. A fresh real-COW draft was discarded
through native HTTP with exact replay and other-run equality. Only root-owned
disposable worlds were removed; their history remains.

### Aaranya Calendar and connected fixtures

Release198/schema277 introduced native member-public dates without turning
instructional overrides into announcements or generic editors. Aaranya has56
published July2026–June2027 dates,19 linked to the two actual terms. Repeat import
created zero duplicates. Four Events, two Assessments, six Dining weeks and three
exceptions were authored through native owners with existing people/cohort/places.
No enrollment, marks, money, participation or physical observations were fabricated.

Director/Learner/Faculty/Operations APIs and bounded phone/tablet browser review
preserve public-date agreement and distinct academic source scope. Physical
keyboard/screen-reader and complete rendered Calendar amber acceptance remain
separate. Aaranya is a fictional, public-source-informed fixture, not official
IIITA information. See the [fixture tour](../VERIFICATION.md#aaranya).

### Map, continuity and shared interface

The owner's30October hardware-free venue-navigation direction is now recorded as a
[product target](CAMPUS_VISUAL_SCENES.md#phone-only-facility-navigation-target-and-provider-gate)
with [provider/source review](../../artifacts/indoor-navigation-planning-20261030/review.json).
Existing floor-plan intake, canonical places and authored wayfinding are reusable;
automatic positioning, survey/version binding, public-safe visitor publications
and operational closure/recovery remain new work. No supplier is selected, no SDK
or connector is activated and no live-positioning accuracy is accepted. The
owner has [resolved the camera constraint](../../artifacts/indoor-navigation-planning-20261030/staff-survey-camera-decision.json):
mapping staff may use a camera during the one-time setup survey; visitor navigation
must remain camera-free, and installed positioning hardware remains rejected.
The [refined research brief](CAMPUS_VISUAL_SCENES.md#research-problem-and-completion-goal)
requires ordinary workers to map alone/collaboratively using ordinary phones,
optional rather than mandatory plans, and independently verified sub-metre
camera-free visitor navigation. It records nine research workstreams, proposed
speed/usability budgets and strict evidence gates; no feasibility, physical
accuracy or novice-worker acceptance has yet been established. See the
[brief receipt](../../artifacts/indoor-navigation-planning-20261030/research-brief.json).

The [venue-generality audit](../../artifacts/venue-generality-audit-20261030/review.json)
finds an education-first delivered product with a reusable neutral foundation,
not an accepted general mall/facility product. Private provisioning starts with
an unspecified kind and no education packs; visits, generic activities, topology
and neutral membership need no academic scaffold. Material restrictions remain:
company “Other” creation becomes School, formal verification is education-only,
Assistant/channel perspectives still infer academic personas, and academic setup
contributions are not consistently capability-conditioned. Name-based map lookup
is school/college/university-only; place catalogues and public-safe map audiences
also need extension. The navigation-only starting outcome remains planned.
Keep existing academic domains optional and preserve compatibility identities;
renaming `school_id` alone cannot fix these restrictions. The audit changed no
application behavior or data. Its121 passing unit/policy/schema checks and pure
function reproductions do not establish a rendered noneducation Live/Simulation
journey. Resolve truthful venue identity and capability composition before
claiming general facility support; prove an empty mall fixture without academic
records, including recovery and isolated Simulation.

The [guided interior flow](CAMPUS_VISUAL_SCENES.md#guided-interior-mapping)
feeds confirmed room outlines and item pins through the same floor review and
saved-draft commands. Focused checks cover exact plan targets, bounded source
filtering, isolated Simulation effects, A2UI actions, described resource counts
and pin geometry. Browser runs from both a guided draft and a published campus
placed one room and four items, saved them in an atomic draft and verified them
after reload. They left the member publication unchanged. The Assistant can search the free
public index and read a public page from explicit chat requests. For verified
publisher floor plans, the normal interior setup offers a rights confirmation
before downloading and previewing the image in a private draft. Indexed links
outside the verified download catalogue can be opened or supplied as authorized
uploads. Saved geometry remains subject to review and publication.

The map recovery test reproduced the primary-provider timeout and used a configured
regional source to produce 224 editable features, including 93 buildings, from a
public IIM Lucknow sample. Browser recovery kept the exact selection across reload,
replayed the original key, then offered a fresh key after a terminal failure.
Where source coverage is unavailable, a draft shows the user's outline. A compact
authenticated browser run opened the authorized facility setup in the same
Assistant and returned to the retained map without regeneration. Assistant reports
and decisions render through validated A2UI surfaces. The underlying capability
catalogue remains the boundary for actions available directly from chat.

### API-only ThatCampus Assistant

The owner selected one Assistant execution path for compact, fullscreen and
split conversation. The [Assistant contract](SCHOOL_AGENT.md#conversation-and-execution)
retains the authenticated capability catalogue, AG-UI conversation transport,
A2UI input and exact approvals, scoped sources, durable cancellation and receipts.
The former screen execution stack and its LangGraph runtime are retired. Existing
recorded outcomes remain recoverable under current access. The ordinary Campus,
Calendar, Diary, Assignment, Repair and Reports controls stay with their owners.
Chat now includes a public current-screen label and can open an authorized
destination on an explicit request in natural language, including references
to earlier replies. It can also offer a screen alongside an explanation. The
route comes from the live workspace catalogue and is admitted once by the focused client through its
existing guarded stack. Ambiguous requests are shown as choices. Record detail
variants that can write on opening need passive owning APIs before automatic
navigation can include them. See [navigation verification](../VERIFICATION.md#assistant-screen-navigation).
The current Chromium build completed an in-chat A2UI form and exact Calendar
approval from Today. The iPhone simulator verified mini and fullscreen draft
continuity and a single authenticated send and reply. Isolated Live Vertex
answered a general question and read a published Assignment. The selected-world
manual Diary and practice workflow kept Live and sibling records unchanged.

The model adapter pilot uses AI SDK Core for OpenAI Responses, Anthropic and
OpenAI-compatible endpoints through the existing provider setting. The existing
Chat workflow, AG-UI/A2UI, approval and recovery path serve all providers. Vertex
stays on Google GenAI because its function call and result IDs must survive a full
tool round trip. Live provider comparisons, first-response benchmarks and client
streaming remain open.

The first latency increment exposes negotiated form guidance on tools already
selected for the turn, so asking for missing details can proceed in one model
call. Vertex readiness reuses the inference client's authentication. Exact
token counting, budget admission and human reviews remain in place. See the
[isolated smoke and regression checks](../VERIFICATION.md#assistant).

Vertex bounds count and generation waits and can recover from one timed-out
attempt within the same model step. Conversation reads use the shared model and
tool loop, including Calendar and personal timetable. The latency follow-up
found that the two Vertex generation calls accounted for 15.885 seconds of a
16.419-second Calendar comparison. The shared runner now overlaps eligible
reads with ready inputs and retains correlated evidence in model call order.
The direct Vertex probe found long waits at both Low and Minimal on Flash-Lite.
Measure provider and app phases separately across representative tasks before
changing models, token budgets or reasoning defaults.
See the [timing breakdown](../VERIFICATION.md#assistant).

The [domain skills](SCHOOL_AGENT.md#domain-skills) use the current model call's
authorized tool set, including capabilities added through discovery. Schedule,
attendance and principal analysis guidance now uses exact tool prerequisites.
Assignment guidance covers published work, private drafts and reviewed
submissions through the existing Learning capabilities.

The [Assistant API coverage inventory](../VERIFICATION.md#assistant-api-coverage)
records 281 registrations in app2 release `d1385ff` and the current workspace,
with the exact Expo-to-owner route comparison.
The app2 web and API release is serving `d1385fff4d89` after CI, migration and
public smoke. Xcode signed native build 30 for this origin on 4 December. The
physical iPhone 15 verified the in-place update and launch.
[Release verification](../VERIFICATION.md#isolated-app2-deployment) · [Device receipt](../../artifacts/assistant-chat-cutover/iphone-build-30-installed.json)
Staff can use class and course Assignment drafts, publication, submitted-work
review and eligible reviewer handovers. The Assistant also supports passive
register discovery with reviewed Attendance transitions, canonical Learner
intake and current enrollment changes, bounded dated group management, scoped
course Results and Reports, fee instalment decisions and single-charge
corrections, published Updates, dated Dining menus and borrowing questions.
All effects use the Assistant's one-effect review flow and the owning service.
New bindings verify the owner's exact result before reporting success. The
earlier learner-creation tool is historical and pending versions require fresh
review through People. The current release saves first observed marks for
an already published generic activity or course, creates a one-time Dining
draft, lists or opens authorized visit plans, and records a handler's acceptance
of an assigned repair. Writes use one reviewed owning command. A lost repair
response can reconcile against the original owning receipt without sending the
write twice.

Coverage remains partial. Prioritize event and examination Attendance,
legacy academic register initialization, Assessment and Reports staff setup
variants, canonical-only Chat eligibility,
remaining eligible fees, facility and campus service operations, and recipient
responses. Bulk imports, binary uploads and mixed-owner workflows need their
own verified bindings or orchestration. For each, verify authorized and denied
actors, app outcomes, receipts and recovery. Android runtime, native approvals
and production acceptance remain open.

The retained evidence covers reviewed floor-plan intake/publication, authored
interiors, messaging/academic evidence repair and Care/Resources/Dining continuity.
It does not close every old whole-system audit finding. Shared controls keep
established Light/Dark blue Live and amber Simulation themes; swipe-only actions,
redundant card menus and prior portal/duplicate-editor experiments are not active
requirements. Theme, operating-experience and domain contracts remain separate
from historical screenshots.

## Work order and open acceptance

Follow the ordered **Core functionality closure** slices above; complete one natural
journey before expanding another module. Distribution is deferred, not accepted.
For every slice preserve predictable Back/dirty-exit/deep-link state, accessibility,
keyboard behavior and failure/recovery; verify the current browser and available
simulators/emulator without making unavailable physical devices an old-web
retirement prerequisite. Complete the owning parity review before retiring the
frozen React source.

In parallel with risk-proportionate verification, keep historical Simulation
restoration and cold-open latency explicit, within the unchanged shared server and
pool limits. Preserve COW locks, uncertain-result/retention protections and protected
worlds. Extend Calendar only through complete authorized owning feeds, and do not
fabricate obligations from general dates. General connectors, provider readiness,
real institutional authority adoption, physical outcomes and production scale have
independent gates. The [22-story target](END_TO_END_CAMPUS_WORKFLOWS.md) is a backlog,
not current delivery proof.

Assistant acceptance tracks eligible manual tasks against authorized owning API
bindings and human-only boundaries. Verify current authority, exact approval,
owning result, cancellation and recovery for each added effect. Keep Assistant
execution Live-only and preserve selected-world isolation for ordinary controls.

Run the checks in [Verification](../VERIFICATION.md#tests), preserve exact
actor/tenant/world/retry/artifact evidence and update this plan in place. Repeat
broad/native suites when changed code or unresolved risk warrants it.

## Documentation maintenance

Keep current requirements in their owning contract; update this status and
`docs/VERIFICATION.md` rather than adding per-fix dated reports or duplicating raw
test output. Add a new contract only for a genuinely separate maintained concern.
Preserve exact raw evidence under `artifacts/`; old reports remain recoverable
outside the active project. Do not turn an old passing test count, staging receipt
or proposed target into current release/physical-workflow acceptance.

### 22 December re-review stabilization

The current re-review is tracked by the [finding ledger](../../artifacts/implementation-completeness/dec22-re-review/ledger.json). Correct the production runtime projection policies and retained-write recovery first, then address timetable conflicts and grids, attendance exports, canonical directory labels and filters, route editing, navigation and responsive controls. Existing source-backed retirement, published reports, protected decisions, visit and residential-outing lifecycle ownership are retained. Assistant remains within the previously paused scope. Release and verification evidence is recorded with the ledger and the deployment receipt.
